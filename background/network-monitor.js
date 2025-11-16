import {
  MarkerCategory,
  MarkerSource,
  makeMarker
} from "../shared/markers.js";

const GRAPHQL_HINTS = ["graphql", "gql"];
const ANALYTICS_HINTS = ["segment", "amplitude", "analytics", "mixpanel", "intercom", "datadog"];

export function registerNetworkMonitors({ onMarkers, onNetworkHost, onDataUsage }) {
  if (typeof onMarkers !== "function") {
    return;
  }
  const responseExtraInfoSpec = ["responseHeaders"];
  if (chrome.webRequest?.OnCompletedOptions?.EXTRA_HEADERS) {
    responseExtraInfoSpec.push("extraHeaders");
  }
  chrome.webRequest.onBeforeRequest.addListener(
    (details) => {
      if (!isTabEligible(details.tabId)) {
        return;
      }
      let parsedUrl;
      try {
        parsedUrl = new URL(details.url);
        onNetworkHost?.(details.tabId, parsedUrl.hostname);
      } catch {
        // ignore malformed URL
      }
      const markers = buildRequestMarkers(details, parsedUrl);
      if (markers.length) {
        onMarkers(details.tabId, markers);
      }
    },
    { urls: ["<all_urls>"] },
    ["requestBody"]
  );
  chrome.webRequest.onCompleted.addListener(
    (details) => {
      if (!isTabEligible(details.tabId) || details.fromCache) {
        return;
      }
      const bytes = extractResponseSize(details.responseHeaders);
      if (!bytes) {
        return;
      }
      onDataUsage?.(details.tabId, bytes, details);
    },
    { urls: ["<all_urls>"] },
    responseExtraInfoSpec
  );
}

function buildRequestMarkers(details, parsedUrl) {
  const markers = [];
  const url = parsedUrl ?? new URL(details.url);
  const body = parseRequestBody(details.requestBody);
  const pathname = url.pathname;

  const isGraphQL =
    GRAPHQL_HINTS.some((hint) => pathname.includes(hint)) ||
    (body && typeof body === "object" && ("query" in body || "operationName" in body));

  const isAnalytics = ANALYTICS_HINTS.some((hint) => url.hostname.includes(hint));

  if (isAnalytics) {
    return markers;
  }

  return markers;
}

function parseRequestBody(requestBody) {
  if (!requestBody) {
    return null;
  }
  if (requestBody.formData) {
    return requestBody.formData;
  }
  if (requestBody.raw && requestBody.raw.length) {
    try {
      const decoder = new TextDecoder("utf-8");
      const combined = requestBody.raw
        .map((entry) => decoder.decode(entry.bytes))
        .join("");
      return JSON.parse(combined);
    } catch {
      return null;
    }
  }
  return null;
}

function inferFeatureCategory(method, path) {
  const normalized = path.toLowerCase();
  if (/(create|new|add|invite|import)/.test(normalized) || method === "POST") {
    return MarkerCategory.FEATURE;
  }
  if (/(delete|archive|remove)/.test(normalized) || method === "DELETE") {
    return MarkerCategory.FEATURE;
  }
  return MarkerCategory.BUSINESS_DATA;
}

function isTabEligible(tabId) {
  return typeof tabId === "number" && tabId >= 0;
}

function extractResponseSize(responseHeaders = []) {
  if (!Array.isArray(responseHeaders)) {
    return 0;
  }
  const header = responseHeaders.find(
    (entry) => typeof entry?.name === "string" && entry.name.toLowerCase() === "content-length"
  );
  if (!header || header.value == null) {
    return 0;
  }
  const parsed = Number.parseInt(header.value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return parsed;
}


