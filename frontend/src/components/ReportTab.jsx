import { useState } from "react";
import { MapPin, Send, LocateFixed, CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { submitIncident } from "../api/client.js";
import { INCIDENT_TYPE_LABELS } from "../constants/mapConfig.js";

export default function ReportTab({ pickedCoords, onPickGpsCoords, onClearPickedCoords, onSubmitted }) {
  const [type, setType] = useState("flooded_road");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  function handleUseGpsForPin() {
    if (!navigator.geolocation) {
      setFeedback({ ok: false, text: "Geolocation is not supported by your browser." });
      return;
    }
    setGpsBusy(true);
    setFeedback(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsBusy(false);
        onPickGpsCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude });
      },
      (err) => {
        setGpsBusy(false);
        setFeedback({ ok: false, text: `Unable to read GPS location: ${err.message}` });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!pickedCoords) {
      setFeedback({ ok: false, text: "Click on the map (or use GPS) to place the incident pin first." });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      await submitIncident({
        lat: pickedCoords.lat,
        lon: pickedCoords.lon,
        type,
        description: description.trim(),
      });
      setDescription("");
      onClearPickedCoords();
      setFeedback({
        ok: true,
        text: "Incident submitted and queued for district admin confirmation.",
      });
      await onSubmitted();
    } catch (err) {
      setFeedback({ ok: false, text: `Submission failed: ${err.message}` });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="tab-content" role="tabpanel">
      <p className="hint">
        Report road blockages, damaged bridges, or residents needing assistance. Confirmed reports automatically reroute evacuees.
      </p>

      <form className="stack" onSubmit={handleSubmit}>
        <div className="field-group">
          <div className="label-row">
            <span className="field-label">1. Incident Location</span>
            <button
              type="button"
              className="btn-link"
              onClick={handleUseGpsForPin}
              disabled={gpsBusy}
            >
              <LocateFixed size={13} />
              <span>{gpsBusy ? "Reading GPS..." : "Use GPS"}</span>
            </button>
          </div>
          <div className={`coords-pill ${pickedCoords ? "picked" : ""}`}>
            <MapPin size={14} />
            <span>
              {pickedCoords
                ? `${pickedCoords.lat.toFixed(5)}, ${pickedCoords.lon.toFixed(5)}`
                : "Click anywhere on the map to drop pin"}
            </span>
          </div>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="incident-type">
            2. Incident Type
          </label>
          <select
            id="incident-type"
            className="input"
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            {Object.entries(INCIDENT_TYPE_LABELS).map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <div className="label-row">
            <label className="field-label" htmlFor="incident-desc">
              3. Description
            </label>
            <span className="char-count">{description.length} / 500</span>
          </div>
          <textarea
            id="incident-desc"
            className="input"
            rows={3}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Culvert overflow blocking both lanes near bridge"
          />
        </div>

        <button type="submit" className="btn primary" disabled={submitting}>
          {submitting ? (
            <>
              <Loader2 size={15} className="spin" />
              <span>Submitting...</span>
            </>
          ) : (
            <>
              <Send size={15} />
              <span>Submit Incident Report</span>
            </>
          )}
        </button>

        {feedback && (
          <div className={`feedback-banner ${feedback.ok ? "ok" : "err"}`} role="status">
            {feedback.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
            <span>{feedback.text}</span>
          </div>
        )}
      </form>
    </div>
  );
}
