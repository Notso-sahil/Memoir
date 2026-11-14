"""Tests for Delta Check Handshake and Ledger Backup Router."""

from datetime import UTC, datetime

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth import create_access_token, seed_user
from app.database import get_db_connection, run_migrations
from app.routers.sync import router as sync_router


def test_delta_check_and_ledger_backup_roundtrip():
    run_migrations()
    user_id = seed_user("sahil_sync", "testpass", "Sahil Sync")
    device_id = "dev-sync-123"

    # Pre-populate 1 existing asset in database
    existing_hash = "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae"
    server_asset_id = "m9999999-8888-7777-6666-555555555555"
    test_thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"

    with get_db_connection() as conn:
        c = conn.cursor()
        c.execute("INSERT OR IGNORE INTO devices (id, user_id, device_name, os_type, app_version) VALUES (?, ?, ?, ?, ?);",
                  (device_id, user_id, "Pixel 8", "ANDROID", "1.0.0"))
        c.execute("""
            INSERT OR REPLACE INTO media_assets (
                id, user_id, uploaded_by_device_id, sha256_hash, device_asset_id,
                media_type, original_filename, mime_type, file_size_bytes,
                disk_rel_path, thumb_rel_path, thumbhash, captured_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
        """, (
            server_asset_id, user_id, device_id, existing_hash, "local_101",
            "PHOTO", "IMG_001.JPG", "image/jpeg", 1024,
            "storage/test.jpg", "cache/thumb.webp", test_thumbhash,
            datetime.now(UTC).isoformat(), datetime.now(UTC).isoformat()
        ))
        conn.commit()

    # Generate token
    token = create_access_token(user_id, "sahil_sync", device_id)
    headers = {"Authorization": f"Bearer {token}"}

    app = FastAPI()
    app.include_router(sync_router)
    client = TestClient(app)

    # 1. Delta Check test
    delta_payload = {
        "candidates": [
            {
                "device_asset_id": "candidate_1_existing",
                "sha256_hash": existing_hash,
                "file_size_bytes": 1024,
            },
            {
                "device_asset_id": "candidate_2_need_upload",
                "sha256_hash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
                "file_size_bytes": 2048,
            },
        ]
    }

    res = client.post("/api/v1/sync/delta-check", json=delta_payload, headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert len(data["already_on_ssd"]) == 1
    assert data["already_on_ssd"][0]["device_asset_id"] == "candidate_1_existing"
    assert data["already_on_ssd"][0]["server_asset_id"] == server_asset_id
    assert data["already_on_ssd"][0]["thumbhash"] == test_thumbhash
    assert data["need_upload"] == ["candidate_2_need_upload"]

    # 2. Ledger Backup PUT test
    backup_payload = {
        "device_id": device_id,
        "updated_at": "2026-11-15T12:00:00Z",
        "album_rules": [
            {"album_id": "alb_1", "album_title": "Camera", "is_included": 1},
            {"album_id": "alb_2", "album_title": "WhatsApp Video", "is_included": 0},
        ],
        "manual_overrides": [
            {
                "device_asset_id": "candidate_2_need_upload",
                "sha256_hash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
                "sync_state": "EXCLUDED_LOCAL",
                "manual_override": "FORCE_EXCLUDE",
            }
        ],
    }

    put_res = client.put("/api/v1/sync/ledger-backup", json=backup_payload, headers=headers)
    assert put_res.status_code == 200
    assert put_res.json()["status"] == "SAVED"

    # 3. Ledger Backup GET test
    get_res = client.get("/api/v1/sync/ledger-backup", headers=headers)
    assert get_res.status_code == 200
    get_data = get_res.json()
    assert get_data["device_id"] == device_id
    assert len(get_data["album_rules"]) == 2
    assert get_data["album_rules"][0]["album_title"] == "Camera"
    assert len(get_data["manual_overrides"]) == 1
