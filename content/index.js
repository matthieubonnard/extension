const STORAGE_REFRESH_MS = 15000;
const CONFIG_REFRESH_MS = 20000;
const DOM_READY_TIMEOUT_MS = 4500;
const DOM_HYDRATION_DELAY_MS = 250;
const DOM_STABLE_DURATION_MS = 800;
const DOM_STABLE_TIMEOUT_MS = 9000;
const DOM_MIN_STATIC_WAIT_MS = 500;
const SPA_ROOT_SELECTORS = [
  "#root",
  "#app",
  "#__next",
  "#gatsby-focus-wrapper",
  "[data-reactroot]",
  "[data-v-app]",
  "[data-ng-app]",
  "[role='main']",
  "main",
  "body"
];
const MAX_DOM_ROOT_TARGETS = 8;
const NETWORK_PERF_ENTRY_TYPES = ["navigation", "resource"];

let extractDomMarkers;
let extractUrlMarkers;
let watchUrlChanges;
let extractConfigMarkers;
let extractStorageMarkers;
let detectWebApp;
let debouncedDomScan;
let debouncedWebAppDetection;
let pendingWebAppReason = "init";
let domScanQueue = Promise.resolve();
let teardownNetworkObserver = () => {};

function pushMarkers(markers, reason = "content_scan") {
  if (!markers || !markers.length) {
    return;
  }
  chrome.runtime.sendMessage({
    type: "markers:add",
    reason,
    markers
  });
}

async function runInitialScan() {
  await scheduleDomScan("dom:init");
  pushMarkers(extractUrlMarkers(window.location), "url:init");
  pushMarkers(extractConfigMarkers(window), "config:init");
  await safeStorageExtraction("storage:init");
}

function setupDomObserver() {
  if (typeof MutationObserver !== "function") {
    return () => {};
  }
  const observer = new MutationObserver(() => {
    debouncedDomScan();
    scheduleWebAppDetection("dom-change");
  });
  const targets = collectDomObserverTargets();
  if (!targets.length && document.documentElement) {
    targets.push(document.documentElement);
  }
  targets.forEach((target) => {
    if (!target) {
      return;
    }
    try {
      observer.observe(target, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true
      });
    } catch {
      // ignore targets that cannot be observed (detached/cross-origin roots)
    }
  });
  return () => observer.disconnect();
}

function setupStoragePolling() {
  const interval = setInterval(() => {
    safeStorageExtraction("storage:refresh");
  }, STORAGE_REFRESH_MS);
  return () => clearInterval(interval);
}

function setupConfigPolling() {
  const interval = setInterval(() => {
    pushMarkers(extractConfigMarkers(window), "config:refresh");
  }, CONFIG_REFRESH_MS);
  return () => clearInterval(interval);
}

function setupNetworkUsageObserver() {
  if (typeof performance === "undefined") {
    return () => {};
  }
  if (typeof PerformanceObserver !== "function") {
    seedNetworkUsageFromPerformance();
    return () => {};
  }
  const observers = [];
  NETWORK_PERF_ENTRY_TYPES.forEach((type) => observePerformanceEntries(type, observers));
  return () => observers.forEach((observer) => observer.disconnect());
}

function observePerformanceEntries(type, observers) {
  try {
    const observer = new PerformanceObserver((list) => {
      pushNetworkUsageFromEntries(list.getEntries());
    });
    observer.observe({ type, buffered: true });
    observers.push(observer);
  } catch (error) {
    pushNetworkUsageFromEntries(safeGetPerformanceEntries(type));
  }
}

function seedNetworkUsageFromPerformance() {
  NETWORK_PERF_ENTRY_TYPES.forEach((type) => {
    pushNetworkUsageFromEntries(safeGetPerformanceEntries(type));
  });
}

function safeGetPerformanceEntries(type) {
  try {
    if (typeof performance?.getEntriesByType === "function") {
      return performance.getEntriesByType(type) ?? [];
    }
  } catch {
    // ignore access issues
  }
  return [];
}

function pushNetworkUsageFromEntries(entries) {
  if (!entries?.length) {
    return;
  }
  let totalBytes = 0;
  let countedEntries = 0;
  entries.forEach((entry) => {
    const size = extractTransferSize(entry);
    if (size <= 0) {
      return;
    }
    totalBytes += size;
    countedEntries += 1;
  });
  if (!totalBytes) {
    return;
  }
  try {
    chrome.runtime.sendMessage({
      type: "networkUsage:push",
      usage: {
        bytes: totalBytes,
        count: countedEntries
      }
    });
  } catch {
    // ignore messaging errors
  }
}

function extractTransferSize(entry) {
  if (!entry) {
    return 0;
  }
  if (typeof entry.transferSize === "number" && entry.transferSize > 0) {
    return entry.transferSize;
  }
  if (typeof entry.encodedBodySize === "number" && entry.encodedBodySize > 0) {
    return entry.encodedBodySize;
  }
  if (typeof entry.decodedBodySize === "number" && entry.decodedBodySize > 0) {
    return entry.decodedBodySize;
  }
  return 0;
}

async function bootstrap() {
  debouncedDomScan = debounce(() => {
    scheduleDomScan("dom:mutation");
  }, 1200);
  debouncedWebAppDetection = debounce(() => {
    runWebAppDetection(pendingWebAppReason);
  }, 2000);

  await runInitialScan();
  runWebAppDetection("init");
  const teardownDom = setupDomObserver();
  const teardownUrl = watchUrlChanges((markers) => {
    pushMarkers(markers, "url:change");
    scheduleWebAppDetection("url-change");
  });
  const teardownStorage = setupStoragePolling();
  const teardownConfig = setupConfigPolling();
  teardownNetworkObserver = setupNetworkUsageObserver();

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "markers:rescan") {
      runInitialScan()
        .then(() => runWebAppDetection("manual"))
        .then(() => sendResponse({ ok: true }));
      return true;
    }
    if (message?.type === "webapp:rescan") {
      runWebAppDetection("popup-request").then(() => sendResponse({ ok: true }));
      return true;
    }
    if (message?.type === "markers:teardown") {
      teardownDom();
      teardownUrl();
      teardownStorage();
      teardownConfig();
      teardownNetworkObserver();
      sendResponse({ ok: true });
    }
    return false;
  });
}

function debounce(fn, delay) {
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => fn(...args), delay);
  };
}

async function safeStorageExtraction(reason) {
  try {
    const markers = await extractStorageMarkers();
    pushMarkers(markers, reason);
  } catch (error) {
    console.warn("Storage extraction failed", error);
  }
}

function scheduleWebAppDetection(reason = "auto") {
  pendingWebAppReason = reason;
  if (debouncedWebAppDetection) {
    debouncedWebAppDetection();
  }
}

async function runWebAppDetection(reason) {
  if (!detectWebApp) {
    return;
  }
  try {
    const detection = await detectWebApp();
    await sendRuntimeMessageSafe({
      type: "webapp:update",
      reason,
      detection
    });
  } catch (error) {
    console.warn("WebApp detection failed", error);
  }
}

function scheduleDomScan(reason = "dom:auto") {
  domScanQueue = domScanQueue
    .catch(() => {})
    .then(() => performDomScan(reason));
  return domScanQueue;
}

async function performDomScan(reason) {
  try {
    await waitForFinalDom();
    pushMarkers(extractDomMarkers(), reason);
  } catch (error) {
    console.warn("DOM scan failed", error);
  }
}

async function start() {
  await initModules();
  await bootstrap();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
  start();
}

async function initModules() {
  if (extractDomMarkers) {
    return;
  }
  const [
    domModule,
    urlModule,
    configModule,
    storageModule,
    detectorModule
  ] = await Promise.all([
    import(chrome.runtime.getURL("content/extractors/dom.js")),
    import(chrome.runtime.getURL("content/extractors/url.js")),
    import(chrome.runtime.getURL("content/extractors/config.js")),
    import(chrome.runtime.getURL("content/extractors/storage.js")),
    import(chrome.runtime.getURL("content/detectors/application-detector.js"))
  ]);
  extractDomMarkers = domModule.extractDomMarkers;
  extractUrlMarkers = urlModule.extractUrlMarkers;
  watchUrlChanges = urlModule.watchUrlChanges;
  extractConfigMarkers = configModule.extractConfigMarkers;
  extractStorageMarkers = storageModule.extractStorageMarkers;
  detectWebApp = detectorModule.detectWebApp;
}

function sendRuntimeMessageSafe(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        reject(chrome.runtime.lastError);
      } else {
        resolve(response);
      }
    });
  });
}

async function waitForFinalDom({
  readyTimeout = DOM_READY_TIMEOUT_MS,
  hydrationDelay = DOM_HYDRATION_DELAY_MS,
  stableDuration = DOM_STABLE_DURATION_MS,
  mutationTimeout = DOM_STABLE_TIMEOUT_MS,
  minStaticWait = DOM_MIN_STATIC_WAIT_MS
} = {}) {
  await waitForDocumentComplete(readyTimeout);
  await waitForHydrationDelay(hydrationDelay);
  await waitForDomSettled({ stableDuration, mutationTimeout, minStaticWait });
}

function waitForDocumentComplete(timeoutMs) {
  if (document.readyState === "complete") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let resolved = false;
    let timerId = null;
    const cleanup = () => {
      if (resolved) {
        return;
      }
      resolved = true;
      window.removeEventListener("load", cleanup, true);
      document.removeEventListener("readystatechange", handleReadyStateChange, true);
      if (timerId != null) {
        window.clearTimeout(timerId);
      }
      resolve();
    };
    const handleReadyStateChange = () => {
      if (document.readyState === "complete") {
        cleanup();
      }
    };
    window.addEventListener("load", cleanup, { once: true, capture: true });
    document.addEventListener("readystatechange", handleReadyStateChange, { capture: true });
    timerId = window.setTimeout(cleanup, timeoutMs);
  });
}

function waitForHydrationDelay(delayMs) {
  if (!delayMs) {
    return Promise.resolve();
  }
  if (typeof window.requestIdleCallback === "function") {
    return new Promise((resolve) => window.requestIdleCallback(resolve, { timeout: delayMs }));
  }
  return delay(delayMs);
}

function waitForDomSettled({ stableDuration, mutationTimeout, minStaticWait }) {
  if (typeof MutationObserver !== "function") {
    return delay(minStaticWait);
  }
  const targets = collectDomObserverTargets();
  if (!targets.length) {
    return delay(minStaticWait);
  }
  return new Promise((resolve) => {
    const startTs = performance.now();
    let lastMutationTs = startTs;
    let hasMutation = false;
    let resolved = false;
    const observer = new MutationObserver((mutations) => {
      if (!mutations || !mutations.length) {
        return;
      }
      hasMutation = true;
      lastMutationTs = performance.now();
    });
    targets.forEach((target) => {
      try {
        observer.observe(target, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true
        });
      } catch {
        // ignore if the node is detached or cannot be observed
      }
    });
    const timeoutId = window.setTimeout(finish, mutationTimeout);
    const intervalId = window.setInterval(evaluate, 160);

    function evaluate() {
      if (resolved) {
        return;
      }
      const now = performance.now();
      if (!hasMutation) {
        if (now - startTs >= minStaticWait) {
          finish();
        }
        return;
      }
      if (now - lastMutationTs >= stableDuration) {
        finish();
      }
    }

    function finish() {
      if (resolved) {
        return;
      }
      resolved = true;
      window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
      observer.disconnect();
      resolve();
    }
  });
}

function collectDomObserverTargets() {
  const targets = new Set();
  const doc = document;
  if (!doc) {
    return [];
  }
  SPA_ROOT_SELECTORS.forEach((selector) => {
    try {
      const matches = doc.querySelectorAll(selector);
      matches.forEach((element) => {
        if (element && targets.size < MAX_DOM_ROOT_TARGETS) {
          targets.add(element);
        }
      });
    } catch {
      // ignore invalid selectors in strange documents
    }
  });
  if (!targets.size) {
    if (doc.body) {
      targets.add(doc.body);
    }
    if (doc.documentElement) {
      targets.add(doc.documentElement);
    }
  }
  return Array.from(targets);
}

function delay(ms) {
  if (!ms) {
    return Promise.resolve();
  }
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

