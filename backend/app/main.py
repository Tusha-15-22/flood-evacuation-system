import hmac
import logging
import math
import os
from pathlib import Path
from typing import Literal, Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from app.db import call_rpc

load_dotenv(Path(__file__).resolve().parents[2] / ".env", override=False)

logger = logging.getLogger(__name__)
_DEV_DEFAULT_ADMIN_KEY = "zomba-admin-2026"


def _resolve_admin_key() -> str:
    """
    Resolve ADMIN_KEY safely:
    - If ADMIN_KEY is explicitly set (non-empty), use it.
    - If ADMIN_KEY is explicitly blank or running in production, fail closed ("").
    - Otherwise (local dev with ADMIN_KEY unset), fall back with a warning.
    """
    raw = os.getenv("ADMIN_KEY")
    env_name = (
        os.getenv("APP_ENV")
        or os.getenv("ENVIRONMENT")
        or os.getenv("ENV")
        or ""
    ).strip().lower()
    is_prod = env_name in {"prod", "production"}

    if raw is not None:
        key = raw.strip()
        if not key:
            logger.error("ADMIN_KEY is empty; admin endpoints will reject all requests.")
        return key

    if is_prod:
        logger.error("ADMIN_KEY is not set in production; admin endpoints are disabled.")
        return ""

    logger.warning(
        "ADMIN_KEY is not set; using local development fallback passcode. "
        "Set ADMIN_KEY in .env before deploying."
    )
    return _DEV_DEFAULT_ADMIN_KEY


ADMIN_KEY = _resolve_admin_key()

BASE_DIR = Path(__file__).resolve().parent.parent
_DIST_CANDIDATES = [
    BASE_DIR / "frontend" / "dist",
    BASE_DIR / "frontend_dist",
    BASE_DIR.parent / "frontend" / "dist",
]
FRONTEND_DIR = next(
    (p for p in _DIST_CANDIDATES if (p / "index.html").exists()),
    BASE_DIR.parent / "frontend",
)

app = FastAPI(
    title="Flood Risk and Evacuation Planner API",
    version="1.3.0",
    description=(
        "Supabase RPC API for flood risk and evacuation routing. "
        "All DB calls go over HTTPS port 443 (firewall-safe)."
    ),
)

if (FRONTEND_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIR / "assets")), name="assets")
elif FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


def _sanitize_for_json(value):
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if isinstance(value, dict):
        return {k: _sanitize_for_json(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_sanitize_for_json(v) for v in value]
    if isinstance(value, tuple):
        return [_sanitize_for_json(v) for v in value]
    return value


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(_sanitize_for_json(exc.errors()))},
    )


def require_admin(x_admin_key: Optional[str] = Header(default=None)) -> None:
    if not ADMIN_KEY:
        raise HTTPException(
            status_code=503,
            detail="Admin authentication is not configured on the server.",
        )
    if not x_admin_key or not hmac.compare_digest(
        x_admin_key.encode("utf-8"),
        ADMIN_KEY.encode("utf-8"),
    ):
        raise HTTPException(status_code=401, detail="Invalid or missing admin passcode.")


class IncidentCreate(BaseModel):
    lat: float = Field(..., allow_inf_nan=False, ge=-90, le=90)
    lon: float = Field(..., allow_inf_nan=False, ge=-180, le=180)
    type: Literal["flooded_road", "damaged_bridge", "person_needing_help"]
    description: str = Field(default="", max_length=500)

    @field_validator("description", mode="before")
    @classmethod
    def normalize_description(cls, value):
        if value is None:
            return ""
        if isinstance(value, str):
            return value.strip()
        return value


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


# ---------------------------------------------------------------------------
# Static / index
# ---------------------------------------------------------------------------

@app.get("/", include_in_schema=False)
def serve_index():
    index_file = FRONTEND_DIR / "index.html"
    if not index_file.exists():
        return {"message": "Frontend not found. API docs at /docs"}
    return FileResponse(str(index_file))


# ---------------------------------------------------------------------------
# API endpoints — all DB calls go via Supabase RPC over HTTPS port 443
# ---------------------------------------------------------------------------

@app.get("/api/health")
def health():
    data = call_rpc("api_health")
    return {"status": "ok", **data}


@app.get("/api/layers")
def get_layers():
    return call_rpc("api_layers")


@app.get("/api/evacuate")
def evaluate_and_route(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
):
    return call_rpc("api_evacuate_v2", {"p_lat": lat, "p_lon": lon})


@app.get("/api/incidents", dependencies=[Depends(require_admin)])
def list_incidents():
    result = call_rpc("api_list_incidents")
    return result if result is not None else []


@app.post("/api/incidents", status_code=201)
def create_incident(payload: IncidentCreate):
    result = call_rpc("api_create_incident", {
        "p_lat": payload.lat,
        "p_lon": payload.lon,
        "p_type": payload.type,
        "p_description": payload.description.strip(),
    })
    if not result:
        raise HTTPException(status_code=500, detail="Failed to create incident.")
    return result


@app.patch("/api/incidents/{incident_id}", dependencies=[Depends(require_admin)])
def update_incident(incident_id: int, payload: IncidentUpdate):
    result = call_rpc("api_update_incident_status", {
        "p_id": incident_id,
        "p_status": payload.status,
    })
    if not result:
        raise HTTPException(status_code=404, detail="Incident not found.")
    return result


@app.post("/api/shelters", status_code=201, dependencies=[Depends(require_admin)])
def create_shelter(payload: ShelterCreate):
    result = call_rpc("api_create_shelter", {
        "p_lat": payload.lat,
        "p_lon": payload.lon,
        "p_name": payload.name.strip(),
        "p_type": payload.type.strip(),
        "p_is_open": payload.is_open,
    })
    if not result:
        raise HTTPException(status_code=500, detail="Failed to create shelter.")
    return result


@app.patch("/api/shelters/{shelter_id}", dependencies=[Depends(require_admin)])
def update_shelter(shelter_id: int, payload: ShelterUpdate):
    if payload.is_open is None and payload.name is None and payload.type is None:
        raise HTTPException(status_code=400, detail="No fields provided to update.")
    result = call_rpc("api_update_shelter", {
        "p_id": shelter_id,
        "p_is_open": payload.is_open,
        "p_name": payload.name.strip() if payload.name else None,
        "p_type": payload.type.strip() if payload.type else None,
    })
    if not result:
        raise HTTPException(status_code=404, detail="Shelter not found.")
    return result


@app.delete("/api/shelters/{shelter_id}", dependencies=[Depends(require_admin)])
def delete_shelter(shelter_id: int):
    result = call_rpc("api_delete_shelter", {"p_id": shelter_id})
    if not result:
        raise HTTPException(status_code=404, detail="Shelter not found.")
    return {"deleted": True, "id": result["id"]}


@app.get("/api/stats")
def get_stats():
    return call_rpc("api_stats")
