"""Authentication Routes for Memoir."""

import logging
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status

from app.auth import create_access_token, seed_user, verify_password
from app.config import get_settings
from app.database import get_db_connection
from app.schemas import LoginRequest, LoginResponse, RegisterRequest

logger = logging.getLogger("memoir.auth_routes")
router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.post("/register", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
async def register(req: RegisterRequest) -> LoginResponse:
    """Registers a new family member account and initializes their private SSD storage."""
    settings = get_settings()
    now_iso = datetime.now(UTC).isoformat()
    clean_username = req.username.strip().lower()

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM users WHERE username = ?;", (clean_username,))
        if cursor.fetchone():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "error_code": "USERNAME_TAKEN",
                    "message": f"Username '{clean_username}' is already in use. Please choose another.",
                    "recoverable": True,
                },
            )

        # Seed new user
        user_id = seed_user(
            username=clean_username,
            password=req.password,
            display_name=req.display_name.strip(),
        )

        # Ensure user's private SSD storage folder exists
        user_storage = settings.STORAGE_DIR / clean_username
        user_storage.mkdir(parents=True, exist_ok=True)

        # Register or update device
        cursor.execute("SELECT id FROM devices WHERE id = ?;", (req.device_id,))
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

        access_token = create_access_token(
            user_id=user_id,
            username=clean_username,
            device_id=req.device_id,
        )

        logger.info("New family member registered: '%s' (%s) from device '%s'.", clean_username, user_id, req.device_name)
        return LoginResponse(
            access_token=access_token,
            token_type="bearer",
            user_id=user_id,
            display_name=req.display_name.strip(),
            device_id=req.device_id,
            has_ledger_backup=False,
        )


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
