import { Navigation, AlertTriangle, ShieldCheck } from "lucide-react";

const TABS = [
  { id: "evacuate", label: "Check & Route", icon: Navigation },
  { id: "report", label: "Report", icon: AlertTriangle },
  { id: "admin", label: "Admin", icon: ShieldCheck },
];

export default function SidebarHeader({ activeTab, onTabChange, backendOffline }) {
  return (
    <div className="sidebar-top">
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

      {backendOffline && (
        <div className="banner-error" role="alert">
          API unreachable. Start the backend (`docker compose up`) to load live Zomba layers and routing.
        </div>
      )}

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
    </div>
  );
}
