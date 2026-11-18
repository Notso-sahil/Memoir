"""Tests for System Ping, Version, and Shutdown Routes."""

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers.system import router as system_router


def test_system_ping():
    app = FastAPI()
    app.include_router(system_router)
    client = TestClient(app)

    response = client.get("/api/v1/system/ping")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ONLINE"
    assert "server_uuid" in data
    assert "ssd_drive_root" in data
    assert data["api_port"] == 8443
    assert ":8082" in data["expo_lan_url"]


def test_system_version():
    app = FastAPI()
    app.include_router(system_router)
    client = TestClient(app)

    response = client.get("/api/v1/system/version")
    assert response.status_code == 200
    data = response.json()
    assert "latest_apk_version" in data
    assert "config" in data
    assert data["config"]["chunk_size_bytes"] == 8388608
    assert data["config"]["max_parallel_uploads"] == 3
    assert "Camera" in data["config"]["default_included_albums"]


def test_system_shutdown():
    app = FastAPI()
    app.include_router(system_router)
    client = TestClient(app)

    response = client.post("/api/v1/system/shutdown")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "SHUTDOWN_INITIATED"
    assert "wal_checkpoint" in data


def test_full_application_lifespan():
    from app.main import app as main_app

    with TestClient(main_app) as client:
        res = client.get("/api/v1/system/ping")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "ONLINE"
        # Ensure virtual VMware subnets are never advertised in expo_lan_url
        assert "192.168.157." not in data["expo_lan_url"]
        assert "192.168.244." not in data["expo_lan_url"]
