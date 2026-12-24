"""
Idempotent AES-256-GCM migration script for GeoSense sensitive fields.
Encrypts existing plaintext values in users, incidents, field_inspections, and emergency_resources
without double-encrypting already encrypted fields.

Usage:
    python scripts/migrate_encrypt_existing_data.py --dry-run
    python scripts/migrate_encrypt_existing_data.py
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.db.database import ensure_phase8_schema, get_db_connection
from app.utils.encryption import compute_lookup_hmac, encrypt_data, is_encrypted, make_aad


def migrate(dry_run: bool = False) -> dict:
    ensure_phase8_schema()
    conn = get_db_connection()
    stats = {"users": 0, "incidents": 0, "field_inspections": 0, "emergency_resources": 0}
    try:
        # 1. Users (full_name, phone, phone_hmac)
        for row in conn.execute("SELECT user_id, full_name, phone, phone_hmac FROM users").fetchall():
            d = dict(row)
            uid = d["user_id"]
            fn = d.get("full_name")
            ph = d.get("phone")
            ph_hmac = d.get("phone_hmac")

            new_fn = encrypt_data(fn, aad=make_aad("users", uid, "full_name")) if fn and not is_encrypted(fn) else fn
            new_ph = encrypt_data(ph, aad=make_aad("users", uid, "phone")) if ph and not is_encrypted(ph) else ph
            new_hmac = ph_hmac if ph_hmac else (compute_lookup_hmac(ph) if ph and not is_encrypted(ph) else None)

            if new_fn != fn or new_ph != ph or new_hmac != ph_hmac:
                stats["users"] += 1
                if not dry_run:
                    conn.execute(
                        "UPDATE users SET full_name = ?, phone = ?, phone_hmac = ? WHERE user_id = ?",
                        (new_fn, new_ph, new_hmac, uid),
                    )

        # 2. Incidents (description, contact_info)
        for row in conn.execute("SELECT id, description, contact_info FROM incidents").fetchall():
            d = dict(row)
            iid = d["id"]
            desc = d.get("description")
            contact = d.get("contact_info")

            new_desc = encrypt_data(desc, aad=make_aad("incidents", iid, "description")) if desc and not is_encrypted(desc) else desc
            new_contact = encrypt_data(contact, aad=make_aad("incidents", iid, "contact_info")) if contact and not is_encrypted(contact) else contact

            if new_desc != desc or new_contact != contact:
                stats["incidents"] += 1
                if not dry_run:
                    conn.execute(
                        "UPDATE incidents SET description = ?, contact_info = ? WHERE id = ?",
                        (new_desc, new_contact, iid),
                    )

        # 3. Field Inspections (observations, inspection_notes)
        for row in conn.execute("SELECT inspection_id, observations, inspection_notes FROM field_inspections").fetchall():
            d = dict(row)
            iid = d["inspection_id"]
            obs = d.get("observations")
            notes = d.get("inspection_notes")

            new_obs = encrypt_data(obs, aad=make_aad("field_inspections", iid, "observations")) if obs and not is_encrypted(obs) else obs
            new_notes = encrypt_data(notes, aad=make_aad("field_inspections", iid, "inspection_notes")) if notes and not is_encrypted(notes) else notes

            if new_obs != obs or new_notes != notes:
                stats["field_inspections"] += 1
                if not dry_run:
                    conn.execute(
                        "UPDATE field_inspections SET observations = ?, inspection_notes = ? WHERE inspection_id = ?",
                        (new_obs, new_notes, iid),
                    )

        # 4. Emergency Resources (contact_number)
        for row in conn.execute("SELECT id, contact_number FROM emergency_resources").fetchall():
            d = dict(row)
            rid = d["id"]
            cn = d.get("contact_number")
            if cn and not is_encrypted(cn):
                stats["emergency_resources"] += 1
                if not dry_run:
                    conn.execute(
                        "UPDATE emergency_resources SET contact_number = ? WHERE id = ?",
                        (encrypt_data(cn, aad=make_aad("emergency_resources", rid, "contact_number")), rid),
                    )

        if not dry_run:
            conn.commit()
    finally:
        conn.close()
    return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Encrypt existing plaintext sensitive fields with AES-256-GCM.")
    parser.add_argument("--dry-run", action="store_true", help="Inspect counts without modifying the database.")
    args = parser.parse_args()
    res = migrate(dry_run=args.dry_run)
    print(f"AES-256-GCM Migration ({'DRY-RUN' if args.dry_run else 'APPLIED'}): {res}")
