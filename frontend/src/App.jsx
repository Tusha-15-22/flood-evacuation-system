import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchLayers,
  fetchStats,
  evacuateLocation,
} from "./api/client.js";
import SidebarHeader from "./components/SidebarHeader.jsx";
import EvacuateTab from "./components/EvacuateTab.jsx";
import ReportTab from "./components/ReportTab.jsx";
import AdminTab from "./components/AdminTab.jsx";
import MapView from "./components/MapView.jsx";

export default function App() {
  const [activeTab, setActiveTab] = useState("evacuate");
  const [panelOpen, setPanelOpen] = useState(true);

  const [layersData, setLayersData] = useState(null);
  const [stats, setStats] = useState(null);
  const [statsError, setStatsError] = useState(null);
  const [backendOffline, setBackendOffline] = useState(false);

  const [visibleLayers, setVisibleLayers] = useState({
    flood: true,
    rivers: true,
    blocked: true,
    shelters: true,
    settlements: true,
    incidents: true,
  });

  // Evacuate tab state
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [focusCoords, setFocusCoords] = useState(null);
  const [selectedSettlement, setSelectedSettlement] = useState("");
  const [evacLoading, setEvacLoading] = useState(false);
  const [evacError, setEvacError] = useState(null);
  const [evacResult, setEvacResult] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);

  // Pin-picking state for Report & Admin tabs
  const [incidentPin, setIncidentPin] = useState(null);
  const [shelterPin, setShelterPin] = useState(null);

  const refreshOperationalData = useCallback(async () => {
    try {
      const [layersRes, statsRes] = await Promise.all([fetchLayers(), fetchStats()]);
      setLayersData(layersRes);
      setStats(statsRes);
      setStatsError(null);
      setBackendOffline(false);
    } catch (err) {
      setBackendOffline(true);
      setStatsError(err.message);
    }
  }, []);

  useEffect(() => {
    refreshOperationalData();
  }, [refreshOperationalData]);

  const settlements = useMemo(() => {
    const features = layersData?.settlements?.features || [];
    return features.map((f) => ({
      id: f.properties.id,
      name: f.properties.name,
      risk_class: f.properties.risk_class,
      lat: f.geometry.coordinates[1],
      lon: f.geometry.coordinates[0],
    }));
  }, [layersData]);

  const shelters = useMemo(() => {
    const features = layersData?.shelters?.features || [];
    return features.map((f) => ({ ...f.properties }));
  }, [layersData]);

  async function runEvaluation(lat, lon, shouldFocus = false) {
    setSelectedPoint({ lat, lon });
    if (shouldFocus) setFocusCoords({ lat, lon, ts: Date.now() });
    setEvacLoading(true);
    setEvacError(null);

    try {
      const result = await evacuateLocation(lat, lon);
      setEvacResult(result);
    } catch (err) {
      setEvacResult(null);
      setEvacError(err.message);
    } finally {
      setEvacLoading(false);
    }
  }

  function handleMapClick(lat, lon) {
    if (activeTab === "evacuate") {
      setSelectedSettlement("");
      runEvaluation(lat, lon, false);
    } else if (activeTab === "report") {
      setIncidentPin({ lat, lon });
    } else if (activeTab === "admin") {
      setShelterPin({ lat, lon });
    }
  }

  function handleSelectSettlement(value) {
    setSelectedSettlement(value);
    if (!value) return;
    const [lat, lon] = value.split(",").map(Number);
    runEvaluation(lat, lon, true);
  }

  function handleUseGps() {
    if (!navigator.geolocation) {
      setEvacError("Geolocation is not supported by your browser.");
      return;
    }
    setGpsLoading(true);
    setEvacError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLoading(false);
        setSelectedSettlement("");
        runEvaluation(pos.coords.latitude, pos.coords.longitude, true);
      },
      (err) => {
        setGpsLoading(false);
        setEvacError(`Unable to read GPS location: ${err.message}`);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  function handleClearRoute() {
    setSelectedPoint(null);
    setSelectedSettlement("");
    setEvacResult(null);
    setEvacError(null);
  }

  function handleTabChange(nextTab) {
    setActiveTab(nextTab);
    setPanelOpen(true);
    if (nextTab === "evacuate") {
      setIncidentPin(null);
      setShelterPin(null);
    }
  }

  function handleToggleLayer(key, checked) {
    setVisibleLayers((prev) => ({ ...prev, [key]: checked }));
  }

  const activeTempPin =
    activeTab === "report" ? incidentPin : activeTab === "admin" ? shelterPin : null;

  return (
    <div className="app-shell">
      <div className="topbar">
        <SidebarHeader
          activeTab={activeTab}
          onTabChange={handleTabChange}
          backendOffline={backendOffline}
          panelOpen={panelOpen}
          onTogglePanel={() => setPanelOpen((open) => !open)}
        />
      </div>

      <div className="workspace-body">
        {panelOpen && (
          <aside className="sidebar">
            <div className="sidebar-scroll">
              {activeTab === "evacuate" && (
                <EvacuateTab
                  settlements={settlements}
                  selectedSettlement={selectedSettlement}
                  onSelectSettlement={handleSelectSettlement}
                  onUseGps={handleUseGps}
                  gpsLoading={gpsLoading}
                  onClearRoute={handleClearRoute}
                  hasActiveSelection={Boolean(selectedPoint || evacResult || evacError)}
                  evacLoading={evacLoading}
                  evacError={evacError}
                  evacResult={evacResult}
                  visibleLayers={visibleLayers}
                  onToggleLayer={handleToggleLayer}
                  stats={stats}
                  statsError={statsError}
                />
              )}

              {activeTab === "report" && (
                <ReportTab
                  pickedCoords={incidentPin}
                  onPickGpsCoords={(coords) => {
                    setIncidentPin(coords);
                    setFocusCoords({ ...coords, ts: Date.now() });
                  }}
                  onClearPickedCoords={() => setIncidentPin(null)}
                  onSubmitted={refreshOperationalData}
                />
              )}

              {activeTab === "admin" && (
                <AdminTab
                  shelters={shelters}
                  pickedCoords={shelterPin}
                  onClearPickedCoords={() => setShelterPin(null)}
                  onDataChanged={refreshOperationalData}
                />
              )}
            </div>
          </aside>
        )}

        <main className="map-pane">
          <MapView
            activeTab={activeTab}
            layersData={layersData}
            visibleLayers={visibleLayers}
            selectedPoint={selectedPoint}
            evacResult={evacResult}
            tempPin={activeTempPin}
            onMapClick={handleMapClick}
            focusCoords={focusCoords}
          />
        </main>
      </div>
    </div>
  );
}
