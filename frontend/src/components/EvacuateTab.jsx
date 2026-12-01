import { useState } from "react";
import {
  LocateFixed,
  X,
  Layers,
  ChevronDown,
  ChevronUp,
  MapPin,
  Clock,
  Route,
  Building2,
  AlertCircle,
  Loader2,
} from "lucide-react";
import {
  LAYER_CONFIG,
  RISK_META,
  SHELTER_TYPE_LABELS,
  formatDistance,
} from "../constants/mapConfig.js";

export default function EvacuateTab({
  settlements,
  selectedSettlement,
  onSelectSettlement,
  onUseGps,
  gpsLoading,
  onClearRoute,
  hasActiveSelection,
  evacLoading,
  evacError,
  evacResult,
  visibleLayers,
  onToggleLayer,
  stats,
  statsError,
}) {
  const [layersOpen, setLayersOpen] = useState(true);

  const riskLevel = evacResult?.risk?.risk_level;
  const displayRiskLevel = riskLevel || "unknown";
  const riskStyleKey = RISK_META[displayRiskLevel] ? displayRiskLevel : "unknown";
  const riskInfo = RISK_META[displayRiskLevel] || null;
  const inFloodZone = evacResult?.risk?.in_flood_zone;
  const riverDistance = evacResult?.risk?.river_distance_m;
  const assessmentStatus =
    evacResult?.assessment_status ?? evacResult?.risk?.assessment_status ?? null;
  const roadFloodStatus =
    evacResult?.road_flood_status ?? evacResult?.route?.road_flood_status ?? null;

  return (
    <div className="tab-content" role="tabpanel">
      <p className="hint">
        Click anywhere on the map, use GPS, or choose a settlement to check flood risk and route to the nearest safe shelter.
      </p>

      <div className="btn-row">
        <button
          type="button"
          className="btn primary"
          onClick={onUseGps}
          disabled={gpsLoading || evacLoading}
        >
          {gpsLoading ? (
            <>
              <Loader2 size={15} className="spin" />
              <span>Locating...</span>
            </>
          ) : (
            <>
              <LocateFixed size={15} />
              <span>Use My GPS</span>
            </>
          )}
        </button>

        {hasActiveSelection && (
          <button type="button" className="btn secondary" onClick={onClearRoute}>
            <X size={15} />
            <span>Clear</span>
          </button>
        )}
      </div>

      <div className="field-group">
        <label className="field-label" htmlFor="settlement-select">
          Jump to settlement
        </label>
        <select
          id="settlement-select"
          className="input"
          value={selectedSettlement}
          onChange={(e) => onSelectSettlement(e.target.value)}
        >
          <option value="">-- Select a settlement --</option>
          {settlements.map((s) => (
            <option key={s.id} value={`${s.lat},${s.lon}`}>
              {s.name} (Risk unverified)
            </option>
          ))}
        </select>
      </div>

      {evacLoading && (
        <div className="card status-loading" aria-live="polite">
          <Loader2 size={16} className="spin" />
          <span>Evaluating flood risk and computing safest road route...</span>
        </div>
      )}

      {!evacLoading && evacError && (
        <div className="card card-error" role="alert">
          <AlertCircle size={16} />
          <div>
            <strong>Unable to evaluate location</strong>
            <p>{evacError}</p>
          </div>
        </div>
      )}

      {!evacLoading && !evacError && evacResult && (
        <div className={`card result-card risk-border-${riskStyleKey}`} aria-live="polite">
          <div className="result-header">
            <span className="result-title">Flood Risk Assessment</span>
            <span className={`badge ${riskStyleKey}`}>{displayRiskLevel}</span>
          </div>

          {riskInfo && <p className="risk-guidance">{riskInfo.guidance}</p>}

          <div className="metrics-grid">
            <div className="metric-tile">
              <span className="metric-label">Flood Zone</span>
              <strong className="metric-value">
                {inFloodZone === true
                  ? "Inside"
                  : inFloodZone === false
                    ? "Outside"
                    : "Unknown"}
              </strong>
            </div>
            <div className="metric-tile">
              <span className="metric-label">Nearest River</span>
              <strong className="metric-value">
                {riverDistance !== null && riverDistance !== undefined
                  ? formatDistance(riverDistance)
                  : "N/A"}
              </strong>
            </div>
            {assessmentStatus && (
              <div className="metric-tile">
                <span className="metric-label">Assessment Status</span>
                <strong className="metric-value">{assessmentStatus}</strong>
              </div>
            )}
            {roadFloodStatus && (
              <div className="metric-tile">
                <span className="metric-label">Road Flood Status</span>
                <strong className="metric-value">{roadFloodStatus}</strong>
              </div>
            )}
          </div>

          {assessmentStatus === "partial" && (
            <div className="status-caution" role="note">
              <AlertCircle size={15} />
              <span>
                This assessment is partial and uses incomplete verified flood-hazard information.
              </span>
            </div>
          )}

          {evacResult.route_found && evacResult.route ? (
            <div className="shelter-callout">
              <div className="shelter-callout-title">
                <Building2 size={15} />
                <span>{evacResult.shelter.name}</span>
              </div>
              <div className="shelter-meta">
                <span>
                  <MapPin size={13} />{" "}
                  {SHELTER_TYPE_LABELS[evacResult.shelter.type] || evacResult.shelter.type}
                </span>
                <span>
                  <Route size={13} /> {formatDistance(evacResult.route.distance_m)}
                </span>
                <span>
                  <Clock size={13} /> ~{evacResult.route.estimated_walk_min} min walk
                </span>
              </div>
            </div>
          ) : (
            <div className="route-warning">
              <AlertCircle size={15} />
              <span>{evacResult.message}</span>
            </div>
          )}

          {roadFloodStatus === "unknown" && (
            <div className="status-caution" role="note">
              <AlertCircle size={15} />
              <span>
                Road-level flood conditions have not been verified, so any route shown must not be treated as flood-safe.
              </span>
            </div>
          )}
        </div>
      )}

      <div className="card">
        <button
          type="button"
          className="collapse-header"
          aria-expanded={layersOpen}
          onClick={() => setLayersOpen((o) => !o)}
        >
          <span className="collapse-title">
            <Layers size={15} />
            <span>Map Layers &amp; Legend</span>
          </span>
          {layersOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {layersOpen && (
          <div className="layers-list">
            {LAYER_CONFIG.map((layer) => (
              <label key={layer.key} className="layer-item">
                <input
                  type="checkbox"
                  checked={Boolean(visibleLayers[layer.key])}
                  onChange={(e) => onToggleLayer(layer.key, e.target.checked)}
                />
                <span className={`swatch ${layer.swatchClass}`} aria-hidden="true" />
                <span className="layer-text">
                  <strong>{layer.label}</strong>
                  <small>{layer.detail}</small>
                </span>
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h3 className="card-heading">District Summary</h3>
        {statsError ? (
          <p className="muted error-text">{statsError}</p>
        ) : !stats ? (
          <p className="muted">Loading summary...</p>
        ) : (
          <div className="stack">
            <div className="stats-rows">
              {Array.isArray(stats.risk_by_class) && stats.risk_by_class.length ? (
                stats.risk_by_class.map((r) => {
                  const rawRisk = r?.risk_class;
                  const badgeKey =
                    rawRisk && ["high", "medium", "low", "unknown"].includes(rawRisk)
                      ? rawRisk
                      : "unknown";
                  const riskLabel = rawRisk || "Unknown";
                  const popText =
                    r?.population !== null && r?.population !== undefined
                      ? `${Number(r.population).toLocaleString()} people`
                      : "population unknown";
                  return (
                    <div key={rawRisk ?? "unknown"} className="stats-row">
                      <span className={`badge ${badgeKey}`}>{riskLabel}</span>
                      <span>
                        {r.settlement_count} settlement{r.settlement_count === 1 ? "" : "s"} (
                        {popText})
                      </span>
                    </div>
                  );
                })
              ) : (
                <span className="muted">No settlement data loaded.</span>
              )}
            </div>
            <div className="stats-divider" />
            <div className="stats-kpis">
              <div>
                <span className="metric-label">Open Safe Shelters</span>
                <strong>
                  {stats.shelters?.open_safe_shelters ?? 0} / {stats.shelters?.total_shelters ?? 0}
                </strong>
              </div>
              <div>
                <span className="metric-label">Active Incidents</span>
                <strong>
                  {stats.incidents?.confirmed_incidents ?? 0} confirmed ·{" "}
                  {stats.incidents?.pending_incidents ?? 0} pending
                </strong>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
