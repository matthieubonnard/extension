import { MarkerSource } from "../shared/markers.js";
import { APP_NAME_META_KEYS } from "../shared/webapp.js";

const APP_NAME_META_KEYS_LOWER = APP_NAME_META_KEYS.map((key) => key.toLowerCase());
const RAW_META_KEYS_LOWER = Array.from(new Set([...APP_NAME_META_KEYS_LOWER, "author"]));
const FEATURE_LIST_CLASSNAME =
  "marker-list divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white text-sm shadow-sm";
const LINK_ENTRY_KEY = "links.href";
const LINK_ENTRY_CHUNK_SIZE = 50;
const BUTTON_LABEL_ENTRY_KEY = "button.label";
const BUTTON_LABEL_MAX_ITEMS = 200;

const state = {
  tabId: null,
  tabInfo: null,
  markers: [],
  webAppDetection: null,
  metaTags: [],
  searchQuery: "",
  headingEntries: [],
  linkSnapshot: null,
  buttonLabelSnapshot: null,
  networkUsage: null,
  activeTab: "name"
};

const VALID_TABS = new Set(["name", "feature", "technical"]);

document.addEventListener("DOMContentLoaded", init);

async function init() {
  await resolveCurrentTab();
  if (!isSupportedTab()) {
    setStatusMessage("Page non prise en charge (Chrome interne / vide).");
  }
  bindUI();
  await refreshAll();
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.tabId !== state.tabId) {
      return;
    }
    if (message.type === "markers:updated") {
      state.markers = message.markers ?? [];
      render();
    }
    if (message.type === "webapp:updated") {
      state.webAppDetection = message.detection ?? null;
      render();
    }
    if (message.type === "networkUsage:updated") {
      state.networkUsage = message.usage ?? null;
      render();
    }
  });
}

async function resolveCurrentTab() {
  const tabs = await queryActiveTab();
  const tab = tabs?.[0];
  state.tabId = tab?.id ?? null;
  state.tabInfo = tab ?? null;
}

function bindUI() {
  document.getElementById("refreshBtn").addEventListener("click", async () => {
    if (!state.tabId) {
      return;
    }
    if (!isSupportedTab()) {
      setStatusMessage("Page non prise en charge pour l'analyse.");
      return;
    }
    const result = await sendTabMessage(state.tabId, { type: "markers:rescan" });
    if (!result.ok) {
      setStatusMessage("Impossible d'accéder à l'onglet (page protégée ?)");
      console.warn("Impossible d'envoyer le message au content script", result.error);
    }
    refreshAll();
  });

  const searchInput = document.getElementById("markerSearch");
  if (searchInput) {
    searchInput.addEventListener("input", (event) => {
      state.searchQuery = event.target.value ?? "";
      render();
    });
  }

  const tabButtons = [
    { id: "tabNameBtn", tab: "name" },
    { id: "tabFeatureBtn", tab: "feature" },
    { id: "tabTechnicalBtn", tab: "technical" }
  ];
  tabButtons.forEach(({ id, tab }) => {
    const button = document.getElementById(id);
    if (!button) {
      return;
    }
    button.addEventListener("click", () => setActiveTab(tab));
  });

  syncActiveTabUI();
}

async function refreshAll() {
  if (!isSupportedTab()) {
    render();
    return;
  }
  await requestWebAppSnapshot();
  await Promise.all([
    refreshMarkers(),
    refreshWebAppDetection(),
    refreshMetaTags(),
    refreshHeadingSnapshot(),
    refreshLinkSnapshot(),
    refreshButtonLabelSnapshot(),
    refreshNetworkUsage()
  ]);
  render();
}

async function requestWebAppSnapshot() {
  if (state.tabId == null) {
    return;
  }
  if (!isSupportedTab()) {
    return;
  }
  const result = await sendTabMessage(state.tabId, { type: "webapp:rescan" });
  if (!result.ok) {
    const message = result.error ?? "erreur inconnue";
    console.warn("Impossible de déclencher la détection WebApp", message);
    setStatusMessage(`Impossible de lancer la détection WebApp (${message})`);
  }
}

async function refreshMarkers() {
  if (state.tabId == null) {
    return;
  }
  try {
    const response = await sendRuntimeMessage({ type: "markers:get", tabId: state.tabId });
    state.markers = response?.markers ?? [];
  } catch (error) {
    console.warn("Impossible de récupérer les marqueurs", error);
  }
}

async function refreshWebAppDetection() {
  if (state.tabId == null) {
    return;
  }
  try {
    const response = await sendRuntimeMessage({ type: "webapp:get", tabId: state.tabId });
    state.webAppDetection = response?.detection ?? null;
  } catch (error) {
    console.warn("Impossible de récupérer la détection WebApp", error);
  }
}

async function refreshMetaTags() {
  if (state.tabId == null || !isSupportedTab() || !chrome.scripting?.executeScript) {
    state.metaTags = [];
    return;
  }
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: state.tabId },
      func: collectMetaTagsFromPage,
      args: [RAW_META_KEYS_LOWER]
    });
    state.metaTags = result?.result ?? [];
  } catch (error) {
    console.warn("Impossible de récupérer les balises meta", error);
    state.metaTags = [];
  }
}

async function refreshHeadingSnapshot() {
  if (state.tabId == null || !isSupportedTab() || !chrome.scripting?.executeScript) {
    state.headingEntries = [];
    return;
  }
  try {
    const headingLevels = ["h1", "h2", "h3"];
    const headingOptions = {
      readyTimeout: 4000,
      hydrationDelay: 600,
      stableDuration: 700,
      mutationTimeout: 7000,
      minStaticWait: 1200
    };
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: state.tabId },
      func: collectHeadingSummaryFromPage,
      args: [headingLevels, headingOptions]
    });
    state.headingEntries = result?.result ?? [];
  } catch (error) {
    console.warn("Impossible de récupérer les headings", error);
    state.headingEntries = [];
  }
}

async function refreshLinkSnapshot() {
  if (state.tabId == null || !isSupportedTab() || !chrome.scripting?.executeScript) {
    state.linkSnapshot = null;
    return;
  }
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: state.tabId },
      func: collectHrefSnapshotFromPage
    });
    state.linkSnapshot = result?.result ?? null;
  } catch (error) {
    console.warn("Impossible de récupérer les liens href", error);
    state.linkSnapshot = null;
  }
}

async function refreshButtonLabelSnapshot() {
  if (state.tabId == null || !isSupportedTab() || !chrome.scripting?.executeScript) {
    state.buttonLabelSnapshot = null;
    return;
  }
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: state.tabId },
      func: collectButtonLabelSnapshotFromPage
    });
    state.buttonLabelSnapshot = result?.result ?? null;
  } catch (error) {
    console.warn("Impossible de récupérer les libellés de boutons", error);
    state.buttonLabelSnapshot = null;
  }
}

async function refreshNetworkUsage() {
  if (state.tabId == null || !isSupportedTab()) {
    state.networkUsage = null;
    return;
  }
  try {
    const response = await sendRuntimeMessage({ type: "networkUsage:get", tabId: state.tabId });
    state.networkUsage = response?.usage ?? null;
  } catch (error) {
    console.warn("Impossible de récupérer l’usage réseau", error);
    state.networkUsage = null;
  }
}

function render() {
  updateAppHighlight();
  syncActiveTabUI();
  renderFeaturePanel();
  renderTechnicalPanel();
  const list = document.getElementById("markerList");
  if (!list) {
    return;
  }

  const entries = buildEntries();
  const filteredEntries = filterEntries(entries, state.searchQuery);
  const sortedEntries = sortEntries(filteredEntries);
  updateStatusMessage(entries.length, filteredEntries.length);

  list.innerHTML = "";
  if (!filteredEntries.length) {
    return;
  }

  sortedEntries.slice(0, 200).forEach((entry) => {
    list.appendChild(createMarkerListItem(entry));
  });
}

function buildEntries() {
  const entries = [];
  const detection = state.webAppDetection;
  const tabTitle = isSupportedTab() ? state.tabInfo?.title ?? null : null;
  const tabDomain = isSupportedTab() ? extractDomain(state.tabInfo?.url) : null;
  const metaKeys = new Set();
  const aggregatedEntryValues = {
    local_storage: [],
    cookie: []
  };

  const effectiveTitle = detection?.metadata?.title ?? tabTitle;
  pushEntry(entries, "title", effectiveTitle);
  const effectiveDomain = detection?.domain ?? extractDomain(detection?.url) ?? tabDomain;
  pushEntry(entries, "domain", effectiveDomain);

  if (detection) {
    Object.entries(detection.metadata?.meta ?? {}).forEach(([key, value]) => {
      if (!key) {
        return;
      }
      metaKeys.add(key.trim().toLowerCase());
      pushEntry(entries, `meta.${key}`, value);
    });
    if (detection.manifest) {
      pushEntry(entries, "manifest.name", detection.manifest.name);
      pushEntry(entries, "manifest.short_name", detection.manifest.short_name);
      pushEntry(entries, "manifest.start_url", detection.manifest.start_url);
    }
    (detection.jsonldApplications ?? []).forEach((app, index) => {
      pushEntry(entries, `jsonld[${index}].type`, app.type);
      pushEntry(entries, `jsonld[${index}].name`, app.name);
    });
    const apiHosts = detection.networkHints?.mainApiHosts ?? [];
    if (apiHosts.length) {
      pushEntry(entries, "api_host", apiHosts.join("\n"));
    }
    const localStoragePrefixes = detection.storageHints?.localStorageKeyPrefixes ?? [];
    if (localStoragePrefixes.length) {
      pushEntry(entries, "localStorage prefix", localStoragePrefixes.join("\n"));
    }
    const sessionStoragePrefixes = detection.storageHints?.sessionStorageKeyPrefixes ?? [];
    if (sessionStoragePrefixes.length) {
      pushEntry(entries, "sessionStorage prefix", sessionStoragePrefixes.join("\n"));
    }
    (detection.storageHints?.indexedDbNames ?? []).forEach((name) =>
      pushEntry(entries, "indexedDB", name)
    );
    const cookieNames = detection.cookieHints?.cookieNames ?? [];
    aggregatedEntryValues.cookie.push(
      ...cookieNames.filter((name) => typeof name === "string" && name.trim())
    );
  }

  (state.metaTags ?? []).forEach((tag) => {
    const normalizedKey = tag?.key?.trim().toLowerCase();
    if (!normalizedKey) {
      return;
    }
    if (metaKeys.has(normalizedKey)) {
      return;
    }
    metaKeys.add(normalizedKey);
    pushEntry(entries, `meta.${tag.key}`, tag.value, tag.detail);
  });

  getHeadingEntries().forEach((entry) => pushEntry(entries, entry.key, entry.value, entry.detail));
  getLinkEntries().forEach((entry) => pushEntry(entries, entry.key, entry.value, entry.detail));
  getButtonLabelEntries().forEach((entry) =>
    pushEntry(entries, entry.key, entry.value, entry.detail)
  );

  state.markers.forEach((marker) => {
    if (
      marker.source === MarkerSource.DOM_HEADING ||
      marker.source === MarkerSource.DOM_LINK ||
      marker.source === MarkerSource.DOM_FORM_STRUCTURE
    ) {
      return;
    }
    const source = marker.source ?? "marker";
    if (aggregatedEntryValues[source]) {
      aggregatedEntryValues[source].push(marker.label ?? marker.location ?? "—");
      return;
    }
    pushEntry(entries, source, marker.label, marker.location);
  });

  Object.entries(aggregatedEntryValues).forEach(([key, values]) => {
    const normalizedValues = values
      .map((value) => (typeof value === "string" ? value.trim() : `${value ?? "—"}`))
      .filter(Boolean);
    if (!normalizedValues.length) {
      return;
    }
    const uniqueValues = Array.from(new Set(normalizedValues));
    pushEntry(entries, key, uniqueValues.join("\n"));
  });

  return entries;
}

function renderFeaturePanel() {
  const panel = document.getElementById("tabPanelFeature");
  if (!panel) {
    return;
  }
  panel.innerHTML = "";
  renderFeatureSection(panel, {
    title: "Structure de la page",
    subtitle: "Titres détectés (H1, H2, H3)",
    entries: getHeadingEntries(),
    emptyMessage: "Aucun titre détecté pour le moment."
  });
  renderFeatureSection(panel, {
    title: "Libellés CTA",
    subtitle: "Texte des boutons et liens interactifs détectés",
    entries: getButtonLabelEntries(),
    emptyMessage: "Aucun libellé de bouton ou de lien détecté pour le moment."
  });
  renderFeatureSection(panel, {
    title: "Liens détectés",
    subtitle: "Tous les attributs href trouvés dans la page",
    entries: getLinkEntries(),
    emptyMessage: "Aucun lien href détecté pour le moment."
  });
  renderFeatureSection(panel, {
    title: "Formulaires & colonnes",
    subtitle: "Libellés de formulaires et en-têtes de colonnes détectés",
    entries: getFormStructureEntries(),
    emptyMessage: "Aucun libellé ou en-tête détecté pour le moment."
  });
}

function renderFeatureSection(panel, { title, subtitle, entries, emptyMessage }) {
  const section = document.createElement("div");
  section.className = "feature-section space-y-3";

  const header = document.createElement("div");
  header.className = "feature-section-header";
  const titleEl = document.createElement("h2");
  titleEl.className = "feature-section-title";
  titleEl.textContent = title;
  const subtitleEl = document.createElement("p");
  subtitleEl.className = "feature-section-subtitle";
  subtitleEl.textContent = subtitle;
  header.appendChild(titleEl);
  header.appendChild(subtitleEl);
  section.appendChild(header);

  if (!entries.length) {
    const emptyState = document.createElement("p");
    emptyState.className = "feature-empty-state";
    emptyState.textContent = emptyMessage;
    section.appendChild(emptyState);
    panel.appendChild(section);
    return;
  }

  const list = document.createElement("ul");
  list.className = FEATURE_LIST_CLASSNAME;
  entries.forEach((entry) => {
    list.appendChild(createMarkerListItem(entry));
  });
  section.appendChild(list);
  panel.appendChild(section);
}

function renderTechnicalPanel() {
  const panel = document.getElementById("tabPanelTechnical");
  if (!panel) {
    return;
  }
  panel.innerHTML = "";
  panel.appendChild(createTechnicalSummaryCard(state.networkUsage));

  const entries = buildTechnicalEntries(state.networkUsage);
  if (!entries.length) {
    const emptyState = document.createElement("p");
    emptyState.className = "text-sm text-slate-500";
    emptyState.textContent = "Aucune donnée réseau mesurée pour l’instant.";
    panel.appendChild(emptyState);
    return;
  }
  const list = document.createElement("ul");
  list.className = FEATURE_LIST_CLASSNAME;
  entries.forEach((entry) => list.appendChild(createMarkerListItem(entry)));
  panel.appendChild(list);
}

function createTechnicalSummaryCard(usage) {
  const card = document.createElement("section");
  card.className =
    "rounded-2xl border border-slate-200 bg-white px-4 py-4 shadow-sm space-y-1 text-slate-900";

  const label = document.createElement("p");
  label.className = "text-xs font-semibold uppercase tracking-widest text-slate-500";
  label.textContent = "Données reçues";

  const value = document.createElement("p");
  value.className = "text-3xl font-semibold leading-tight";

  const hasMeasurement = Boolean(usage);
  const hasUsage = hasMeasurement && usage.totalBytes > 0;
  value.textContent = hasMeasurement ? `${formatKilobytes(usage.totalBytes)} KB` : "—";

  const caption = document.createElement("p");
  caption.className = "text-sm text-slate-500";
  caption.textContent = hasUsage
    ? formatRequestCount(usage.requestCount)
    : hasMeasurement
      ? "Aucune donnée réseau mesurée pour l’instant."
      : "En attente d’activité réseau mesurable.";

  const helper = document.createElement("p");
  helper.className = "text-xs text-slate-400";
  helper.textContent = "Page web et appels API cumulés pour cet onglet.";

  card.appendChild(label);
  card.appendChild(value);
  card.appendChild(caption);
  card.appendChild(helper);
  return card;
}

function buildTechnicalEntries(usage) {
  if (!usage) {
    return [];
  }
  const segments = [`${formatKilobytes(usage.totalBytes)} KB`, "Page + API cumulés"];
  segments.push(formatRequestCount(usage.requestCount));
  return [
    {
      key: "technical.total_data_kb",
      value: segments.join("\n"),
      detail: "Volume total reçu pour cet onglet"
    }
  ];
}

function formatKilobytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0";
  }
  const kilobytes = bytes / 1024;
  const fractionDigits = kilobytes >= 100 ? 0 : kilobytes >= 10 ? 1 : 2;
  return new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits
  }).format(kilobytes);
}

function formatRequestCount(count) {
  if (!Number.isFinite(count) || count <= 0) {
    return "0 requête suivie";
  }
  const plural = count > 1 ? "s" : "";
  return `${count} requête${plural} suivie${plural}`;
}

function getHeadingMarkers() {
  return (state.markers ?? []).filter((marker) => marker.source === MarkerSource.DOM_HEADING);
}

function getHeadingEntries() {
  const markerEntries = getHeadingMarkers().map((marker) => {
    const key = `heading.${marker.label ?? marker.payload?.level ?? "h"}`;
    const values =
      marker?.payload?.entries
        ?.map((entry) => entry?.text?.trim())
        .filter(Boolean) ?? [];
    const formattedValue = values.length ? values.join("\n") : "—";
    return {
      key,
      value: formattedValue,
      detail: marker.description ?? ""
    };
  });
  if (markerEntries.length) {
    return markerEntries;
  }
  return (state.headingEntries ?? []).map((entry) => {
    const level = (entry.level ?? "").toUpperCase() || "H?";
    const values = (entry.entries ?? [])
      .map((value) =>
        typeof value === "string" ? value.trim() : value?.text?.trim() ?? ""
      )
      .filter(Boolean);
    const formattedValue = values.length ? values.join("\n") : "—";
    return {
      key: `heading.${level}`,
      value: formattedValue,
      detail: `Titres ${level}`
    };
  });
}

function getLinkMarkers() {
  return (state.markers ?? []).filter((marker) => marker.source === MarkerSource.DOM_LINK);
}

function getLinkEntries() {
  const markerSnapshot = collectLinkValuesFromMarkers();
  if (markerSnapshot.hrefs.length) {
    return formatLinkEntries(markerSnapshot);
  }
  const fallbackSnapshot = collectLinkValuesFromPageSnapshot();
  if (fallbackSnapshot.hrefs.length) {
    return formatLinkEntries(fallbackSnapshot);
  }
  return [];
}

function normalizeLinkValue(value) {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed === "—") {
    return "";
  }
  return trimmed;
}

function collectLinkValuesFromMarkers() {
  const markers = getLinkMarkers();
  if (!markers.length) {
    return { hrefs: [], total: 0, truncated: false };
  }
  const hrefValues = [];
  let reportedTotal = 0;
  markers.forEach((marker) => {
    const payloadTotal = marker?.payload?.total;
    if (typeof payloadTotal === "number" && payloadTotal > reportedTotal) {
      reportedTotal = payloadTotal;
    }
    const payloadHrefs = marker?.payload?.hrefs;
    let hasPayload = false;
    if (Array.isArray(payloadHrefs) && payloadHrefs.length) {
      hasPayload = true;
      payloadHrefs.forEach((href) => {
        const normalized = normalizeLinkValue(href);
        if (normalized) {
          hrefValues.push(normalized);
        }
      });
    }
    if (!hasPayload && typeof marker.context === "string" && marker.context.trim()) {
      marker.context
        .split("\n")
        .map((value) => normalizeLinkValue(value))
        .filter(Boolean)
        .forEach((value) => hrefValues.push(value));
    }
    if (!hasPayload) {
      const fallback = normalizeLinkValue(marker.label);
      if (fallback && fallback.toLowerCase() !== "liens href détectés") {
        hrefValues.push(fallback);
      }
    }
  });
  const uniqueHrefs = Array.from(new Set(hrefValues));
  return {
    hrefs: uniqueHrefs,
    total: Math.max(reportedTotal, uniqueHrefs.length),
    truncated: reportedTotal > uniqueHrefs.length
  };
}

function collectLinkValuesFromPageSnapshot() {
  const snapshot = state.linkSnapshot;
  const hrefs = Array.isArray(snapshot?.hrefs)
    ? snapshot.hrefs.map((href) => normalizeLinkValue(href)).filter(Boolean)
    : [];
  const uniqueHrefs = Array.from(new Set(hrefs));
  const total = typeof snapshot?.total === "number" ? snapshot.total : uniqueHrefs.length;
  const truncated =
    snapshot?.truncated === true || (snapshot?.total ?? uniqueHrefs.length) > uniqueHrefs.length;
  return {
    hrefs: uniqueHrefs,
    total,
    truncated
  };
}

function formatLinkEntries({ hrefs, total, truncated }) {
  if (!hrefs.length) {
    return [];
  }
  const detailSuffix = truncated ? " (aperçu partiel)" : "";
  const chunkSize = LINK_ENTRY_CHUNK_SIZE;
  const entries = [];
  for (let index = 0; index < hrefs.length; index += chunkSize) {
    const chunk = hrefs.slice(index, index + chunkSize);
    const rangeStart = index + 1;
    const rangeEnd = index + chunk.length;
    const isChunked = hrefs.length > chunkSize;
    const key = isChunked ? `${LINK_ENTRY_KEY}[${rangeStart}-${rangeEnd}]` : LINK_ENTRY_KEY;
    const detail = isChunked
      ? `Liens ${rangeStart}-${rangeEnd} sur ${total}${detailSuffix}`
      : `Total ${total} lien${total > 1 ? "s" : ""}${detailSuffix}`;
    entries.push({
      key,
      value: chunk.join("\n"),
      detail
    });
  }
  return entries;
}

function getButtonLabelEntries() {
  const snapshotEntry = createButtonLabelEntryFromSnapshot(state.buttonLabelSnapshot);
  if (snapshotEntry) {
    return [snapshotEntry];
  }
  const markerEntry = createButtonLabelEntryFromMarkers();
  return markerEntry ? [markerEntry] : [];
}

function createButtonLabelEntryFromSnapshot(snapshot) {
  if (!snapshot) {
    return null;
  }
  const normalizedButtons = normalizeButtonLabelValues(snapshot.buttons);
  const normalizedLinks = normalizeButtonLabelValues(snapshot.links);
  return createButtonLabelEntry({
    buttonValues: normalizedButtons,
    linkValues: normalizedLinks,
    totalButtons:
      typeof snapshot.totalButtons === "number" ? snapshot.totalButtons : normalizedButtons.length,
    totalLinks:
      typeof snapshot.totalLinks === "number" ? snapshot.totalLinks : normalizedLinks.length,
    truncatedButtons: snapshot.truncatedButtons === true,
    truncatedLinks: snapshot.truncatedLinks === true
  });
}

function createButtonLabelEntryFromMarkers() {
  const markers = (state.markers ?? []).filter((marker) => marker.source === MarkerSource.DOM_TEXT);
  if (!markers.length) {
    return null;
  }
  const normalizedValues = normalizeButtonLabelValues(
    markers.map((marker) => (typeof marker.label === "string" ? marker.label : ""))
  );
  if (!normalizedValues.length) {
    return null;
  }
  return createButtonLabelEntry({
    buttonValues: normalizedValues,
    linkValues: [],
    totalButtons: normalizedValues.length,
    truncatedButtons: normalizedValues.length > BUTTON_LABEL_MAX_ITEMS
  });
}

function createButtonLabelEntry({
  buttonValues = [],
  linkValues = [],
  totalButtons,
  totalLinks,
  truncatedButtons = false,
  truncatedLinks = false
}) {
  const aggregated = aggregateButtonLabelValues([...buttonValues, ...linkValues], BUTTON_LABEL_MAX_ITEMS);
  if (!aggregated.values.length) {
    return null;
  }
  const buttonCount = typeof totalButtons === "number" ? totalButtons : buttonValues.length;
  const linkCount = typeof totalLinks === "number" ? totalLinks : linkValues.length;
  const detailParts = [];
  if (buttonCount) {
    detailParts.push(`${buttonCount} bouton${buttonCount > 1 ? "s" : ""}`);
  }
  if (linkCount) {
    detailParts.push(`${linkCount} lien${linkCount > 1 ? "s" : ""}`);
  }
  if (truncatedButtons || truncatedLinks || aggregated.truncated) {
    detailParts.push("aperçu partiel");
  }
  const detail =
    detailParts.length > 0 ? `Libellés CTA • ${detailParts.join(" • ")}` : "Libellés CTA";
  return {
    key: BUTTON_LABEL_ENTRY_KEY,
    value: aggregated.values.join("\n"),
    detail
  };
}

function normalizeButtonLabelValues(values) {
  if (!Array.isArray(values)) {
    return [];
  }
  return values
    .map((value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""))
    .filter((value) => value.length >= 2);
}

function aggregateButtonLabelValues(values, limit = BUTTON_LABEL_MAX_ITEMS) {
  const seen = new Set();
  const ordered = [];
  values.forEach((value) => {
    if (!value) {
      return;
    }
    const normalizedKey = value.toLowerCase();
    if (seen.has(normalizedKey)) {
      return;
    }
    seen.add(normalizedKey);
    if (ordered.length < limit) {
      ordered.push(value);
    }
  });
  return {
    values: ordered,
    truncated: seen.size > ordered.length
  };
}

function getFormStructureMarkers() {
  return (state.markers ?? []).filter(
    (marker) => marker.source === MarkerSource.DOM_FORM_STRUCTURE
  );
}

function getFormStructureEntries() {
  const markers = getFormStructureMarkers();
  if (!markers.length) {
    return [];
  }
  const aggregated = {
    formLabels: new Map(),
    columnHeaders: new Map()
  };
  markers.forEach((marker) => {
    normalizeFormStructureValues(marker?.payload?.formLabels).forEach((value) => {
      const key = value.toLowerCase();
      if (!aggregated.formLabels.has(key)) {
        aggregated.formLabels.set(key, value);
      }
    });
    normalizeFormStructureValues(marker?.payload?.columnHeaders).forEach((value) => {
      const key = value.toLowerCase();
      if (!aggregated.columnHeaders.has(key)) {
        aggregated.columnHeaders.set(key, value);
      }
    });
  });
  const entries = [];
  const formLabels = Array.from(aggregated.formLabels.values());
  if (formLabels.length) {
    entries.push({
      key: "form.labels",
      value: formLabels.join("\n"),
      detail: `Libellés de formulaires (${formLabels.length})`
    });
  }
  const columnHeaders = Array.from(aggregated.columnHeaders.values());
  if (columnHeaders.length) {
    entries.push({
      key: "table.headers",
      value: columnHeaders.join("\n"),
      detail: `En-têtes de colonnes (${columnHeaders.length})`
    });
  }
  return entries;
}

function normalizeFormStructureValues(values) {
  if (!Array.isArray(values)) {
    return [];
  }
  return values
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter(Boolean);
}

function createMarkerListItem(entry) {
  const li = document.createElement("li");
  li.className =
    "flex flex-col gap-2 px-4 py-3 transition hover:bg-slate-50 focus-within:bg-slate-50";
  const row = document.createElement("div");
  row.className = "flex items-start justify-between gap-3";
  const keyEl = document.createElement("span");
  keyEl.className = "text-sm font-semibold text-slate-900 whitespace-nowrap";
  keyEl.textContent = entry.key ?? "—";
  const valueEl = document.createElement("div");
  valueEl.className = "flex-1 text-sm text-slate-600 marker-value";
  const value = entry.value ?? "—";
  if (value.includes("\n")) {
    valueEl.classList.add("marker-value--multiline");
    value.split("\n").forEach((line) => {
      const lineEl = document.createElement("span");
      lineEl.className = "marker-value-line";
      lineEl.textContent = line || " ";
      valueEl.appendChild(lineEl);
    });
  } else {
    valueEl.textContent = value;
  }
  row.appendChild(keyEl);
  row.appendChild(valueEl);
  li.appendChild(row);
  return li;
}

function filterEntries(entries, searchQuery) {
  const normalized = searchQuery?.trim().toLowerCase();
  if (!normalized) {
    return entries;
  }
  return entries.filter((entry) => {
    const key = entry.key?.toLowerCase() ?? "";
    const value = entry.value?.toLowerCase() ?? "";
    return key.includes(normalized) || value.includes(normalized);
  });
}

function sortEntries(entries) {
  return entries
    .slice()
    .sort((a, b) => {
      const aEmpty = isEmptyEntry(a);
      const bEmpty = isEmptyEntry(b);
      if (aEmpty === bEmpty) {
        return 0;
      }
      return aEmpty ? 1 : -1;
    });
}

function isEmptyEntry(entry) {
  const value = entry?.value ?? "";
  return !value || value === "—" || value.trim() === "";
}

function updateStatusMessage(total, visible) {
  if (!total) {
    setStatusMessage("Aucun marqueur détecté pour l’instant.");
    return;
  }
  if (state.searchQuery?.trim()) {
    if (visible) {
      setStatusMessage(`${visible}/${total} marqueur(s) correspondent à la recherche.`);
    } else {
      setStatusMessage(
        `Aucun marqueur ne correspond à la recherche (${total} collecté${total > 1 ? "s" : ""}).`
      );
    }
    return;
  }
  setStatusMessage(`${total} marqueur(s) collecté(s)`);
}

function pushEntry(list, key, value, detail) {
  if (!key) {
    return;
  }
  let stringValue;
  if (value == null || value === "") {
    stringValue = "—";
  } else if (typeof value === "string") {
    stringValue = value;
  } else {
    stringValue = JSON.stringify(value, null, 2);
  }
  list.push({
    key,
    value: stringValue,
    detail
  });
}

function updateAppHighlight() {
  const container = document.getElementById("appHighlight");
  const valueEl = document.getElementById("appHighlightValue");
  if (!container || !valueEl) {
    return;
  }
  const appName = state.webAppDetection?.appNameMain?.trim();
  if (appName) {
    valueEl.textContent = appName;
    container.classList.remove("is-empty");
    container.setAttribute("aria-busy", "false");
  } else {
    valueEl.textContent = "—";
    container.classList.add("is-empty");
    container.setAttribute("aria-busy", "true");
  }
}

function isSupportedTab() {
  const url = state.tabInfo?.url ?? "";
  return /^https?:\/\//i.test(url);
}

function extractDomain(url) {
  if (!url) {
    return null;
  }
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function queryActiveTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs));
  });
}

function sendRuntimeMessage(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        return reject(chrome.runtime.lastError);
      }
      resolve(response);
    });
  });
}

function sendTabMessage(tabId, payload) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, payload, (response) => {
      if (chrome.runtime.lastError) {
        const errorMessage = chrome.runtime.lastError?.message ?? String(chrome.runtime.lastError);
        resolve({ ok: false, error: errorMessage });
      } else {
        resolve({ ok: true, response });
      }
    });
  });
}

function setStatusMessage(message) {
  const status = document.getElementById("status");
  if (status) {
    status.textContent = message;
  }
}

function setActiveTab(tab) {
  const normalizedTab = normalizeTab(tab);
  if (state.activeTab === normalizedTab) {
    syncActiveTabUI();
    return;
  }
  state.activeTab = normalizedTab;
  syncActiveTabUI();
}

function syncActiveTabUI() {
  const activeTab = normalizeTab(state.activeTab);
  state.activeTab = activeTab;
  const buttonConfigs = [
    { id: "tabNameBtn", tab: "name" },
    { id: "tabFeatureBtn", tab: "feature" },
    { id: "tabTechnicalBtn", tab: "technical" }
  ];
  buttonConfigs.forEach(({ id, tab }) => {
    toggleTabButtonActive(document.getElementById(id), activeTab === tab);
  });

  const panelConfigs = [
    { id: "tabPanelName", tab: "name" },
    { id: "tabPanelFeature", tab: "feature" },
    { id: "tabPanelTechnical", tab: "technical" }
  ];
  panelConfigs.forEach(({ id, tab }) => {
    const panel = document.getElementById(id);
    if (!panel) {
      return;
    }
    const isActive = activeTab === tab;
    panel.classList.toggle("hidden", !isActive);
    panel.setAttribute("aria-hidden", String(!isActive));
  });
}

function normalizeTab(tab) {
  if (VALID_TABS.has(tab)) {
    return tab;
  }
  return "name";
}

function toggleTabButtonActive(button, isActive) {
  if (!button) {
    return;
  }
  button.classList.toggle("is-active", isActive);
  button.setAttribute("aria-selected", String(isActive));
  button.tabIndex = isActive ? 0 : -1;
}

function collectMetaTagsFromPage(allowedKeys = []) {
  const whitelist = new Set(
    Array.isArray(allowedKeys) ? allowedKeys.map((key) => (key ? key.toLowerCase() : "")) : []
  );
  const metas = Array.from(
    document.querySelectorAll("meta[name], meta[property], meta[http-equiv]")
  );
  return metas
    .map((meta) => {
      const name = meta.getAttribute("name");
      const property = meta.getAttribute("property");
      const httpEquiv = meta.getAttribute("http-equiv");
      const key = name || property || httpEquiv;
      if (!key) {
        return null;
      }
      const normalizedKey = key.trim().toLowerCase();
      if (whitelist.size && !whitelist.has(normalizedKey)) {
        return null;
      }
      const value = meta.getAttribute("content") ?? meta.getAttribute("value") ?? "";
      const detail = name ? "name" : property ? "property" : "http-equiv";
      return { key, value, detail };
    })
    .filter(Boolean);
}

async function collectHeadingSummaryFromPage(levels = ["h1", "h2", "h3"], options = {}) {
  const {
    readyTimeout = 2000,
    hydrationDelay = 300,
    stableDuration = 500,
    mutationTimeout = 5000,
    minStaticWait = 400
  } = options ?? {};

  await waitForDocumentReady(readyTimeout);
  await waitForHydrationDelay(hydrationDelay);
  return waitForHeadingSnapshot(levels, { stableDuration, mutationTimeout, minStaticWait });

  function snapshotHeadings(levelList = []) {
    const clean = (value) => (value || "").replace(/\s+/g, " ").trim();
    return levelList.map((level) => {
      const elements = Array.from(document.querySelectorAll(level));
      const entries = elements
        .map((element) => clean(element.textContent))
        .filter(Boolean);
      return {
        level,
        entries
      };
    });
  }

  function waitForDocumentReady(timeoutMs = 2000) {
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

  function waitForHydrationDelay(delayMs = 0) {
    if (!delayMs) {
      return Promise.resolve();
    }
    if (typeof window.requestIdleCallback === "function") {
      return new Promise((resolve) => window.requestIdleCallback(resolve, { timeout: delayMs }));
    }
    return new Promise((resolve) => window.setTimeout(resolve, delayMs));
  }

  function waitForHeadingSnapshot(levelList = [], config = {}) {
    const body = document.body || document.documentElement;
    if (!body) {
      return Promise.resolve(snapshotHeadings(levelList));
    }
    const observerSupported = typeof MutationObserver === "function";
    if (!observerSupported) {
      return Promise.resolve(snapshotHeadings(levelList));
    }
    const {
      stableDuration: stableMs = 500,
      mutationTimeout: timeoutMs = 5000,
      minStaticWait: minStaticMs = 400
    } = config;
    return new Promise((resolve) => {
      let resolved = false;
      let rafId = null;
      const startTs = performance.now();
      let lastChangeTs = startTs;
      let hasObservedChange = false;
      let latestSnapshot = snapshotHeadings(levelList);
      let serializedSnapshot = serializeSnapshot(latestSnapshot);
      const timeoutId = window.setTimeout(finish, timeoutMs);
      const evaluationIntervalId = window.setInterval(evaluate, 150);

      const observer = new MutationObserver(() => {
        scheduleSnapshotRefresh();
      });

      observer.observe(body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true
      });

      scheduleSnapshotRefresh();

      function scheduleSnapshotRefresh() {
        if (resolved || rafId != null) {
          return;
        }
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          const nextSnapshot = snapshotHeadings(levelList);
          const nextSerialized = serializeSnapshot(nextSnapshot);
          if (nextSerialized !== serializedSnapshot) {
            serializedSnapshot = nextSerialized;
            latestSnapshot = nextSnapshot;
            hasObservedChange = true;
            lastChangeTs = performance.now();
          }
          evaluate();
        });
      }

      function evaluate() {
        if (resolved) {
          return;
        }
        const now = performance.now();
        const elapsedSinceStart = now - startTs;
        const elapsedSinceChange = now - lastChangeTs;
        if (hasObservedChange) {
          if (elapsedSinceChange >= stableMs) {
            finish();
          }
          return;
        }
        const hasHeadingContent = snapshotHasContent(latestSnapshot);
        if (hasHeadingContent && elapsedSinceStart >= minStaticMs) {
          finish();
          return;
        }
        if (elapsedSinceStart >= timeoutMs) {
          finish();
        }
      }

      function finish() {
        if (resolved) {
          return;
        }
        resolved = true;
        observer.disconnect();
        window.clearTimeout(timeoutId);
        window.clearInterval(evaluationIntervalId);
        if (rafId != null) {
          window.cancelAnimationFrame(rafId);
        }
        resolve(latestSnapshot);
      }
    });
  }

  function serializeSnapshot(snapshot = []) {
    try {
      return JSON.stringify(
        snapshot.map((entry) => ({
          level: entry.level,
          entries: Array.isArray(entry.entries) ? entry.entries : []
        }))
      );
    } catch {
      return "";
    }
  }

  function snapshotHasContent(snapshot = []) {
    return snapshot.some(
      (entry) =>
        Array.isArray(entry.entries) &&
        entry.entries.some((text) => typeof text === "string" && text.trim())
    );
  }
}

async function collectHrefSnapshotFromPage(options = {}) {
  const {
    readyTimeout = 2000,
    hydrationDelay = 150,
    maxItems = 800
  } = options ?? {};

  await waitForDocumentReady(readyTimeout);
  await waitForHydrationDelay(hydrationDelay);

  const anchors = collectAnchorsWithShadow(document);
  const seen = new Set();
  const hrefs = [];
  anchors.forEach((anchor) => {
    const normalized = normalizeHrefFromAnchor(anchor);
    if (!normalized || seen.has(normalized)) {
      return;
    }
    seen.add(normalized);
    if (hrefs.length < maxItems) {
      hrefs.push(normalized);
    }
  });
  return {
    hrefs,
    total: seen.size,
    truncated: seen.size > hrefs.length
  };

  function normalizeHrefFromAnchor(anchor) {
    if (!anchor) {
      return "";
    }
    const rawValue = anchor.getAttribute("href") ?? "";
    const candidate = (typeof rawValue === "string" && rawValue.trim()) || anchor.href || "";
    const trimmed = candidate.trim();
    if (!trimmed || trimmed === "—") {
      return "";
    }
    return trimmed;
  }

  function waitForDocumentReady(timeoutMs = 2000) {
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

  function waitForHydrationDelay(delayMs = 0) {
    if (!delayMs) {
      return Promise.resolve();
    }
    if (typeof window.requestIdleCallback === "function") {
      return new Promise((resolve) => window.requestIdleCallback(resolve, { timeout: delayMs }));
    }
    return new Promise((resolve) => window.setTimeout(resolve, delayMs));
  }

  function collectAnchorsWithShadow(root) {
    const result = [];
    const queue = [];
    const visited = new Set();

    function enqueue(scope) {
      if (scope && typeof scope.querySelectorAll === "function" && !visited.has(scope)) {
        visited.add(scope);
        queue.push(scope);
      }
    }

    if (root instanceof Document || root instanceof ShadowRoot || root instanceof DocumentFragment) {
      enqueue(root);
    } else if (root?.ownerDocument) {
      enqueue(root.ownerDocument);
    } else {
      enqueue(document);
    }

    while (queue.length) {
      const scope = queue.shift();
      scope.querySelectorAll("a[href]").forEach((anchor) => result.push(anchor));
      scope.querySelectorAll("*").forEach((element) => {
        if (element.shadowRoot) {
          enqueue(element.shadowRoot);
        }
        if (element.tagName === "IFRAME" || element.tagName === "FRAME") {
          try {
            const doc = element.contentDocument;
            if (doc) {
              enqueue(doc);
            }
          } catch {
            // Cross-origin iframe, ignore
          }
        }
      });
    }

    return result;
  }
}

async function collectButtonLabelSnapshotFromPage(options = {}) {
  const {
    readyTimeout = 2000,
    hydrationDelay = 200,
    maxButtonItems = 220,
    maxLinkItems = 220
  } = options ?? {};
  const BUTTON_SELECTOR = [
    "button",
    "[role='button']",
    "summary",
    "[data-action]",
    "[data-feature]",
    "input[type='button']",
    "input[type='submit']",
    "input[type='reset']"
  ].join(",");
  const LINK_SELECTOR = "a[href]";

  await waitForDocumentReady(readyTimeout);
  await waitForHydrationDelay(hydrationDelay);

  const buttonResult = collectInteractiveLabels(BUTTON_SELECTOR, maxButtonItems);
  const linkResult = collectInteractiveLabels(LINK_SELECTOR, maxLinkItems);

  return {
    buttons: buttonResult.labels,
    links: linkResult.labels,
    totalButtons: buttonResult.total,
    totalLinks: linkResult.total,
    truncatedButtons: buttonResult.truncated,
    truncatedLinks: linkResult.truncated
  };

  function collectInteractiveLabels(selector, limit = 200) {
    const elements = collectElementsWithShadow(document, selector);
    const values = [];
    const seen = new Set();
    elements.forEach((element) => {
      const label = extractInteractiveLabel(element);
      if (!label) {
        return;
      }
      const key = label.toLowerCase();
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      if (values.length < limit) {
        values.push(label);
      }
    });
    return {
      labels: values,
      total: seen.size,
      truncated: seen.size > values.length
    };
  }

  function extractInteractiveLabel(element) {
    if (!element) {
      return "";
    }
    const candidates = [];
    if (element instanceof HTMLInputElement) {
      candidates.push(element.value);
      candidates.push(element.placeholder);
    }
    candidates.push(element.innerText);
    candidates.push(element.textContent);
    candidates.push(element.getAttribute?.("aria-label"));
    candidates.push(element.getAttribute?.("data-label"));
    candidates.push(element.getAttribute?.("title"));
    const describedBy = element.getAttribute?.("aria-describedby");
    if (describedBy) {
      describedBy
        .split(/\s+/)
        .map((id) => document.getElementById(id))
        .filter(Boolean)
        .forEach((ref) => {
          candidates.push(ref?.innerText);
          candidates.push(ref?.textContent);
        });
    }
    for (const candidate of candidates) {
      const normalized = normalizeInteractiveLabel(candidate);
      if (normalized) {
        return normalized;
      }
    }
    const altNode =
      element.querySelector?.("img[alt], svg[aria-label], svg[title], [data-icon-label]") ?? null;
    if (altNode) {
      const altCandidates = [
        altNode.getAttribute?.("alt"),
        altNode.getAttribute?.("aria-label"),
        altNode.getAttribute?.("title"),
        altNode.textContent
      ];
      for (const candidate of altCandidates) {
        const normalized = normalizeInteractiveLabel(candidate);
        if (normalized) {
          return normalized;
        }
      }
    }
    return "";
  }

  function normalizeInteractiveLabel(value) {
    if (typeof value !== "string") {
      return "";
    }
    const normalized = value.replace(/\s+/g, " ").trim();
    if (!normalized || normalized === "—") {
      return "";
    }
    return normalized;
  }

  function collectElementsWithShadow(root, selector) {
    const result = [];
    const visited = new Set();
    const queue = [];

    function enqueue(scope) {
      if (!scope || visited.has(scope) || typeof scope.querySelectorAll !== "function") {
        return;
      }
      visited.add(scope);
      queue.push(scope);
    }

    if (
      root instanceof Document ||
      root instanceof ShadowRoot ||
      root instanceof DocumentFragment
    ) {
      enqueue(root);
    } else if (root?.ownerDocument) {
      enqueue(root.ownerDocument);
    } else {
      enqueue(document);
    }

    while (queue.length) {
      const scope = queue.shift();
      try {
        scope.querySelectorAll(selector).forEach((element) => result.push(element));
      } catch {
        // Sélecteur invalide ou non supporté
      }
      scope.querySelectorAll("*").forEach((element) => {
        if (element.shadowRoot) {
          enqueue(element.shadowRoot);
        }
        if (element.tagName === "IFRAME" || element.tagName === "FRAME") {
          try {
            if (element.contentDocument) {
              enqueue(element.contentDocument);
            }
          } catch {
            // iframe cross-origin ignorée
          }
        }
      });
    }

    return result;
  }

  function waitForDocumentReady(timeoutMs = 2000) {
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

  function waitForHydrationDelay(delayMs = 0) {
    if (!delayMs) {
      return Promise.resolve();
    }
    if (typeof window.requestIdleCallback === "function") {
      return new Promise((resolve) => window.requestIdleCallback(resolve, { timeout: delayMs }));
    }
    return new Promise((resolve) => window.setTimeout(resolve, delayMs));
  }
}

