import { Navigation, AlertTriangle, ShieldCheck, ChevronUp, ChevronDown } from "lucide-react";

const TABS = [
  { id: "evacuate", label: "Check & Route", icon: Navigation },
  { id: "report", label: "Report", icon: AlertTriangle },
  { id: "admin", label: "Admin", icon: ShieldCheck },
];

export default function SidebarHeader({
  activeTab,
  onTabChange,
  backendOffline,
  panelOpen,
  onTogglePanel,
}) {
  return (
    <div className="sidebar-top">
      <div className="topbar-main">
        <header className="brand">
          <div className="brand-badge" aria-hidden="true">
            <Navigation size={18} />
          </div>
          <div>
            <h1>Zomba Flood Evacuation</h1>
            <p className="subtitle">Spatial Risk &amp; Safe Routing Prototype</p>
          </div>
        </header>

        <div className="disclaimer" role="note">
          Decision-support prototype only. Always follow official DODMA / district directives.
        </div>

        <div className="topbar-actions">
          <nav className="tabs" role="tablist" aria-label="Application sections">
            {TABS.map(({ id, label, icon: Icon }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`tab-btn ${isActive ? "active" : ""}`}
                  onClick={() => onTabChange(id)}
                >
                  <Icon size={15} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            className="btn secondary panel-toggle-btn"
            onClick={onTogglePanel}
            aria-expanded={panelOpen}
            title={panelOpen ? "Hide side panel" : "Show side panel"}
          >
            {panelOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            <span>{panelOpen ? "Hide" : "Show"}</span>
          </button>
        </div>
      </div>

      {backendOffline && (
        <div className="banner-error" role="alert">
          API unreachable. Start the backend (`uvicorn app.main:app --reload --port 8000`) to load live Zomba layers and routing.
        </div>
      )}
    </div>
  );
}
