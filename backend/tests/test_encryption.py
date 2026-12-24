import base64
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.utils.encryption import (
    EncryptionConfigError,
    EncryptionIntegrityError,
    compute_lookup_hmac,
    decrypt_data,
    encrypt_data,
    generate_aes256_key,
    is_encrypted,
    make_aad,
)


def test_encrypt_decrypt_roundtrip_and_unique_nonces(monkeypatch):
    key = generate_aes256_key()
    monkeypatch.setenv("GEOSENSE_AES_KEY", key)
    monkeypatch.setenv("GEOSENSE_AES_KEY_VERSION", "v1")
    monkeypatch.delenv("GEOSENSE_AES_PREVIOUS_KEYS", raising=False)

    aad = make_aad("users", "usr_123", "full_name")
    c1 = encrypt_data("Aiban Khonglah", aad=aad)
    c2 = encrypt_data("Aiban Khonglah", aad=aad)

    assert c1 is not None and c2 is not None
    assert is_encrypted(c1)
    assert c1 != c2  # Unique 12-byte random nonce per call
    assert decrypt_data(c1, aad=aad) == "Aiban Khonglah"
    assert decrypt_data(c2, aad=aad) == "Aiban Khonglah"


def test_tampered_ciphertext_and_invalid_tag_rejected(monkeypatch):
    monkeypatch.setenv("GEOSENSE_AES_KEY", generate_aes256_key())
    monkeypatch.setenv("GEOSENSE_AES_KEY_VERSION", "v1")

    aad = make_aad("incidents", "inc_abc", "description")
    ct = encrypt_data("Slope crack near highway", aad=aad)
    assert ct is not None

    prefix, ver, b64 = ct.split(":", 2)
    raw = bytearray(base64.urlsafe_b64decode(b64.encode("ascii")))
    raw[-1] ^= 0xFF  # Flip last bit of GCM auth tag
    tampered = f"{prefix}:{ver}:{base64.urlsafe_b64encode(bytes(raw)).decode('ascii')}"

    with pytest.raises(EncryptionIntegrityError):
        decrypt_data(tampered, aad=aad)


def test_wrong_key_and_aad_mismatch_rejected(monkeypatch):
    k1 = generate_aes256_key()
    k2 = generate_aes256_key()
    monkeypatch.setenv("GEOSENSE_AES_KEY", k1)
    monkeypatch.setenv("GEOSENSE_AES_KEY_VERSION", "v1")

    aad = make_aad("users", "usr_1", "phone")
    ct = encrypt_data("+919863001482", aad=aad)

    # Wrong AAD (e.g. swapped to another record)
    with pytest.raises(EncryptionIntegrityError):
        decrypt_data(ct, aad=make_aad("users", "usr_2", "phone"))

    # Wrong key
    monkeypatch.setenv("GEOSENSE_AES_KEY", k2)
    with pytest.raises(EncryptionIntegrityError):
        decrypt_data(ct, aad=aad)


def test_key_rotation_and_missing_key_fails_securely(monkeypatch):
    k_old = generate_aes256_key()
    k_new = generate_aes256_key()

    monkeypatch.setenv("GEOSENSE_AES_KEY", k_old)
    monkeypatch.setenv("GEOSENSE_AES_KEY_VERSION", "v1")
    ct_v1 = encrypt_data("Legacy record", aad="t:1:f")

    monkeypatch.setenv("GEOSENSE_AES_KEY", k_new)
    monkeypatch.setenv("GEOSENSE_AES_KEY_VERSION", "v2")
    monkeypatch.setenv("GEOSENSE_AES_PREVIOUS_KEYS", f"v1:{k_old}")

    assert decrypt_data(ct_v1, aad="t:1:f") == "Legacy record"
    ct_v2 = encrypt_data("New record", aad="t:2:f")
    assert ct_v2.startswith("enc:v2:")
    assert decrypt_data(ct_v2, aad="t:2:f") == "New record"

    monkeypatch.delenv("GEOSENSE_AES_KEY", raising=False)
    with pytest.raises(EncryptionConfigError):
        encrypt_data("Should fail")


def test_hmac_lookup_and_unauthorized_access():
    client = TestClient(app)
    h1 = compute_lookup_hmac("+91 98630 01482")
    h2 = compute_lookup_hmac("+919863001482")
    assert h1 is not None and h1 == h2

    # Unauthorized user cannot access decrypted incidents or field officers
    assert client.get("/authority/incidents").status_code == 401
    assert client.get("/authority/officers").status_code == 401

    # GIS hotspots remain operational
    hs = client.get("/gis/hotspots")
    assert hs.status_code == 200
