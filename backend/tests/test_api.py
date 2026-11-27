"""
Unit tests for the FastAPI app.
All database calls go through call_rpc() which is monkeypatched so no live
Supabase connection is needed.
"""
from unittest.mock import patch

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
        "api_evacuate": {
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
        "api_evacuate": {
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
    _patch_rpc(monkeypatch, {"api_evacuate": expected})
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

    # Valid request → 201
    _patch_rpc(monkeypatch, {
        "api_create_incident": {
            "id": 2, "type": "flooded_road",
            "description": "Blocked culvert",
            "status": "reported",
            "created_at": "2026-11-25 10:00 UTC",
        }
    })
    ok = client.post(
        "/api/incidents",
        json={"lat": -15.38, "lon": 35.32, "type": "flooded_road",
              "description": "  Blocked culvert  "},
    )
    assert ok.status_code == 201
    assert ok.json()["description"] == "Blocked culvert"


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

    # Valid key but shelter not found → 404
    _patch_rpc(monkeypatch, {"api_delete_shelter": None})
    r3 = client.delete("/api/shelters/999", headers={"X-Admin-Key": main.ADMIN_KEY})
    assert r3.status_code == 404

    # Valid key → 200
    _patch_rpc(monkeypatch, {"api_delete_shelter": {"id": 3}})
    r4 = client.delete("/api/shelters/3", headers={"X-Admin-Key": main.ADMIN_KEY})
    assert r4.status_code == 200
    assert r4.json() == {"deleted": True, "id": 3}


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
