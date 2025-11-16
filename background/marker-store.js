import { mergeMarkers, sortMarkers } from "../shared/markers.js";

const EXCLUDED_SOURCES = new Set(["network_graphql", "network_ws"]);

const markerStore = new Map();

export function upsertMarkers(tabId, markers = []) {
  const filtered = filterMarkers(markers);
  if (typeof tabId !== "number" || tabId < 0 || !filtered.length) {
    return;
  }
  const existing = markerStore.get(tabId) ?? [];
  const merged = mergeMarkers(existing, filtered);
  markerStore.set(tabId, merged);
}

export function getMarkers(tabId) {
  const raw = markerStore.get(tabId) ?? [];
  const filtered = filterMarkers(raw);
  if (filtered.length !== raw.length) {
    markerStore.set(tabId, filtered);
  }
  return sortMarkers(filtered);
}

export function removeTab(tabId) {
  markerStore.delete(tabId);
}

export function clearAll() {
  markerStore.clear();
}

function filterMarkers(markers = []) {
  return markers.filter((marker) => !EXCLUDED_SOURCES.has(marker?.source));
}

