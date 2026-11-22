"""System Health, LAN Discovery, APK Updates & Shutdown Router."""

import asyncio
import json
import logging
import os
import shutil

import aiofiles
from fastapi import APIRouter, HTTPException, status
from fastapi.responses import FileResponse

from app.config import get_settings
from app.database import checkpoint_wal
from app.mdns_service import get_local_ipv4_addresses
from app.schemas import SystemPingResponse, SystemVersionResponse

logger = logging.getLogger("memoir.system_routes")
router = APIRouter(prefix="/api/v1/system", tags=["system"])


@router.get("/ping", response_model=SystemPingResponse)
async def ping() -> SystemPingResponse:
    """LAN discovery health-check reporting SSD capacity and active network endpoint."""
    settings = get_settings()

    try:
        usage = shutil.disk_usage(settings.SSD_ROOT)
        free_bytes = usage.free
        total_bytes = usage.total
    except OSError as exc:
        logger.warning("Could not query SSD disk usage: %s", exc)
        free_bytes = 0
        total_bytes = 0

    ips = get_local_ipv4_addresses()
    primary_ip = ips[0] if ips else "127.0.0.1"
    expo_lan_url = f"exp://{primary_ip}:{settings.EXPO_PORT}"

    return SystemPingResponse(
        status="ONLINE",
        server_uuid=settings.SERVER_UUID,
        server_name=settings.SERVER_NAME,
        ssd_drive_root=str(settings.SSD_ROOT),
        ssd_free_bytes=free_bytes,
        ssd_total_bytes=total_bytes,
        api_port=settings.API_PORT,
        expo_lan_url=expo_lan_url,
    )


@router.get("/version", response_model=SystemVersionResponse)
async def get_version() -> SystemVersionResponse:
    """Returns latest Android APK version, manifest, and dynamic upload config."""
    settings = get_settings()
    manifest_file = settings.RELEASES_DIR / "version.json"

    if manifest_file.exists():
        try:
            async with aiofiles.open(manifest_file, "r", encoding="utf-8-sig") as f:
                content = await f.read()
            data = json.loads(content)
            return SystemVersionResponse(**data)
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("Error reading version.json from SSD: %s", exc)

    # Default baseline if manifest absent
    apk_file = settings.RELEASES_DIR / "memoir-latest.apk"
    return SystemVersionResponse(
        latest_apk_version="2.1.0",
        min_required_version="2.1.0",
        force_update=False,
        apk_available=apk_file.exists(),
        apk_sha256="",
        apk_size_bytes=apk_file.stat().st_size if apk_file.exists() else 0,
        changelog="Memoir v2.1.0: Production Ready Family Vault",
    )


@router.get("/apk/download")
async def download_apk() -> FileResponse:
    """Streams compiled Android release APK for in-app 1-Tap LAN auto-updates."""
    settings = get_settings()
    apk_file = settings.RELEASES_DIR / "memoir-latest.apk"

    if not apk_file.exists():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error_code": "APK_NOT_FOUND",
                "message": "No compiled APK update is currently hosted on the SSD.",
                "recoverable": False,
            },
        )

    return FileResponse(
        path=apk_file,
        media_type="application/vnd.android.package-archive",
        filename="memoir-latest.apk",
    )


@router.post("/shutdown")
async def shutdown_system() -> dict[str, str]:
    """Gracefully flushes SQLite WAL buffers to the SSD before drive unmount."""
    checkpoint_status = checkpoint_wal()
    logger.info("Shutdown requested. SQLite WAL status: %s", checkpoint_status)
    try:
        asyncio.get_running_loop().call_later(1.0, lambda: os._exit(0))
    except RuntimeError as e:
        logger.warning("Could not schedule exit: %s", e)
    return {
        "status": "SHUTDOWN_INITIATED",
        "wal_checkpoint": checkpoint_status,
    }
