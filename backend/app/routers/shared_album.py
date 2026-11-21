"""Shared Album Endpoints for Multi-User Family Collaboration."""

import logging
import shutil
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.auth import get_current_user
from app.config import get_settings
from app.database import get_db_connection
from app.schemas import (
    MediaType,
    ShareAssetResponse,
    SharedAlbumItem,
    SharedAlbumResponse,
    TokenPayload,
    TrashSharedItemResponse,
)

logger = logging.getLogger("memoir.shared_album")
router = APIRouter(prefix="/api/v1", tags=["shared-album"])

CurrentUser = Annotated[TokenPayload, Depends(get_current_user)]


@router.get("/shared-album", response_model=SharedAlbumResponse)
async def get_shared_album(
    current_user: CurrentUser,
    cursor: str | None = Query(default=None, description="Pagination timestamp cursor"),
    limit: int = Query(default=50, ge=1, le=200),
) -> SharedAlbumResponse:
    """
    Returns all non-removed shared memories contributed by all family members,
    ordered by shared_at DESC.
    """
    with get_db_connection() as conn:
        cursor_db = conn.cursor()
        if cursor:
            cursor_db.execute(
                """
                SELECT
                    s.id as shared_item_id,
                    m.id as asset_id,
                    m.media_type,
                    m.thumbhash,
                    m.captured_at,
                    m.duration_seconds,
                    m.location_city,
                    u.id as shared_by_user_id,
                    u.display_name as shared_by_display_name,
                    u.folder_name as shared_by_folder_name,
                    u.username as shared_by_username,
                    s.shared_at,
                    s.is_removed
                FROM shared_album_items s
                JOIN media_assets m ON s.media_asset_id = m.id
                JOIN users u ON s.shared_by_user_id = u.id
                WHERE s.is_removed = 0 AND m.is_trashed = 0 AND s.shared_at < ?
                ORDER BY s.shared_at DESC
                LIMIT ?;
                """,
                (cursor, limit + 1),
            )
        else:
            cursor_db.execute(
                """
                SELECT
                    s.id as shared_item_id,
                    m.id as asset_id,
                    m.media_type,
                    m.thumbhash,
                    m.captured_at,
                    m.duration_seconds,
                    m.location_city,
                    u.id as shared_by_user_id,
                    u.display_name as shared_by_display_name,
                    u.folder_name as shared_by_folder_name,
                    u.username as shared_by_username,
                    s.shared_at,
                    s.is_removed
                FROM shared_album_items s
                JOIN media_assets m ON s.media_asset_id = m.id
                JOIN users u ON s.shared_by_user_id = u.id
                WHERE s.is_removed = 0 AND m.is_trashed = 0
                ORDER BY s.shared_at DESC
                LIMIT ?;
                """,
                (limit + 1,),
            )
        rows = cursor_db.fetchall()

    items = []
    has_more = len(rows) > limit
    returned_rows = rows[:limit] if has_more else rows

    for r in returned_rows:
        folder = r["shared_by_folder_name"] or r["shared_by_username"].lower()
        items.append(
            SharedAlbumItem(
                shared_item_id=r["shared_item_id"],
                asset_id=r["asset_id"],
                media_type=MediaType(r["media_type"]),
                thumbhash=r["thumbhash"],
                captured_at=r["captured_at"],
                duration_seconds=float(r["duration_seconds"] or 0.0),
                location_city=r["location_city"],
                shared_by_user_id=r["shared_by_user_id"],
                shared_by_display_name=r["shared_by_display_name"],
                shared_by_folder_name=folder,
                shared_at=r["shared_at"],
                is_removed=int(r["is_removed"]),
            )
        )

    next_cursor = returned_rows[-1]["shared_at"] if has_more and returned_rows else None
    return SharedAlbumResponse(items=items, next_cursor=next_cursor)


@router.post("/media/{asset_id}/share", response_model=ShareAssetResponse)
async def share_asset(
    asset_id: str,
    current_user: CurrentUser,
) -> ShareAssetResponse:
    """
    Adds a photo or video to the shared family album.
    CRITICAL INVARIANT: The file stays in the owner's private folder.
    Sharing creates a relational reference visible to all users.
    Only the asset owner can share it.
    """
    now_iso = datetime.now(UTC).isoformat()

    with get_db_connection() as conn:
        cursor = conn.cursor()

        # 1. Verify ownership
        cursor.execute("SELECT id, user_id FROM media_assets WHERE id = ?;", (asset_id,))
        asset = cursor.fetchone()
        if not asset:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error_code": "ASSET_NOT_FOUND", "message": "Media asset not found.", "recoverable": False},
            )

        if asset["user_id"] != current_user.sub:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "error_code": "NOT_OWNER",
                    "message": "Only the asset owner can share it to the shared album.",
                    "recoverable": False,
                },
            )

        # 2. Check if already in shared_album_items
        cursor.execute(
            """
            SELECT id, is_removed FROM shared_album_items
            WHERE media_asset_id = ? AND shared_by_user_id = ?;
            """,
            (asset_id, current_user.sub),
        )
        existing = cursor.fetchone()

        if existing:
            shared_item_id = existing["id"]
            if existing["is_removed"] == 1:
                # Re-activate previously unshared item
                cursor.execute(
                    """
                    UPDATE shared_album_items
                    SET is_removed = 0, removed_at = NULL, removed_by_user_id = NULL, shared_at = ?
                    WHERE id = ?;
                    """,
                    (now_iso, shared_item_id),
                )
                cursor.execute(
                    "UPDATE media_assets SET is_shared = 1, shared_at = ? WHERE id = ?;",
                    (now_iso, asset_id),
                )
                conn.commit()
            return ShareAssetResponse(shared_item_id=shared_item_id, asset_id=asset_id, shared_at=now_iso)

        # 3. Insert new shared reference
        shared_item_id = f"sh_{uuid.uuid4()}"
        cursor.execute(
            """
            INSERT INTO shared_album_items (id, media_asset_id, shared_by_user_id, shared_at, is_removed)
            VALUES (?, ?, ?, ?, 0);
            """,
            (shared_item_id, asset_id, current_user.sub, now_iso),
        )
        cursor.execute(
            "UPDATE media_assets SET is_shared = 1, shared_at = ? WHERE id = ?;",
            (now_iso, asset_id),
        )
        conn.commit()

    logger.info("Asset %s shared by user %s (item %s).", asset_id, current_user.sub, shared_item_id)
    return ShareAssetResponse(shared_item_id=shared_item_id, asset_id=asset_id, shared_at=now_iso)


@router.delete("/shared-album/{shared_item_id}")
async def unshare_item(
    shared_item_id: str,
    current_user: CurrentUser,
) -> dict[str, bool | str]:
    """
    Removes an item from the shared album view.
    CRITICAL INVARIANT: NEVER deletes the file from the SSD or private folder.
    Sets is_removed = 1 in shared_album_items.
    Only the original contributor may remove their item.
    """
    now_iso = datetime.now(UTC).isoformat()

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, media_asset_id, shared_by_user_id, is_removed FROM shared_album_items WHERE id = ?;",
            (shared_item_id,),
        )
        row = cursor.fetchone()

        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error_code": "SHARED_ITEM_NOT_FOUND", "message": "Shared item not found.", "recoverable": False},
            )

        if row["shared_by_user_id"] != current_user.sub:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "error_code": "UNAUTHORIZED_UNSHARE",
                    "message": "Only the family member who shared this memory can remove it.",
                    "recoverable": False,
                },
            )

        # Mark as removed from shared album
        cursor.execute(
            """
            UPDATE shared_album_items
            SET is_removed = 1, removed_at = ?, removed_by_user_id = ?
            WHERE id = ?;
            """,
            (now_iso, current_user.sub, shared_item_id),
        )

        # Check if any other active share remains for this asset
        asset_id = row["media_asset_id"]
        cursor.execute(
            "SELECT COUNT(*) FROM shared_album_items WHERE media_asset_id = ? AND is_removed = 0;",
            (asset_id,),
        )
        active_count = cursor.fetchone()[0]

        if active_count == 0:
            cursor.execute("UPDATE media_assets SET is_shared = 0 WHERE id = ?;", (asset_id,))

        conn.commit()

    logger.info("Shared item %s unshared by user %s (asset %s preserved in private folder).", shared_item_id, current_user.sub, asset_id)
    return {"removed": True, "shared_item_id": shared_item_id}


@router.delete("/shared-album/{shared_item_id}/trash", response_model=TrashSharedItemResponse)
async def trash_shared_album_item(
    shared_item_id: str,
    current_user: CurrentUser,
) -> TrashSharedItemResponse:
    """
    Moves a shared memory to the SSD .trash folder.
    Retained for 30 days before permanent auto-purge.
    Any authenticated family member with access to the shared album can initiate this.
    """
    settings = get_settings()
    now = datetime.now(UTC)
    now_iso = now.isoformat()
    recoverable_until = (now + timedelta(days=30)).isoformat()

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT s.id, s.media_asset_id, s.is_removed, m.disk_rel_path, m.is_trashed
            FROM shared_album_items s
            JOIN media_assets m ON s.media_asset_id = m.id
            WHERE s.id = ?;
            """,
            (shared_item_id,),
        )
        row = cursor.fetchone()

        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"error_code": "SHARED_ITEM_NOT_FOUND", "message": "Shared item not found.", "recoverable": False},
            )

        asset_id = row["media_asset_id"]
        disk_rel = row["disk_rel_path"]

        # If already trashed:
        if row["is_trashed"] == 1:
            return TrashSharedItemResponse(
                status="ALREADY_IN_TRASH",
                shared_item_id=shared_item_id,
                asset_id=asset_id,
                recoverable_until=recoverable_until,
            )

        src_file = settings.SSD_ROOT / disk_rel
        trash_dir = settings.TRASH_DIR
        trash_dir.mkdir(parents=True, exist_ok=True)
        trash_dest = trash_dir / f"{asset_id}_{Path(disk_rel).name}"

        if src_file.exists():
            shutil.move(str(src_file), str(trash_dest))

        # Update media_assets: set is_trashed = 1, trashed_at, trash_expires_at, server_protection_lock = 0
        cursor.execute(
            """
            UPDATE media_assets
            SET is_trashed = 1, trashed_at = ?, trash_expires_at = ?, server_protection_lock = 0
            WHERE id = ?;
            """,
            (now_iso, recoverable_until, asset_id),
        )

        # Mark shared item as removed
        cursor.execute(
            """
            UPDATE shared_album_items
            SET is_removed = 1, removed_at = ?, removed_by_user_id = ?
            WHERE id = ?;
            """,
            (now_iso, current_user.sub, shared_item_id),
        )
        conn.commit()

    logger.info(
        "Shared item %s (asset %s) moved to SSD .trash folder by user %s (recoverable until %s).",
        shared_item_id,
        asset_id,
        current_user.sub,
        recoverable_until,
    )
    return TrashSharedItemResponse(
        status="MOVED_TO_SSD_TRASH",
        shared_item_id=shared_item_id,
        asset_id=asset_id,
        recoverable_until=recoverable_until,
    )
