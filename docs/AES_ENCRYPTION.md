# GeoSense Application-Level AES-256-GCM Encryption

## 1. Overview
GeoSense encrypts sensitive PII and confidential disaster-management fields at the application layer using **AES-256-GCM** (`cryptography.hazmat.primitives.ciphers.aead.AESGCM`) in [encryption.py](file:///d:/mywork/PBL/geosense/backend/app/utils/encryption.py):

- **Cipher**: AES-256-GCM (256-bit key, 12-byte `os.urandom(12)` nonce per encryption, 16-byte GCM authentication tag).
- **Versioned Format**: `enc:<version>:<urlsafe_base64(nonce + ciphertext + tag)>`.
- **Authenticated Additional Data (AAD)**: Every field is cryptographically bound to `<table>:<record_id>:<field>`, preventing ciphertext swapping across rows or columns.
- **Searchable Login**: `users.phone_hmac` stores a keyed HMAC-SHA256 digest (`compute_lookup_hmac`) so phone login works without storing plaintext phone numbers.
- **GIS & ML Preserved**: `latitude`, `longitude`, `status`, `risk_score`, `risk_category`, and timestamps remain unencrypted for spatial queries and predictions.

## 2. Encrypted Fields
- `users`: `full_name`, `phone` (+ `phone_hmac` for login lookup)
- `incidents`: `description`, `contact_info`
- `field_inspections`: `observations`, `inspection_notes`
- `emergency_resources`: `contact_number`

## 3. Key Generation, Storage & Rotation
1. **Generate a 256-bit key**:
   ```powershell
   cd backend
   python -c "from app.utils.encryption import generate_aes256_key; print(generate_aes256_key())"
   ```
2. **Configure in `backend/.env`** (never commit `.env`):
   ```env
   GEOSENSE_AES_KEY=<your-base64url-256-bit-key>
   GEOSENSE_AES_KEY_VERSION=v1
   GEOSENSE_AES_PREVIOUS_KEYS=
   GEOSENSE_HMAC_KEY=<optional-separate-base64url-256-bit-key>
   ```
3. **Key Rotation**:
   - Move the old key to `GEOSENSE_AES_PREVIOUS_KEYS=v1:<old_key>`.
   - Set `GEOSENSE_AES_KEY=<new_key>` and `GEOSENSE_AES_KEY_VERSION=v2`.
   - New writes use `v2`; existing `v1` records decrypt seamlessly until re-encrypted.

## 4. Existing Database Migration & Rollback
1. **Backup first**:
   - SQLite: copy `backend/geosense.db` to `geosense.db.bak`.
   - Supabase: take a manual snapshot / `pg_dump` before migrating.
2. **Dry-run & Apply**:
   ```powershell
   cd backend
   python scripts/migrate_encrypt_existing_data.py --dry-run
   python scripts/migrate_encrypt_existing_data.py
   ```
   The migration is **idempotent** (`is_encrypted()` skips already encrypted fields).
3. **Rollback**: Restore the pre-migration database backup (`geosense.db.bak` or Supabase snapshot).

## 5. Testing
```powershell
cd backend
pytest tests/test_encryption.py -v
```
