const usageStore = new Map();

export function addNetworkBytes(tabId, bytes, count = 1) {
  if (!isValidTab(tabId) || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const safeCount = Number.isFinite(count) && count > 0 ? Math.round(count) : 1;
  const previous = usageStore.get(tabId) ?? createEmptyUsage();
  const next = {
    totalBytes: previous.totalBytes + bytes,
    requestCount: previous.requestCount + safeCount,
    updatedAt: Date.now()
  };
  usageStore.set(tabId, next);
  return next;
}

export function getNetworkUsage(tabId) {
  if (!isValidTab(tabId)) {
    return null;
  }
  return usageStore.get(tabId) ?? null;
}

export function resetNetworkUsage(tabId) {
  if (!isValidTab(tabId)) {
    return null;
  }
  const snapshot = createEmptyUsage();
  usageStore.set(tabId, snapshot);
  return snapshot;
}

export function removeNetworkUsage(tabId) {
  usageStore.delete(tabId);
}

function createEmptyUsage() {
  return {
    totalBytes: 0,
    requestCount: 0,
    updatedAt: null
  };
}

function isValidTab(tabId) {
  return typeof tabId === "number" && tabId >= 0;
}

