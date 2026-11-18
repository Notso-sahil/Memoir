"""Memoir Backend Configuration & Dynamic SSD Mount-Guard."""

import json
import logging
import os
import string
from pathlib import Path

from pydantic import ConfigDict, Field
from pydantic_settings import BaseSettings

logger = logging.getLogger("memoir.config")


def discover_memoir_ssd_root() -> Path:
    """Dynamically locates the mounted external SSD containing .memoir_mounted.lock."""
    # 1. Check environment variable first
    env_root = os.environ.get("MEMOIR_SSD_ROOT")
    if env_root:
        candidate = Path(env_root).resolve()
        if (candidate / ".memoir_mounted.lock").exists():
            return candidate

    # 2. Check local sandbox test directory if present
    sandbox_candidate = Path(".test_ssd/Memoir_SSD").resolve()
    if (sandbox_candidate / ".memoir_mounted.lock").exists():
        return sandbox_candidate

    # 3. Dynamic Windows filesystem drive scanning (D: through Z:, then C:)
    candidate_drives = [d for d in string.ascii_uppercase if d not in ("A", "B", "C")] + ["C"]
    for drive_letter in candidate_drives:
        drive_root = Path(f"{drive_letter}:/")
        if drive_root.exists():
            candidate = drive_root / "Memoir_SSD"
            if (candidate / ".memoir_mounted.lock").exists():
                return candidate.resolve()

    raise RuntimeError(
        "Memoir SSD mount-guard failed: No volume containing 'Memoir_SSD\\.memoir_mounted.lock' was found. "
        "Please plug in your Memoir SSD or set the MEMOIR_SSD_ROOT environment variable."
    )


def load_server_identity(ssd_root: Path) -> dict:
    """Reads server_identity.json from SSD config directory."""
    identity_file = ssd_root / "config" / "server_identity.json"
    if identity_file.exists():
        try:
            with open(identity_file, "r", encoding="utf-8-sig") as f:
                return json.load(f)
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("Failed to load server_identity.json, using defaults: %s", exc)
    return {
        "server_uuid": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
        "server_name": "Memoir-Windows11",
        "jwt_secret": "memoir_default_local_lan_jwt_secret_key_32_bytes_min",
        "api_port": 8443,
        "expo_port": 8082,
        "mdns_service": "_memoir._tcp.local.",
    }


class Settings(BaseSettings):
    """Global Memoir Backend Settings."""

    model_config = ConfigDict(arbitrary_types_allowed=True, extra="ignore")

    # SSD Mount Paths
    SSD_ROOT: Path = Field(default_factory=discover_memoir_ssd_root)

    # Derived Directory Paths
    DATABASE_DIR: Path = Field(default=Path())
    DATABASE_PATH: Path = Field(default=Path())
    CONFIG_DIR: Path = Field(default=Path())
    STORAGE_DIR: Path = Field(default=Path())
    CACHE_DIR: Path = Field(default=Path())
    THUMBS_DIR: Path = Field(default=Path())
    PREVIEWS_DIR: Path = Field(default=Path())
    STAGING_DIR: Path = Field(default=Path())
    CHUNKS_DIR: Path = Field(default=Path())
    TRASH_DIR: Path = Field(default=Path())
    RELEASES_DIR: Path = Field(default=Path())

    # Identity & Networking
    SERVER_UUID: str = "a1b2c3d4-e5f6-7890-abcd-ef1234567890"
    SERVER_NAME: str = "Memoir-Windows11"
    JWT_SECRET: str = "memoir_default_local_lan_jwt_secret_key_32_bytes_min"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_DAYS: int = 30
    API_PORT: int = 8443
    EXPO_PORT: int = 8082
    MDNS_SERVICE_TYPE: str = "_memoir._tcp.local."

    # Protocol & Chunk Specs
    CHUNK_SIZE_BYTES: int = 8388608  # 8 MB
    MAX_PARALLEL_UPLOADS: int = 3

    def __init__(self, **values):
        super().__init__(**values)
        # Populate path hierarchy from SSD_ROOT
        self.DATABASE_DIR = self.SSD_ROOT / "database"
        self.DATABASE_PATH = self.DATABASE_DIR / "memoir.db"
        self.CONFIG_DIR = self.SSD_ROOT / "config"
        self.STORAGE_DIR = self.SSD_ROOT / "storage"
        self.CACHE_DIR = self.SSD_ROOT / "cache"
        self.THUMBS_DIR = self.CACHE_DIR / "thumbs_webp"
        self.PREVIEWS_DIR = self.CACHE_DIR / "preview_720p"
        self.STAGING_DIR = self.SSD_ROOT / "staging"
        self.CHUNKS_DIR = self.STAGING_DIR / "chunks"
        self.TRASH_DIR = self.SSD_ROOT / ".trash"
        self.RELEASES_DIR = self.SSD_ROOT / "releases"

        # Load persisted identity from SSD if available
        identity = load_server_identity(self.SSD_ROOT)
        self.SERVER_UUID = identity.get("server_uuid", self.SERVER_UUID)
        self.SERVER_NAME = identity.get("server_name", self.SERVER_NAME)
        self.JWT_SECRET = identity.get("jwt_secret", self.JWT_SECRET)
        self.API_PORT = identity.get("api_port", self.API_PORT)
        self.EXPO_PORT = identity.get("expo_port", self.EXPO_PORT)
        self.MDNS_SERVICE_TYPE = identity.get("mdns_service", self.MDNS_SERVICE_TYPE)


# Singleton settings instance
_settings: Settings | None = None


def get_settings() -> Settings:
    """Returns or initializes the singleton settings instance."""
    global _settings
    if _settings is None:
        _settings = Settings()
    return _settings
