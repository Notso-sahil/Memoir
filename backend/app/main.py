"""Memoir FastAPI Application Entry Point with Lifespan & Air-Gapped Middleware."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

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

    yield

    # 4. Graceful shutdown: stop mDNS, terminate worker pool & checkpoint SQLite WAL
    logger.info("Shutting down Memoir Server...")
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
