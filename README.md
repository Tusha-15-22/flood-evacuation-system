# Flood Risk & Evacuation Planner (Lightweight Starter)

A lightweight, database-driven spatial web application for flood risk assessment and safe evacuation routing in Zomba District, Malawi.

* **Database:** PostgreSQL + PostGIS + pgRouting (`EPSG:32736` / UTM Zone 36S)
* **Backend:** FastAPI + `psycopg`
* **Frontend:** React + Vite + Leaflet (`frontend/`)
* **Updated Plan:** See [docs/PROJECT_PLANNER_v1.1.md](docs/PROJECT_PLANNER_v1.1.md)

---

## Option 1: Quick Start Without Docker (Supabase + Python + Vite) — Recommended for Teams

1. **Create a Supabase Project** (one shared project for the team):
   * Open **SQL Editor** in Supabase and run [db/supabase_init.sql](db/supabase_init.sql) (enables `postgis` + `pgrouting`, creates all 6 tables, and seeds the Zomba sample dataset).
   * In Supabase **Connect**, select **Session pooler** (port `5432`, IPv4-compatible) and copy the connection URI.
2. **Configure `.env`** in the repository root:
   ```powershell
   Copy-Item .env.example .env
   ```
   Uncomment `DATABASE_URL=...` and paste your Supabase Session Pooler URI (append `?sslmode=require`).
3. **Run the Backend (FastAPI):**
   ```powershell
   cd backend
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   uvicorn app.main:app --reload --port 8000
   ```
4. **Run the Frontend (React + Vite) in a second terminal:**
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```
   Open **http://localhost:5173** (Vite proxies `/api/*` to `http://127.0.0.1:8000`).

---

## Option 2: Quick Start With Docker (All-in-One)

1. Install **Docker Desktop** on Windows/macOS (or Docker Engine on Linux) and make sure it is running.
2. Copy `.env.example` to `.env` (already created locally, ignored by Git):
   ```powershell
   Copy-Item .env.example .env
   ```
3. Open PowerShell in this folder and run:
   ```powershell
   docker compose up --build
   ```
4. Open your browser:
   * **Web Map:** http://localhost:8000
   * **Interactive API Docs (Swagger):** http://localhost:8000/docs
   * **Health Check:** http://localhost:8000/api/health

> The database automatically initializes PostGIS, pgRouting, GiST indexes, topology (`pgr_createTopology`), and a small **Zomba sample dataset** on first startup. The API container builds the React + Vite frontend automatically.

---

## Frontend Development (React + Vite Hot Reload)

For Day 2+ frontend development with instant hot reload while Docker runs the backend + PostGIS:
```powershell
cd frontend
npm install
npm run dev
```
Open **http://localhost:5173** — Vite automatically proxies `/api/*` requests to `http://127.0.0.1:8000`.

---

## Default Admin Passcode
* Default `ADMIN_KEY`: `zomba-admin-2026` (configured via `.env`, copied from `.env.example`). Enter this passcode in the **Admin** tab when confirming incidents or managing shelters.

---

## Running Backend Tests

With the containers running (or in a local venv with `backend/requirements-dev.txt` installed):
```powershell
docker compose exec api sh -c "pip install -q pytest httpx && pytest"
```
(Or locally from `backend/`: `pip install -r requirements-dev.txt && pytest`.)

---

## Loading Real Zomba District Data from QGIS

1. Prepare layers in QGIS (`EPSG:32736`):
   * Explode `MultiLineString` roads to `LineString` and split lines at intersections.
   * Keep `bridge` boolean (`is_bridge`) so major river bridges aren't auto-blocked by river polygons.
2. Connect QGIS directly to PostGIS (`localhost:5432`, DB `flood_planner`, user `postgres`, password `postgres`) and replace the sample rows in `flood_zones`, `rivers`, `roads`, `shelters`, and `settlements`.
3. Recompute derived flags and rebuild routing topology using [db/recompute_derived.sql](db/recompute_derived.sql):
   ```powershell
   Get-Content db/recompute_derived.sql | docker compose exec -T db psql -U postgres -d flood_planner
   ```
