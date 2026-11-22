"""Tests for Memoir Users, Shared Album Endpoints & Cross-User Authorization."""

import tempfile
import uuid
from datetime import UTC, datetime
from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import create_access_token, seed_user
from app.config import get_settings
from app.database import get_db_connection, run_migrations
from app.main import app


def test_users_and_shared_album_workflow():
    client = TestClient(app)

    with tempfile.TemporaryDirectory() as tmpdir:
        test_root = Path(tmpdir)
        settings = get_settings()
        settings.SSD_ROOT = test_root
        settings.DATABASE_PATH = test_root / "database" / "memoir.db"
        settings.THUMBS_DIR = test_root / "cache" / "thumbs_webp"
        settings.STORAGE_DIR = test_root / "storage"
        settings.THUMBS_DIR.mkdir(parents=True, exist_ok=True)
        settings.STORAGE_DIR.mkdir(parents=True, exist_ok=True)

        run_migrations(settings.DATABASE_PATH)

        # 1. Seed two distinct family members
        user_a_id = seed_user("joseph", "Password123!", "Joseph Smith")
        user_b_id = seed_user("mary", "Password456!", "Mary Smith")

        token_a = create_access_token(user_a_id, "joseph", "device-a")
        token_b = create_access_token(user_b_id, "mary", "device-b")

        headers_a = {"Authorization": f"Bearer {token_a}"}
        headers_b = {"Authorization": f"Bearer {token_b}"}

        # 2. Test GET /api/v1/users/me for User A
        res = client.get("/api/v1/users/me", headers=headers_a)
        assert res.status_code == 200
        data_a = res.json()
        assert data_a["username"] == "joseph"
        assert data_a["display_name"] == "Joseph Smith"
        assert data_a["folder_name"] == "joseph"

        # 3. Test PATCH /api/v1/users/me to update display name
        patch_res = client.patch(
            "/api/v1/users/me",
            headers=headers_a,
            json={"display_name": "Papa Joseph"},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["display_name"] == "Papa Joseph"
        assert patch_res.json()["folder_name"] == "joseph"  # Folder name unchanged

        # 4. Insert dummy media asset and thumbnail for User A
        thumb_file = settings.THUMBS_DIR / "thumb_test_001.webp"
        thumb_file.write_bytes(b"RIFF\x00\x00\x00\x00WEBPVP8 ")
        thumb_rel = thumb_file.relative_to(settings.SSD_ROOT).as_posix()

        asset_id = f"m_{uuid.uuid4()}"
        now_iso = datetime.now(UTC).isoformat()

        with get_db_connection(settings.DATABASE_PATH) as conn:
            c = conn.cursor()
            c.execute(
                """
                INSERT INTO media_assets (
                    id, user_id, sha256_hash, device_asset_id, media_type,
                    original_filename, mime_type, file_size_bytes, disk_rel_path,
                    thumb_rel_path, thumbhash, captured_at, is_shared, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?);
                """,
                (
                    asset_id,
                    user_a_id,
                    "sha256_test_hash_001",
                    "device_asset_100",
                    "PHOTO",
                    "IMG_2026.jpg",
                    "image/jpeg",
                    1024,
                    "storage/joseph/2026/10/IMG_2026.jpg",
                    thumb_rel,
                    "dummy_thumbhash",
                    now_iso,
                    now_iso,
                ),
            )
            conn.commit()

        # 5. Initially, User B cannot access User A's private thumbnail
        res_thumb_b = client.get(f"/api/v1/media/thumb/{asset_id}", headers=headers_b)
        assert res_thumb_b.status_code == 404

        # 6. Shared album is currently empty
        shared_res = client.get("/api/v1/shared-album", headers=headers_b)
        assert shared_res.status_code == 200
        assert len(shared_res.json()["items"]) == 0

        # 7. User A shares photo to Shared Album
        share_res = client.post(f"/api/v1/media/{asset_id}/share", headers=headers_a)
        assert share_res.status_code == 200
        shared_item = share_res.json()
        assert shared_item["asset_id"] == asset_id
        shared_item_id = shared_item["shared_item_id"]

        # 8. User B now views Shared Album and sees Joseph's shared photo
        shared_res_after = client.get("/api/v1/shared-album", headers=headers_b)
        assert shared_res_after.status_code == 200
        items = shared_res_after.json()["items"]
        assert len(items) == 1
        assert items[0]["asset_id"] == asset_id
        assert items[0]["shared_by_display_name"] == "Papa Joseph"
        assert items[0]["shared_by_folder_name"] == "joseph"

        # 9. User B can now stream the shared photo thumbnail (cross-user access)
        res_thumb_shared = client.get(f"/api/v1/media/thumb/{asset_id}", headers=headers_b)
        assert res_thumb_shared.status_code == 200

        # 10. User B attempts to unshare User A's photo -> Forbidden
        unshare_b = client.delete(f"/api/v1/shared-album/{shared_item_id}", headers=headers_b)
        assert unshare_b.status_code == 403

        # 11. User A unshares their photo
        unshare_a = client.delete(f"/api/v1/shared-album/{shared_item_id}", headers=headers_a)
        assert unshare_a.status_code == 200
        assert unshare_a.json()["removed"] is True

        # 12. Shared album is empty again
        shared_res_empty = client.get("/api/v1/shared-album", headers=headers_b)
        assert len(shared_res_empty.json()["items"]) == 0

        # 13. User B no longer has access to the thumbnail
        res_thumb_revoked = client.get(f"/api/v1/media/thumb/{asset_id}", headers=headers_b)
        assert res_thumb_revoked.status_code == 404

        # 14. User A still has full access in their own private library
        res_thumb_owner = client.get(f"/api/v1/media/thumb/{asset_id}", headers=headers_a)
        assert res_thumb_owner.status_code == 200


def test_shared_album_trash_and_restore_workflow():
    from app.main import purge_expired_trash

    client = TestClient(app)

    with tempfile.TemporaryDirectory() as tmpdir:
        test_root = Path(tmpdir)
        settings = get_settings()
        settings.SSD_ROOT = test_root
        settings.DATABASE_PATH = test_root / "database" / "memoir.db"
        settings.THUMBS_DIR = test_root / "cache" / "thumbs_webp"
        settings.STORAGE_DIR = test_root / "storage"
        settings.TRASH_DIR = test_root / ".trash"
        settings.THUMBS_DIR.mkdir(parents=True, exist_ok=True)
        settings.STORAGE_DIR.mkdir(parents=True, exist_ok=True)
        settings.TRASH_DIR.mkdir(parents=True, exist_ok=True)

        run_migrations(settings.DATABASE_PATH)

        user_a_id = seed_user("alice", "Pass123!", "Alice")
        user_b_id = seed_user("bob", "Pass456!", "Bob")

        token_a = create_access_token(user_a_id, "alice", "dev-a")
        token_b = create_access_token(user_b_id, "bob", "dev-b")

        headers_a = {"Authorization": f"Bearer {token_a}"}
        headers_b = {"Authorization": f"Bearer {token_b}"}

        # Create dummy photo on SSD for Alice
        file_path = settings.STORAGE_DIR / "alice" / "photo1.jpg"
        file_path.parent.mkdir(parents=True, exist_ok=True)
        file_path.write_bytes(b"TEST_IMAGE_BYTES_123")
        disk_rel = file_path.relative_to(settings.SSD_ROOT).as_posix()

        thumb_file = settings.THUMBS_DIR / "photo1.webp"
        thumb_file.write_bytes(b"TEST_WEBP_THUMB_BYTES")
        thumb_rel = thumb_file.relative_to(settings.SSD_ROOT).as_posix()

        asset_id = f"m_{uuid.uuid4()}"
        now_iso = datetime.now(UTC).isoformat()

        with get_db_connection(settings.DATABASE_PATH) as conn:
            c = conn.cursor()
            c.execute(
                """
                INSERT INTO media_assets (
                    id, user_id, sha256_hash, device_asset_id, media_type,
                    original_filename, mime_type, file_size_bytes, disk_rel_path,
                    thumb_rel_path, thumbhash, captured_at, is_shared, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?);
                """,
                (
                    asset_id,
                    user_a_id,
                    "sha256_trash_test_001",
                    "dev_asset_200",
                    "PHOTO",
                    "photo1.jpg",
                    "image/jpeg",
                    len(b"TEST_IMAGE_BYTES_123"),
                    disk_rel,
                    thumb_rel,
                    "dummy_thumb",
                    now_iso,
                    now_iso,
                ),
            )
            conn.commit()

        # Alice shares the photo
        share_res = client.post(f"/api/v1/media/{asset_id}/share", headers=headers_a)
        assert share_res.status_code == 200
        shared_item_id = share_res.json()["shared_item_id"]

        # Bob views shared album, sees photo
        shared_res = client.get("/api/v1/shared-album", headers=headers_b)
        assert len(shared_res.json()["items"]) == 1

        # Bob (non-owner viewer) moves shared photo to trash
        trash_res = client.delete(f"/api/v1/shared-album/{shared_item_id}/trash", headers=headers_b)
        assert trash_res.status_code == 200
        trash_data = trash_res.json()
        assert trash_data["status"] == "MOVED_TO_SSD_TRASH"
        assert "recoverable_until" in trash_data

        # Verify file moved to .trash
        assert not file_path.exists()
        trash_dest = settings.TRASH_DIR / f"{asset_id}_photo1.jpg"
        assert trash_dest.exists()
        assert trash_dest.read_bytes() == b"TEST_IMAGE_BYTES_123"

        # Verify DB state
        with get_db_connection(settings.DATABASE_PATH) as conn:
            c = conn.cursor()
            c.execute("SELECT is_trashed, trash_expires_at, server_protection_lock FROM media_assets WHERE id = ?;", (asset_id,))
            row = c.fetchone()
            assert row["is_trashed"] == 1
            assert row["trash_expires_at"] is not None
            assert row["server_protection_lock"] == 0

        # Verify Owner can preview thumbnail and original in Recently Deleted even while trashed
        res_thumb_alice_trashed = client.get(f"/api/v1/media/thumb/{asset_id}", headers=headers_a)
        assert res_thumb_alice_trashed.status_code == 200
        res_orig_alice_trashed = client.get(f"/api/v1/media/original/{asset_id}", headers=headers_a)
        assert res_orig_alice_trashed.status_code == 200

        # Non-owner (Bob) is forbidden from viewing Alice's trashed thumbnail or original
        res_thumb_bob_trashed = client.get(f"/api/v1/media/thumb/{asset_id}", headers=headers_b)
        assert res_thumb_bob_trashed.status_code == 404
        res_orig_bob_trashed = client.get(f"/api/v1/media/original/{asset_id}", headers=headers_b)
        assert res_orig_bob_trashed.status_code == 404

        # Shared album is now empty
        shared_res2 = client.get("/api/v1/shared-album", headers=headers_b)
        assert len(shared_res2.json()["items"]) == 0

        # Alice restores the photo
        restore_res = client.post(f"/api/v1/media/{asset_id}/restore", headers=headers_a)
        assert restore_res.status_code == 200
        assert restore_res.json()["status"] == "RESTORED"

        # Verify file moved back to storage
        assert file_path.exists()
        assert not trash_dest.exists()

        # Verify DB cleared trash state
        with get_db_connection(settings.DATABASE_PATH) as conn:
            c = conn.cursor()
            c.execute("SELECT is_trashed, trash_expires_at, server_protection_lock FROM media_assets WHERE id = ?;", (asset_id,))
            row = c.fetchone()
            assert row["is_trashed"] == 0
            assert row["trash_expires_at"] is None
            assert row["server_protection_lock"] == 1

        # Test auto-purge of expired items
        # Move back to trash with expired date
        client.delete(f"/api/v1/shared-album/{shared_item_id}/trash", headers=headers_b)
        with get_db_connection(settings.DATABASE_PATH) as conn:
            c = conn.cursor()
            c.execute(
                "UPDATE media_assets SET trash_expires_at = '2020-01-01T00:00:00Z' WHERE id = ?;",
                (asset_id,),
            )
            conn.commit()

        assert trash_dest.exists()
        purged = purge_expired_trash(settings.DATABASE_PATH)
        assert purged == 1
        assert not trash_dest.exists()
        with get_db_connection(settings.DATABASE_PATH) as conn:
            c = conn.cursor()
            c.execute("SELECT COUNT(*) FROM media_assets WHERE id = ?;", (asset_id,))
            assert c.fetchone()[0] == 0
