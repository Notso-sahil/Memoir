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
