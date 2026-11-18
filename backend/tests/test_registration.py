"""Tests for Family Member Registration Endpoint."""

import uuid

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth import decode_access_token
from app.config import get_settings
from app.database import run_migrations
from app.routers.auth_routes import router as auth_router


def test_family_registration_flow():
    # Ensure database is migrated
    run_migrations()
    settings = get_settings()

    app = FastAPI()
    app.include_router(auth_router)
    client = TestClient(app)

    unique_suffix = uuid.uuid4().hex[:8]
    test_username = f"sarah_{unique_suffix}"
    test_device = f"device_{unique_suffix}"

    reg_payload = {
        "username": test_username,
        "password": "FamilyPassword123",
        "display_name": "Sarah",
        "device_id": test_device,
        "device_name": "Sarah iPhone 15",
        "os_type": "IOS",
        "app_version": "2.1.0",
    }

    # 1. Successful registration
    response = client.post("/api/v1/auth/register", json=reg_payload)
    assert response.status_code == 201
    data = response.json()
    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert data["display_name"] == "Sarah"
    assert data["device_id"] == test_device

    # Verify JWT claims
    payload = decode_access_token(data["access_token"])
    assert payload.username == test_username
    assert payload.device_id == test_device

    # Verify user storage folder was created
    user_folder = settings.STORAGE_DIR / test_username
    assert user_folder.exists()

    # 2. Duplicate registration rejected
    dup_res = client.post("/api/v1/auth/register", json=reg_payload)
    assert dup_res.status_code == 400
    err_data = dup_res.json()
    assert err_data["detail"]["error_code"] == "USERNAME_TAKEN"

    # 3. Newly registered user can log in
    login_payload = {
        "username": test_username,
        "password": "FamilyPassword123",
        "device_id": test_device,
        "device_name": "Sarah iPhone 15",
        "os_type": "IOS",
        "app_version": "2.1.0",
    }
    login_res = client.post("/api/v1/auth/login", json=login_payload)
    assert login_res.status_code == 200
    login_data = login_res.json()
    assert login_data["display_name"] == "Sarah"
