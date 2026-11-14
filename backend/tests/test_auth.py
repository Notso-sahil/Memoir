"""Tests for Argon2id Auth and Login Router."""

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.auth import (
    create_access_token,
    decode_access_token,
    hash_password,
    seed_user,
    verify_password,
)
from app.database import run_migrations
from app.routers.auth_routes import router as auth_router


def test_argon2id_hashing():
    pw = "PlaintextPasswordOverLocalLAN"
    hashed = hash_password(pw)
    assert verify_password(hashed, pw) is True
    assert verify_password(hashed, "wrong_password") is False


def test_jwt_tokens():
    token = create_access_token(
        user_id="u123",
        username="sahil",
        device_id="d456",
    )
    payload = decode_access_token(token)
    assert payload.sub == "u123"
    assert payload.username == "sahil"
    assert payload.device_id == "d456"


def test_login_flow():
    # Ensure database is migrated
    run_migrations()

    # Seed test user
    seed_user("sahil", "PlaintextPasswordOverLocalLAN", "Sahil")

    app = FastAPI()
    app.include_router(auth_router)
    client = TestClient(app)

    # 1. Successful login
    login_payload = {
        "username": "sahil",
        "password": "PlaintextPasswordOverLocalLAN",
        "device_id": "550e8400-e29b-41d4-a716-446655440000",
        "device_name": "Sahil Pixel 8",
        "os_type": "ANDROID",
        "app_version": "1.0.0",
    }
    response = client.post("/api/v1/auth/login", json=login_payload)
    assert response.status_code == 200
    data = response.json()
    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert data["display_name"] == "Sahil"
    assert data["device_id"] == "550e8400-e29b-41d4-a716-446655440000"
    assert isinstance(data["has_ledger_backup"], bool)

    # 2. Invalid password login
    bad_payload = dict(login_payload)
    bad_payload["password"] = "invalid_password"
    bad_resp = client.post("/api/v1/auth/login", json=bad_payload)
    assert bad_resp.status_code == 401
    bad_data = bad_resp.json()["detail"]
    assert bad_data["error_code"] == "INVALID_CREDENTIALS"
