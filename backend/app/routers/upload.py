"""Resumable 8 MB Chunked Upload Engine with SHA-256 Integrity Verification."""

import asyncio
import hashlib
import json
import logging
import math
import shutil
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated

import aiofiles
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status

from app.auth import get_current_user
from app.config import get_settings
from app.database import get_db_connection
from app.schemas import (
    ChunkUploadResponse,
    MediaType,
    TokenPayload,
    UploadCompleteResponse,
    UploadInitRequest,
    UploadInitResponse,
)
from app.workers import get_process_pool
from app.workers.geo_resolver import resolve_location
from app.workers.media_processor import process_image
from app.workers.video_processor import process_video

logger = logging.getLogger("memoir.upload_routes")
router = APIRouter(prefix="/api/v1/upload", tags=["upload"])

CurrentUser = Annotated[TokenPayload, Depends(get_current_user)]


@router.post("/init", response_model=UploadInitResponse)
async def init_upload(
    req: UploadInitRequest,
    current_user: CurrentUser,
) -> UploadInitResponse:
    """Initializes or resumes a multipart chunked upload session."""
    settings = get_settings()
    user_id = current_user.sub
    device_id = current_user.device_id
    now_iso = datetime.now(UTC).isoformat()

    chunk_size = settings.CHUNK_SIZE_BYTES
    total_chunks = max(1, math.ceil(req.file_size_bytes / chunk_size))

    with get_db_connection() as conn:
        cursor = conn.cursor()
        # 1. HARD DEDUPLICATION GATE: Check if asset is ALREADY safely stored in media_assets
        cursor.execute(
            """
            SELECT id, original_filename, disk_rel_path, thumbhash
            FROM media_assets
            WHERE user_id = ? AND sha256_hash = ? AND is_trashed = 0;
            """,
            (user_id, req.sha256_hash.lower()),
        )
        already_saved = cursor.fetchone()
        if already_saved:
            logger.info(
                "Upload init rejected: SHA-256 %s already exists in media_assets as %s",
                req.sha256_hash,
                already_saved["id"],
            )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "error_code": "ASSET_ALREADY_EXISTS",
                    "server_asset_id": already_saved["id"],
                    "message": "Asset already exists in your Memoir SSD vault.",
                    "recoverable": True,
                },
            )

        # Check if an existing in-progress session exists for this user and hash
        cursor.execute(
            """
            SELECT id, completed_chunks_json
            FROM upload_sessions
            WHERE user_id = ? AND sha256_hash = ? AND status = 'IN_PROGRESS';
            """,
            (user_id, req.sha256_hash.lower()),
        )
        existing = cursor.fetchone()

        if existing:
            session_id = existing["id"]
            completed = json.loads(existing["completed_chunks_json"])
            logger.info("Resuming existing upload session %s (chunks: %s)", session_id, completed)
        else:
            session_id = f"s{uuid.uuid4()}"
            completed = []
            cursor.execute(
                """
                INSERT INTO upload_sessions (
                    id, user_id, device_id, device_asset_id, sha256_hash,
                    original_filename, mime_type, media_type, file_size_bytes,
                    width, height, duration_seconds, captured_at, latitude, longitude,
                    live_photo_group_id, exif_json, chunk_size_bytes, total_chunks,
                    completed_chunks_json, status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    session_id, user_id, device_id, req.device_asset_id, req.sha256_hash.lower(),
                    req.original_filename, req.mime_type, req.media_type.value, req.file_size_bytes,
                    req.width, req.height, req.duration_seconds, req.captured_at, req.latitude, req.longitude,
                    req.live_photo_group_id, req.exif_json, chunk_size, total_chunks,
                    json.dumps(completed), "IN_PROGRESS", now_iso, now_iso,
                ),
            )
            conn.commit()

        # Create session staging directory
        session_dir = settings.CHUNKS_DIR / session_id
        session_dir.mkdir(parents=True, exist_ok=True)

        return UploadInitResponse(
            upload_session_id=session_id,
            chunk_size_bytes=chunk_size,
            total_chunks=total_chunks,
            completed_chunks=completed,
        )


@router.put("/chunk/{session_id}", response_model=ChunkUploadResponse)
async def upload_chunk(
    session_id: str,
    request: Request,
    current_user: CurrentUser,
    x_chunk_index: Annotated[int, Header()],
    x_chunk_sha256: Annotated[str, Header()],
) -> ChunkUploadResponse:
    """Receives and verifies a single binary chunk slice (<= 8 MB)."""
    settings = get_settings()
    user_id = current_user.sub

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT id, total_chunks, completed_chunks_json, status
            FROM upload_sessions
            WHERE id = ? AND user_id = ?;
            """,
            (session_id, user_id),
        )
        session = cursor.fetchone()

        if not session or session["status"] != "IN_PROGRESS":
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error_code": "SESSION_NOT_FOUND", "message": "Invalid or expired upload session.", "recoverable": False},
            )

        total_chunks = session["total_chunks"]
        if x_chunk_index < 0 or x_chunk_index >= total_chunks:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"error_code": "INVALID_CHUNK_INDEX", "message": f"Index {x_chunk_index} out of bounds.", "recoverable": True},
            )

        # Read binary chunk body
        chunk_data = await request.body()
        computed_hash = hashlib.sha256(chunk_data).hexdigest().lower()

        if computed_hash != x_chunk_sha256.lower():
            logger.warning("Chunk hash mismatch for session %s, index %d", session_id, x_chunk_index)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"error_code": "CHUNK_HASH_MISMATCH", "message": "SHA-256 chunk hash did not match payload.", "recoverable": True},
            )

        # Write chunk file to SSD staging
        chunk_file = settings.CHUNKS_DIR / session_id / f"chunk_{x_chunk_index:05d}.bin"
        async with aiofiles.open(chunk_file, "wb") as f:
            await f.write(chunk_data)

        # Update completed chunks array
        completed: list[int] = json.loads(session["completed_chunks_json"])
        if x_chunk_index not in completed:
            completed.append(x_chunk_index)
            completed.sort()

        now_iso = datetime.now(UTC).isoformat()
        cursor.execute(
            """
            UPDATE upload_sessions
            SET completed_chunks_json = ?, updated_at = ?
            WHERE id = ?;
            """,
            (json.dumps(completed), now_iso, session_id),
        )
        conn.commit()

        return ChunkUploadResponse(
            upload_session_id=session_id,
            chunk_index=x_chunk_index,
            status="WRITTEN",
        )


@router.post("/complete/{session_id}", response_model=UploadCompleteResponse)
async def complete_upload(
    session_id: str,
    current_user: CurrentUser,
) -> UploadCompleteResponse:
    """
    Assembles chunks, verifies full file SHA-256, moves file to storage,
    generates WebP thumbnail & ThumbHash, and locks asset in media_assets.
    """
    settings = get_settings()
    user_id = current_user.sub

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM upload_sessions WHERE id = ? AND user_id = ?;", (session_id, user_id))
        session = cursor.fetchone()

        if not session or session["status"] != "IN_PROGRESS":
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error_code": "SESSION_NOT_FOUND", "message": "Upload session not found.", "recoverable": False},
            )

        total_chunks = session["total_chunks"]
        completed: list[int] = json.loads(session["completed_chunks_json"])

        # Check all chunks are present
        if len(completed) != total_chunks or completed != list(range(total_chunks)):
            missing = set(range(total_chunks)) - set(completed)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"error_code": "CHUNKS_INCOMPLETE", "message": f"Missing chunks: {list(missing)}", "recoverable": True},
            )

    # Assemble chunks into a single file
    session_dir = settings.CHUNKS_DIR / session_id
    assembled_path = session_dir / "assembled.bin"

    full_hasher = hashlib.sha256()
    async with aiofiles.open(assembled_path, "wb") as outfile:
        for idx in range(total_chunks):
            chunk_file = session_dir / f"chunk_{idx:05d}.bin"
            async with aiofiles.open(chunk_file, "rb") as infile:
                while slice_bytes := await infile.read(1048576):
                    full_hasher.update(slice_bytes)
                    await outfile.write(slice_bytes)

    # Verify full SHA-256 checksum
    final_sha256 = full_hasher.hexdigest().lower()
    expected_sha256 = session["sha256_hash"].lower()

    if final_sha256 != expected_sha256:
        logger.error("Full file SHA-256 mismatch for session %s (got %s, expected %s)", session_id, final_sha256, expected_sha256)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error_code": "CHECKSUM_MISMATCH", "message": "Assembled file checksum failed.", "recoverable": False},
        )

    # Determine storage path: storage/{folder_name}/YYYY/MM/{filename}
    captured_at = session["captured_at"]
    try:
        dt = datetime.fromisoformat(captured_at)
    except (ValueError, TypeError):
        dt = datetime.now(UTC)

    year_str = f"{dt.year:04d}"
    month_str = f"{dt.month:02d}"

    # Resolve folder_name for the user (named private folder)
    with get_db_connection() as conn:
        c_u = conn.cursor()
        c_u.execute("SELECT folder_name, username FROM users WHERE id = ?;", (user_id,))
        u_row = c_u.fetchone()
        user_folder = (
            u_row["folder_name"]
            if u_row and u_row["folder_name"]
            else (u_row["username"].lower() if u_row else f"user_{user_id}")
        )

    user_storage_dir = settings.STORAGE_DIR / user_folder / year_str / month_str
    user_storage_dir.mkdir(parents=True, exist_ok=True)

    filename = Path(session["original_filename"]).name
    target_storage_file = user_storage_dir / filename

    # Avoid overwriting distinct files with identical filenames, but do NOT duplicate identical files
    if target_storage_file.exists():
        disk_hasher = hashlib.sha256()
        async with aiofiles.open(target_storage_file, "rb") as existing_fp:
            while chunk := await existing_fp.read(1048576):
                disk_hasher.update(chunk)
        existing_disk_hash = disk_hasher.hexdigest().lower()

        if existing_disk_hash == final_sha256:
            # File on disk is already 100% identical: delete assembled buffer and reuse disk file
            assembled_path.unlink(missing_ok=True)
        else:
            # Filename collision with different content: use hash prefix
            target_storage_file = user_storage_dir / f"{final_sha256[:8]}_{filename}"
            shutil.move(str(assembled_path), str(target_storage_file))
    else:
        shutil.move(str(assembled_path), str(target_storage_file))

    disk_rel_path = target_storage_file.relative_to(settings.SSD_ROOT).as_posix()

    # Process media off-event-loop via ProcessPoolExecutor
    loop = asyncio.get_running_loop()
    pool = get_process_pool()

    media_type = session["media_type"]
    if media_type == MediaType.VIDEO.value:
        worker_res = await loop.run_in_executor(
            pool,
            process_video,
            target_storage_file,
            final_sha256,
            settings.THUMBS_DIR,
            settings.STAGING_DIR,
        )
    else:
        worker_res = await loop.run_in_executor(
            pool,
            process_image,
            target_storage_file,
            final_sha256,
            settings.THUMBS_DIR,
        )

    # Resolve GPS city/state offline
    location_city = resolve_location(
        session["latitude"] or worker_res.get("latitude"),
        session["longitude"] or worker_res.get("longitude"),
    )

    now_iso = datetime.now(UTC).isoformat()

    # Insert or update in media_assets with server_protection_lock = 1 (Immutable Archive)
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, is_shared FROM media_assets WHERE user_id = ? AND sha256_hash = ?;",
            (user_id, final_sha256),
        )
        existing_media = cursor.fetchone()

        if existing_media:
            # Preserve existing ID and shared status to prevent ON DELETE CASCADE drops
            server_asset_id = existing_media["id"]
            cursor.execute(
                """
                UPDATE media_assets
                SET uploaded_by_device_id = ?, device_asset_id = ?, live_photo_group_id = ?,
                    original_filename = ?, mime_type = ?, file_size_bytes = ?,
                    width = ?, height = ?, duration_seconds = ?, disk_rel_path = ?,
                    thumb_rel_path = ?, thumbhash = ?, captured_at = ?, location_city = ?,
                    latitude = ?, longitude = ?, exif_json = ?, is_deleted_on_device = 0,
                    server_protection_lock = 1, is_trashed = 0
                WHERE id = ?;
                """,
                (
                    session["device_id"], session["device_asset_id"], session["live_photo_group_id"],
                    session["original_filename"], session["mime_type"], session["file_size_bytes"],
                    worker_res.get("width") or session["width"],
                    worker_res.get("height") or session["height"],
                    worker_res.get("duration_seconds") or session["duration_seconds"],
                    disk_rel_path, worker_res.get("thumb_rel_path", ""),
                    worker_res.get("thumbhash", ""), captured_at, location_city,
                    session["latitude"] or worker_res.get("latitude"),
                    session["longitude"] or worker_res.get("longitude"),
                    session["exif_json"] or worker_res.get("exif_json"),
                    server_asset_id,
                ),
            )
        else:
            server_asset_id = f"m{uuid.uuid4()}"
            cursor.execute(
                """
                INSERT INTO media_assets (
                    id, user_id, uploaded_by_device_id, sha256_hash, device_asset_id,
                    live_photo_group_id, media_type, original_filename, mime_type, file_size_bytes,
                    width, height, duration_seconds, disk_rel_path, thumb_rel_path, thumbhash,
                    captured_at, location_city, latitude, longitude, exif_json,
                    is_deleted_on_device, server_protection_lock, is_trashed, is_shared, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, 0, ?);
                """,
                (
                    server_asset_id, user_id, session["device_id"], final_sha256, session["device_asset_id"],
                    session["live_photo_group_id"], media_type, session["original_filename"],
                    session["mime_type"], session["file_size_bytes"],
                    worker_res.get("width") or session["width"],
                    worker_res.get("height") or session["height"],
                    worker_res.get("duration_seconds") or session["duration_seconds"],
                    disk_rel_path, worker_res.get("thumb_rel_path", ""),
                    worker_res.get("thumbhash", ""), captured_at, location_city,
                    session["latitude"] or worker_res.get("latitude"),
                    session["longitude"] or worker_res.get("longitude"),
                    session["exif_json"] or worker_res.get("exif_json"),
                    now_iso,
                ),
            )

        cursor.execute("UPDATE upload_sessions SET status = 'COMPLETED', updated_at = ? WHERE id = ?;", (now_iso, session_id))
        conn.commit()

    # Clean up session chunk staging directory
    shutil.rmtree(session_dir, ignore_errors=True)
    logger.info("Asset %s successfully archived to SSD (%s).", server_asset_id, disk_rel_path)

    return UploadCompleteResponse(
        server_asset_id=server_asset_id,
        sha256_hash=final_sha256,
        thumbhash=worker_res.get("thumbhash", ""),
        captured_at=captured_at,
        location_city=location_city,
        server_protection_lock=True,
    )
