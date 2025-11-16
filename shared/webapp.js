export const CandidateSource = {
  MANIFEST_NAME: "manifest.name",
  MANIFEST_SHORT_NAME: "manifest.short_name",
  META_APP_NAME: "meta.application-name",
  META_APPLE_TITLE: "meta.apple-mobile-web-app-title",
  META_OG_SITE_NAME: "meta.og:site_name",
  META_OG_TITLE: "meta.og:title",
  META_TWITTER_TITLE: "meta.twitter:title",
  TITLE: "title",
  JSONLD_WEB_APP: "jsonld.WebApplication",
  JSONLD_SOFTWARE_APP: "jsonld.SoftwareApplication",
  DOM_LOGO: "dom.logo",
  DOM_NAVBAR: "dom.navbar-brand",
  DOM_HEADER: "dom.header",
  DOM_HEADER_IMAGE_ALT: "dom.header.img-alt",
  DOM_HEADER_REPEAT_TEXT: "dom.header.repeat-text",
  STORAGE_PREFIX: "storage.key-prefix",
  INDEXED_DB: "indexeddb.db-name",
  COOKIE_NAME: "cookie.name",
  DOMAIN: "domain"
};

export const APP_NAME_META_TAGS = [
  { key: "application-name", selector: "meta[name='application-name']", source: CandidateSource.META_APP_NAME },
  {
    key: "apple-mobile-web-app-title",
    selector: "meta[name='apple-mobile-web-app-title']",
    source: CandidateSource.META_APPLE_TITLE
  },
  { key: "og:site_name", selector: "meta[property='og:site_name']", source: CandidateSource.META_OG_SITE_NAME },
  { key: "og:title", selector: "meta[property='og:title']", source: CandidateSource.META_OG_TITLE },
  { key: "twitter:title", selector: "meta[name='twitter:title']", source: CandidateSource.META_TWITTER_TITLE }
];

export const APP_NAME_META_KEYS = APP_NAME_META_TAGS.map((entry) => entry.key);

export function isAppNameMetaKey(key = "") {
  const normalized = key?.toLowerCase().trim();
  if (!normalized) {
    return false;
  }
  return APP_NAME_META_KEYS.some((candidate) => candidate.toLowerCase() === normalized);
}

const SOURCE_CONFIDENCE = {
  [CandidateSource.MANIFEST_NAME]: 0.95,
  [CandidateSource.MANIFEST_SHORT_NAME]: 0.9,
  [CandidateSource.META_APP_NAME]: 0.85,
  [CandidateSource.META_APPLE_TITLE]: 0.8,
  [CandidateSource.META_OG_SITE_NAME]: 0.8,
  [CandidateSource.META_OG_TITLE]: 0.65,
  [CandidateSource.META_TWITTER_TITLE]: 0.6,
  [CandidateSource.TITLE]: 0.55,
  [CandidateSource.JSONLD_WEB_APP]: 0.85,
  [CandidateSource.JSONLD_SOFTWARE_APP]: 0.8,
  [CandidateSource.DOM_LOGO]: 0.65,
  [CandidateSource.DOM_NAVBAR]: 0.6,
  [CandidateSource.DOM_HEADER]: 0.55,
  [CandidateSource.DOM_HEADER_IMAGE_ALT]: 0.6,
  [CandidateSource.DOM_HEADER_REPEAT_TEXT]: 0.5,
  [CandidateSource.STORAGE_PREFIX]: 0.45,
  [CandidateSource.INDEXED_DB]: 0.5,
  [CandidateSource.COOKIE_NAME]: 0.35,
  [CandidateSource.DOMAIN]: 0.4
};

export function makeCandidate({ value, source, confidence, details }) {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const baseConfidence = SOURCE_CONFIDENCE[source] ?? 0.4;
  return {
    value: normalizeValue(trimmed),
    source,
    confidence: clamp01(confidence ?? baseConfidence),
    details
  };
}

export function selectMainCandidate(candidates = [], domain = "") {
  if (!candidates.length) {
    return null;
  }
  const normalizedDomain = (domain || "")
    .split(".")
    .filter(Boolean)
    .slice(-2)[0]
    ?.toLowerCase();
  let best = null;
  let bestScore = -1;
  candidates.forEach((candidate) => {
    if (!candidate?.value) {
      return;
    }
    const score =
      clamp01(candidate.confidence ?? 0.4) +
      (normalizedDomain && candidate.value.toLowerCase().includes(normalizedDomain) ? 0.1 : 0);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  });
  return best ? best.value : null;
}

function normalizeValue(value) {
  return value.replace(/\s+/g, " ").trim();
}

function clamp01(value) {
  if (Number.isNaN(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

