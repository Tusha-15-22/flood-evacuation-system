"""
Unit tests for the FastAPI app.
All database calls go through call_rpc() which is monkeypatched so no live
Supabase connection is needed.
"""
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import main


def _patch_rpc(monkeypatch, responses: dict):
    """Replace call_rpc with a stub that returns responses[func_name]."""
    def _fake_rpc(func_name, params=None):
        val = responses.get(func_name)
        if val is None and func_name not in responses:
            raise KeyError(f"Unexpected call_rpc('{func_name}')")
        return val
    monkeypatch.setattr(main, "call_rpc", _fake_rpc)


client = TestClient(main.app)


def test_health(monkeypatch):
    _patch_rpc(monkeypatch, {"api_health": {"postgis": "3.4", "pgrouting": "3.6"}})
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "postgis": "3.4", "pgrouting": "3.6"}


def test_evacuate_out_of_study_area(monkeypatch):
    _patch_rpc(monkeypatch, {
        "api_evacuate_v2": {
            "in_study_area": False,
            "risk": {"risk_level": "low", "in_flood_zone": False, "river_distance_m": None},
            "route_found": False,
            "message": "Selected location is outside the loaded road network study area.",
        }
    })
    res = client.get("/api/evacuate?lat=-13.9&lon=33.7")
    assert res.status_code == 200
    body = res.json()
    assert body["in_study_area"] is False
    assert body["route_found"] is False
    assert body["risk"]["river_distance_m"] is None


def test_evacuate_all_routes_blocked(monkeypatch):
    _patch_rpc(monkeypatch, {
        "api_evacuate_v2": {
            "in_study_area": True,
            "risk": {"risk_level": "high", "in_flood_zone": True, "river_distance_m": 42.3},
            "route_found": False,
            "message": "All routes to nearby safe shelters are currently flooded or blocked.",
        }
    })
    res = client.get("/api/evacuate?lat=-15.386&lon=35.319")
    assert res.status_code == 200
    body = res.json()
    assert body["in_study_area"] is True
    assert body["risk"]["risk_level"] == "high"
    assert body["route_found"] is False


def test_evacuate_happy_path(monkeypatch):
    expected = {
        "in_study_area": True,
        "risk": {"risk_level": "medium", "in_flood_zone": False, "river_distance_m": 120.0},
        "route_found": True,
        "shelter": {
            "id": 1, "name": "Zomba City Hall Assembly Point",
            "type": "community_hall", "lat": -15.3845, "lon": 35.3112,
        },
        "route": {
            "distance_m": 500.0,
            "estimated_walk_min": 7,
            "geometry": {
                "type": "LineString",
                "coordinates": [
                    [35.3195, -15.3865],
                    [35.317,  -15.3865],
                    [35.317,  -15.385],
                    [35.3112, -15.3845],
                ],
            },
        },
        "message": "Safe evacuation route found.",
    }
    _patch_rpc(monkeypatch, {"api_evacuate_v2": expected})
    res = client.get("/api/evacuate?lat=-15.3865&lon=35.3195")
    assert res.status_code == 200
    body = res.json()
    assert body["route_found"] is True
    assert body["risk"]["risk_level"] == "medium"
    assert body["shelter"]["name"] == "Zomba City Hall Assembly Point"
    assert body["route"]["distance_m"] == 500.0
    assert body["route"]["geometry"]["type"] == "LineString"


def test_create_incident_validation_and_success(monkeypatch):
    # Invalid type → 422 (FastAPI validates before hitting DB)
    bad = client.post(
        "/api/incidents",
        json={"lat": -15.38, "lon": 35.32, "type": "invalid_type", "description": "test"},
    )
    assert bad.status_code == 422

    # Invalid or NULL coordinates → 422
    for bad_coords in [
        {"lat": None, "lon": 35.32},
        {"lat": -15.38, "lon": None},
        {"lat": -90.1, "lon": 35.32},
        {"lat": 90.1, "lon": 35.32},
        {"lat": -15.38, "lon": -180.1},
        {"lat": -15.38, "lon": 180.1},
    ]:
        r_oob = client.post(
            "/api/incidents",
            json={**bad_coords, "type": "flooded_road", "description": "test"},
        )
        assert r_oob.status_code == 422

    # Non-finite coordinates → 422 (must not 500)
    for raw_json in [
        '{"lat": NaN, "lon": 35.32, "type": "flooded_road", "description": "test"}',
        '{"lat": Infinity, "lon": 35.32, "type": "flooded_road", "description": "test"}',
        '{"lat": -15.38, "lon": -Infinity, "type": "flooded_road", "description": "test"}',
    ]:
        r_nonfinite = client.post(
            "/api/incidents",
            content=raw_json,
            headers={"Content-Type": "application/json"},
        )
        assert r_nonfinite.status_code == 422

    # Description > 500 characters → 422
    r_long = client.post(
        "/api/incidents",
        json={"lat": -15.38, "lon": 35.32, "type": "flooded_road", "description": "x" * 501},
    )
    assert r_long.status_code == 422

    # Capture RPC params to verify trimmed/NULL description & no client status override
    captured = []

    def _capture_create(func_name, params=None):
        assert func_name == "api_create_incident"
        captured.append(params)
        return {
            "id": 2,
            "type": params["p_type"],
            "description": params["p_description"],
            "status": "reported",
            "created_at": "2026-11-25 10:00 UTC",
        }

    monkeypatch.setattr(main, "call_rpc", _capture_create)

    # Valid request (whitespace trimmed, status always 'reported' even if client passes status)
    ok = client.post(
        "/api/incidents",
        json={
            "lat": -15.38,
            "lon": 35.32,
            "type": "flooded_road",
            "description": "  Blocked culvert  ",
            "status": "confirmed",
        },
    )
    assert ok.status_code == 201
    assert ok.json()["description"] == "Blocked culvert"
    assert ok.json()["status"] == "reported"
    assert captured[-1]["p_description"] == "Blocked culvert"
    assert "p_status" not in captured[-1]

    # NULL description normalized to empty string
    ok_null = client.post(
        "/api/incidents",
        json={"lat": -15.38, "lon": 35.32, "type": "damaged_bridge", "description": None},
    )
    assert ok_null.status_code == 201
    assert ok_null.json()["description"] == ""
    assert ok_null.json()["status"] == "reported"
    assert captured[-1]["p_description"] == ""


def test_list_incidents_requires_admin(monkeypatch):
    # Missing key → 401
    r1 = client.get("/api/incidents")
    assert r1.status_code == 401

    # Wrong key → 401
    r2 = client.get("/api/incidents", headers={"X-Admin-Key": "wrong-key"})
    assert r2.status_code == 401

    # Correct key → 200
    sample_incidents = [
        {
            "id": 1,
            "type": "flooded_road",
            "description": "Water over culvert",
            "status": "reported",
            "created_at": "2026-11-25 10:00 UTC",
            "lat": -15.382,
            "lon": 35.323,
        }
    ]
    _patch_rpc(monkeypatch, {"api_list_incidents": sample_incidents})
    r3 = client.get("/api/incidents", headers={"X-Admin-Key": main.ADMIN_KEY})
    assert r3.status_code == 200
    assert r3.json() == sample_incidents


def test_admin_auth_and_actions(monkeypatch):
    # Missing key → 401
    r1 = client.patch("/api/incidents/1", json={"status": "confirmed"})
    assert r1.status_code == 401

    # Wrong key → 401
    r2 = client.post(
        "/api/shelters",
        headers={"X-Admin-Key": "wrong-key"},
        json={"name": "New Hall", "type": "school", "lat": -15.38, "lon": 35.32},
    )
    assert r2.status_code == 401

    # Missing key on shelter update/delete → 401
    r_patch = client.patch("/api/shelters/1", json={"is_open": False})
    assert r_patch.status_code == 401
    r_del = client.delete("/api/shelters/1")
    assert r_del.status_code == 401

    # Valid key on incident status update → 200
    _patch_rpc(monkeypatch, {
        "api_update_incident_status": {
            "id": 1, "type": "flooded_road",
            "description": "Blocked", "status": "confirmed",
        }
    })
    r_inc = client.patch(
        "/api/incidents/1",
        headers={"X-Admin-Key": main.ADMIN_KEY},
        json={"status": "confirmed"},
    )
    assert r_inc.status_code == 200
    assert r_inc.json()["status"] == "confirmed"

    # Valid key on shelter create & update → 201 / 200
    _patch_rpc(monkeypatch, {
        "api_create_shelter": {
            "id": 3, "name": "New Hall", "type": "school",
            "is_safe": True, "is_open": True, "lat": -15.38, "lon": 35.32,
        }
    })
    r_create = client.post(
        "/api/shelters",
        headers={"X-Admin-Key": main.ADMIN_KEY},
        json={"name": "New Hall", "type": "school", "lat": -15.38, "lon": 35.32},
    )
    assert r_create.status_code == 201
    assert r_create.json()["name"] == "New Hall"

    captured_shelter_upd = []

    def _capture_shelter_upd(func_name, params=None):
        assert func_name == "api_update_shelter"
        captured_shelter_upd.append(params)
        return {
            "id": 3, "name": "New Hall", "type": "school",
            "is_safe": False, "is_open": False, "verification_status": "unverified",
        }

    monkeypatch.setattr(main, "call_rpc", _capture_shelter_upd)
    r_upd = client.patch(
        "/api/shelters/3",
        headers={"X-Admin-Key": main.ADMIN_KEY},
        json={"is_open": False, "verification_status": "verified", "is_safe": True},
    )
    assert r_upd.status_code == 200
    assert r_upd.json()["is_open"] is False
    assert r_upd.json()["is_safe"] is False
    assert r_upd.json()["verification_status"] == "unverified"
    assert set(captured_shelter_upd[-1].keys()) == {"p_id", "p_is_open", "p_name", "p_type"}

    # Valid key but shelter not found → 404
    _patch_rpc(monkeypatch, {"api_delete_shelter": None})
    r3 = client.delete("/api/shelters/999", headers={"X-Admin-Key": main.ADMIN_KEY})
    assert r3.status_code == 404

    # Valid key → 200
    _patch_rpc(monkeypatch, {"api_delete_shelter": {"id": 3}})
    r4 = client.delete("/api/shelters/3", headers={"X-Admin-Key": main.ADMIN_KEY})
    assert r4.status_code == 200
    assert r4.json() == {"deleted": True, "id": 3}


def test_resolve_admin_key_fails_closed_in_production(monkeypatch):
    monkeypatch.delenv("ADMIN_KEY", raising=False)
    monkeypatch.setenv("APP_ENV", "production")
    assert main._resolve_admin_key() == ""

    # When server ADMIN_KEY is unconfigured (empty), require_admin rejects with 503
    monkeypatch.setattr(main, "ADMIN_KEY", "")
    res = client.get("/api/incidents", headers={"X-Admin-Key": "zomba-admin-2026"})
    assert res.status_code == 503


def test_admin_key_non_ascii_rejected_cleanly():
    import pytest

    with pytest.raises(HTTPException) as exc_info:
        main.require_admin("wrong-\u00e9-key")
    assert exc_info.value.status_code == 401


def test_stats(monkeypatch):
    _patch_rpc(monkeypatch, {
        "api_stats": {
            "risk_by_class": [
                {"risk_class": "high", "settlement_count": 2, "population": 5000},
            ],
            "shelters": {"open_safe_shelters": 3, "unsafe_shelters": 2, "total_shelters": 5},
            "incidents": {"pending_incidents": 1, "confirmed_incidents": 1},
        }
    })
    res = client.get("/api/stats")
    assert res.status_code == 200
    body = res.json()
    assert body["shelters"]["total_shelters"] == 5
    assert body["incidents"]["confirmed_incidents"] == 1
