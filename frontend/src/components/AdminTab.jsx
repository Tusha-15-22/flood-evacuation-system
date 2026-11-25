import { useEffect, useState } from "react";
import {
  Lock,
  Eye,
  EyeOff,
  RefreshCw,
  Plus,
  MapPin,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from "lucide-react";
import {
  fetchIncidents,
  updateIncidentStatus,
  createShelter,
  updateShelter,
  deleteShelter,
} from "../api/client.js";
import { INCIDENT_TYPE_LABELS, SHELTER_TYPE_LABELS } from "../constants/mapConfig.js";

const STORAGE_KEY = "zomba_admin_key";

export default function AdminTab({
  shelters,
  pickedCoords,
  onClearPickedCoords,
  onDataChanged,
}) {
  const [adminKey, setAdminKey] = useState(() => sessionStorage.getItem(STORAGE_KEY) || "");
  const [showKey, setShowKey] = useState(false);

  const [incidents, setIncidents] = useState([]);
  const [incidentFilter, setIncidentFilter] = useState("all");
  const [loadingLists, setLoadingLists] = useState(false);
  const [listError, setListError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const [shelterName, setShelterName] = useState("");
  const [shelterType, setShelterType] = useState("school");
  const [shelterBusy, setShelterBusy] = useState(false);
  const [shelterFeedback, setShelterFeedback] = useState(null);

  function handleKeyChange(value) {
    setAdminKey(value);
    if (value) {
      sessionStorage.setItem(STORAGE_KEY, value);
    } else {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  }

  async function loadIncidentsList() {
    setLoadingLists(true);
    setListError(null);
    try {
      const data = await fetchIncidents();
      setIncidents(data);
    } catch (err) {
      setListError(err.message);
    } finally {
      setLoadingLists(false);
    }
  }

  useEffect(() => {
    loadIncidentsList();
  }, []);

  async function handleRefresh() {
    await Promise.all([loadIncidentsList(), onDataChanged()]);
  }

  async function handleIncidentAction(id, status) {
    if (!adminKey.trim()) {
      setListError("Enter the admin passcode first.");
      return;
    }
    setBusyId(`inc-${id}`);
    setListError(null);
    try {
      await updateIncidentStatus(id, status, adminKey);
      await handleRefresh();
    } catch (err) {
      setListError(`Admin action failed: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleShelter(shelter) {
    if (!adminKey.trim()) {
      setListError("Enter the admin passcode first.");
      return;
    }
    setBusyId(`sh-${shelter.id}`);
    setListError(null);
    try {
      await updateShelter(shelter.id, { is_open: !shelter.is_open }, adminKey);
      await handleRefresh();
    } catch (err) {
      setListError(`Shelter update failed: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteShelter(shelter) {
    if (!adminKey.trim()) {
      setListError("Enter the admin passcode first.");
      return;
    }
    if (!window.confirm(`Delete shelter "${shelter.name}"?`)) return;

    setBusyId(`sh-${shelter.id}`);
    setListError(null);
    try {
      await deleteShelter(shelter.id, adminKey);
      await handleRefresh();
    } catch (err) {
      setListError(`Delete failed: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddShelter(e) {
    e.preventDefault();
    if (!adminKey.trim()) {
      setShelterFeedback({ ok: false, text: "Enter the admin passcode above first." });
      return;
    }
    if (!pickedCoords) {
      setShelterFeedback({ ok: false, text: "Click on the map to pick shelter coordinates." });
      return;
    }

    setShelterBusy(true);
    setShelterFeedback(null);
    try {
      const created = await createShelter(
        {
          name: shelterName.trim(),
          type: shelterType,
          lat: pickedCoords.lat,
          lon: pickedCoords.lon,
          is_open: true,
        },
        adminKey
      );
      setShelterName("");
      onClearPickedCoords();
      setShelterFeedback({
        ok: true,
        text: created.is_safe
          ? `Added "${created.name}" (verified outside flood zones).`
          : `Added "${created.name}", marked UNSAFE (inside a flood zone).`,
      });
      await handleRefresh();
    } catch (err) {
      setShelterFeedback({ ok: false, text: `Failed to add shelter: ${err.message}` });
    } finally {
      setShelterBusy(false);
    }
  }

  const filteredIncidents = incidents.filter((i) =>
    incidentFilter === "all" ? true : i.status === incidentFilter
  );

  return (
    <div className="tab-content" role="tabpanel">
      <div className="field-group">
        <label className="field-label" htmlFor="admin-key">
          <Lock size={12} /> Admin Passcode
        </label>
        <div className="btn-row">
          <div className="input-with-icon">
            <input
              id="admin-key"
              type={showKey ? "text" : "password"}
              className="input"
              placeholder="Enter admin passcode (see .env)"
              autoComplete="off"
              value={adminKey}
              onChange={(e) => handleKeyChange(e.target.value)}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label={showKey ? "Hide passcode" : "Show passcode"}
              onClick={() => setShowKey((s) => !s)}
            >
              {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <button
            type="button"
            className="btn secondary"
            onClick={handleRefresh}
            disabled={loadingLists}
          >
            <RefreshCw size={14} className={loadingLists ? "spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {listError && (
        <div className="feedback-banner err" role="alert">
          <AlertCircle size={15} />
          <span>{listError}</span>
        </div>
      )}

      <div className="card">
        <h3 className="card-heading">Add Shelter (click map to set pin)</h3>
        <form className="stack" onSubmit={handleAddShelter}>
          <div className={`coords-pill ${pickedCoords ? "picked" : ""}`}>
            <MapPin size={14} />
            <span>
              {pickedCoords
                ? `${pickedCoords.lat.toFixed(5)}, ${pickedCoords.lon.toFixed(5)}`
                : "Click map to pick shelter location"}
            </span>
          </div>

          <input
            className="input"
            placeholder="Shelter name (e.g. Zomba Secondary Hall)"
            value={shelterName}
            onChange={(e) => setShelterName(e.target.value)}
            minLength={2}
            maxLength={120}
            required
          />

          <select
            className="input"
            value={shelterType}
            onChange={(e) => setShelterType(e.target.value)}
          >
            {Object.entries(SHELTER_TYPE_LABELS).map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>

          <button type="submit" className="btn primary" disabled={shelterBusy}>
            {shelterBusy ? (
              <>
                <Loader2 size={15} className="spin" />
                <span>Adding Shelter...</span>
              </>
            ) : (
              <>
                <Plus size={15} />
                <span>Add Shelter</span>
              </>
            )}
          </button>

          {shelterFeedback && (
            <div className={`feedback-banner ${shelterFeedback.ok ? "ok" : "err"}`} role="status">
              {shelterFeedback.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
              <span>{shelterFeedback.text}</span>
            </div>
          )}
        </form>
      </div>

      <div className="card">
        <div className="card-header-row">
          <h3 className="card-heading">Incidents ({filteredIncidents.length})</h3>
          <div className="pill-filter" role="group" aria-label="Filter incidents">
            {["all", "reported", "confirmed"].map((f) => (
              <button
                key={f}
                type="button"
                className={`pill-btn ${incidentFilter === f ? "active" : ""}`}
                onClick={() => setIncidentFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="admin-list">
          {filteredIncidents.length === 0 ? (
            <p className="muted">No incidents matching filter.</p>
          ) : (
            filteredIncidents.map((inc) => {
              const isBusy = busyId === `inc-${inc.id}`;
              return (
                <div key={inc.id} className="admin-item">
                  <div className="admin-item-head">
                    <strong>
                      #{inc.id} {INCIDENT_TYPE_LABELS[inc.type] || inc.type}
                    </strong>
                    <span className={`status-tag status-${inc.status}`}>{inc.status}</span>
                  </div>
                  <p className="admin-desc">{inc.description || "No description provided."}</p>
                  <div className="btn-row">
                    {inc.status !== "confirmed" && (
                      <button
                        type="button"
                        className="btn small secondary"
                        disabled={isBusy}
                        onClick={() => handleIncidentAction(inc.id, "confirmed")}
                      >
                        Confirm
                      </button>
                    )}
                    {inc.status !== "resolved" && (
                      <button
                        type="button"
                        className="btn small secondary"
                        disabled={isBusy}
                        onClick={() => handleIncidentAction(inc.id, "resolved")}
                      >
                        Resolve
                      </button>
                    )}
                    {inc.status !== "rejected" && (
                      <button
                        type="button"
                        className="btn small danger"
                        disabled={isBusy}
                        onClick={() => handleIncidentAction(inc.id, "rejected")}
                      >
                        Reject
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="card">
        <h3 className="card-heading">Shelters ({shelters.length})</h3>
        <div className="admin-list">
          {shelters.length === 0 ? (
            <p className="muted">No shelters loaded.</p>
          ) : (
            shelters.map((sh) => {
              const isBusy = busyId === `sh-${sh.id}`;
              return (
                <div key={sh.id} className="admin-item">
                  <div className="admin-item-head">
                    <strong>{sh.name}</strong>
                    <span className={`status-tag ${sh.is_safe ? "status-safe" : "status-unsafe"}`}>
                      {sh.is_safe ? "Safe" : "Unsafe"}
                    </span>
                  </div>
                  <p className="admin-desc">
                    {SHELTER_TYPE_LABELS[sh.type] || sh.type} ·{" "}
                    <strong>{sh.is_open ? "Open" : "Closed"}</strong>
                  </p>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn small secondary"
                      disabled={isBusy}
                      onClick={() => handleToggleShelter(sh)}
                    >
                      {sh.is_open ? "Close Shelter" : "Open Shelter"}
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      disabled={isBusy}
                      onClick={() => handleDeleteShelter(sh)}
                    >
                      <Trash2 size={12} />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
