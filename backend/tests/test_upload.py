"""Integration Tests for Resumable 8 MB Chunked Upload Engine."""

import hashlib
import io

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from app.auth import create_access_token, seed_user
from app.database import get_db_connection, run_migrations
from app.routers.upload import router as upload_router


def test_chunked_upload_and_resumption_workflow():
    run_migrations()
    user_id = seed_user("sahil_uploader", "testpass", "Sahil Uploader")
    device_id = "pixel8-upload-test"

    with get_db_connection() as conn:
        c = conn.cursor()
        c.execute("INSERT OR IGNORE INTO devices (id, user_id, device_name, os_type, app_version) VALUES (?, ?, ?, ?, ?);",
                  (device_id, user_id, "Pixel 8", "ANDROID", "1.0.0"))
        conn.commit()

    token = create_access_token(user_id, "sahil_uploader", device_id)
    headers = {"Authorization": f"Bearer {token}"}

    # Generate a real valid JPEG image in memory for processing
    img_buffer = io.BytesIO()
    img = Image.new("RGB", (640, 480), color=(120, 180, 240))
    img.save(img_buffer, "JPEG")
    image_bytes = img_buffer.getvalue()

    total_size = len(image_bytes)
    full_sha256 = hashlib.sha256(image_bytes).hexdigest().lower()

    # Split into 2 chunks
    half = total_size // 2
    chunk0 = image_bytes[:half]
    chunk1 = image_bytes[half:]

    chunk0_sha256 = hashlib.sha256(chunk0).hexdigest().lower()
    chunk1_sha256 = hashlib.sha256(chunk1).hexdigest().lower()

    app = FastAPI()
    app.include_router(upload_router)
    client = TestClient(app)

    # 1. Initialize upload session
    init_payload = {
        "device_asset_id": "test_asset_001",
        "sha256_hash": full_sha256,
        "original_filename": "vacation_photo.jpg",
        "mime_type": "image/jpeg",
        "media_type": "PHOTO",
        "file_size_bytes": total_size,
        "captured_at": "2026-10-15T14:20:11Z",
    }
    init_res = client.post("/api/v1/upload/init", json=init_payload, headers=headers)
    assert init_res.status_code == 200
    init_data = init_res.json()
    session_id = init_data["upload_session_id"]
    assert init_data["total_chunks"] >= 1

    # 2. Upload Chunk 0
    chunk0_headers = {
        **headers,
        "X-Chunk-Index": "0",
        "X-Chunk-SHA256": chunk0_sha256,
        "Content-Type": "application/octet-stream",
    }
    res0 = client.put(f"/api/v1/upload/chunk/{session_id}", content=chunk0, headers=chunk0_headers)
    assert res0.status_code == 200
    assert res0.json()["status"] == "WRITTEN"

    # 3. Test Interrupted Upload Resumption: Call /init again and verify completed_chunks contains 0
    resume_res = client.post("/api/v1/upload/init", json=init_payload, headers=headers)
    assert resume_res.status_code == 200
    assert 0 in resume_res.json()["completed_chunks"]

    # 4. Upload Chunk 1 (if total_chunks > 1, or simulate completing)
    if init_data["total_chunks"] > 1:
        chunk1_headers = {
            **headers,
            "X-Chunk-Index": "1",
            "X-Chunk-SHA256": chunk1_sha256,
            "Content-Type": "application/octet-stream",
        }
        res1 = client.put(f"/api/v1/upload/chunk/{session_id}", content=chunk1, headers=chunk1_headers)
        assert res1.status_code == 200
    else:
        # If total_chunks is 1 due to 8MB chunk size, upload full file as chunk 0
        full_headers = {
            **headers,
            "X-Chunk-Index": "0",
            "X-Chunk-SHA256": full_sha256,
            "Content-Type": "application/octet-stream",
        }
        client.put(f"/api/v1/upload/chunk/{session_id}", content=image_bytes, headers=full_headers)

    # 5. Complete Upload
    complete_res = client.post(f"/api/v1/upload/complete/{session_id}", headers=headers)
    assert complete_res.status_code == 200
    comp_data = complete_res.json()
    assert comp_data["sha256_hash"] == full_sha256
    assert comp_data["server_protection_lock"] is True
    assert len(comp_data["thumbhash"]) > 0

    # 6. Verify database record has server_protection_lock = 1
    with get_db_connection() as conn:
        c = conn.cursor()
        c.execute("SELECT server_protection_lock, disk_rel_path FROM media_assets WHERE sha256_hash = ?;", (full_sha256,))
        row = c.fetchone()
        assert row is not None
        assert row["server_protection_lock"] == 1

    # 7. Verify Tier 4 Deduplication Gate: Initializing upload for already completed hash returns 409 Conflict
    dup_init_res = client.post("/api/v1/upload/init", json=init_payload, headers=headers)
    assert dup_init_res.status_code == 409
    dup_detail = dup_init_res.json()["detail"]
    assert dup_detail["error_code"] == "ASSET_ALREADY_EXISTS"
    assert dup_detail["server_asset_id"] == comp_data["server_asset_id"]
