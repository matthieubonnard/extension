import { MarkerCategory } from "../shared/markers.js";

const FEATURE_VERBS = [
  "create",
  "créer",
  "add",
  "ajouter",
  "export",
  "import",
  "delete",
  "supprimer",
  "manage",
  "gérer",
  "setup",
  "config",
  "invite",
  "assign",
  "new",
  "nouveau",
  "download",
  "upload"
];

const BUSINESS_TERMS = [
  "client",
  "customer",
  "invoice",
  "facture",
  "contract",
  "contrat",
  "project",
  "projet",
  "ticket",
  "asset",
  "user",
  "utilisateur",
  "amount",
  "montant",
  "status",
  "statut",
  "date",
  "due",
  "id",
  "reference",
  "numero"
];

export function cleanText(value) {
  if (!value) {
    return "";
  }
  return value.replace(/\s+/g, " ").trim();
}

export function buildSelector(element) {
  if (!element || !element.tagName) {
    return "";
  }
  const segments = [];
  let el = element;
  while (el && el.nodeType === Node.ELEMENT_NODE && segments.length < 5) {
    let segment = el.tagName.toLowerCase();
    if (el.id) {
      segment += `#${el.id}`;
      segments.unshift(segment);
      break;
    }
    if (el.classList?.length) {
      segment += `.${Array.from(el.classList)
        .slice(0, 2)
        .map((cls) => cls.replace(/\s+/g, ""))
        .join(".")}`;
    }
    const parent = el.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter(
        (child) => child.tagName === el.tagName
      );
      if (siblings.length > 1) {
        const index = siblings.indexOf(el) + 1;
        segment += `:nth-of-type(${index})`;
      }
    }
    segments.unshift(segment);
    el = el.parentElement;
  }
  return segments.join(" > ");
}

export function inferCategoryFromContent(content, fallback = MarkerCategory.FEATURE) {
  const text = cleanText(String(content ?? "")).toLowerCase();
  const hitsFeature = FEATURE_VERBS.some((keyword) => text.includes(keyword));
  const hitsBusiness = BUSINESS_TERMS.some((keyword) => text.includes(keyword));
  if (hitsFeature && !hitsBusiness) {
    return MarkerCategory.FEATURE;
  }
  if (hitsBusiness && !hitsFeature) {
    return MarkerCategory.BUSINESS_DATA;
  }
  if (hitsBusiness) {
    return MarkerCategory.BUSINESS_DATA;
  }
  return fallback;
}

export function inferCategoryFromKey(key) {
  const normalized = (key ?? "").toLowerCase();
  if (!normalized) {
    return MarkerCategory.FEATURE;
  }
  if (normalized.includes("feature") || normalized.includes("flag")) {
    return MarkerCategory.FEATURE;
  }
  if (
    normalized.includes("id") ||
    normalized.includes("customer") ||
    normalized.includes("client") ||
    normalized.includes("invoice") ||
    normalized.includes("contract") ||
    normalized.includes("amount") ||
    normalized.includes("status") ||
    normalized.includes("date")
  ) {
    return MarkerCategory.BUSINESS_DATA;
  }
  return inferCategoryFromContent(normalized);
}

export function clampConfidence(value) {
  if (Number.isNaN(value)) {
    return 0.5;
  }
  return Math.min(1, Math.max(0, value));
}

export function combineConfidence(signals = []) {
  if (!signals.length) {
    return 0.6;
  }
  const avg = signals.reduce((sum, value) => sum + value, 0) / signals.length;
  return clampConfidence(avg);
}

export function truncateContext(value, limit = 280) {
  const str = typeof value === "string" ? value : JSON.stringify(value ?? {}, null, 2);
  if (str.length <= limit) {
    return str;
  }
  return `${str.slice(0, limit)}…`;
}

