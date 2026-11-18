"""User Profile and Account Management Router."""

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.auth import get_current_user
from app.database import get_db_connection
from app.schemas import TokenPayload, UpdateProfileRequest, UserProfileResponse

logger = logging.getLogger("memoir.users_routes")
router = APIRouter(prefix="/api/v1/users", tags=["users"])

CurrentUser = Annotated[TokenPayload, Depends(get_current_user)]


@router.get("/me", response_model=UserProfileResponse)
async def get_my_profile(current_user: CurrentUser) -> UserProfileResponse:
    """Returns profile for currently authenticated user."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, username, display_name, folder_name, created_at FROM users WHERE id = ?;",
            (current_user.sub,),
        )
        row = cursor.fetchone()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error_code": "USER_NOT_FOUND", "message": "User profile not found.", "recoverable": False},
        )

    folder_name = row["folder_name"] or row["username"].lower()
    return UserProfileResponse(
        user_id=row["id"],
        username=row["username"],
        display_name=row["display_name"],
        folder_name=folder_name,
        created_at=row["created_at"],
    )


@router.patch("/me", response_model=UserProfileResponse)
async def update_my_profile(
    req: UpdateProfileRequest,
    current_user: CurrentUser,
) -> UserProfileResponse:
    """
    Updates the display name of the current user.
    Note: 'folder_name' is permanent and immutable to prevent broken storage paths.
    """
    new_display_name = req.display_name.strip()
    if not new_display_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"error_code": "INVALID_NAME", "message": "Display name cannot be empty.", "recoverable": True},
        )

    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            UPDATE users
            SET display_name = ?
            WHERE id = ?;
            """,
            (new_display_name, current_user.sub),
        )
        cursor.execute(
            "SELECT id, username, display_name, folder_name, created_at FROM users WHERE id = ?;",
            (current_user.sub,),
        )
        row = cursor.fetchone()
        conn.commit()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"error_code": "USER_NOT_FOUND", "message": "User profile not found.", "recoverable": False},
        )

    folder_name = row["folder_name"] or row["username"].lower()
    logger.info("User %s updated display name to '%s'.", current_user.sub, new_display_name)
    return UserProfileResponse(
        user_id=row["id"],
        username=row["username"],
        display_name=row["display_name"],
        folder_name=folder_name,
        created_at=row["created_at"],
    )
