import { getMarkers, removeTab, upsertMarkers } from "./marker-store.js";
import { registerNetworkMonitors } from "./network-monitor.js";
import {
  getWebAppDetection,
  recordNetworkHost,
  removeWebAppDetection,
  setWebAppDetection
} from "./webapp-store.js";
import {
  addNetworkBytes,
  getNetworkUsage,
  removeNetworkUsage,
  resetNetworkUsage
} from "./network-usage-store.js";

registerNetworkMonitors({
  onMarkers: handleIncomingMarkers,
  onNetworkHost: handleNetworkHost,
  onDataUsage: handleNetworkDataUsage
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type) {
    return false;
  }
  if (message.type === "markers:add") {
    const tabId = sender?.tab?.id ?? message.tabId;
    handleIncomingMarkers(tabId, message.markers ?? []);
    sendResponse({ ok: true });
    return true;
  }
  if (message.type === "markers:get") {
    const tabId = message.tabId ?? sender?.tab?.id;
    sendResponse({ markers: getMarkers(tabId) });
    return true;
  }
  if (message.type === "markers:clear") {
    const tabId = message.tabId ?? sender?.tab?.id;
    removeTab(tabId);
    sendResponse({ ok: true });
    return true;
  }
  if (message.type === "webapp:update") {
    const tabId = sender?.tab?.id ?? message.tabId;
    const detection = message.detection;
    if (typeof tabId === "number" && detection) {
      setWebAppDetection(tabId, detection);
      broadcastWebAppUpdate(tabId);
    }
    sendResponse({ ok: Boolean(detection) });
    return true;
  }
  if (message.type === "webapp:get") {
    const tabId = message.tabId ?? sender?.tab?.id;
    sendResponse({ detection: getWebAppDetection(tabId) });
    return true;
  }
  if (message.type === "networkUsage:get") {
    const tabId = message.tabId ?? sender?.tab?.id;
    sendResponse({ usage: getNetworkUsage(tabId) });
    return true;
  }
  if (message.type === "networkUsage:push") {
    const tabId = sender?.tab?.id ?? message.tabId;
    const bytes = normalizePositiveNumber(message.usage?.bytes);
    const count = normalizePositiveInt(message.usage?.count);
    if (typeof tabId === "number" && tabId >= 0 && bytes > 0) {
      const usage = addNetworkBytes(tabId, bytes, count || 1);
      if (usage) {
        broadcastNetworkUsage(tabId, usage);
      }
      sendResponse({ ok: Boolean(usage) });
      return true;
    }
    sendResponse({ ok: false });
    return true;
  }
  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  removeTab(tabId);
  removeWebAppDetection(tabId);
  removeNetworkUsage(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    const usage = resetNetworkUsage(tabId);
    if (usage) {
      broadcastNetworkUsage(tabId, usage);
    }
  }
});

function handleIncomingMarkers(tabId, markers = []) {
  if (typeof tabId !== "number" || tabId < 0 || !markers.length) {
    return;
  }
  upsertMarkers(tabId, markers);
  broadcastMarkerUpdate(tabId);
}

function broadcastMarkerUpdate(tabId) {
  const markers = getMarkers(tabId);
  chrome.runtime.sendMessage({
    type: "markers:updated",
    tabId,
    markers
  });
}

function handleNetworkHost(tabId, host) {
  const updated = recordNetworkHost(tabId, host);
  if (updated) {
    broadcastWebAppUpdate(tabId, updated);
  }
}

function handleNetworkDataUsage(tabId, bytes) {
  const usage = addNetworkBytes(tabId, bytes);
  if (!usage) {
    return;
  }
  broadcastNetworkUsage(tabId, usage);
}

function broadcastWebAppUpdate(tabId, detection = getWebAppDetection(tabId)) {
  if (!detection) {
    return;
  }
  chrome.runtime.sendMessage({
    type: "webapp:updated",
    tabId,
    detection
  });
}

function broadcastNetworkUsage(tabId, usage = getNetworkUsage(tabId)) {
  if (!usage) {
    return;
  }
  chrome.runtime.sendMessage({
    type: "networkUsage:updated",
    tabId,
    usage
  });
}

function normalizePositiveNumber(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return Math.round(parsed);
}

function normalizePositiveInt(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return Math.round(parsed);
}

