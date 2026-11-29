import { useEffect, useRef } from "react";
import L from "leaflet";
import { Compass, MapPin } from "lucide-react";
import {
  ZOMBA_CENTER,
  DEFAULT_ZOOM,
  INCIDENT_TYPE_LABELS,
  SHELTER_TYPE_LABELS,
  escapeHtml,
} from "../constants/mapConfig.js";

export default function MapView({
  activeTab,
  layersData,
  visibleLayers,
  selectedPoint,
  evacResult,
  tempPin,
  onMapClick,
  focusCoords,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const groupsRef = useRef(null);
  const tempPinRef = useRef(null);
  const clickHandlerRef = useRef(onMapClick);

  clickHandlerRef.current = onMapClick;

  // Initialize Leaflet map once
  useEffect(() => {
    const map = L.map(containerRef.current, { zoomControl: true }).setView(
      ZOMBA_CENTER,
      DEFAULT_ZOOM
    );

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(map);

    L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);

    const groups = {
      flood: L.layerGroup().addTo(map),
      rivers: L.layerGroup().addTo(map),
      blocked: L.layerGroup().addTo(map),
      shelters: L.layerGroup().addTo(map),
      settlements: L.layerGroup().addTo(map),
      incidents: L.layerGroup().addTo(map),
      route: L.layerGroup().addTo(map),
    };

    map.on("click", (e) => {
      clickHandlerRef.current?.(e.latlng.lat, e.latlng.lng);
    });

    mapRef.current = map;
    groupsRef.current = groups;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      groupsRef.current = null;
    };
  }, []);

  // Sync operational GeoJSON layers
  useEffect(() => {
    const groups = groupsRef.current;
    if (!groups || !layersData) return;

    Object.entries(groups).forEach(([k, g]) => {
      if (k !== "route") g.clearLayers();
    });

    L.geoJSON(layersData.flood_zones, {
      style: (f) => {
        const isHigh = f.properties.risk_level === "high";
        return {
          color:       isHigh ? "#b91c1c" : "#b45309",
          weight:      2,
          fillColor:   isHigh ? "#ef4444" : "#fb923c",
          fillOpacity: isHigh ? 0.32 : 0.22,
          dashArray:   isHigh ? null : "6, 4",
        };
      },
      onEachFeature: (f, layer) => {
        const p = f.properties;
        const riskLabel = p.risk_level === "high" ? "🔴 HIGH" : "🟠 MEDIUM";
        layer.bindPopup(
          `<b>Flood Zone — ${riskLabel}</b><br>` +
          `<small>${escapeHtml(p.source)}</small><br><br>` +
          `<i>Click anywhere to evaluate your evacuation risk</i>`
        );
      },
    }).addTo(groups.flood);

    L.geoJSON(layersData.rivers, {
      style: { color: "#0284c7", weight: 3 },
      onEachFeature: (f, layer) => {
        layer.bindPopup(`<b>River:</b> ${escapeHtml(f.properties.name)}`);
      },
    }).addTo(groups.rivers);

    L.geoJSON(layersData.blocked_roads, {
      style: { color: "#b91c1c", weight: 4, dashArray: "6, 6" },
      onEachFeature: (f, layer) => {
        const reasons = [];
        if (f.properties.is_flooded && !f.properties.is_bridge) reasons.push("Flooded");
        if (f.properties.blocked_by_incident) reasons.push("Confirmed Incident");
        layer.bindPopup(
          `<b>Blocked Road:</b> ${escapeHtml(f.properties.name)}<br>Reason: ${escapeHtml(reasons.join(", "))}`
        );
      },
    }).addTo(groups.blocked);

    L.geoJSON(layersData.shelters, {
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
        const typeLabel = SHELTER_TYPE_LABELS[p.type] || p.type;
        layer.bindPopup(
          `<b>${escapeHtml(p.name)}</b><br>Type: ${escapeHtml(typeLabel)}<br>Safe: ${
            p.is_safe ? "Yes" : "No (in flood zone)"
          }<br>Status: ${p.is_open ? "Open" : "Closed"}`
        );
      },
    }).addTo(groups.shelters);

    const riskColors = { high: "#dc2626", medium: "#d97706", low: "#16a34a" };
    L.geoJSON(layersData.settlements, {
      pointToLayer: (f, latlng) => {
        const p = f.properties;
        return L.circleMarker(latlng, {
          radius: 6,
          color: "#1e1b4b",
          weight: 1.5,
          fillColor: riskColors[p.risk_class] || "#7c3aed",
          fillOpacity: 0.88,
        });
      },
      onEachFeature: (f, layer) => {
        const p = f.properties;
        layer.bindPopup(
          `<b>${escapeHtml(p.name)}</b><br>Population: ${Number(p.population).toLocaleString()}<br>Risk: ${escapeHtml(
            p.risk_class.toUpperCase()
          )}`
        );
      },
    }).addTo(groups.settlements);

    L.geoJSON(layersData.incidents, {
      pointToLayer: (f, latlng) =>
        L.circleMarker(latlng, {
          radius: 7,
          color: "#ffffff",
          weight: 2,
          fillColor: f.properties.status === "confirmed" ? "#991b1b" : "#ea580c",
          fillOpacity: 0.95,
        }),
      onEachFeature: (f, layer) => {
        const p = f.properties;
        const typeLabel = INCIDENT_TYPE_LABELS[p.type] || p.type;
        layer.bindPopup(
          `<b>Incident (${escapeHtml(p.status)})</b><br>Type: ${escapeHtml(typeLabel)}<br>${escapeHtml(
            p.description || "No description"
          )}<br><small>${escapeHtml(p.created_at)}</small>`
        );
      },
    }).addTo(groups.incidents);
  }, [layersData]);

  // Sync layer visibility toggles
  useEffect(() => {
    const map = mapRef.current;
    const groups = groupsRef.current;
    if (!map || !groups) return;

    Object.entries(visibleLayers).forEach(([key, isVisible]) => {
      const group = groups[key];
      if (!group) return;
      if (isVisible && !map.hasLayer(group)) {
        map.addLayer(group);
      } else if (!isVisible && map.hasLayer(group)) {
        map.removeLayer(group);
      }
    });
  }, [visibleLayers]);

  // Sync user selection + active route
  useEffect(() => {
    const map = mapRef.current;
    const groups = groupsRef.current;
    if (!map || !groups) return;

    groups.route.clearLayers();
    if (!selectedPoint) return;

    const originMarker = L.circleMarker([selectedPoint.lat, selectedPoint.lon], {
      radius: 8,
      color: "#ffffff",
      weight: 3,
      fillColor: "#0284c7",
      fillOpacity: 1,
    })
      .addTo(groups.route)
      .bindPopup("<b>Selected Location</b>");

    if (evacResult?.route_found && evacResult?.route?.geometry) {
      // White outer casing for contrast over OSM street labels
      L.geoJSON(evacResult.route.geometry, {
        style: { color: "#ffffff", weight: 8, opacity: 0.9 },
      }).addTo(groups.route);

      const routeLine = L.geoJSON(evacResult.route.geometry, {
        style: { color: "#0284c7", weight: 5, opacity: 0.95 },
      }).addTo(groups.route);

      if (evacResult.shelter) {
        L.circleMarker([evacResult.shelter.lat, evacResult.shelter.lon], {
          radius: 13,
          color: "#16a34a",
          weight: 3,
          fillOpacity: 0.12,
        })
          .addTo(groups.route)
          .bindPopup(`<b>Destination Shelter</b><br>${escapeHtml(evacResult.shelter.name)}`);
      }

      map.fitBounds(routeLine.getBounds(), { padding: [52, 52] });
    } else {
      originMarker.openPopup();
    }
  }, [selectedPoint, evacResult]);

  // Center map when user chooses a settlement or GPS
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusCoords) return;
    map.setView([focusCoords.lat, focusCoords.lon], 16);
  }, [focusCoords]);

  // Temporary pin for Report / Admin tabs
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tempPinRef.current) {
      map.removeLayer(tempPinRef.current);
      tempPinRef.current = null;
    }

    if (tempPin) {
      tempPinRef.current = L.circleMarker([tempPin.lat, tempPin.lon], {
        radius: 9,
        color: "#ffffff",
        weight: 2.5,
        fillColor: activeTab === "report" ? "#ea580c" : "#4f46e5",
        fillOpacity: 1,
      })
        .addTo(map)
        .bindPopup(activeTab === "report" ? "Incident Pin" : "New Shelter Pin")
        .openPopup();
    }
  }, [tempPin, activeTab]);

  function handleResetView() {
    mapRef.current?.setView(ZOMBA_CENTER, DEFAULT_ZOOM);
  }

  return (
    <div className="map-wrapper">
      <div
        ref={containerRef}
        className={`map-canvas ${activeTab !== "evacuate" ? "crosshair" : ""}`}
        aria-label="Interactive Zomba District flood risk map"
      />

      {activeTab !== "evacuate" && (
        <div className="map-mode-banner" role="status">
          <MapPin size={15} />
          <span>
            {activeTab === "report"
              ? "Click anywhere on the map to place the incident pin"
              : "Click anywhere on the map to place the new shelter pin"}
          </span>
        </div>
      )}

      <button
        type="button"
        className="map-reset-btn"
        onClick={handleResetView}
        title="Reset map view to Zomba Town"
      >
        <Compass size={15} />
        <span>Reset View</span>
      </button>
    </div>
  );
}
