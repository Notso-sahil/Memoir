"""Argon2id Authentication & JWT Token Management."""

import logging
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Header, HTTPException, status

from app.config import get_settings
from app.database import get_db_connection
from app.schemas import TokenPayload

logger = logging.getLogger("memoir.auth")
ph = PasswordHasher()


def hash_password(password: str) -> str:
    """Hashes a password using Argon2id."""
    return ph.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    """Verifies a plaintext password against an Argon2id hash."""
    try:
        return ph.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def create_access_token(
    user_id: str,
    username: str,
    device_id: str,
    expires_delta: timedelta | None = None,
) -> str:
    """Issues a signed JWT bearer token."""
    settings = get_settings()
    now = datetime.now(UTC)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(days=settings.ACCESS_TOKEN_EXPIRE_DAYS)

    payload = {
        "sub": user_id,
        "username": username,
        "device_id": device_id,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }

    return jwt.encode(payload, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)


def decode_access_token(token: str) -> TokenPayload:
    """Decodes and validates a JWT bearer token."""
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET,
            algorithms=[settings.JWT_ALGORITHM],
        )
        return TokenPayload(
            sub=payload["sub"],
            username=payload["username"],
            device_id=payload["device_id"],
            exp=payload["exp"],
        )
    except jwt.ExpiredSignatureError as err:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"error_code": "AUTH_EXPIRED", "message": "Token has expired.", "recoverable": True},
        ) from err
    except (jwt.InvalidTokenError, KeyError) as err:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"error_code": "INVALID_TOKEN", "message": "Invalid authentication token.", "recoverable": True},
        ) from err


def get_current_user(authorization: str | None = Header(default=None)) -> TokenPayload:
    """FastAPI Dependency for JWT Bearer token authentication."""
    if not authorization:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"error_code": "MISSING_AUTH", "message": "Authorization header is required.", "recoverable": True},
        )

    parts = authorization.split(" ")
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"error_code": "INVALID_AUTH_FORMAT", "message": "Bearer token required.", "recoverable": True},
        )

    return decode_access_token(parts[1])


def seed_user(
    username: str,
    password: str,
    display_name: str,
    storage_quota_bytes: int = 0,
) -> str:
    """Seeds or updates a family user in the database and ensures storage directory exists."""
    settings = get_settings()
    now_iso = datetime.now(UTC).isoformat()
    hashed = hash_password(password)
    folder_name = username.lower().strip()

    # Ensure user's physical storage directory exists on the SSD
    user_storage = settings.STORAGE_DIR / folder_name
    user_storage.mkdir(parents=True, exist_ok=True)

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM users WHERE username = ?;", (username,))
        row = cursor.fetchone()

        if row:
            user_id = row["id"]
            cursor.execute(
                """
                UPDATE users
                SET display_name = ?, password_hash = ?, storage_quota_bytes = ?,
                    folder_name = CASE WHEN folder_name = '' THEN ? ELSE folder_name END
                WHERE id = ?;
                """,
                (display_name, hashed, storage_quota_bytes, folder_name, user_id),
            )
            conn.commit()
            logger.info("Updated existing user '%s' (%s).", username, user_id)
            return user_id
        else:
            user_id = f"u{uuid.uuid4()}"
            cursor.execute(
                """
                INSERT INTO users (id, username, display_name, folder_name, password_hash, storage_quota_bytes, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?);
                """,
                (user_id, username, display_name, folder_name, hashed, storage_quota_bytes, now_iso),
            )
            conn.commit()
            logger.info("Created new user '%s' (%s).", username, user_id)
            return user_id
