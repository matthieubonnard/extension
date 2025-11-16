import {
  MarkerCategory,
  MarkerSource,
  makeMarker
} from "../../shared/markers.js";
import { inferCategoryFromKey, truncateContext } from "../normalizer.js";

const CONFIG_CANDIDATES = [
  "__INITIAL_STATE__",
  "__DATA__",
  "__NUXT__",
  "__NEXT_DATA__",
  "__APOLLO_STATE__",
  "APP_CONFIG",
  "APP_STATE",
  "FEATURE_FLAGS",
  "FEATURES",
  "BOOTSTRAP_DATA"
];

const I18N_CANDIDATES = ["I18N", "i18n", "__I18N__", "TRANSLATIONS", "messages"];

const MAX_ENTRIES = 25;

export function extractConfigMarkers(scope = window) {
  const markers = [];
  CONFIG_CANDIDATES.forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(scope, key)) {
      return;
    }
    const value = scope[key];
    if (!value) {
      return;
    }
    markers.push(
      makeMarker({
        category: inferCategoryFromKey(key),
        source: MarkerSource.JS_GLOBAL,
        label: key,
        description: "Objet global de configuration détecté",
        location: `window.${key}`,
        context: summarizeValue(value),
        confidence: 0.75
      })
    );
    markers.push(...expandObjectMarkers(value, key));
  });

  I18N_CANDIDATES.forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(scope, key)) {
      return;
    }
    const value = scope[key];
    if (!value) {
      return;
    }
    markers.push(
      makeMarker({
        category: MarkerCategory.FEATURE,
        source: MarkerSource.I18N,
        label: key,
        description: "Dictionnaire de traduction détecté",
        location: `window.${key}`,
        context: summarizeValue(value),
        confidence: 0.65
      })
    );
    markers.push(...expandI18nMarkers(value, key));
  });

  return markers;
}

function expandObjectMarkers(obj, rootKey) {
  if (typeof obj !== "object") {
    return [];
  }
  const entries = Object.entries(obj).slice(0, MAX_ENTRIES);
  return entries.map(([key, value]) => {
    const category = inferCategoryFromKey(key);
    return makeMarker({
      category,
      source: MarkerSource.JS_GLOBAL,
      label: `${rootKey}.${key}`,
      description: "Clé de configuration ou entité métier",
      location: `${rootKey}.${key}`,
      context: summarizeValue(value),
      confidence: category === MarkerCategory.BUSINESS_DATA ? 0.8 : 0.6
    });
  });
}

function expandI18nMarkers(obj, rootKey) {
  if (typeof obj !== "object") {
    return [];
  }
  const entries = Object.entries(obj).slice(0, MAX_ENTRIES);
  return entries
    .filter(([, value]) => typeof value === "string")
    .map(([key, value]) =>
      makeMarker({
        category: MarkerCategory.FEATURE,
        source: MarkerSource.I18N,
        label: `${rootKey}.${key}`,
        description: "Clé de traduction",
        location: `${rootKey}.${key}`,
        context: truncateContext(value),
        confidence: 0.6
      })
    );
}

function summarizeValue(value) {
  if (typeof value === "string") {
    return truncateContext(value);
  }
  if (Array.isArray(value)) {
    return {
      type: "array",
      length: value.length,
      sample: value.slice(0, 3)
    };
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).slice(0, 5);
    return {
      type: "object",
      keys
    };
  }
  return value;
}

