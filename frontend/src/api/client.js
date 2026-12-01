async function apiRequest(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body && body.detail) {
        detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
      }
    } catch {
      // Non-JSON error response
    }
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function adminHeaders(adminKey) {
  return {
    "Content-Type": "application/json",
    "X-Admin-Key": adminKey || "",
  };
}

export function fetchLayers() {
  return apiRequest("/api/layers");
}

export function fetchStats() {
  return apiRequest("/api/stats");
}

export function evacuateLocation(lat, lon) {
  return apiRequest(
    `/api/evacuate?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`
  );
}

export function submitIncident(payload) {
  return apiRequest("/api/incidents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function fetchIncidents(adminKey) {
  return apiRequest("/api/incidents", {
    headers: adminHeaders(adminKey),
  });
}

export function updateIncidentStatus(id, status, adminKey) {
  return apiRequest(`/api/incidents/${id}`, {
    method: "PATCH",
    headers: adminHeaders(adminKey),
    body: JSON.stringify({ status }),
  });
}

export function createShelter(payload, adminKey) {
  return apiRequest("/api/shelters", {
    method: "POST",
    headers: adminHeaders(adminKey),
    body: JSON.stringify(payload),
  });
}

export function updateShelter(id, payload, adminKey) {
  return apiRequest(`/api/shelters/${id}`, {
    method: "PATCH",
    headers: adminHeaders(adminKey),
    body: JSON.stringify(payload),
  });
}

export function deleteShelter(id, adminKey) {
  return apiRequest(`/api/shelters/${id}`, {
    method: "DELETE",
    headers: adminHeaders(adminKey),
  });
}
