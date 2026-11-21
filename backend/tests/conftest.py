"""Global Pytest Fixtures for Memoir Backend Test Isolation."""

import json
from pathlib import Path

import pytest

import app.config
from app.config import get_settings
from app.database import run_migrations


@pytest.fixture(autouse=True)
def isolate_memoir_ssd(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """
    Isolates every test execution into an ephemeral sandbox directory.
    Prevents tests from creating accounts, uploading chunks, or writing to the real SSD.
    """
    mock_ssd = tmp_path / "Memoir_SSD"

    # Create necessary directory structure
    for sub in [
        "config",
        "config/certs",
        "config/keystore",
        "storage",
        "database",
        "database/ledger_backups",
        "staging",
        "staging/chunks",
        "releases",
        "cache",
        "cache/thumbs_webp",
        "cache/preview_720p",
        ".trash",
    ]:
        (mock_ssd / sub).mkdir(parents=True, exist_ok=True)

    # Create sentinel lock file
    (mock_ssd / ".memoir_mounted.lock").write_text(
        json.dumps({"project": "Memoir", "version": "1.0.0-test"}),
        encoding="utf-8",
    )

    # Create server identity file
    identity = {
        "server_uuid": "test-server-uuid-0000-000000000000",
        "server_name": "Memoir-TestServer",
        "jwt_secret": "memoir_test_secret_32_bytes_minimum_length_required_for_auth",
        "api_port": 8443,
        "expo_port": 8082,
        "mdns_service": "_memoir._tcp.local.",
    }
    (mock_ssd / "config" / "server_identity.json").write_text(
        json.dumps(identity),
        encoding="utf-8",
    )

    # Point MEMOIR_SSD_ROOT to this mock sandbox
    monkeypatch.setenv("MEMOIR_SSD_ROOT", str(mock_ssd))

    # Reset singleton settings so app.config picks up the new MEMOIR_SSD_ROOT
    app.config._settings = None

    # Run database migrations on the fresh isolated database
    run_migrations()

    yield mock_ssd

    # Clean up settings after test
    app.config._settings = None
