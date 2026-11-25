import os
from pathlib import Path
from typing import Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.db import get_conn

ADMIN_KEY = os.getenv("ADMIN_KEY", "zomba-admin-2026")
_raw_walk_speed = float(os.getenv("WALK_SPEED_KMH", "4.5"))
WALK_SPEED_KMH = _raw_walk_speed if _raw_walk_speed > 0 else 4.5
MAX_STUDY_SNAP_M = 15000.0  # Reject clicks >15 km outside the loaded road network
RIVER_MEDIUM_RISK_M = 250.0
INCIDENT_BLOCK_RADIUS_M = 20.0
SHELTER_KNN_LIMIT = 10

# Static SQL subquery passed into pgRouting pgr_dijkstra (no user input interpolated)
PASSABLE_EDGES_SQL = (
    "SELECT r.id, r.source, r.target, r.length_m AS cost, r.length_m AS reverse_cost "
    "FROM roads r "
    "WHERE NOT (r.is_flooded AND NOT r.is_bridge) "
    "AND NOT EXISTS ("
    "  SELECT 1 FROM incidents i "
    f"  WHERE i.status = 'confirmed' AND ST_DWithin(r.geom, i.geom, {INCIDENT_BLOCK_RADIUS_M})"
    ")"
)

BASE_DIR = Path(__file__).resolve().parent.parent
_DIST_CANDIDATES = [
    BASE_DIR / "frontend" / "dist",
    BASE_DIR / "frontend_dist",
    BASE_DIR.parent / "frontend" / "dist",
]
FRONTEND_DIR = next((p for p in _DIST_CANDIDATES if (p / "index.html").exists()), BASE_DIR.parent / "frontend")

app = FastAPI(
    title="Flood Risk and Evacuation Planner API",
    version="1.1.0",
    description="Lightweight PostGIS + pgRouting API for flood risk and safe evacuation routing.",
)

if (FRONTEND_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIR / "assets")), name="assets")
elif FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


def require_admin(x_admin_key: Optional[str] = Header(default=None)) -> None:
    if not x_admin_key or x_admin_key != ADMIN_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing admin passcode.")


class IncidentCreate(BaseModel):
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    type: Literal["flooded_road", "damaged_bridge", "person_needing_help"]
    description: str = Field(default="", max_length=500)


class IncidentUpdate(BaseModel):
    status: Literal["reported", "confirmed", "resolved", "rejected"]


class ShelterCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    type: str = Field(default="school", min_length=2, max_length=50)
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    is_open: bool = True


class ShelterUpdate(BaseModel):
    is_open: Optional[bool] = None
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    type: Optional[str] = Field(default=None, min_length=2, max_length=50)


def _append_coord(coords: list[list[float]], pt_coord: list[float], tol: float = 1e-7) -> None:
    """Append a [lon, lat] point unless it duplicates the previous point within tolerance."""
    if not coords:
        coords.append(pt_coord)
        return
    prev_x, prev_y = coords[-1]
    if abs(prev_x - pt_coord[0]) > tol or abs(prev_y - pt_coord[1]) > tol:
        coords.append(pt_coord)


def _to_feature_collection(rows: list[dict], prop_keys: list[str]) -> dict:
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": row["geometry"],
                "properties": {k: row[k] for k in prop_keys},
            }
            for row in rows
        ],
    }


@app.get("/", include_in_schema=False)
def serve_index():
    index_file = FRONTEND_DIR / "index.html"
    if not index_file.exists():
        return {"message": "Frontend not found. API docs available at /docs"}
    return FileResponse(str(index_file))


@app.get("/api/health")
def health():
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT PostGIS_Version() AS postgis, pgr_version() AS pgrouting")
            row = cur.fetchone()
    return {"status": "ok", **row}


@app.get("/api/layers")
def get_layers():
    """Return operational map layers as GeoJSON (omitting full dry road network to save bandwidth)."""
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, risk_level, source,
                       ST_AsGeoJSON(ST_Transform(geom, 4326))::json AS geometry
                FROM flood_zones
                """
            )
            flood_zones = _to_feature_collection(cur.fetchall(), ["id", "risk_level", "source"])

            cur.execute(
                """
                SELECT id, name,
                       ST_AsGeoJSON(ST_Transform(geom, 4326))::json AS geometry
                FROM rivers
                """
            )
            rivers = _to_feature_collection(cur.fetchall(), ["id", "name"])

            cur.execute(
                """
                SELECT id, name, type, is_safe, is_open,
                       ST_AsGeoJSON(ST_Transform(geom, 4326))::json AS geometry
                FROM shelters
                ORDER BY id
                """
            )
            shelters = _to_feature_collection(
                cur.fetchall(), ["id", "name", "type", "is_safe", "is_open"]
            )

            cur.execute(
                """
                SELECT id, name, population, risk_class,
                       ST_AsGeoJSON(ST_Transform(geom, 4326))::json AS geometry
                FROM settlements
                ORDER BY name
                """
            )
            settlements = _to_feature_collection(
                cur.fetchall(), ["id", "name", "population", "risk_class"]
            )

            cur.execute(
                """
                SELECT id, type, description, status,
                       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI UTC') AS created_at,
                       ST_AsGeoJSON(ST_Transform(geom, 4326))::json AS geometry
                FROM incidents
                WHERE status IN ('reported', 'confirmed')
                ORDER BY incidents.created_at DESC, id DESC
                """
            )
            incidents = _to_feature_collection(
                cur.fetchall(), ["id", "type", "description", "status", "created_at"]
            )

            # Return only flooded or incident-blocked road segments so users see hazards without
            # downloading the entire street network.
            cur.execute(
                """
                SELECT r.id, r.name, r.is_flooded, r.is_bridge,
                       EXISTS (
                           SELECT 1 FROM incidents i
                           WHERE i.status = 'confirmed'
                             AND ST_DWithin(r.geom, i.geom, %s)
                       ) AS blocked_by_incident,
                       ST_AsGeoJSON(ST_Transform(r.geom, 4326))::json AS geometry
                FROM roads r
                WHERE (r.is_flooded AND NOT r.is_bridge)
                   OR EXISTS (
                       SELECT 1 FROM incidents i
                       WHERE i.status = 'confirmed'
                         AND ST_DWithin(r.geom, i.geom, %s)
                   )
                """,
                (INCIDENT_BLOCK_RADIUS_M, INCIDENT_BLOCK_RADIUS_M),
            )
            blocked_roads = _to_feature_collection(
                cur.fetchall(), ["id", "name", "is_flooded", "is_bridge", "blocked_by_incident"]
            )

    return {
        "flood_zones": flood_zones,
        "rivers": rivers,
        "shelters": shelters,
        "settlements": settlements,
        "incidents": incidents,
        "blocked_roads": blocked_roads,
    }


@app.get("/api/evacuate")
def evaluate_and_route(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
):
    """Assess flood risk at (lat, lon) and compute the shortest safe road route to a shelter."""
    with get_conn() as conn:
        with conn.cursor() as cur:
            # 1. Flood zone check + distance to nearest river
            cur.execute(
                """
                WITH pt AS (
                    SELECT ST_Transform(ST_SetSRID(ST_MakePoint(%s, %s), 4326), 32736) AS geom
                )
                SELECT
                    EXISTS (SELECT 1 FROM flood_zones f, pt WHERE ST_Intersects(f.geom, pt.geom)) AS in_flood_zone,
                    COALESCE(
                        (SELECT ST_Distance(r.geom, pt.geom) FROM rivers r, pt ORDER BY r.geom <-> pt.geom LIMIT 1),
                        -1
                    ) AS river_distance_m
                """,
                (lon, lat),
            )
            risk_row = cur.fetchone()
            in_flood_zone = bool(risk_row["in_flood_zone"])
            river_dist = float(risk_row["river_distance_m"])

            if in_flood_zone:
                risk_level = "high"
            elif 0 <= river_dist <= RIVER_MEDIUM_RISK_M:
                risk_level = "medium"
            else:
                risk_level = "low"

            # 2. Snap user location to nearest passable road vertex
            cur.execute(
                """
                WITH pt AS (
                    SELECT ST_Transform(ST_SetSRID(ST_MakePoint(%s, %s), 4326), 32736) AS geom
                )
                SELECT
                    v.id,
                    ST_Distance(v.the_geom, pt.geom) AS snap_dist_m,
                    ST_X(ST_Transform(v.the_geom, 4326)) AS lon,
                    ST_Y(ST_Transform(v.the_geom, 4326)) AS lat
                FROM roads_vertices_pgr v, pt
                WHERE EXISTS (
                    SELECT 1 FROM roads r
                    WHERE (r.source = v.id OR r.target = v.id)
                      AND NOT (r.is_flooded AND NOT r.is_bridge)
                      AND NOT EXISTS (
                          SELECT 1 FROM incidents i
                          WHERE i.status = 'confirmed' AND ST_DWithin(r.geom, i.geom, %s)
                      )
                )
                ORDER BY v.the_geom <-> pt.geom
                LIMIT 1
                """,
                (lon, lat, INCIDENT_BLOCK_RADIUS_M),
            )
            start_vertex = cur.fetchone()
            if not start_vertex or start_vertex["snap_dist_m"] > MAX_STUDY_SNAP_M:
                return {
                    "in_study_area": False,
                    "risk": {
                        "risk_level": risk_level,
                        "in_flood_zone": in_flood_zone,
                        "river_distance_m": round(river_dist, 1) if river_dist >= 0 else None,
                    },
                    "route_found": False,
                    "message": "Selected location is outside the loaded road network study area.",
                }

            # 3. Find top candidate safe & open shelters (ordered by straight-line KNN first)
            cur.execute(
                """
                WITH pt AS (
                    SELECT ST_Transform(ST_SetSRID(ST_MakePoint(%s, %s), 4326), 32736) AS geom
                )
                SELECT
                    s.id, s.name, s.type,
                    ST_X(ST_Transform(s.geom, 4326)) AS lon,
                    ST_Y(ST_Transform(s.geom, 4326)) AS lat,
                    v.id AS vertex_id,
                    ST_Distance(s.geom, v.the_geom) AS shelter_snap_dist_m
                FROM shelters s, pt
                CROSS JOIN LATERAL (
                    SELECT v.id, v.the_geom
                    FROM roads_vertices_pgr v
                    WHERE EXISTS (
                        SELECT 1 FROM roads r
                        WHERE (r.source = v.id OR r.target = v.id)
                          AND NOT (r.is_flooded AND NOT r.is_bridge)
                          AND NOT EXISTS (
                              SELECT 1 FROM incidents i
                              WHERE i.status = 'confirmed' AND ST_DWithin(r.geom, i.geom, %s)
                          )
                    )
                    ORDER BY v.the_geom <-> s.geom
                    LIMIT 1
                ) v
                WHERE s.is_safe = TRUE AND s.is_open = TRUE
                ORDER BY s.geom <-> pt.geom
                LIMIT %s
                """,
                (lon, lat, INCIDENT_BLOCK_RADIUS_M, SHELTER_KNN_LIMIT),
            )
            candidates = cur.fetchall()
            if not candidates:
                return {
                    "in_study_area": True,
                    "risk": {
                        "risk_level": risk_level,
                        "in_flood_zone": in_flood_zone,
                        "river_distance_m": round(river_dist, 1) if river_dist >= 0 else None,
                    },
                    "route_found": False,
                    "message": "No open, safe shelters are currently available.",
                }

            # 4. Compute network route to candidate vertices using pgRouting one-to-many Dijkstra
            start_vid = int(start_vertex["id"])
            end_vids = list({int(c["vertex_id"]) for c in candidates})

            # Handle edge case where user is already snapped to a shelter's vertex
            direct_candidates = [c for c in candidates if int(c["vertex_id"]) == start_vid]
            best_shelter = None
            best_network_cost = float("inf")
            best_end_vid = None

            if direct_candidates:
                best_shelter = min(direct_candidates, key=lambda c: float(c["shelter_snap_dist_m"]))
                best_network_cost = 0.0
                best_end_vid = start_vid

            other_vids = [vid for vid in end_vids if vid != start_vid]
            if other_vids:
                cur.execute(
                    """
                    SELECT end_vid, agg_cost
                    FROM pgr_dijkstra(%s, %s, %s::bigint[], directed := false)
                    WHERE edge = -1
                    """,
                    (PASSABLE_EDGES_SQL, start_vid, other_vids),
                )
                reached = {int(r["end_vid"]): float(r["agg_cost"]) for r in cur.fetchall()}
                for c in candidates:
                    vid = int(c["vertex_id"])
                    if vid in reached:
                        total = reached[vid] + float(c["shelter_snap_dist_m"])
                        if best_shelter is None or total < (
                            best_network_cost + float(best_shelter["shelter_snap_dist_m"])
                        ):
                            best_shelter = c
                            best_network_cost = reached[vid]
                            best_end_vid = vid

            if best_shelter is None:
                return {
                    "in_study_area": True,
                    "risk": {
                        "risk_level": risk_level,
                        "in_flood_zone": in_flood_zone,
                        "river_distance_m": round(river_dist, 1) if river_dist >= 0 else None,
                    },
                    "route_found": False,
                    "message": "All routes to nearby safe shelters are currently flooded or blocked.",
                }

            # 5. Reconstruct oriented route coordinates + last-mile connectors
            coords: list[list[float]] = [[lon, lat]]
            if best_end_vid != start_vid:
                cur.execute(
                    """
                    SELECT
                        p.path_seq,
                        r.name,
                        ST_AsGeoJSON(
                            ST_Transform(
                                CASE WHEN r.source = p.node THEN r.geom ELSE ST_Reverse(r.geom) END,
                                4326
                            )
                        )::json AS geometry
                    FROM pgr_dijkstra(%s, %s, %s, directed := false) p
                    JOIN roads r ON r.id = p.edge
                    WHERE p.edge <> -1
                    ORDER BY p.path_seq
                    """,
                    (PASSABLE_EDGES_SQL, start_vid, best_end_vid),
                )
                for seg in cur.fetchall():
                    seg_coords = seg["geometry"]["coordinates"]
                    for pt_coord in seg_coords:
                        _append_coord(coords, pt_coord)
            else:
                _append_coord(coords, [float(start_vertex["lon"]), float(start_vertex["lat"])])

            shelter_coord = [float(best_shelter["lon"]), float(best_shelter["lat"])]
            _append_coord(coords, shelter_coord)

            total_distance_m = (
                float(start_vertex["snap_dist_m"])
                + best_network_cost
                + float(best_shelter["shelter_snap_dist_m"])
            )
            walk_minutes = max(1, round((total_distance_m / 1000.0) / WALK_SPEED_KMH * 60.0))

            return {
                "in_study_area": True,
                "risk": {
                    "risk_level": risk_level,
                    "in_flood_zone": in_flood_zone,
                    "river_distance_m": round(river_dist, 1) if river_dist >= 0 else None,
                },
                "route_found": True,
                "shelter": {
                    "id": best_shelter["id"],
                    "name": best_shelter["name"],
                    "type": best_shelter["type"],
                    "lat": float(best_shelter["lat"]),
                    "lon": float(best_shelter["lon"]),
                },
                "route": {
                    "distance_m": round(total_distance_m, 1),
                    "estimated_walk_min": walk_minutes,
                    "geometry": {
                        "type": "LineString",
                        "coordinates": coords,
                    },
                },
                "message": "Safe evacuation route found.",
            }


@app.get("/api/incidents")
def list_incidents():
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, type, description, status,
                       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI UTC') AS created_at,
                       ST_Y(ST_Transform(geom, 4326)) AS lat,
                       ST_X(ST_Transform(geom, 4326)) AS lon
                FROM incidents
                ORDER BY incidents.created_at DESC, id DESC
                """
            )
            return cur.fetchall()


@app.post("/api/incidents", status_code=201)
def create_incident(payload: IncidentCreate):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO incidents (type, description, status, geom)
                VALUES (%s, %s, 'reported', ST_Transform(ST_SetSRID(ST_MakePoint(%s, %s), 4326), 32736))
                RETURNING id, type, description, status,
                          to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI UTC') AS created_at
                """,
                (payload.type, payload.description.strip(), payload.lon, payload.lat),
            )
            return cur.fetchone()


@app.patch("/api/incidents/{incident_id}", dependencies=[Depends(require_admin)])
def update_incident(incident_id: int, payload: IncidentUpdate):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE incidents
                SET status = %s
                WHERE id = %s
                RETURNING id, type, description, status
                """,
                (payload.status, incident_id),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Incident not found.")
            return row


@app.post("/api/shelters", status_code=201, dependencies=[Depends(require_admin)])
def create_shelter(payload: ShelterCreate):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                WITH new_pt AS (
                    SELECT ST_Transform(ST_SetSRID(ST_MakePoint(%s, %s), 4326), 32736) AS geom
                )
                INSERT INTO shelters (name, type, is_safe, is_open, geom)
                SELECT
                    %s,
                    %s,
                    NOT EXISTS (SELECT 1 FROM flood_zones f WHERE ST_Intersects(f.geom, new_pt.geom)),
                    %s,
                    new_pt.geom
                FROM new_pt
                RETURNING id, name, type, is_safe, is_open,
                          ST_Y(ST_Transform(geom, 4326)) AS lat,
                          ST_X(ST_Transform(geom, 4326)) AS lon
                """,
                (payload.lon, payload.lat, payload.name.strip(), payload.type.strip(), payload.is_open),
            )
            return cur.fetchone()


@app.patch("/api/shelters/{shelter_id}", dependencies=[Depends(require_admin)])
def update_shelter(shelter_id: int, payload: ShelterUpdate):
    updates = []
    params = []
    if payload.is_open is not None:
        updates.append("is_open = %s")
        params.append(payload.is_open)
    if payload.name is not None:
        updates.append("name = %s")
        params.append(payload.name.strip())
    if payload.type is not None:
        updates.append("type = %s")
        params.append(payload.type.strip())

    if not updates:
        raise HTTPException(status_code=400, detail="No fields provided to update.")

    params.append(shelter_id)
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                UPDATE shelters
                SET {", ".join(updates)}
                WHERE id = %s
                RETURNING id, name, type, is_safe, is_open
                """,
                tuple(params),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Shelter not found.")
            return row


@app.delete("/api/shelters/{shelter_id}", dependencies=[Depends(require_admin)])
def delete_shelter(shelter_id: int):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM shelters WHERE id = %s RETURNING id", (shelter_id,))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Shelter not found.")
            return {"deleted": True, "id": row["id"]}


@app.get("/api/stats")
def get_stats():
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT risk_class,
                       COUNT(*)::int AS settlement_count,
                       COALESCE(SUM(population), 0)::int AS population
                FROM settlements
                GROUP BY risk_class
                ORDER BY CASE risk_class WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
                """
            )
            risk_summary = cur.fetchall()

            cur.execute(
                """
                SELECT
                    COUNT(*) FILTER (WHERE is_safe AND is_open)::int AS open_safe_shelters,
                    COUNT(*) FILTER (WHERE NOT is_safe)::int AS unsafe_shelters,
                    COUNT(*)::int AS total_shelters
                FROM shelters
                """
            )
            shelter_summary = cur.fetchone()

            cur.execute(
                """
                SELECT
                    COUNT(*) FILTER (WHERE status = 'reported')::int AS pending_incidents,
                    COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed_incidents
                FROM incidents
                """
            )
            incident_summary = cur.fetchone()

    return {
        "risk_by_class": risk_summary,
        "shelters": shelter_summary,
        "incidents": incident_summary,
    }
