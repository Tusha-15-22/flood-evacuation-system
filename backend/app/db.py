import os
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import HTTPException

# Absolute path to the root .env — works regardless of which directory
# uvicorn is started from.
_ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"

# Conservative timeouts: 10 s to establish TCP, 30 s to read response.
_TIMEOUT = httpx.Timeout(30.0, connect=10.0)


def _load_config() -> tuple[str, str]:
    """
    Load Supabase URL and key fresh from .env on every call.
    override=True ensures .env always wins over stale OS-level env vars
    left over from previous failed runs.
    """
    load_dotenv(_ROOT_ENV, override=True)
    url = (
        os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL") or ""
    ).rstrip("/")
    key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("SUPABASE_KEY")
        or os.getenv("VITE_SUPABASE_PUBLISHABLE_KEY")
        or ""
    )
    return url, key


def call_rpc(func_name: str, params: dict | None = None):
    """
    Call a Supabase PostgreSQL RPC function over HTTPS (port 443).
    Never blocked by university/lab firewalls unlike ports 5432/6543.
    Raises FastAPI HTTPException on network or database errors.
    """
    supabase_url, supabase_key = _load_config()

    if not supabase_url or not supabase_key:
        raise HTTPException(
            status_code=503,
            detail=(
                "SUPABASE_URL (or VITE_SUPABASE_URL) and "
                "VITE_SUPABASE_PUBLISHABLE_KEY are not set in .env — "
                f"looked in: {_ROOT_ENV}"
            ),
        )

    headers = {
        "apikey": supabase_key,
        "Authorization": f"Bearer {supabase_key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    url = f"{supabase_url}/rest/v1/rpc/{func_name}"

    try:
        with httpx.Client(timeout=_TIMEOUT) as client:
            resp = client.post(url, json=params or {}, headers=headers)
        resp.raise_for_status()
        return resp.json()
    except httpx.TimeoutException:
        raise HTTPException(
            status_code=504,
            detail=f"Supabase RPC '{func_name}' timed out after 30 s. "
                   "Check your internet connection.",
        )
    except httpx.HTTPStatusError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Supabase error on '{func_name}': "
                   f"HTTP {exc.response.status_code} — {exc.response.text[:300]}",
        )
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Could not reach Supabase: {exc}",
        )
