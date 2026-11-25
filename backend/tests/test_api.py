from contextlib import contextmanager
from fastapi.testclient import TestClient

from app import main


class FakeCursor:
    def __init__(self, fetchone_results=None, fetchall_results=None):
        self._fetchone = list(fetchone_results or [])
        self._fetchall = list(fetchall_results or [])
        self.queries = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def execute(self, sql, params=None):
        self.queries.append((sql, params))

    def fetchone(self):
        return self._fetchone.pop(0) if self._fetchone else None

    def fetchall(self):
        return self._fetchall.pop(0) if self._fetchall else []


class FakeConn:
    def __init__(self, cursor: FakeCursor):
        self._cursor = cursor

    def cursor(self):
        return self._cursor


def _patch_db(monkeypatch, fetchone_results=None, fetchall_results=None):
    cur = FakeCursor(fetchone_results=fetchone_results, fetchall_results=fetchall_results)

    @contextmanager
    def _fake_get_conn():
        yield FakeConn(cur)

    monkeypatch.setattr(main, "get_conn", _fake_get_conn)
    return cur


client = TestClient(main.app)


def test_health(monkeypatch):
    _patch_db(monkeypatch, fetchone_results=[{"postgis": "3.4", "pgrouting": "3.6"}])
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "postgis": "3.4", "pgrouting": "3.6"}


def test_evacuate_out_of_study_area(monkeypatch):
    _patch_db(
        monkeypatch,
        fetchone_results=[
            {"in_flood_zone": False, "river_distance_m": -1.0},
            {"id": 1, "snap_dist_m": 25000.0, "lon": 35.32, "lat": -15.38},
        ],
    )
    res = client.get("/api/evacuate?lat=-13.9&lon=33.7")
    assert res.status_code == 200
    body = res.json()
    assert body["in_study_area"] is False
    assert body["route_found"] is False
    assert body["risk"]["river_distance_m"] is None


def test_evacuate_all_routes_blocked(monkeypatch):
    _patch_db(
        monkeypatch,
        fetchone_results=[
            {"in_flood_zone": True, "river_distance_m": 42.34},
            {"id": 10, "snap_dist_m": 15.0, "lon": 35.319, "lat": -15.386},
        ],
        fetchall_results=[
            [
                {
                    "id": 1,
                    "name": "Zomba Community Hall",
                    "type": "community_hall",
                    "lon": 35.3142,
                    "lat": -15.3822,
                    "vertex_id": 20,
                    "shelter_snap_dist_m": 20.0,
                }
            ],
            [],  # pgr_dijkstra returns no reachable target
        ],
    )
    res = client.get("/api/evacuate?lat=-15.386&lon=35.319")
    assert res.status_code == 200
    body = res.json()
    assert body["in_study_area"] is True
    assert body["risk"]["risk_level"] == "high"
    assert body["route_found"] is False


def test_evacuate_happy_path_stitches_and_dedups_coords(monkeypatch):
    _patch_db(
        monkeypatch,
        fetchone_results=[
            {"in_flood_zone": False, "river_distance_m": 120.0},
            {"id": 10, "snap_dist_m": 25.0, "lon": 35.314, "lat": -15.386},
        ],
        fetchall_results=[
            [
                {
                    "id": 1,
                    "name": "Zomba Community Hall",
                    "type": "community_hall",
                    "lon": 35.3142,
                    "lat": -15.3822,
                    "vertex_id": 20,
                    "shelter_snap_dist_m": 15.0,
                }
            ],
            [{"end_vid": 20, "agg_cost": 460.0}],
            [
                {
                    "path_seq": 1,
                    "name": "Matawale West Rd North",
                    "geometry": {
                        "type": "LineString",
                        "coordinates": [[35.314, -15.386], [35.314, -15.382]],
                    },
                }
            ],
        ],
    )
    res = client.get("/api/evacuate?lat=-15.3865&lon=35.3145")
    assert res.status_code == 200
    body = res.json()
    assert body["route_found"] is True
    assert body["risk"]["risk_level"] == "medium"
    assert body["shelter"]["name"] == "Zomba Community Hall"
    assert body["route"]["distance_m"] == 500.0
    assert body["route"]["coordinates" if False else "geometry"]["type"] == "LineString"
    assert body["route"]["geometry"]["coordinates"] == [
        [35.3145, -15.3865],
        [35.314, -15.386],
        [35.314, -15.382],
        [35.3142, -15.3822],
    ]


def test_create_incident_validation_and_success(monkeypatch):
    bad = client.post(
        "/api/incidents",
        json={"lat": -15.38, "lon": 35.32, "type": "invalid_type", "description": "test"},
    )
    assert bad.status_code == 422

    _patch_db(
        monkeypatch,
        fetchone_results=[
            {
                "id": 2,
                "type": "flooded_road",
                "description": "Blocked culvert",
                "status": "reported",
                "created_at": "2026-11-25 10:00 UTC",
            }
        ],
    )
    ok = client.post(
        "/api/incidents",
        json={"lat": -15.38, "lon": 35.32, "type": "flooded_road", "description": "  Blocked culvert  "},
    )
    assert ok.status_code == 201
    assert ok.json()["description"] == "Blocked culvert"


def test_admin_auth_and_actions(monkeypatch):
    # Missing or wrong key -> 401
    r1 = client.patch("/api/incidents/1", json={"status": "confirmed"})
    assert r1.status_code == 401

    r2 = client.post(
        "/api/shelters",
        headers={"X-Admin-Key": "wrong-key"},
        json={"name": "New Hall", "type": "school", "lat": -15.38, "lon": 35.32},
    )
    assert r2.status_code == 401

    # Valid key -> 404 when not found
    _patch_db(monkeypatch, fetchone_results=[None])
    r3 = client.delete("/api/shelters/999", headers={"X-Admin-Key": main.ADMIN_KEY})
    assert r3.status_code == 404

    # Valid key -> 200 on delete
    _patch_db(monkeypatch, fetchone_results=[{"id": 3}])
    r4 = client.delete("/api/shelters/3", headers={"X-Admin-Key": main.ADMIN_KEY})
    assert r4.status_code == 200
    assert r4.json() == {"deleted": True, "id": 3}


def test_append_coord_deduplicates_within_tolerance():
    coords = [[35.314, -15.386]]
    main._append_coord(coords, [35.31400001, -15.38600001])
    assert len(coords) == 1
    main._append_coord(coords, [35.315, -15.386])
    assert len(coords) == 2
