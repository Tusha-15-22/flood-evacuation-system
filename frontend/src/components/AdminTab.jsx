import { useCallback, useEffect, useRef, useState } from "react";
import {
  Lock,
  Unlock,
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
  const [verifiedKey, setVerifiedKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState(null);

  const [incidents, setIncidents] = useState([]);
  const [incidentFilter, setIncidentFilter] = useState("all");
  const [loadingLists, setLoadingLists] = useState(false);
  const [listError, setListError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const [shelterName, setShelterName] = useState("");
  const [shelterType, setShelterType] = useState("school");
  const [shelterBusy, setShelterBusy] = useState(false);
  const [shelterFeedback, setShelterFeedback] = useState(null);

  const isUnlocked = Boolean(verifiedKey);
  const onClearPickedCoordsRef = useRef(onClearPickedCoords);
  onClearPickedCoordsRef.current = onClearPickedCoords;

  const lockDashboard = useCallback(
    (message = null, keepTypedKey = false) => {
      sessionStorage.removeItem(STORAGE_KEY);
      setVerifiedKey("");
      setIncidents([]);
      setListError(null);
      setShelterFeedback(null);
      setAuthError(message);
      if (!keepTypedKey) {
        setAdminKey("");
      }
      onClearPickedCoordsRef.current?.();
    },
    []
  );

  function handleKeyChange(value) {
    setAdminKey(value);
    setAuthError(null);
    if (!value.trim()) {
      lockDashboard(null, false);
      return;
    }
    if (verifiedKey && value.trim() !== verifiedKey) {
      lockDashboard(null, true);
    }
  }

  async function verifyAndLoadIncidents(candidateKey, { isStored = false } = {}) {
    const trimmed = candidateKey.trim();
    if (!trimmed) {
      setAuthError("Enter the admin passcode first.");
      return false;
    }

    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await fetchIncidents(trimmed);
      sessionStorage.setItem(STORAGE_KEY, trimmed);
      setAdminKey(trimmed);
      setVerifiedKey(trimmed);
      setIncidents(Array.isArray(data) ? data : []);
      setListError(null);
      return true;
    } catch (err) {
      const message =
        err.status === 401
          ? isStored
            ? "Saved admin passcode is invalid or expired. Please enter the passcode again."
            : "Invalid admin passcode. Please try again."
          : err.message;
      lockDashboard(message, !isStored);
      return false;
    } finally {
      setAuthBusy(false);
    }
  }

  useEffect(() => {
    const savedKey = (sessionStorage.getItem(STORAGE_KEY) || "").trim();
    if (!savedKey) return;

    let cancelled = false;
    setAuthBusy(true);
    setAuthError(null);
    fetchIncidents(savedKey)
      .then((data) => {
        if (cancelled) return;
        setAdminKey(savedKey);
        setVerifiedKey(savedKey);
        setIncidents(Array.isArray(data) ? data : []);
        setListError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        const message =
          err.status === 401
            ? "Saved admin passcode is invalid or expired. Please enter the passcode again."
            : err.message;
        lockDashboard(message, false);
      })
      .finally(() => {
        if (!cancelled) setAuthBusy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [lockDashboard]);

  async function loadIncidentsList(activeKey = verifiedKey) {
    if (!activeKey) return;
    setLoadingLists(true);
    setListError(null);
    try {
      const data = await fetchIncidents(activeKey);
      setIncidents(Array.isArray(data) ? data : []);
    } catch (err) {
      if (err.status === 401) {
        lockDashboard("Admin passcode is invalid or expired. Please unlock again.");
        return;
      }
      setListError(err.message);
    } finally {
      setLoadingLists(false);
    }
  }

  async function handleUnlock(e) {
    e.preventDefault();
    await verifyAndLoadIncidents(adminKey, { isStored: false });
  }

  function handleLock() {
    lockDashboard(null, false);
  }

  async function handleRefresh() {
    await Promise.all([loadIncidentsList(verifiedKey), onDataChanged()]);
  }

  async function handleIncidentAction(id, status) {
    if (!verifiedKey) {
      lockDashboard("Unlock the admin dashboard first.");
      return;
    }
    setBusyId(`inc-${id}`);
    setListError(null);
    try {
      await updateIncidentStatus(id, status, verifiedKey);
      await handleRefresh();
    } catch (err) {
      if (err.status === 401) {
        lockDashboard("Admin passcode is invalid or expired. Please unlock again.");
        return;
      }
      setListError(`Admin action failed: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleShelter(shelter) {
    if (!verifiedKey) {
      lockDashboard("Unlock the admin dashboard first.");
      return;
    }
    setBusyId(`sh-${shelter.id}`);
    setListError(null);
    try {
      await updateShelter(shelter.id, { is_open: !shelter.is_open }, verifiedKey);
      await handleRefresh();
    } catch (err) {
      if (err.status === 401) {
        lockDashboard("Admin passcode is invalid or expired. Please unlock again.");
        return;
      }
      setListError(`Shelter update failed: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteShelter(shelter) {
    if (!verifiedKey) {
      lockDashboard("Unlock the admin dashboard first.");
      return;
    }
    if (!window.confirm(`Delete shelter "${shelter.name}"?`)) return;

    setBusyId(`sh-${shelter.id}`);
    setListError(null);
    try {
      await deleteShelter(shelter.id, verifiedKey);
      await handleRefresh();
    } catch (err) {
      if (err.status === 401) {
        lockDashboard("Admin passcode is invalid or expired. Please unlock again.");
        return;
      }
      setListError(`Delete failed: ${err.message}`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddShelter(e) {
    e.preventDefault();
    if (!verifiedKey) {
      lockDashboard("Unlock the admin dashboard first.");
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
        verifiedKey
      );
      setShelterName("");
      onClearPickedCoords();
      const isVerified = created.verification_status === "verified";
      const verificationLabel = created.verification_status || "unverified";
      setShelterFeedback({
        ok: true,
        text: isVerified
          ? created.is_safe === true
            ? `Added "${created.name}" (verification status: ${verificationLabel}; safe).`
            : `Added "${created.name}" (verification status: ${verificationLabel}; marked unsafe).`
          : `Added "${created.name}" (verification status: ${verificationLabel}; not marked safe until independently verified).`,
      });
      await handleRefresh();
    } catch (err) {
      if (err.status === 401) {
        lockDashboard("Admin passcode is invalid or expired. Please unlock again.");
        return;
      }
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
      <form className="field-group" onSubmit={handleUnlock}>
        <label className="field-label" htmlFor="admin-key">
          {isUnlocked ? <Unlock size={12} /> : <Lock size={12} />} Admin Passcode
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
          {!isUnlocked ? (
            <button
              type="submit"
              className="btn primary"
              style={{ flex: "0 0 auto" }}
              disabled={authBusy}
            >
              {authBusy ? (
                <>
                  <Loader2 size={14} className="spin" />
                  <span>Verifying...</span>
                </>
              ) : (
                <>
                  <Unlock size={14} />
                  <span>Unlock</span>
                </>
              )}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn secondary"
                onClick={handleRefresh}
                disabled={loadingLists}
              >
                <RefreshCw size={14} className={loadingLists ? "spin" : ""} />
                <span>Refresh</span>
              </button>
              <button type="button" className="btn secondary" onClick={handleLock}>
                <Lock size={14} />
                <span>Lock</span>
              </button>
            </>
          )}
        </div>
      </form>

      {authError && (
        <div className="feedback-banner err" role="alert">
          <AlertCircle size={15} />
          <span>{authError}</span>
        </div>
      )}

      {!isUnlocked ? (
        <div className="card">
          <h3 className="card-heading">Administrator Access Locked</h3>
          <p className="muted">
            Enter the district admin passcode and click Unlock to review incident reports and manage shelters.
          </p>
        </div>
      ) : (
        <>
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
                  const isVerified = sh.verification_status === "verified";
                  const verificationLabel = sh.verification_status || "unverified";
                  const safetyTag = !isVerified
                    ? { cls: "status-reported", label: "Unverified" }
                    : sh.is_safe === true
                      ? { cls: "status-safe", label: "Verified Safe" }
                      : sh.is_safe === false
                        ? { cls: "status-unsafe", label: "Unsafe" }
                        : { cls: "status-rejected", label: "Safety Unknown" };
                  return (
                    <div key={sh.id} className="admin-item">
                      <div className="admin-item-head">
                        <strong>{sh.name}</strong>
                        <span className={`status-tag ${safetyTag.cls}`}>
                          {safetyTag.label}
                        </span>
                      </div>
                      <p className="admin-desc">
                        {SHELTER_TYPE_LABELS[sh.type] || sh.type} ·{" "}
                        <strong>{sh.is_open ? "Open" : "Closed"}</strong> ·{" "}
                        <span>Verification: {verificationLabel}</span>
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
        </>
      )}
    </div>
  );
}
