"""Memoir Family User Management CLI & Backend Service."""

import argparse
import json
import logging
import shutil
import sqlite3
import sys
from pathlib import Path
from typing import Any

from app.auth import hash_password, seed_user
from app.config import get_settings

logger = logging.getLogger("memoir.user_manager")


def get_dir_size_bytes(path: Path) -> int:
    """Recursively computes total size of a directory in bytes."""
    if not path.exists():
        return 0
    total = 0
    for p in path.rglob("*"):
        if p.is_file():
            try:
                total += p.stat().st_size
            except OSError:
                pass
    return total


def list_family_members() -> list[dict[str, Any]]:
    """Retrieves all registered family members and their storage statistics."""
    settings = get_settings()
    with sqlite3.connect(str(settings.DATABASE_PATH)) as conn:
        conn.row_factory = sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT u.id, u.username, u.display_name, u.folder_name, u.created_at,
                   COUNT(DISTINCT d.id) AS device_count,
                   COUNT(DISTINCT m.id) AS media_count
            FROM users u
            LEFT JOIN devices d ON d.user_id = u.id
            LEFT JOIN media_assets m ON m.user_id = u.id
            GROUP BY u.id
            ORDER BY u.created_at ASC;
            """
        )
        rows = cursor.fetchall()

    members = []
    for r in rows:
        folder = r["folder_name"] or r["username"].lower()
        storage_path = settings.STORAGE_DIR / folder
        used_bytes = get_dir_size_bytes(storage_path)
        members.append(
            {
                "id": r["id"],
                "username": r["username"],
                "display_name": r["display_name"],
                "folder": folder,
                "devices": r["device_count"],
                "media_items": r["media_count"],
                "used_mb": round(used_bytes / (1024 * 1024), 2),
                "created_at": r["created_at"][:19] if r["created_at"] else "N/A",
            }
        )
    return members


def add_family_member(username: str, password: str, display_name: str, quota_bytes: int = 0) -> str:
    """Seeds or creates a family member and ensures their storage folder exists."""
    clean_user = username.strip().lower()
    return seed_user(
        username=clean_user,
        password=password,
        display_name=display_name.strip(),
        storage_quota_bytes=quota_bytes,
    )


def remove_family_member(username: str, delete_storage: bool = False) -> bool:
    """Removes a user, unlinks their devices/media assets, and optionally deletes their storage."""
    clean_user = username.strip().lower()
    settings = get_settings()

    with sqlite3.connect(str(settings.DATABASE_PATH)) as conn:
        conn.row_factory = sqlite3.Row
        cursor = conn.cursor()
        cursor.execute("SELECT id, folder_name FROM users WHERE username = ?;", (clean_user,))
        row = cursor.fetchone()
        if not row:
            raise ValueError(f"User '{clean_user}' does not exist.")

        uid = row["id"]
        folder = row["folder_name"] or clean_user

        cursor.execute("DELETE FROM devices WHERE user_id = ?;", (uid,))
        cursor.execute("DELETE FROM media_assets WHERE user_id = ?;", (uid,))
        cursor.execute("DELETE FROM upload_sessions WHERE user_id = ?;", (uid,))
        cursor.execute("DELETE FROM users WHERE id = ?;", (uid,))
        conn.commit()

    if delete_storage:
        target_dir = settings.STORAGE_DIR / folder
        if target_dir.exists():
            shutil.rmtree(target_dir, ignore_errors=True)

    return True


def set_family_member_password(username: str, new_password: str) -> bool:
    """Hashes and updates the Argon2id password for an existing user."""
    clean_user = username.strip().lower()
    settings = get_settings()

    with sqlite3.connect(str(settings.DATABASE_PATH)) as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM users WHERE username = ?;", (clean_user,))
        if not cursor.fetchone():
            raise ValueError(f"User '{clean_user}' does not exist.")

        hashed = hash_password(new_password)
        cursor.execute("UPDATE users SET password_hash = ? WHERE username = ?;", (hashed, clean_user))
        conn.commit()

    return True


def main() -> None:
    """CLI Entry point for Memoir User Manager."""
    parser = argparse.ArgumentParser(description="Memoir Family User Management CLI")
    subparsers = parser.add_subparsers(dest="command", required=True)

    # list
    subparsers.add_parser("list", help="List registered family members")

    # add
    add_parser = subparsers.add_parser("add", help="Add or update a family member")
    add_parser.add_argument("--username", required=True, help="Username (lowercase alphanumeric)")
    add_parser.add_argument("--password", required=True, help="Password")
    add_parser.add_argument("--display-name", required=True, help="Display Name")
    add_parser.add_argument("--quota-gb", type=int, default=0, help="Storage quota limit in GB")

    # remove
    remove_parser = subparsers.add_parser("remove", help="Remove a family member")
    remove_parser.add_argument("--username", required=True, help="Username to remove")
    remove_parser.add_argument("--delete-storage", action="store_true", help="Delete physical storage folder")

    # set-password
    pw_parser = subparsers.add_parser("set-password", help="Reset password for a user")
    pw_parser.add_argument("--username", required=True, help="Username")
    pw_parser.add_argument("--password", required=True, help="New password")

    args = parser.parse_args()

    try:
        if args.command == "list":
            members = list_family_members()
            print(json.dumps(members))
        elif args.command == "add":
            quota_bytes = args.quota_gb * 1024 * 1024 * 1024
            uid = add_family_member(args.username, args.password, args.display_name, quota_bytes)
            print(f"SUCCESS:{uid}")
        elif args.command == "remove":
            remove_family_member(args.username, delete_storage=args.delete_storage)
            print(f"SUCCESS:User '{args.username}' removed.")
        elif args.command == "set-password":
            set_family_member_password(args.username, args.password)
            print(f"SUCCESS:Password updated for '{args.username}'.")
    except (sqlite3.Error, ValueError, OSError) as exc:
        print(f"ERROR:{exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
