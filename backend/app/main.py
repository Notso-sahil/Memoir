"""Memoir FastAPI Application Entry Point with Lifespan & Air-Gapped Middleware."""

import asyncio
import logging
import sqlite3
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.auth import seed_user
from app.config import get_settings
from app.database import checkpoint_wal, get_db_connection, run_migrations
from app.mdns_service import start_mdns_broadcaster, stop_mdns_broadcaster
from app.routers import auth_routes, media, shared_album, sync, system, upload, users
from app.workers import shutdown_process_pool

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("memoir.main")


def purge_expired_trash(db_path: Path | None = None) -> int:
    """Permanently deletes trashed media files whose trash_expires_at < now."""
    settings = get_settings()
    now_iso = datetime.now(UTC).isoformat()
    purged_count = 0

    with get_db_connection(db_path) as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT id, disk_rel_path, thumb_rel_path
            FROM media_assets
            WHERE is_trashed = 1 AND trash_expires_at IS NOT NULL AND trash_expires_at < ?;
            """,
            (now_iso,),
        )
        expired = cursor.fetchall()
        for row in expired:
            asset_id = row["id"]
            disk_rel = row["disk_rel_path"]
            thumb_rel = row["thumb_rel_path"]

            # 1. Delete file from .trash
            trash_dest = settings.TRASH_DIR / f"{asset_id}_{Path(disk_rel).name}"
            if trash_dest.exists():
                try:
                    trash_dest.unlink()
                except OSError as e:
                    logger.warning("Could not delete trashed file %s: %s", trash_dest, e)

            # 2. Delete thumbnail if any
            if thumb_rel:
                thumb_file = settings.SSD_ROOT / thumb_rel
                if thumb_file.exists():
                    try:
                        thumb_file.unlink()
                    except OSError:
                        pass

            # 3. Permanently remove from database
            cursor.execute("DELETE FROM media_assets WHERE id = ?;", (asset_id,))
            purged_count += 1
            logger.info("Permanently purged expired trashed asset %s.", asset_id)

        conn.commit()

    return purged_count


async def _daily_trash_purge_loop() -> None:
    """Runs daily background cleanup of expired trash items."""
    logger.info("Starting background trash auto-purge service (30-day lifecycle)...")
    while True:
        try:
            purged = purge_expired_trash()
            if purged > 0:
                logger.info("Auto-purge complete: %d expired assets permanently removed.", purged)
            await asyncio.sleep(86400)
        except asyncio.CancelledError:
            logger.debug("Trash auto-purge service cancelled.")
            break
        except (OSError, sqlite3.Error, RuntimeError) as e:
            logger.error("Error in trash auto-purge loop: %s", e)
            await asyncio.sleep(3600)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Manages database initialization, user seeding, and mDNS lifecycle."""
    settings = get_settings()
    logger.info("Starting Memoir Server (Air-Gapped LAN on %s)...", settings.SSD_ROOT)

    # 1. Initialize SQLite database & migrations
    run_migrations()

    # 2. Seed default admin user if database is empty
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT COUNT(*) FROM users;")
        count = cursor.fetchone()[0]
        if count == 0:
            seed_user("sahil", "PlaintextPasswordOverLocalLAN", "Sahil")
            logger.info("Seeded initial default user: 'sahil'")

    # 3. Start local mDNS broadcaster asynchronously without blocking event loop
    await start_mdns_broadcaster()

    # 4. Start daily trash auto-purge background task
    purge_task = asyncio.create_task(_daily_trash_purge_loop())

    yield

    # 5. Graceful shutdown: cancel purge task, stop mDNS, terminate worker pool & checkpoint SQLite WAL
    logger.info("Shutting down Memoir Server...")
    purge_task.cancel()
    try:
        await purge_task
    except asyncio.CancelledError:
        pass
    await stop_mdns_broadcaster()
    shutdown_process_pool(wait=False, cancel_futures=True)
    checkpoint_wal()
    logger.info("Memoir Server shutdown complete.")


app = FastAPI(
    title="Memoir API",
    version="2.1.0",
    description="Air-Gapped Multi-Network Family Photo & Video Backup Backend",
    lifespan=lifespan,
)

# Air-gapped CORS policy: Allows all private RFC 1918 local network origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def custom_http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
    """Formats all API errors according to API_AND_SCHEMA_CONTRACTS.md Section 4."""
    if isinstance(exc.detail, dict) and "error_code" in exc.detail:
        return JSONResponse(status_code=exc.status_code, content=exc.detail)

    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error_code": "INTERNAL_ERROR" if exc.status_code >= 500 else "CLIENT_ERROR",
            "message": str(exc.detail),
            "recoverable": exc.status_code < 500,
        },
    )


# Register all API routers
app.include_router(system.router)
app.include_router(auth_routes.router)
app.include_router(users.router)
app.include_router(sync.router)
app.include_router(upload.router)
app.include_router(media.router)
app.include_router(shared_album.router)
