"""Tests for Memoir SQLite WAL Database Engine."""

import tempfile
from pathlib import Path

from app.database import checkpoint_wal, get_db_connection, run_migrations


def test_sqlite_wal_engine():
    with tempfile.TemporaryDirectory() as tmpdir:
        test_db = Path(tmpdir) / "memoir.db"
        version = run_migrations(test_db)
        assert version == 3

        with get_db_connection(test_db) as conn:
            cursor = conn.cursor()

            # 1. Assert WAL journal mode
            cursor.execute("PRAGMA journal_mode;")
            mode = cursor.fetchone()[0]
            assert mode.lower() == "wal"

            # 2. Assert Foreign Keys active
            cursor.execute("PRAGMA foreign_keys;")
            fk = cursor.fetchone()[0]
            assert fk == 1

            # 3. Assert all tables created
            cursor.execute("SELECT name FROM sqlite_master WHERE type='table';")
            tables = {row[0] for row in cursor.fetchall()}
            expected_tables = {
                "users",
                "devices",
                "trusted_networks",
                "media_assets",
                "upload_sessions",
                "shared_album_items",
            }
            assert expected_tables.issubset(tables)

            # 4. Assert indexes created
            cursor.execute("SELECT name FROM sqlite_master WHERE type='index';")
            indexes = {row[0] for row in cursor.fetchall()}
            expected_indexes = {
                "idx_media_user_sha256",
                "idx_media_user_captured",
                "idx_upload_sessions_user_status",
                "idx_shared_album_active",
                "idx_shared_album_asset",
                "idx_media_trash_expires",
            }
            assert expected_indexes.issubset(indexes)

        # 5. Assert WAL checkpointing runs cleanly
        status = checkpoint_wal(test_db)
        assert "CHECKPOINT_OK" in status
