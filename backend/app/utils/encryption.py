import base64
import hashlib
import hmac
import os
import re
from typing import Dict, Optional, Tuple

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

_ENC_PREFIX_RE = re.compile(r"^enc:(v\d+):([A-Za-z0-9\-_]+=*)$")
_DEFAULT_KEY_VERSION = "v1"


class EncryptionConfigError(RuntimeError):
    """Raised when AES-256-GCM key configuration is missing or invalid."""


class EncryptionIntegrityError(ValueError):
    """Raised when ciphertext tampering, wrong key, or AAD mismatch is detected."""


def _decode_key(b64_key: str, name: str) -> bytes:
    raw_str = b64_key.strip()
    # Pad base64url/base64 if needed
    padded = raw_str + "=" * (-len(raw_str) % 4)
    try:
        key = base64.urlsafe_b64decode(padded.encode("ascii"))
    except Exception:
        try:
            key = base64.b64decode(padded.encode("ascii"))
        except Exception as exc:
            raise EncryptionConfigError(f"{name} is not valid base64.") from exc
    if len(key) != 32:
        raise EncryptionConfigError(f"{name} must decode to exactly 32 bytes (256 bits), got {len(key)}.")
    return key


def _load_keyring() -> Tuple[str, Dict[str, bytes], bytes]:
    active_version = (os.getenv("GEOSENSE_AES_KEY_VERSION") or _DEFAULT_KEY_VERSION).strip() or _DEFAULT_KEY_VERSION
    primary_b64 = (os.getenv("GEOSENSE_AES_KEY") or "").strip()

    if not primary_b64:
        raise EncryptionConfigError(
            "GEOSENSE_AES_KEY is not configured. Generate a 256-bit base64 key and set it in backend/.env."
        )

    keyring: Dict[str, bytes] = {active_version: _decode_key(primary_b64, "GEOSENSE_AES_KEY")}

    prev_raw = (os.getenv("GEOSENSE_AES_PREVIOUS_KEYS") or "").strip()
    if prev_raw:
        for item in prev_raw.split(","):
            item = item.strip()
            if not item or ":" not in item:
                continue
            ver, k_b64 = item.split(":", 1)
            ver = ver.strip()
            if ver and ver not in keyring:
                keyring[ver] = _decode_key(k_b64, f"GEOSENSE_AES_PREVIOUS_KEYS[{ver}]")

    hmac_b64 = (os.getenv("GEOSENSE_HMAC_KEY") or "").strip()
    if hmac_b64:
        hmac_key = _decode_key(hmac_b64, "GEOSENSE_HMAC_KEY")
    else:
        # Domain-separated subkey derived deterministically from primary AES key
        hmac_key = hashlib.sha256(b"geosense-hmac-lookup-v1:" + keyring[active_version]).digest()

    return active_version, keyring, hmac_key


def generate_aes256_key() -> str:
    """Generate a new cryptographically random 256-bit base64url key."""
    return base64.urlsafe_b64encode(os.urandom(32)).decode("ascii")


def is_encrypted(value: Optional[str]) -> bool:
    if not isinstance(value, str):
        return False
    return bool(_ENC_PREFIX_RE.match(value.strip()))


def make_aad(table: str, record_id: str, field: str) -> bytes:
    return f"{table}:{record_id}:{field}".encode("utf-8")


def encrypt_data(plaintext: Optional[str], aad: Optional[bytes | str] = None) -> Optional[str]:
    """
    Encrypt plaintext using AES-256-GCM with a unique 12-byte random nonce and optional AAD.
    Returns versioned string: enc:<version>:<urlsafe_b64(nonce + ciphertext + tag)>.
    """
    if plaintext is None:
        return None
    if not isinstance(plaintext, str):
        plaintext = str(plaintext)
    if plaintext == "":
        return ""
    if is_encrypted(plaintext):
        return plaintext

    active_version, keyring, _ = _load_keyring()
    key = keyring[active_version]
    nonce = os.urandom(12)
    aad_bytes = aad.encode("utf-8") if isinstance(aad, str) else aad

    ct_and_tag = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), aad_bytes)
    payload = base64.urlsafe_b64encode(nonce + ct_and_tag).decode("ascii")
    return f"enc:{active_version}:{payload}"


def decrypt_data(
    ciphertext: Optional[str],
    aad: Optional[bytes | str] = None,
    *,
    allow_legacy_plaintext: bool = False,
) -> Optional[str]:
    """
    Decrypt versioned AES-256-GCM payload and verify authentication tag + AAD.
    Raises EncryptionIntegrityError on tampering, wrong key, or AAD mismatch.
    """
    if ciphertext is None:
        return None
    if not isinstance(ciphertext, str):
        return str(ciphertext)
    if ciphertext == "":
        return ""

    m = _ENC_PREFIX_RE.match(ciphertext.strip())
    if not m:
        if allow_legacy_plaintext:
            return ciphertext
        raise EncryptionIntegrityError("Value is not a valid versioned AES-256-GCM payload.")

    version, b64_payload = m.group(1), m.group(2)
    _, keyring, _ = _load_keyring()
    key = keyring.get(version)
    if key is None:
        raise EncryptionIntegrityError(f"Unknown encryption key version '{version}'.")

    try:
        raw = base64.urlsafe_b64decode(b64_payload.encode("ascii"))
    except Exception as exc:
        raise EncryptionIntegrityError("Corrupted base64 ciphertext payload.") from exc

    if len(raw) < 12 + 16:
        raise EncryptionIntegrityError("Ciphertext payload too short for nonce and GCM tag.")

    nonce, ct_and_tag = raw[:12], raw[12:]
    aad_bytes = aad.encode("utf-8") if isinstance(aad, str) else aad

    try:
        pt_bytes = AESGCM(key).decrypt(nonce, ct_and_tag, aad_bytes)
        return pt_bytes.decode("utf-8")
    except InvalidTag as exc:
        raise EncryptionIntegrityError(
            "AES-256-GCM authentication failed: ciphertext, tag, key, or AAD mismatch."
        ) from exc


def safe_decrypt_field(value: Optional[str], table: str, record_id: str, field: str) -> Optional[str]:
    """
    Decrypt a database field bound to (table, record_id, field) AAD, supporting legacy plaintext
    rows prior to migration while still rejecting tampered encrypted payloads.
    """
    if value is None or value == "":
        return value
    if not is_encrypted(value):
        return value
    return decrypt_data(value, aad=make_aad(table, record_id, field), allow_legacy_plaintext=False)


def compute_lookup_hmac(value: Optional[str]) -> Optional[str]:
    """Compute a deterministic keyed HMAC-SHA256 hex digest for searchable encrypted identifiers."""
    if not value or not value.strip():
        return None
    norm = value.strip().lower().replace(" ", "")
    _, _, hmac_key = _load_keyring()
    return hmac.new(hmac_key, norm.encode("utf-8"), hashlib.sha256).hexdigest()
