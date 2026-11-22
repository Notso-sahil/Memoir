"""Media Timeline, Byte-Range Streaming, Safe Space-Freeing & Trashing Router."""

import logging
import shutil
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated

import aiofiles
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse, StreamingResponse

from app.auth import get_current_user
from app.config import get_settings
from app.database import get_db_connection
from app.schemas import (
    DeviceStatusUpdateRequest,
    DeviceStatusUpdateResponse,
    MediaType,
    RestoreMediaResponse,
    TimelineItem,
    TimelineResponse,
    TokenPayload,
    TrashedMediaItem,
    TrashedMediaResponse,
)

logger = logging.getLogger("memoir.media_routes")
router = APIRouter(prefix="/api/v1/media", tags=["media"])

CurrentUser = Annotated[TokenPayload, Depends(get_current_user)]


@router.get("/timeline", response_model=TimelineResponse)
async def get_timeline(
    current_user: CurrentUser,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> TimelineResponse:
    """Returns paginated photo and video timeline ordered by captured_at DESC."""
    user_id = current_user.sub

    with get_db_connection() as conn:
        cursor_obj = conn.cursor()
        if cursor:
            query = """
                SELECT id, media_type, captured_at, duration_seconds, thumbhash, location_city, is_deleted_on_device
                FROM media_assets
                WHERE user_id = ? AND is_trashed = 0 AND captured_at < ?
                ORDER BY captured_at DESC
                LIMIT ?;
            """
            cursor_obj.execute(query, (user_id, cursor, limit + 1))
        else:
            query = """
                SELECT id, media_type, captured_at, duration_seconds, thumbhash, location_city, is_deleted_on_device
                FROM media_assets
                WHERE user_id = ? AND is_trashed = 0
                ORDER BY captured_at DESC
                LIMIT ?;
            """
            cursor_obj.execute(query, (user_id, limit + 1))

        rows = cursor_obj.fetchall()

    items = []
    has_more = len(rows) > limit
    returned_rows = rows[:limit]

    for r in returned_rows:
        items.append(
            TimelineItem(
                id=r["id"],
                media_type=MediaType(r["media_type"]),
                captured_at=r["captured_at"],
                duration_seconds=r["duration_seconds"] or 0.0,
                thumbhash=r["thumbhash"],
                location_city=r["location_city"],
                is_deleted_on_device=r["is_deleted_on_device"],
            )
        )

    next_cursor = returned_rows[-1]["captured_at"] if has_more and returned_rows else None
    return TimelineResponse(items=items, next_cursor=next_cursor)


@router.get("/thumb/{asset_id}")
async def get_thumbnail(
    asset_id: str,
    current_user: CurrentUser,
    if_none_match: str | None = Header(default=None),
) -> Response:
    """Streams 400px WebP thumbnail with HTTP 304 ETag caching. Allows cross-user access if shared, and owner access even if trashed."""
    settings = get_settings()

    with get_db_connection() as conn:
        c = conn.cursor()
        c.execute(
            "SELECT thumb_rel_path, sha256_hash, user_id, is_shared, is_trashed FROM media_assets WHERE id = ?;",
            (asset_id,),
        )
        row = c.fetchone()

        if row and row["user_id"] != current_user.sub:
            # Other family members can ONLY view if shared AND not in trash
            if row["is_shared"] != 1 or row["is_trashed"] == 1:
                row = None
            else:
                c.execute(
                    "SELECT 1 FROM shared_album_items WHERE media_asset_id = ? AND is_removed = 0;",
                    (asset_id,),
                )
                if not c.fetchone():
                    row = None

    if not row or not row["thumb_rel_path"]:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error_code": "THUMB_NOT_FOUND", "message": "Thumbnail not found for media asset.", "recoverable": False},
        )

    thumb_file = settings.SSD_ROOT / row["thumb_rel_path"]
    if not thumb_file.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error_code": "THUMB_FILE_MISSING", "message": "Thumbnail file missing on SSD cache.", "recoverable": True},
        )

    etag = f'"{row["sha256_hash"][:16]}"'
    if if_none_match == etag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED)

    return FileResponse(
        path=thumb_file,
        media_type="image/webp",
        headers={"ETag": etag, "Cache-Control": "public, max-age=31536000, immutable"},
    )


@router.get("/original/{asset_id}")
async def get_original(
    asset_id: str,
    request: Request,
    current_user: CurrentUser,
) -> Response:
    """
    Streams full-resolution photo or 4K video from SSD.
    Supports HTTP 206 Partial Content byte-range requests for instant video scrubbing.
    Allows cross-user access for assets shared in the shared album, and owner access to trashed assets.
    """
    settings = get_settings()

    with get_db_connection() as conn:
        c = conn.cursor()
        c.execute(
            "SELECT disk_rel_path, mime_type, original_filename, user_id, is_shared, is_trashed FROM media_assets WHERE id = ?;",
            (asset_id,),
        )
        row = c.fetchone()

        if row and row["user_id"] != current_user.sub:
            if row["is_shared"] != 1 or row["is_trashed"] == 1:
                row = None
            else:
                c.execute(
                    "SELECT 1 FROM shared_album_items WHERE media_asset_id = ? AND is_removed = 0;",
                    (asset_id,),
                )
                if not c.fetchone():
                    row = None

    if not row or not row["disk_rel_path"]:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error_code": "MEDIA_NOT_FOUND", "message": "Media asset not found on SSD archive.", "recoverable": False},
        )

    file_path = settings.SSD_ROOT / row["disk_rel_path"]
    if row["is_trashed"]:
        # If asset is currently in .trash folder, resolve from trash directory
        trash_file = settings.TRASH_DIR / f"{asset_id}_{Path(row['disk_rel_path']).name}"
        if trash_file.exists():
            file_path = trash_file

    if not file_path.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error_code": "FILE_NOT_FOUND", "message": "Original media file is missing from SSD storage.", "recoverable": False},
        )

    file_size = file_path.stat().st_size
    mime_type = row["mime_type"] or "application/octet-stream"
    range_header = request.headers.get("Range")

    if not range_header:
        # Full content stream
        return FileResponse(
            path=file_path,
            media_type=mime_type,
            filename=row["original_filename"],
        )

    # HTTP 206 Byte-Range streaming for video scrubbing
    try:
        byte_range = range_header.strip().lower().replace("bytes=", "")
        start_str, end_str = byte_range.split("-")
        start = int(start_str) if start_str else 0
        end = int(end_str) if end_str else file_size - 1
    except (ValueError, IndexError):
        return Response(status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE)

    if start >= file_size or end >= file_size or start > end:
        return Response(status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE)

    chunk_length = end - start + 1

    async def iter_bytes_async():
        async with aiofiles.open(file_path, "rb") as f:
            await f.seek(start)
            remaining = chunk_length
            while remaining > 0:
                read_size = min(65536, remaining)
                data = await f.read(read_size)
                if not data:
                    break
                remaining -= len(data)
                yield data

    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Accept-Ranges": "bytes",
        "Content-Length": str(chunk_length),
        "Content-Type": mime_type,
    }
    return StreamingResponse(iter_bytes_async(), status_code=status.HTTP_206_PARTIAL_CONTENT, headers=headers)


@router.patch("/device-status", response_model=DeviceStatusUpdateResponse)
async def update_device_status(
    req: DeviceStatusUpdateRequest,
    current_user: CurrentUser,
) -> DeviceStatusUpdateResponse:
    """
    ONE-WAY ARCHIVE PROTECTION:
    Called when a phone deletes local assets via 'Free Up Space'.
    Transitions is_deleted_on_device = 1 while SSD copy remains 100% PERMANENTLY PROTECTED.
    """
    if not req.server_asset_ids:
        return DeviceStatusUpdateResponse(updated_count=0, ssd_copy_protected=True)

    user_id = current_user.sub
    deleted_flag = 1 if req.is_deleted_on_device else 0

    with get_db_connection() as conn:
        cursor = conn.cursor()
        placeholders = ",".join("?" for _ in req.server_asset_ids)
        query = f"""
            UPDATE media_assets
            SET is_deleted_on_device = ?
            WHERE user_id = ? AND id IN ({placeholders});
        """
        cursor.execute(query, [deleted_flag, user_id, *req.server_asset_ids])
        updated_count = cursor.rowcount
        conn.commit()

    logger.info(
        "Updated is_deleted_on_device = %d for %d assets belonging to user %s (SSD copy permanently protected).",
        deleted_flag,
        updated_count,
        user_id,
    )
    return DeviceStatusUpdateResponse(
        updated_count=updated_count,
        ssd_copy_protected=True,
    )


@router.post("/{asset_id}/trash")
async def trash_media(
    asset_id: str,
    current_user: CurrentUser,
    confirm_permanent_intent: bool = Query(default=False),
) -> dict[str, str]:
    """
    Moves SSD media file to .trash folder only when user explicitly confirms intent.
    Retained for 30 days before permanent deletion.
    """
    if not confirm_permanent_intent:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "error_code": "INTENT_CONFIRMATION_REQUIRED",
                "message": "Trashing a protected SSD file requires confirm_permanent_intent: true.",
                "recoverable": False,
            },
        )

    settings = get_settings()
    user_id = current_user.sub
    now = datetime.now(UTC)
    now_iso = now.isoformat()
    recoverable_until = (now + timedelta(days=30)).isoformat()

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT disk_rel_path, is_trashed FROM media_assets WHERE id = ? AND user_id = ?;", (asset_id, user_id))
        row = cursor.fetchone()

        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error_code": "ASSET_NOT_FOUND", "message": "Asset not found.", "recoverable": False},
            )

        if row["is_trashed"]:
            return {"status": "ALREADY_IN_TRASH", "recoverable_until": recoverable_until}

        disk_rel = row["disk_rel_path"]
        src_file = settings.SSD_ROOT / disk_rel

        # Move to SSD .trash folder
        trash_dir = settings.TRASH_DIR
        trash_dir.mkdir(parents=True, exist_ok=True)
        trash_dest = trash_dir / f"{asset_id}_{Path(disk_rel).name}"

        if src_file.exists():
            shutil.move(str(src_file), str(trash_dest))

        # Soft delete in database
        cursor.execute(
            """
            UPDATE media_assets
            SET is_trashed = 1, trashed_at = ?, trash_expires_at = ?
            WHERE id = ?;
            """,
            (now_iso, recoverable_until, asset_id),
        )
        conn.commit()

    logger.info("Asset %s moved to SSD .trash folder by user %s.", asset_id, user_id)
    return {
        "status": "MOVED_TO_SSD_TRASH",
        "recoverable_until": recoverable_until,
    }


@router.post("/{asset_id}/restore", response_model=RestoreMediaResponse)
async def restore_media(
    asset_id: str,
    current_user: CurrentUser,
) -> RestoreMediaResponse:
    """
    Restores an asset from the SSD .trash folder back to its active storage location.
    Clears is_trashed and trash_expires_at, and restores server_protection_lock = 1.
    """
    settings = get_settings()
    user_id = current_user.sub

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT disk_rel_path, is_trashed, user_id FROM media_assets WHERE id = ?;",
            (asset_id,),
        )
        row = cursor.fetchone()

        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error_code": "ASSET_NOT_FOUND", "message": "Asset not found.", "recoverable": False},
            )

        if row["is_trashed"] == 0:
            return RestoreMediaResponse(status="NOT_TRASHED", asset_id=asset_id)

        disk_rel = row["disk_rel_path"]
        trash_file = settings.TRASH_DIR / f"{asset_id}_{Path(disk_rel).name}"
        active_dest = settings.SSD_ROOT / disk_rel

        if trash_file.exists():
            active_dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(trash_file), str(active_dest))

        cursor.execute(
            """
            UPDATE media_assets
            SET is_trashed = 0, trashed_at = NULL, trash_expires_at = NULL, server_protection_lock = 1
            WHERE id = ?;
            """,
            (asset_id,),
        )
        conn.commit()

    logger.info("Asset %s restored from .trash folder by user %s.", asset_id, user_id)
    return RestoreMediaResponse(status="RESTORED", asset_id=asset_id)


@router.get("/trash", response_model=TrashedMediaResponse)
async def get_trashed_media(
    current_user: CurrentUser,
) -> TrashedMediaResponse:
    """Returns all media assets in the SSD .trash folder for the current user."""
    user_id = current_user.sub
    now = datetime.now(UTC)

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT id, media_type, captured_at, duration_seconds, thumbhash, trashed_at, trash_expires_at
            FROM media_assets
            WHERE user_id = ? AND is_trashed = 1
            ORDER BY trashed_at DESC;
            """,
            (user_id,),
        )
        rows = cursor.fetchall()

    items = []
    for r in rows:
        trashed_at = r["trashed_at"] or now.isoformat()
        expires_at = r["trash_expires_at"] or (now + timedelta(days=30)).isoformat()
        try:
            exp_dt = datetime.fromisoformat(expires_at)
            days_left = max(0, (exp_dt - now).days)
        except (ValueError, TypeError):
            days_left = 30

        items.append(
            TrashedMediaItem(
                id=r["id"],
                media_type=MediaType(r["media_type"]),
                captured_at=r["captured_at"],
                duration_seconds=r["duration_seconds"] or 0.0,
                thumbhash=r["thumbhash"],
                trashed_at=trashed_at,
                trash_expires_at=expires_at,
                days_remaining=days_left,
            )
        )

    return TrashedMediaResponse(items=items)


@router.delete("/{asset_id}/permanent")
async def permanently_delete_media(
    asset_id: str,
    current_user: CurrentUser,
    confirm_permanent_intent: bool = Query(default=False),
) -> dict:
    """
    Permanently and irreversibly purges a trashed asset from physical disk and database.
    Requires explicit confirmation intent.
    """
    if not confirm_permanent_intent:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "error_code": "PERMANENT_INTENT_REQUIRED",
                "message": "Permanent deletion requires confirm_permanent_intent=true.",
                "recoverable": False,
            },
        )

    settings = get_settings()
    user_id = current_user.sub

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT disk_rel_path, is_trashed, user_id FROM media_assets WHERE id = ?;",
            (asset_id,),
        )
        row = cursor.fetchone()

        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error_code": "ASSET_NOT_FOUND", "message": "Asset not found.", "recoverable": False},
            )

        disk_rel = row["disk_rel_path"]
        trash_file = settings.TRASH_DIR / f"{asset_id}_{Path(disk_rel).name}"
        active_file = settings.SSD_ROOT / disk_rel

        # Physically remove files
        if trash_file.exists():
            trash_file.unlink(missing_ok=True)
        if active_file.exists():
            active_file.unlink(missing_ok=True)

        # Delete database references
        cursor.execute("DELETE FROM shared_album_items WHERE media_asset_id = ?;", (asset_id,))
        cursor.execute("DELETE FROM media_assets WHERE id = ?;", (asset_id,))
        conn.commit()

    logger.warning("Asset %s permanently purged from disk and database by user %s.", asset_id, user_id)
    return {"status": "PERMANENTLY_DELETED", "asset_id": asset_id}
