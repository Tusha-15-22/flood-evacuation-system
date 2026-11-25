# Flood Risk and Evacuation Planner (Version 1.1 – Lean Edition)

**A lightweight, database-driven spatial web application**  
**Course:** Spatial Analysis (GIS) | **Team size:** 3 | **Version:** 1.1 | **November 2026**

---

## 1. Introduction
Floods are among the most frequent and damaging natural hazards affecting communities in southern Malawi. During heavy rain, residents living near rivers and low-lying areas often do not know whether their location is at risk, where the nearest safe shelter is, or whether the road they intend to use is still passable.

This project delivers a **lightweight** web-based spatial decision-support prototype built with **PostgreSQL/PostGIS/pgRouting** (via Docker), **FastAPI**, and **Leaflet**. It supports two user groups:
* **Residents:** Check flood risk at any location, locate the nearest reachable safe shelter, view a safe evacuation route avoiding flooded/blocked roads, and report blocked roads.
* **Administrators (district disaster officers):** Confirm/resolve incident reports, manage shelter availability, and view summary risk statistics.

---

## 2. Problem Description & Spatial Justification
* **Problem statement:** Residents of flood-prone areas lack an accessible tool that tells them (a) whether their location is at risk, (b) which safe shelter is nearest over passable roads, and (c) which route avoids flooded or blocked road segments.
* **Why it is a spatial problem:** Answering these questions requires point-in-polygon overlay (flood zone check), proximity analysis (distance to nearest river), spatial difference (shelters outside flood zones), and network routing with dynamic barrier avoidance.
* **Why it needs a spatial database:** Shelter status and road incidents change over time. PostGIS + pgRouting stores geometries with GiST spatial indexes and dynamically excludes blocked roads on every routing request.
* **Study area:** **Zomba District** (area-agnostic design; any district with the same schema can be loaded).

---

## 3. Aim and Objectives
**Aim:** Develop a lightweight web-based spatial decision-support tool that identifies flood risk and computes safe evacuation routes to shelters.

**Objectives:**
1. Prepare and load Zomba District layers (flood zones, rivers, roads, shelters, settlements) into a PostGIS/pgRouting database in a single projected CRS (**UTM Zone 36S / `EPSG:32736`**).
2. Classify settlements and user locations by flood risk (`High`, `Medium`, `Low`) using overlay and river proximity analysis.
3. Identify safe shelters (outside flood zones and open) and find the **network-nearest** reachable shelter using `pgr_dijkstra`.
4. Dynamically exclude flooded roads and confirmed incident-blocked roads during route computation.
5. Provide a low-bandwidth, mobile-friendly Leaflet web map and a simple admin workflow.

---

## 4. Scope (Lean MVP)

### In Scope
* Toggleable map layers (flood zones, rivers, shelters, settlements, active incidents)
* Click-map, settlement dropdown, or device GPS risk check (`High` / `Medium` / `Low` + distance to river)
* Network-nearest safe shelter search and evacuation routing (excluding flooded roads and confirmed incidents)
* Resident incident reporting (drop pin + type + description)
* Admin passcode-protected panel to confirm/resolve incidents and add/toggle/delete shelters
* Precomputed settlement & population risk summary statistics

### Out of Scope (Future Work)
* Real-time river gauge / rainfall sensor feeds or hydrological modeling
* Interactive real-time flood buffer sliders (use pre-prepared flood zones instead)
* Live shelter occupancy counters (shelters use a simple `is_open` toggle instead)
* Full user registration / JWT account management (replaced by a shared admin passcode)
* Native mobile apps, SMS alerts, and route printing

---

## 5. Functional Requirements (Prioritized)

| ID | Requirement | Priority |
| :--- | :--- | :--- |
| FR1 | Display flood zones, rivers, shelters, settlements, and active incidents as toggleable map layers. | Must |
| FR2 | Allow a user to select a location (map click, settlement dropdown, or GPS) and check if it lies inside a flood zone. | Must |
| FR3 | Report the distance (in meters) from the selected location to the nearest river and assign a risk class (`High`, `Medium`, `Low`). | Must |
| FR4 | Classify each settlement as `High`, `Medium`, or `Low` flood risk during data preparation/loading. | Must |
| FR5 | Automatically identify shelters outside flood zones (`is_safe = true`). | Must |
| FR6 | Find the nearest reachable safe and open shelter over the **road network** (evaluating top KNN candidates with pgRouting, not just straight-line distance). | Must |
| FR7 | Compute the shortest evacuation route over the road network from the user location to the chosen shelter (snapping to nearest passable road nodes with last-mile connectors). | Must |
| FR8 | Exclude road segments that intersect flood zones (unless marked `is_bridge = true`) or lie within 20 m of a `confirmed` incident. | Must |
| FR9 | Allow residents to submit an incident report (location, type, description). | Must |
| FR10 | Allow an administrator to create, toggle open/closed, and delete shelters. | Must |
| FR11 | Allow an administrator to confirm, resolve, or reject incident reports; confirmed incidents immediately block affected roads in routing. | Must |
| FR12 | Display summary statistics (settlements and population per risk class, shelter counts, active incidents). | Should |

---

## 6. Non-Functional Requirements

| ID | Category | Requirement |
| :--- | :--- | :--- |
| NFR1 | Performance | Risk + shelter routing endpoint `/api/evacuate` returns in under 2 seconds for Zomba District. |
| NFR2 | Scalability | GiST spatial indexes on all geometry columns. |
| NFR3 | Usability | A first-time user can check risk and get a shelter route in 2–3 clicks/taps. |
| NFR4 | Responsiveness | Works cleanly on desktop and mobile browsers. |
| NFR5 | Low-bandwidth | Do **not** stream the full road network GeoJSON to the browser (OSM basemap renders streets; API returns only operational layers and the single route). |
| NFR6 | Reliability | Out-of-bounds clicks or unreachable destinations return clear JSON messages rather than 500 errors. |
| NFR7 | Security | Parameterized SQL queries, Pydantic input validation, and admin endpoints protected by an environment-configured `X-Admin-Key`. |
| NFR8 | Data integrity | All DB geometries stored in `EPSG:32736` (UTM 36S); transformed to/from `EPSG:4326` (WGS84) at the GeoJSON API boundary. |
| NFR9 | Portability | Runs anywhere with Docker (`docker compose up --build`) with no manual local PostgreSQL/pgRouting installation required. |

---

## 7. Data Preparation & GIS Design Decisions

### CRS Pipeline
* **Database storage & spatial calculations:** `EPSG:32736` (WGS 84 / UTM Zone 36S) so `ST_Distance`, `ST_DWithin`, and `length_m` are exact meters.
* **API & Leaflet frontend:** `EPSG:4326` (WGS84 lon/lat) per RFC 7946 GeoJSON.

### Offline QGIS Prep (Done Once Before Loading)
1. **Clip & Reproject:** Clip OSM roads, rivers, settlements, and facilities to Zomba District and reproject to `EPSG:32736`.
2. **Clean Geometries & Topology:** Explode `MultiLineString` to `LineString`, fix invalid geometries, and split road lines at intersections before running `pgr_createTopology`.
3. **Bridges:** Preserve OSM `bridge=yes` as `is_bridge = true` so functional river bridges are not artificially blocked by river flood polygons (bridges can still be blocked via confirmed `incidents` if damaged).
4. **Flood Zones Fallback:** If official flood polygons are unavailable, derive flood zones offline in QGIS using **Height Above Nearest Drainage (HAND)** + river buffer (rather than a single flat elevation cutoff across Zomba's sloped terrain) and document the assumption.
5. **Routing Cost:** Route by road length (`length_m`) and estimate walking time at 4.5 km/h (75 m/min) to avoid spending days cleaning incomplete OSM `maxspeed`/`surface` tags.

---

## 8. Streamlined Database Schema (6 Tables)

| Table | Key Columns |
| :--- | :--- |
| `flood_zones` | `id`, `risk_level`, `source`, `geom` (`Polygon`, 32736) |
| `rivers` | `id`, `name`, `geom` (`LineString`, 32736) |
| `roads` | `id`, `name`, `length_m`, `source`, `target`, `is_flooded`, `is_bridge`, `geom` (`LineString`, 32736) |
| `shelters` | `id`, `name`, `type`, `is_safe`, `is_open`, `geom` (`Point`, 32736) |
| `settlements` | `id`, `name`, `population`, `risk_class`, `geom` (`Point`, 32736) |
| `incidents` | `id`, `type`, `description`, `status` (`reported`/`confirmed`/`resolved`/`rejected`), `created_at`, `geom` (`Point`, 32736) |

---

## 9. System Architecture & Lean API

* **Frontend:** Static HTML + CSS + Vanilla JS + **Leaflet** (zero Node/npm build step; served directly by FastAPI).
* **Backend:** Python **FastAPI** + `psycopg` (v3).
* **Database:** **PostgreSQL + PostGIS + pgRouting** inside Docker (`pgrouting/pgrouting`).

### Core Endpoints (6 Endpoints)
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/layers` | Return flood zones, rivers, shelters, settlements, active incidents, and blocked roads as GeoJSON. |
| `GET` | `/api/evacuate?lat=&lon=` | Combined risk check, river distance, network-nearest safe shelter, and safe route GeoJSON. |
| `POST` | `/api/incidents` | Submit a resident incident report. |
| `GET` | `/api/incidents` | List incident reports (for map & admin review). |
| `PATCH` | `/api/incidents/{id}` | Admin confirms, resolves, or rejects an incident (`X-Admin-Key`). |
| `POST` / `PATCH` / `DELETE` | `/api/shelters` | Admin creates, toggles `is_open`, or deletes a shelter (`X-Admin-Key`). |
| `GET` | `/api/stats` | Risk & operational summary statistics. |

---

## 10. Parallel 3-Person Team Plan

| Milestone | Member 1 (GIS & Data) | Member 2 (Backend & SQL) | Member 3 (Frontend & UX) |
| :--- | :--- | :--- | :--- |
| **Week 1: Contract & Seed** | Export small 50-road Zomba test extract so team isn't blocked. | Stand up Docker PostGIS/pgRouting + FastAPI skeleton. | Build Leaflet map + click-to-query & layer toggles against seed API. |
| **Week 2: Full Zomba Data & Routing** | Clean full Zomba roads, rivers, flood zones, settlements, shelters in QGIS; load DB. | Implement network-nearest shelter + `pgr_dijkstra` + incident barrier SQL + admin endpoints. | Build Incident Report form, Settlement jump dropdown, and Admin panel. |
| **Week 3: Testing & Report** | Validate routes vs QGIS Shortest Path; verify CRS & disconnected islands. | Performance & negative testing (out-of-bounds, blocked routes, SQLi/auth checks). | Mobile testing & 5-person usability test (≤3 clicks to find shelter). |
