const ZOMBA_CENTER = [-15.386, 35.320];

const map = L.map("map").setView(ZOMBA_CENTER, 15);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap contributors",
}).addTo(map);

const layerGroups = {
  flood: L.layerGroup().addTo(map),
  rivers: L.layerGroup().addTo(map),
  blocked: L.layerGroup().addTo(map),
  shelters: L.layerGroup().addTo(map),
  settlements: L.layerGroup().addTo(map),
  incidents: L.layerGroup().addTo(map),
  route: L.layerGroup().addTo(map),
};

let activeTab = "evacuate";
let pickedIncidentCoords = null;
let pickedShelterCoords = null;
let tempPinMarker = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clearTempPin() {
  if (tempPinMarker) {
    map.removeLayer(tempPinMarker);
    tempPinMarker = null;
  }
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body && body.detail) {
        detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
      }
    } catch {
      // Ignore non-JSON error responses
    }
    throw new Error(detail);
  }
  return res.json();
}

// Tab switching
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    activeTab = btn.dataset.tab;
    clearTempPin();
    document.getElementById(`tab-${activeTab}`).classList.add("active");
    if (activeTab === "admin") {
      loadAdminLists();
    }
  });
});

// Layer visibility toggles
const toggleMap = [
  ["toggle-flood", "flood"],
  ["toggle-rivers", "rivers"],
  ["toggle-blocked", "blocked"],
  ["toggle-shelters", "shelters"],
  ["toggle-settlements", "settlements"],
  ["toggle-incidents", "incidents"],
];

toggleMap.forEach(([checkboxId, groupKey]) => {
  document.getElementById(checkboxId).addEventListener("change", (e) => {
    if (e.target.checked) {
      map.addLayer(layerGroups[groupKey]);
    } else {
      map.removeLayer(layerGroups[groupKey]);
    }
  });
});

async function loadLayers() {
  try {
    const data = await fetchJson("/api/layers");

    Object.entries(layerGroups).forEach(([k, g]) => {
      if (k !== "route") g.clearLayers();
    });

    // Flood zones
    L.geoJSON(data.flood_zones, {
      style: { color: "#dc2626", weight: 2, fillColor: "#ef4444", fillOpacity: 0.3 },
      onEachFeature: (f, layer) => {
        layer.bindPopup(`<b>Flood Zone</b><br>Risk: ${escapeHtml(f.properties.risk_level)}<br>Source: ${escapeHtml(f.properties.source)}`);
      },
    }).addTo(layerGroups.flood);

    // Rivers
    L.geoJSON(data.rivers, {
      style: { color: "#0284c7", weight: 3 },
      onEachFeature: (f, layer) => {
        layer.bindPopup(`<b>River:</b> ${escapeHtml(f.properties.name)}`);
      },
    }).addTo(layerGroups.rivers);

    // Flooded or incident-blocked roads
    L.geoJSON(data.blocked_roads, {
      style: { color: "#b91c1c", weight: 4, dashArray: "6, 6" },
      onEachFeature: (f, layer) => {
        const reasons = [];
        if (f.properties.is_flooded && !f.properties.is_bridge) reasons.push("Flooded");
        if (f.properties.blocked_by_incident) reasons.push("Confirmed Incident");
        layer.bindPopup(`<b>Blocked Road:</b> ${escapeHtml(f.properties.name)}<br>Reason: ${reasons.join(", ")}`);
      },
    }).addTo(layerGroups.blocked);

    // Shelters
    L.geoJSON(data.shelters, {
      pointToLayer: (f, latlng) => {
        const p = f.properties;
        const color = !p.is_safe ? "#dc2626" : p.is_open ? "#16a34a" : "#64748b";
        return L.circleMarker(latlng, {
          radius: 8,
          color: "#ffffff",
          weight: 2,
          fillColor: color,
          fillOpacity: 0.95,
        });
      },
      onEachFeature: (f, layer) => {
        const p = f.properties;
        layer.bindPopup(
          `<b>${escapeHtml(p.name)}</b><br>Type: ${escapeHtml(p.type)}<br>Safe: ${p.is_safe ? "Yes" : "No (in flood zone)"}<br>Status: ${p.is_open ? "Open" : "Closed"}`
        );
      },
    }).addTo(layerGroups.shelters);

    // Settlements + populate quick-jump dropdown
    const select = document.getElementById("settlement-select");
    select.innerHTML = '<option value="">-- Select a settlement --</option>';
    const riskColors = { high: "#dc2626", medium: "#d97706", low: "#16a34a" };

    L.geoJSON(data.settlements, {
      pointToLayer: (f, latlng) => {
        const p = f.properties;
        const opt = document.createElement("option");
        opt.value = `${latlng.lat},${latlng.lng}`;
        opt.textContent = `${p.name} (${p.risk_class.toUpperCase()})`;
        select.appendChild(opt);

        return L.circleMarker(latlng, {
          radius: 6,
          color: "#1e1b4b",
          weight: 1.5,
          fillColor: riskColors[p.risk_class] || "#7c3aed",
          fillOpacity: 0.85,
        });
      },
      onEachFeature: (f, layer) => {
        const p = f.properties;
        layer.bindPopup(`<b>${escapeHtml(p.name)}</b><br>Population: ${p.population}<br>Risk: ${escapeHtml(p.risk_class)}`);
      },
    }).addTo(layerGroups.settlements);

    // Incidents
    L.geoJSON(data.incidents, {
      pointToLayer: (f, latlng) =>
        L.circleMarker(latlng, {
          radius: 7,
          color: "#fff",
          weight: 2,
          fillColor: f.properties.status === "confirmed" ? "#991b1b" : "#ea580c",
          fillOpacity: 0.95,
        }),
      onEachFeature: (f, layer) => {
        const p = f.properties;
        layer.bindPopup(
          `<b>Incident (${escapeHtml(p.status)})</b><br>Type: ${escapeHtml(p.type)}<br>${escapeHtml(p.description)}<br><small>${escapeHtml(p.created_at)}</small>`
        );
      },
    }).addTo(layerGroups.incidents);
  } catch (err) {
    console.error("Failed to load map layers:", err);
  }
}

async function loadStats() {
  const statsEl = document.getElementById("stats-content");
  try {
    const data = await fetchJson("/api/stats");
    const rows = data.risk_by_class
      .map(
        (r) =>
          `<div><span class="badge ${escapeHtml(r.risk_class)}">${escapeHtml(r.risk_class)}</span> ${r.settlement_count} settlements (${r.population.toLocaleString()} people)</div>`
      )
      .join("");

    statsEl.innerHTML = `
      <div class="stack">
        ${rows || "<div>No settlement data loaded.</div>"}
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:4px 0;">
        <div>Open Safe Shelters: <b>${data.shelters.open_safe_shelters}</b> / ${data.shelters.total_shelters}</div>
        <div>Active Incidents: <b>${data.incidents.confirmed_incidents}</b> confirmed, <b>${data.incidents.pending_incidents}</b> pending</div>
      </div>
    `;
  } catch (err) {
    statsEl.innerHTML = `<div style="color:#b91c1c;font-size:0.82rem;">Unable to load summary: ${escapeHtml(err.message)}</div>`;
  }
}

async function evaluateLocation(lat, lon) {
  layerGroups.route.clearLayers();
  L.marker([lat, lon]).addTo(layerGroups.route).bindPopup("Selected Location").openPopup();

  const card = document.getElementById("evacuate-result");
  card.classList.remove("hidden");
  card.innerHTML = `<span class="muted">Calculating risk and safest route...</span>`;

  try {
    const data = await fetchJson(`/api/evacuate?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`);
    const risk = data.risk;
    const riverText = risk.river_distance_m !== null ? `${risk.river_distance_m} m` : "N/A";
    let html = `
      <div><b>Flood Risk:</b> <span class="badge ${escapeHtml(risk.risk_level)}">${escapeHtml(risk.risk_level)}</span></div>
      <div style="margin-top:4px;font-size:0.84rem;">
        Inside flood zone: <b>${risk.in_flood_zone ? "Yes" : "No"}</b><br/>
        Distance to nearest river: <b>${riverText}</b>
      </div>
    `;

    if (data.route_found && data.route) {
      const routeLine = L.geoJSON(data.route.geometry, {
        style: { color: "#0369a1", weight: 5, opacity: 0.9 },
      }).addTo(layerGroups.route);

      map.fitBounds(routeLine.getBounds(), { padding: [40, 40] });

      html += `
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:8px 0;">
        <div style="font-size:0.85rem;">
          <b>Nearest Safe Shelter:</b> ${escapeHtml(data.shelter.name)}<br/>
          <b>Route Distance:</b> ${data.route.distance_m} m<br/>
          <b>Est. Walk Time:</b> ~${data.route.estimated_walk_min} min
        </div>
      `;
    } else {
      html += `<div style="margin-top:8px;color:#b91c1c;font-size:0.84rem;"><b>Note:</b> ${escapeHtml(data.message)}</div>`;
    }

    card.innerHTML = html;
  } catch (err) {
    card.innerHTML = `<div style="color:#b91c1c;font-size:0.84rem;"><b>Error:</b> ${escapeHtml(err.message)}</div>`;
  }
}

// Map click handler depends on active tab
map.on("click", (e) => {
  const { lat, lng } = e.latlng;
  if (activeTab === "evacuate") {
    evaluateLocation(lat, lng);
  } else if (activeTab === "report") {
    pickedIncidentCoords = { lat, lon: lng };
    document.getElementById("incident-coords").textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    if (tempPinMarker) map.removeLayer(tempPinMarker);
    tempPinMarker = L.marker([lat, lng]).addTo(map).bindPopup("Incident Location").openPopup();
  } else if (activeTab === "admin") {
    pickedShelterCoords = { lat, lon: lng };
    document.getElementById("shelter-coords").textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    if (tempPinMarker) map.removeLayer(tempPinMarker);
    tempPinMarker = L.marker([lat, lng]).addTo(map).bindPopup("New Shelter Pin").openPopup();
  }
});

document.getElementById("settlement-select").addEventListener("change", (e) => {
  if (!e.target.value) return;
  const [lat, lon] = e.target.value.split(",").map(Number);
  map.setView([lat, lon], 16);
  evaluateLocation(lat, lon);
});

document.getElementById("btn-gps").addEventListener("click", () => {
  if (!navigator.geolocation) {
    alert("Geolocation is not supported by your browser.");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      map.setView([latitude, longitude], 16);
      evaluateLocation(latitude, longitude);
    },
    (err) => alert(`Unable to read GPS location: ${err.message}`),
    { enableHighAccuracy: true, timeout: 8000 }
  );
});

document.getElementById("btn-clear-route").addEventListener("click", () => {
  layerGroups.route.clearLayers();
  document.getElementById("evacuate-result").classList.add("hidden");
});

// Incident submission
document.getElementById("incident-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fb = document.getElementById("incident-feedback");
  if (!pickedIncidentCoords) {
    fb.textContent = "Please click on the map first to place the incident pin.";
    fb.style.color = "#b91c1c";
    return;
  }

  try {
    await fetchJson("/api/incidents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lat: pickedIncidentCoords.lat,
        lon: pickedIncidentCoords.lon,
        type: document.getElementById("incident-type").value,
        description: document.getElementById("incident-desc").value,
      }),
    });

    fb.textContent = "Incident submitted! Pending admin confirmation.";
    fb.style.color = "#15803d";
    document.getElementById("incident-desc").value = "";
    document.getElementById("incident-coords").textContent = "Click map to pick location";
    pickedIncidentCoords = null;
    clearTempPin();
    await Promise.all([loadLayers(), loadStats()]);
  } catch (err) {
    fb.textContent = `Failed to submit incident: ${err.message}`;
    fb.style.color = "#b91c1c";
  }
});

// Admin helpers
function adminHeaders() {
  return {
    "Content-Type": "application/json",
    "X-Admin-Key": document.getElementById("admin-key").value,
  };
}

async function loadAdminLists() {
  const incBox = document.getElementById("admin-incidents");
  const shBox = document.getElementById("admin-shelters");

  try {
    const [incidents, layers] = await Promise.all([
      fetchJson("/api/incidents"),
      fetchJson("/api/layers"),
    ]);

    incBox.innerHTML = incidents.length
      ? incidents
          .map(
            (i) => `
        <div class="admin-item">
          <div><b>#${i.id} ${escapeHtml(i.type)}</b> (${escapeHtml(i.status)})</div>
          <div>${escapeHtml(i.description || "No description")}</div>
          <div class="btn-row">
            <button class="btn small secondary" onclick="setIncidentStatus(${i.id}, 'confirmed')">Confirm</button>
            <button class="btn small secondary" onclick="setIncidentStatus(${i.id}, 'resolved')">Resolve</button>
            <button class="btn small danger" onclick="setIncidentStatus(${i.id}, 'rejected')">Reject</button>
          </div>
        </div>`
          )
          .join("")
      : '<div class="muted">No incidents yet.</div>';

    shBox.innerHTML = layers.shelters.features.length
      ? layers.shelters.features
          .map((f) => {
            const p = f.properties;
            return `
          <div class="admin-item">
            <div><b>${escapeHtml(p.name)}</b> (${escapeHtml(p.type)})</div>
            <div>Safe: ${p.is_safe ? "Yes" : "No"} | Status: <b>${p.is_open ? "Open" : "Closed"}</b></div>
            <div class="btn-row">
              <button class="btn small secondary" onclick="toggleShelter(${p.id}, ${!p.is_open})">${p.is_open ? "Close" : "Open"}</button>
              <button class="btn small danger" onclick="removeShelter(${p.id})">Delete</button>
            </div>
          </div>`;
          })
          .join("")
      : '<div class="muted">No shelters loaded.</div>';
  } catch (err) {
    const errHtml = `<div style="color:#b91c1c;">Failed to load lists: ${escapeHtml(err.message)}</div>`;
    incBox.innerHTML = errHtml;
    shBox.innerHTML = errHtml;
  }
}

window.setIncidentStatus = async (id, status) => {
  try {
    await fetchJson(`/api/incidents/${id}`, {
      method: "PATCH",
      headers: adminHeaders(),
      body: JSON.stringify({ status }),
    });
    await Promise.all([loadLayers(), loadStats(), loadAdminLists()]);
  } catch (err) {
    alert(`Admin action failed: ${err.message}`);
  }
};

window.toggleShelter = async (id, isOpen) => {
  try {
    await fetchJson(`/api/shelters/${id}`, {
      method: "PATCH",
      headers: adminHeaders(),
      body: JSON.stringify({ is_open: isOpen }),
    });
    await Promise.all([loadLayers(), loadStats(), loadAdminLists()]);
  } catch (err) {
    alert(`Admin action failed: ${err.message}`);
  }
};

window.removeShelter = async (id) => {
  if (!confirm("Delete this shelter?")) return;
  try {
    await fetchJson(`/api/shelters/${id}`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    await Promise.all([loadLayers(), loadStats(), loadAdminLists()]);
  } catch (err) {
    alert(`Admin action failed: ${err.message}`);
  }
};

document.getElementById("shelter-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fb = document.getElementById("shelter-feedback");
  if (!pickedShelterCoords) {
    fb.textContent = "Click on the map to pick shelter coordinates.";
    fb.style.color = "#b91c1c";
    return;
  }

  try {
    await fetchJson("/api/shelters", {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({
        name: document.getElementById("shelter-name").value,
        type: document.getElementById("shelter-type").value,
        lat: pickedShelterCoords.lat,
        lon: pickedShelterCoords.lon,
        is_open: true,
      }),
    });

    fb.textContent = "Shelter added (safety checked automatically against flood zones).";
    fb.style.color = "#15803d";
    document.getElementById("shelter-name").value = "";
    document.getElementById("shelter-coords").textContent = "Click map to pick shelter location";
    pickedShelterCoords = null;
    clearTempPin();
    await Promise.all([loadLayers(), loadStats(), loadAdminLists()]);
  } catch (err) {
    fb.textContent = `Failed to add shelter: ${err.message}`;
    fb.style.color = "#b91c1c";
  }
});

document.getElementById("btn-admin-load").addEventListener("click", loadAdminLists);

// Initial load
loadLayers();
loadStats();
