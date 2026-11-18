"""Fast Delta Check Handshake & SQLite Client Ledger Backup Router."""

import json
import logging
from datetime import UTC, datetime
from typing import Annotated

import aiofiles
from fastapi import APIRouter, Depends, HTTPException, status

from app.auth import get_current_user
from app.config import get_settings
from app.database import get_db_connection
from app.schemas import (
    DeltaCheckRequest,
    DeltaCheckResponse,
    ExistingAssetInfo,
    LedgerBackupPayload,
    TokenPayload,
)

logger = logging.getLogger("memoir.sync_routes")
router = APIRouter(prefix="/api/v1/sync", tags=["sync"])

CurrentUser = Annotated[TokenPayload, Depends(get_current_user)]


@router.post("/delta-check", response_model=DeltaCheckResponse)
async def delta_check(
    req: DeltaCheckRequest,
    current_user: CurrentUser,
) -> DeltaCheckResponse:
    """
    Sub-millisecond deduplication handshake: matches candidate SHA-256 hashes
    against the media_assets table via idx_media_user_sha256.
    """
    if not req.candidates:
        return DeltaCheckResponse(already_on_ssd=[], need_upload=[])

    user_id = current_user.sub
    already_on_ssd: list[ExistingAssetInfo] = []
    need_upload: list[str] = []

    # Map sha256 to candidate list in case duplicates exist across albums
    hash_to_candidates: dict[str, list[str]] = {}
    for c in req.candidates:
        h = c.sha256_hash.lower()
        hash_to_candidates.setdefault(h, []).append(c.device_asset_id)

    hashes = list(hash_to_candidates.keys())

    with get_db_connection() as conn:
        cursor = conn.cursor()
        # Query matching hashes in chunks of 500 for SQLite parameter bounds
        matched_hashes: dict[str, tuple[str, str]] = {}  # hash -> (server_asset_id, thumbhash)
        chunk_size = 500

        for i in range(0, len(hashes), chunk_size):
            slice_hashes = hashes[i : i + chunk_size]
            placeholders = ",".join("?" for _ in slice_hashes)
            query = f"""
                SELECT id, sha256_hash, thumbhash
                FROM media_assets
                WHERE user_id = ? AND is_trashed = 0 AND sha256_hash IN ({placeholders});
            """
            cursor.execute(query, [user_id, *slice_hashes])
            for row in cursor.fetchall():
                matched_hashes[row["sha256_hash"].lower()] = (row["id"], row["thumbhash"])

    # Categorize candidates
    for h, asset_ids in hash_to_candidates.items():
        if h in matched_hashes:
            server_id, thumbhash = matched_hashes[h]
            for asset_id in asset_ids:
                already_on_ssd.append(
                    ExistingAssetInfo(
                        device_asset_id=asset_id,
                        server_asset_id=server_id,
                        sha256_hash=h,
                        thumbhash=thumbhash,
                    )
                )
        else:
            need_upload.extend(asset_ids)

    logger.info(
        "Delta check for user %s: %d already on SSD, %d queued for upload.",
        user_id,
        len(already_on_ssd),
        len(need_upload),
    )
    return DeltaCheckResponse(
        already_on_ssd=already_on_ssd,
        need_upload=need_upload,
    )


@router.put("/ledger-backup")
async def save_ledger_backup(
    payload: LedgerBackupPayload,
    current_user: CurrentUser,
) -> dict[str, str]:
    """Saves serialized phone ledger JSON to SSD database/ledger_backups/device_{id}.json."""
    settings = get_settings()
    backups_dir = settings.DATABASE_DIR / "ledger_backups"
    backups_dir.mkdir(parents=True, exist_ok=True)

    backup_file = backups_dir / f"device_{payload.device_id}.json"
    content = payload.model_dump_json(indent=2)

    async with aiofiles.open(backup_file, "w", encoding="utf-8") as f:
        await f.write(content)

    now_iso = datetime.now(UTC).isoformat()
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            UPDATE devices
            SET ledger_backup_updated_at = ?
            WHERE id = ? AND user_id = ?;
            """,
            (now_iso, payload.device_id, current_user.sub),
        )
        conn.commit()

    logger.info("Saved ledger backup for device %s (%s).", payload.device_id, current_user.sub)
    return {"status": "SAVED", "updated_at": now_iso}


@router.get("/ledger-backup", response_model=LedgerBackupPayload)
async def get_ledger_backup(
    current_user: CurrentUser,
) -> LedgerBackupPayload:
    """Restores phone inclusion/exclusion ledger from SSD for new/reinstalled devices."""
    settings = get_settings()
    device_id = current_user.device_id
    backup_file = settings.DATABASE_DIR / "ledger_backups" / f"device_{device_id}.json"

    if not backup_file.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error_code": "BACKUP_NOT_FOUND",
                "message": f"No ledger backup found on SSD for device {device_id}.",
                "recoverable": False,
            },
        )

    try:
        async with aiofiles.open(backup_file, "r", encoding="utf-8-sig") as f:
            content = await f.read()
        data = json.loads(content)
        return LedgerBackupPayload(**data)
    except (OSError, json.JSONDecodeError) as exc:
        logger.error("Failed to read ledger backup %s: %s", backup_file, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={
                "error_code": "BACKUP_READ_ERROR",
                "message": "Failed to parse ledger backup file from SSD.",
                "recoverable": True,
            },
        ) from exc
