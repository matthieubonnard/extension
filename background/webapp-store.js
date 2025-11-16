const detectionStore = new Map();

export function setWebAppDetection(tabId, detection) {
  if (!isValidTab(tabId) || !detection) {
    return null;
  }
  const previous = detectionStore.get(tabId) ?? {};
  const merged = {
    ...previous,
    ...detection,
    networkHints: detection.networkHints ?? previous.networkHints ?? { mainApiHosts: [] }
  };
  detectionStore.set(tabId, merged);
  return merged;
}

export function recordNetworkHost(tabId, host) {
  if (!isValidTab(tabId) || !host) {
    return null;
  }
  const entry = detectionStore.get(tabId) ?? {};
  const currentHosts = new Set(entry.networkHints?.mainApiHosts ?? []);
  if (currentHosts.has(host)) {
    return null;
  }
  currentHosts.add(host);
  const updated = {
    ...entry,
    networkHints: {
      ...(entry.networkHints ?? {}),
      mainApiHosts: Array.from(currentHosts).slice(0, 10)
    }
  };
  detectionStore.set(tabId, updated);
  return updated;
}

export function getWebAppDetection(tabId) {
  if (!isValidTab(tabId)) {
    return null;
  }
  return detectionStore.get(tabId) ?? null;
}

export function removeWebAppDetection(tabId) {
  detectionStore.delete(tabId);
}

function isValidTab(tabId) {
  return typeof tabId === "number" && tabId >= 0;
}

