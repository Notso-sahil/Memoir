"""Integration Tests for Media Timeline, One-Way Archive Invariant & Trashing."""

from datetime import UTC, datetime

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth import create_access_token, seed_user
from app.config import get_settings
from app.database import get_db_connection, run_migrations
from app.routers.media import router as media_router


def test_one_way_archive_protection_invariant():
    """
    CRITICAL INVARIANT TEST:
    Verifies that calling PATCH /api/v1/media/device-status ('Free Up Space')
    NEVER deletes or alters the physical file on SSD storage.
    """
    run_migrations()
    settings = get_settings()
    user_id = seed_user("sahil_media_test", "testpass", "Sahil Media Test")
    device_id = "pixel8-archive-test"

    # Create dummy storage file on disk
    user_storage = settings.STORAGE_DIR / f"user_{user_id}" / "2026" / "10"
    user_storage.mkdir(parents=True, exist_ok=True)
    media_file = user_storage / "family_trip.jpg"
    media_file.write_bytes(b"Simulated high-res JPEG payload 1234567890" * 100)

    # Create dummy thumbnail on disk
    thumbs_dir = settings.THUMBS_DIR / "ab" / "cd"
    thumbs_dir.mkdir(parents=True, exist_ok=True)
    thumb_file = thumbs_dir / "test_thumb.webp"
    thumb_file.write_bytes(b"WEBP_THUMB_DATA")

    disk_rel = media_file.relative_to(settings.SSD_ROOT).as_posix()
    thumb_rel = thumb_file.relative_to(settings.SSD_ROOT).as_posix()

    asset_id = "m1234567-8888-7777-6666-555555555555"
    with get_db_connection() as conn:
        c = conn.cursor()
        c.execute("INSERT OR IGNORE INTO devices (id, user_id, device_name, os_type, app_version) VALUES (?, ?, ?, ?, ?);",
                  (device_id, user_id, "Pixel 8", "ANDROID", "1.0.0"))
        c.execute("""
            INSERT OR REPLACE INTO media_assets (
                id, user_id, uploaded_by_device_id, sha256_hash, device_asset_id,
                media_type, original_filename, mime_type, file_size_bytes,
                disk_rel_path, thumb_rel_path, thumbhash, captured_at,
                is_deleted_on_device, server_protection_lock, is_trashed, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, ?);
        """, (
            asset_id, user_id, device_id, "abcdef1234567890", "local_asset_999",
            "PHOTO", "family_trip.jpg", "image/jpeg", media_file.stat().st_size,
            disk_rel, thumb_rel, "1QcSHQRnh493V4dIh4eXh1h4kJUI",
            datetime.now(UTC).isoformat(), datetime.now(UTC).isoformat()
        ))
        conn.commit()

    token = create_access_token(user_id, "sahil_media_test", device_id)
    headers = {"Authorization": f"Bearer {token}"}

    app = FastAPI()
    app.include_router(media_router)
    client = TestClient(app)

    # 1. User frees up space on phone
    patch_payload = {
        "server_asset_ids": [asset_id],
        "is_deleted_on_device": True,
    }
    res = client.patch("/api/v1/media/device-status", json=patch_payload, headers=headers)
    assert res.status_code == 200
    assert res.json()["updated_count"] == 1
    assert res.json()["ssd_copy_protected"] is True

    # 2. INVARIANT ASSERTION: Physical file on SSD MUST STILL EXIST UNTOUCHED!
    assert media_file.exists() is True
    assert media_file.stat().st_size > 0

    # 3. Database assertion: server_protection_lock MUST STILL BE 1
    with get_db_connection() as conn:
        c = conn.cursor()
        c.execute("SELECT is_deleted_on_device, server_protection_lock FROM media_assets WHERE id = ?;", (asset_id,))
        row = c.fetchone()
        assert row["is_deleted_on_device"] == 1
        assert row["server_protection_lock"] == 1

    # 4. Stream original file with byte-range 206
    range_res = client.get(f"/api/v1/media/original/{asset_id}", headers={**headers, "Range": "bytes=0-19"})
    assert range_res.status_code == 206
    assert len(range_res.content) == 20

    # 5. Fetch timeline
    timeline_res = client.get("/api/v1/media/timeline", headers=headers)
    assert timeline_res.status_code == 200
    timeline_data = timeline_res.json()
    assert len(timeline_data["items"]) >= 1

    # 6. Test trash requires confirmation
    bad_trash = client.post(f"/api/v1/media/{asset_id}/trash", headers=headers)
    assert bad_trash.status_code == 400

    ok_trash = client.post(f"/api/v1/media/{asset_id}/trash?confirm_permanent_intent=true", headers=headers)
    assert ok_trash.status_code == 200
    assert ok_trash.json()["status"] == "MOVED_TO_SSD_TRASH"
