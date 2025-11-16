import {
  APP_NAME_META_TAGS,
  CandidateSource,
  makeCandidate,
  selectMainCandidate
} from "../../shared/webapp.js";

const BRAND_SELECTORS = [
  ".navbar-brand",
  ".logo",
  ".app-logo",
  ".brand",
  "[class*='logo']",
  "[class*='brand']",
  "[class*='app-logo']",
  "[data-test*='logo']",
  "[data-testid*='logo']",
  "header [aria-label]",
  "header img[alt]"
];
const HEADER_CONTAINER_SELECTORS = [
  "header",
  "nav",
  "[role='banner']",
  ".navbar",
  ".topbar",
  ".app-header",
  ".site-header"
];
const HEADER_ROOT_LIMIT = 5;
const HEADER_REPEAT_MIN_OCCURRENCES = 2;
const HEADER_REPEAT_MAX_LENGTH = 20;
const HEADER_REPEAT_CANDIDATE_LIMIT = 3;
const GENERIC_HEADER_TEXT = [
  "home",
  "accueil",
  "features",
  "pricing",
  "plans",
  "contact",
  "support",
  "help",
  "blog",
  "docs",
  "documentation",
  "login",
  "log in",
  "logout",
  "sign in",
  "sign out",
  "register",
  "signup",
  "sign up"
];
const GENERIC_ALT_TOKENS = ["logo", "icon", "avatar", "image", "picture", "wordmark", "brandmark"];

const MAX_STORAGE_KEYS = 30;
const MAX_DOM_BRAND_HINTS = 10;
const TITLE_SPLIT_REGEX = /[-–|•:]/;

let manifestCache = null;

export async function detectWebApp() {
  const url = window.location.href;
  const domain = window.location.host;
  const metadata = collectMetadata();
  const manifest = await collectManifest();
  const jsonldApplications = collectJsonLd();
  const domBrandHints = collectDomBrandHints();
  const storageHints = await collectStorageHints();
  const cookieHints = collectCookieHints();

  const candidates = [];
  pushCandidate(candidates, metadata.titleCandidate);
  metadata.metaCandidates.forEach((candidate) => pushCandidate(candidates, candidate));
  manifest?.candidates?.forEach((candidate) => pushCandidate(candidates, candidate));
  jsonldApplications.forEach((entry) => pushCandidate(candidates, entry.candidate));
  domBrandHints.forEach((hint) => {
    const value = hint.candidateText || hint.text || hint.alt || hint.ariaLabel || hint.title;
    pushCandidate(
      candidates,
      makeCandidate({
        value,
        source: hint.source,
        confidence: 0.6,
        details: { selector: hint.selector }
      })
    );
  });
  storageHints.localStorageKeyPrefixes.forEach((prefix) =>
    pushCandidate(
      candidates,
      makeCandidate({
        value: prefix,
        source: CandidateSource.STORAGE_PREFIX,
        confidence: 0.45
      })
    )
  );
  storageHints.indexedDbNames.forEach((name) =>
    pushCandidate(
      candidates,
      makeCandidate({
        value: name,
        source: CandidateSource.INDEXED_DB,
        confidence: 0.5
      })
    )
  );
  cookieHints.cookieNames.forEach((cookie) =>
    pushCandidate(
      candidates,
      makeCandidate({
        value: cookie,
        source: CandidateSource.COOKIE_NAME,
        confidence: 0.35
      })
    )
  );
  pushCandidate(
    candidates,
    makeCandidate({
      value: deriveNameFromDomain(domain),
      source: CandidateSource.DOMAIN,
      confidence: 0.4
    })
  );

  const cleanedCandidates = candidates.filter(Boolean);
  const appNameMain = selectMainCandidate(cleanedCandidates, domain);
  const heuristics = buildWebAppHeuristics({
    storageHints,
    domBrandHints,
    jsonldApplications,
    manifest,
    metadata
  });

  return {
    url,
    domain,
    isWebApplication: heuristics.score >= 0.5,
    isWebApplicationScore: heuristics.score,
    appNameMain,
    appNameCandidates: cleanedCandidates,
    metadata: {
      title: metadata.title,
      meta: metadata.metaValues
    },
    manifest: manifest?.info,
    jsonldApplications: jsonldApplications.map(({ candidate, ...rest }) => rest),
    domBrandHints: domBrandHints.map(({ candidate, ...rest }) => rest),
    storageHints,
    cookieHints,
    networkHints: undefined,
    heuristicsSignals: heuristics.signals
  };
}

function collectMetadata() {
  const metaValues = {};
  const metaCandidates = [];
  APP_NAME_META_TAGS.forEach(({ key, selector, source }) => {
    const content = document.querySelector(selector)?.getAttribute("content");
    if (content) {
      metaValues[key] = content;
      metaCandidates.push(
        makeCandidate({
          value: content,
          source
        })
      );
    }
    if (!Object.prototype.hasOwnProperty.call(metaValues, key)) {
      metaValues[key] = content ?? null;
    }
  });
  const title = document.title || document.querySelector("title")?.textContent || "";
  let titleCandidate = null;
  if (title) {
    const segment = title.split(TITLE_SPLIT_REGEX).map((part) => part.trim()).filter(Boolean)[0];
    titleCandidate = makeCandidate({
      value: segment || title,
      source: CandidateSource.TITLE,
      confidence: segment ? 0.6 : 0.5
    });
  }
  return { title, metaValues, metaCandidates, titleCandidate };
}

async function collectManifest() {
  if (manifestCache) {
    return manifestCache;
  }
  const link = document.querySelector("link[rel='manifest']");
  if (!link?.href) {
    manifestCache = null;
    return null;
  }
  const manifestUrl = new URL(link.href, window.location.href).toString();
  try {
    const response = await fetch(manifestUrl, { credentials: "same-origin" });
    if (!response.ok) {
      throw new Error("manifest fetch failed");
    }
    const json = await response.json();
    const info = {
      url: manifestUrl,
      name: json.name,
      short_name: json.short_name,
      start_url: json.start_url,
      scope: json.scope
    };
    const candidates = [];
    if (json.name) {
      candidates.push(
        makeCandidate({
          value: json.name,
          source: CandidateSource.MANIFEST_NAME,
          confidence: 0.95
        })
      );
    }
    if (json.short_name) {
      candidates.push(
        makeCandidate({
          value: json.short_name,
          source: CandidateSource.MANIFEST_SHORT_NAME,
          confidence: 0.9
        })
      );
    }
    manifestCache = { info, candidates };
    return manifestCache;
  } catch {
    manifestCache = null;
    return null;
  }
}

function collectJsonLd() {
  const scripts = Array.from(document.querySelectorAll("script[type='application/ld+json']"));
  const apps = [];
  scripts.forEach((script) => {
    try {
      const json = JSON.parse(script.textContent || "{}");
      processJsonLdNode(json, apps);
    } catch {
      // ignore invalid JSON-LD
    }
  });
  return apps;
}

function processJsonLdNode(node, apps) {
  if (!node) {
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item) => processJsonLdNode(item, apps));
    return;
  }
  const nodeType = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
  if (nodeType.some((type) => type === "WebApplication" || type === "SoftwareApplication")) {
    const source =
      nodeType.includes("WebApplication") && CandidateSource.JSONLD_WEB_APP
        ? CandidateSource.JSONLD_WEB_APP
        : CandidateSource.JSONLD_SOFTWARE_APP;
    apps.push({
      type: nodeType.find((type) => typeof type === "string"),
      name: node.name,
      applicationCategory: node.applicationCategory,
      operatingSystem: node.operatingSystem,
      candidate: makeCandidate({
        value: node.name,
        source,
        confidence: 0.85
      }),
      raw: node
    });
  }
  Object.values(node)
    .filter((value) => typeof value === "object")
    .forEach((child) => processJsonLdNode(child, apps));
}

function collectDomBrandHints() {
  const baseElements = Array.from(document.querySelectorAll(BRAND_SELECTORS.join(",")));
  const hints = baseElements
    .map((element) =>
      makeDomHint(element, determineBrandSource(element))
    )
    .filter(Boolean);

  const headerRoots = collectHeaderRoots();
  if (headerRoots.length > 0) {
    hints.push(...collectHeaderImageAltHints(headerRoots));
    hints.push(...collectHeaderRepeatedTextHints(headerRoots));
  }

  const uniqueHints = [];
  const seen = new Set();
  hints.forEach((hint) => {
    if (!hint?.candidateText) {
      return;
    }
    const key = `${hint.candidateText.toLowerCase()}:${hint.selector}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueHints.push(hint);
    }
  });

  return uniqueHints.slice(0, MAX_DOM_BRAND_HINTS);
}

function determineBrandSource(element) {
  if (!element?.matches) {
    return CandidateSource.DOM_HEADER;
  }
  if (element.matches(".navbar-brand")) {
    return CandidateSource.DOM_NAVBAR;
  }
  if (
    element.matches(
      "[class*='logo'], .logo, .app-logo, [class*='app-logo'], header img, [data-test*='logo'], [data-testid*='logo']"
    )
  ) {
    return CandidateSource.DOM_LOGO;
  }
  return CandidateSource.DOM_HEADER;
}

function collectHeaderRoots() {
  const nodes = HEADER_CONTAINER_SELECTORS.flatMap((selector) =>
    Array.from(document.querySelectorAll(selector))
  );
  const unique = Array.from(new Set(nodes));
  return unique.slice(0, HEADER_ROOT_LIMIT);
}

function collectHeaderImageAltHints(roots) {
  const hints = [];
  const seenAlt = new Set();
  roots.forEach((root) => {
    const images = Array.from(root.querySelectorAll("img[alt]"));
    images.forEach((img) => {
      const altRaw = img.getAttribute("alt");
      const altText = cleanText(altRaw);
      if (!looksLikeAppName(altText)) {
        return;
      }
      const key = altText.toLowerCase();
      if (seenAlt.has(key)) {
        return;
      }
      seenAlt.add(key);
      const hint = makeDomHint(img, CandidateSource.DOM_HEADER_IMAGE_ALT, {
        candidateTextOverride: altText,
        textOverride: altText
      });
      if (hint) {
        hints.push(hint);
      }
    });
  });
  return hints;
}

function collectHeaderRepeatedTextHints(roots) {
  const entries = [];
  roots.forEach((root) => {
    const elements = Array.from(
      root.querySelectorAll("a, button, span, strong, b, h1, h2, h3, div, [role='link'], [role='button']")
    );
    elements.forEach((element) => {
      const text = cleanText(element.textContent);
      if (!text) {
        return;
      }
      if (text.length < 2 || text.length > HEADER_REPEAT_MAX_LENGTH) {
        return;
      }
      if (!/[a-z]/i.test(text)) {
        return;
      }
      if (isGenericHeaderText(text)) {
        return;
      }
      entries.push({ text, element });
    });
  });

  const occurrences = new Map();
  entries.forEach(({ text, element }) => {
    const key = text.toLowerCase();
    if (!occurrences.has(key)) {
      occurrences.set(key, { text, elements: [] });
    }
    occurrences.get(key).elements.push(element);
  });

  const hints = [];
  Array.from(occurrences.values())
    .filter(({ elements }) => elements.length >= HEADER_REPEAT_MIN_OCCURRENCES)
    .slice(0, HEADER_REPEAT_CANDIDATE_LIMIT)
    .forEach(({ text, elements }) => {
      const hint = makeDomHint(elements[0], CandidateSource.DOM_HEADER_REPEAT_TEXT, {
        textOverride: text,
        candidateTextOverride: text
      });
      if (hint) {
        hints.push(hint);
      }
    });
  return hints;
}

function makeDomHint(element, source, { textOverride, candidateTextOverride } = {}) {
  if (!element) {
    return null;
  }
  const rawTextContent = element.textContent ?? "";
  const cleanedText =
    textOverride !== undefined ? cleanText(textOverride) : cleanText(rawTextContent);
  const alt = element.getAttribute?.("alt") || undefined;
  const ariaLabel = element.getAttribute?.("aria-label") || undefined;
  const title = element.getAttribute?.("title") || undefined;
  const candidateValue =
    candidateTextOverride !== undefined
      ? cleanText(candidateTextOverride)
      : cleanedText || cleanText(alt) || cleanText(ariaLabel) || cleanText(title);
  if (!candidateValue) {
    return null;
  }
  return {
    selector: buildSelector(element),
    text: cleanedText || undefined,
    rawText: rawTextContent || undefined,
    alt: alt || undefined,
    ariaLabel: ariaLabel || undefined,
    title: title || undefined,
    source,
    candidateText: candidateValue,
    candidateTextRaw:
      candidateTextOverride !== undefined
        ? candidateTextOverride
        : textOverride !== undefined
        ? textOverride
        : rawTextContent || undefined
  };
}

function looksLikeAppName(value) {
  if (!value) {
    return false;
  }
  const normalized = value.trim();
  if (normalized.length < 2 || normalized.length > 40) {
    return false;
  }
  if (!/[a-z]/i.test(normalized)) {
    return false;
  }
  const lower = normalized.toLowerCase();
  return !GENERIC_ALT_TOKENS.some((token) => lower.includes(token));
}

function isGenericHeaderText(text) {
  if (!text) {
    return true;
  }
  return GENERIC_HEADER_TEXT.includes(text.toLowerCase());
}

async function collectStorageHints() {
  const localStorageKeyPrefixes = extractKeyPrefixes(readStorageKeys(window.localStorage));
  const sessionStorageKeyPrefixes = extractKeyPrefixes(readStorageKeys(window.sessionStorage));
  const indexedDbNames = [];
  if (typeof indexedDB?.databases === "function") {
    try {
      const databases = await indexedDB.databases();
      (databases || [])
        .map((db) => db?.name)
        .filter(Boolean)
        .slice(0, 10)
        .forEach((name) => indexedDbNames.push(name));
    } catch {
      // ignore
    }
  }
  return {
    localStorageKeyPrefixes,
    sessionStorageKeyPrefixes,
    indexedDbNames
  };
}

function readStorageKeys(storage) {
  if (!storage) {
    return [];
  }
  const keys = [];
  for (let i = 0; i < storage.length && keys.length < MAX_STORAGE_KEYS; i += 1) {
    const key = storage.key(i);
    if (key) {
      keys.push(key);
    }
  }
  return keys;
}

function extractKeyPrefixes(keys = []) {
  const prefixes = new Set();
  keys.forEach((key) => {
    const match = key.split(/[:._-]/)[0];
    if (match && match.length > 3) {
      prefixes.add(match);
    }
  });
  return Array.from(prefixes).slice(0, 10);
}

function collectCookieHints() {
  const cookies = (document.cookie || "")
    .split(";")
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  const names = cookies.map((cookie) => cookie.split("=")[0]).filter(Boolean);
  return {
    cookieNames: Array.from(new Set(names)).slice(0, 10)
  };
}

function buildWebAppHeuristics({ storageHints, domBrandHints, jsonldApplications, manifest, metadata }) {
  const signals = [];
  let score = 0;

  if (storageHints.localStorageKeyPrefixes.length + storageHints.sessionStorageKeyPrefixes.length > 5) {
    signals.push("storage-heavy");
    score += 0.2;
  }
  if ((storageHints.indexedDbNames?.length ?? 0) > 0) {
    signals.push("indexeddb");
    score += 0.15;
  }
  if (jsonldApplications.length > 0) {
    signals.push("jsonld-app");
    score += 0.2;
  }
  if (manifest?.info?.name || manifest?.info?.short_name) {
    signals.push("pwa-manifest");
    score += 0.25;
  }
  if (domBrandHints.length > 0) {
    signals.push("dom-branding");
    score += 0.1;
  }
  if (hasAppRoutes(window.location.pathname)) {
    signals.push("app-routes");
    score += 0.15;
  }
  if (hasAuthMarkers()) {
    signals.push("auth-form");
    score += 0.1;
  }
  if (metadata.title && /dashboard|workspace|app|console/i.test(metadata.title)) {
    signals.push("title-app-keyword");
    score += 0.05;
  }

  return {
    score: Math.min(score, 1),
    signals
  };
}

function hasAppRoutes(pathname) {
  return /(app|dashboard|projects|workspace|admin|console|panel)/i.test(pathname);
}

function hasAuthMarkers() {
  const passwordInput = document.querySelector("input[type='password']");
  const loginButtons = Array.from(
    document.querySelectorAll("button, a, input[type='submit'], [role='button']")
  ).filter((element) => /login|sign in|connexion|auth/i.test(element.innerText || element.value || ""));
  return Boolean(passwordInput || loginButtons.length >= 2);
}

function cleanText(value) {
  return (value || "").replace(/\s+/g, " ").trim();
}

function buildSelector(element) {
  if (!element || !element.tagName) {
    return "";
  }
  const parts = [];
  let node = element;
  while (node && node.nodeType === Node.ELEMENT_NODE && parts.length < 4) {
    let part = node.tagName.toLowerCase();
    if (node.id) {
      part += `#${node.id}`;
      parts.unshift(part);
      break;
    }
    if (node.classList?.length) {
      part += `.${Array.from(node.classList)
        .slice(0, 2)
        .map((cls) => cls.replace(/\s+/g, ""))
        .join(".")}`;
    }
    parts.unshift(part);
    node = node.parentElement;
  }
  return parts.join(" > ");
}

function pushCandidate(list, candidate) {
  if (candidate && candidate.value) {
    list.push(candidate);
  }
}

function deriveNameFromDomain(domain = "") {
  if (!domain) {
    return "";
  }
  const segments = domain.split(".").filter(Boolean);
  if (segments.length >= 2) {
    return capitalize(segments[segments.length - 2]);
  }
  return capitalize(segments[0]);
}

function capitalize(value = "") {
  if (!value) {
    return value;
  }
  return value.charAt(0).toUpperCase() + value.slice(1);
}

