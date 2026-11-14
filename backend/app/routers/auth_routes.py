"""Authentication Routes for Memoir."""

import logging
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status

from app.auth import create_access_token, verify_password
from app.config import get_settings
from app.database import get_db_connection
from app.schemas import LoginRequest, LoginResponse

logger = logging.getLogger("memoir.auth_routes")
router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.post("/login", response_model=LoginResponse)
async def login(req: LoginRequest) -> LoginResponse:
    """Authenticates family member and registers/updates device."""
    settings = get_settings()
    now_iso = datetime.now(UTC).isoformat()

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT id, username, display_name, password_hash FROM users WHERE username = ?;", (req.username,))
        user = cursor.fetchone()

        if not user or not verify_password(user["password_hash"], req.password):
            logger.warning("Failed login attempt for username: %s", req.username)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={
                    "error_code": "INVALID_CREDENTIALS",
                    "message": "Invalid username or password.",
                    "recoverable": True,
                },
            )

        user_id = user["id"]
        display_name = user["display_name"]

        # Register or update device
        cursor.execute("SELECT id, ledger_backup_updated_at FROM devices WHERE id = ?;", (req.device_id,))
        device = cursor.fetchone()

        if device:
            cursor.execute(
                """
                UPDATE devices
                SET user_id = ?, device_name = ?, os_type = ?, app_version = ?, last_sync_at = ?
                WHERE id = ?;
                """,
                (user_id, req.device_name, req.os_type.value, req.app_version, now_iso, req.device_id),
            )
        else:
            cursor.execute(
                """
                INSERT INTO devices (id, user_id, device_name, os_type, app_version, last_sync_at)
                VALUES (?, ?, ?, ?, ?, ?);
                """,
                (req.device_id, user_id, req.device_name, req.os_type.value, req.app_version, now_iso),
            )
        conn.commit()

        # Check ledger backup availability on SSD
        backup_file = settings.DATABASE_DIR / "ledger_backups" / f"device_{req.device_id}.json"
        has_ledger_backup = backup_file.exists() or (device and device["ledger_backup_updated_at"] is not None)

        access_token = create_access_token(
            user_id=user_id,
            username=user["username"],
            device_id=req.device_id,
        )

        logger.info("User '%s' logged in successfully from device '%s'.", req.username, req.device_name)
        return LoginResponse(
            access_token=access_token,
            token_type="bearer",
            user_id=user_id,
            display_name=display_name,
            device_id=req.device_id,
            has_ledger_backup=bool(has_ledger_backup),
        )
