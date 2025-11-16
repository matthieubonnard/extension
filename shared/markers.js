export const MarkerCategory = {
  FEATURE: "feature",
  BUSINESS_DATA: "business_data"
};

export const MarkerSource = {
  DOM_TEXT: "dom_text",
  DOM_ATTRIBUTE: "dom_attribute",
  DOM_CLASS: "dom_class",
  DOM_HEADING: "dom_heading",
  DOM_FORM_STRUCTURE: "dom_form_structure",
  DOM_LINK: "dom_link",
  URL: "url",
  NETWORK_REST: "network_rest",
  NETWORK_GRAPHQL: "network_graphql",
  NETWORK_WS: "network_ws",
  ANALYTICS: "analytics",
  LOCAL_STORAGE: "local_storage",
  SESSION_STORAGE: "session_storage",
  INDEXED_DB: "indexeddb",
  COOKIE: "cookie",
  JS_GLOBAL: "js_global",
  I18N: "i18n",
  HTTP_HEADER: "http_header"
};

const DEFAULT_CONFIDENCE = 0.6;

export function makeMarker({
  id,
  category,
  source,
  label,
  description = "",
  location,
  context,
  confidence = DEFAULT_CONFIDENCE,
  timestamp,
  payload = null
}) {
  return {
    id: id ?? generateMarkerId({ category, source, label, location }),
    category,
    source,
    label,
    description,
    location,
    context,
    confidence,
    timestamp: timestamp ?? Date.now(),
    payload
  };
}

export function generateMarkerId({ category, source, label, location }) {
  const input = `${category}:${source}:${label ?? ""}:${location ?? ""}`;
  return `m_${hashString(input)}`;
}

function hashString(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

export function mergeMarkers(existing = [], incoming = []) {
  const next = new Map(existing.map((marker) => [marker.id, marker]));
  incoming.forEach((marker) => {
    next.set(marker.id, marker);
  });
  return Array.from(next.values());
}

export function sortMarkers(markers = []) {
  return [...markers].sort((a, b) => b.timestamp - a.timestamp);
}

