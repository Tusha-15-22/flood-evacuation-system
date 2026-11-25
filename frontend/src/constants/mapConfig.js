export const ZOMBA_CENTER = [-15.386, 35.320];
export const DEFAULT_ZOOM = 15;

export const RISK_META = {
  high: {
    label: "High Flood Risk",
    guidance: "Location lies inside a mapped flood zone. Evacuate toward the recommended safe shelter.",
    color: "#dc2626",
  },
  medium: {
    label: "Medium Flood Risk",
    guidance: "Location is within 250 m of a river channel. Stay alert and review your nearest safe route.",
    color: "#d97706",
  },
  low: {
    label: "Low Flood Risk",
    guidance: "Outside mapped flood zones and >250 m from rivers. Continue following official updates.",
    color: "#16a34a",
  },
};

export const LAYER_CONFIG = [
  {
    key: "flood",
    label: "Flood-prone zones",
    swatchClass: "swatch-flood",
    detail: "High-hazard inundation polygons",
  },
  {
    key: "rivers",
    label: "Rivers & tributaries",
    swatchClass: "swatch-river",
    detail: "Primary drainage channels",
  },
  {
    key: "blocked",
    label: "Flooded / blocked roads",
    swatchClass: "swatch-blocked",
    detail: "Excluded automatically from routing",
  },
  {
    key: "shelters",
    label: "Shelters",
    swatchClass: "swatch-shelter",
    detail: "Green = safe/open, grey = closed, red = unsafe",
  },
  {
    key: "settlements",
    label: "Settlements",
    swatchClass: "swatch-settlement",
    detail: "Colored by risk (red / amber / green)",
  },
  {
    key: "incidents",
    label: "Active incidents",
    swatchClass: "swatch-incident",
    detail: "Orange = pending, dark red = confirmed",
  },
];

export const INCIDENT_TYPE_LABELS = {
  flooded_road: "Flooded Road",
  damaged_bridge: "Damaged Bridge",
  person_needing_help: "Person Needing Help",
};

export const SHELTER_TYPE_LABELS = {
  school: "School",
  community_hall: "Community Hall",
  health_centre: "Health Centre",
  church: "Church / Hall",
};

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatDistance(meters) {
  if (meters === null || meters === undefined) return "N/A";
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km (${Math.round(meters)} m)`;
  }
  return `${Math.round(meters)} m`;
}
