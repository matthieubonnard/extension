import {
  MarkerCategory,
  MarkerSource,
  makeMarker
} from "../../shared/markers.js";
import {
  buildSelector,
  cleanText,
  combineConfidence,
  inferCategoryFromContent,
  inferCategoryFromKey,
  truncateContext
} from "../normalizer.js";

const INTERACTIVE_SELECTOR = [
  "button",
  "[role='button']",
  "a[href]",
  "summary",
  "[data-action]",
  "[data-feature]",
  "[data-testid]"
].join(",");

const BUSINESS_TEXT_SELECTOR = ["label", "th", "td[role='columnheader']", "legend", "dt"].join(",");
const FORM_LABEL_SELECTOR = ["label", "legend"].join(",");
const FORM_LABEL_FALLBACK_SELECTOR = [
  "[data-label]",
  "[data-field-label]",
  "[aria-label]",
  ".form-label",
  ".form-check-label",
  ".floating-label",
  ".floating-label-group label",
  ".control-label",
  ".field-label",
  ".k-label"
].join(",");
const FORM_CONTROL_TEXT_SELECTOR = [
  "input[placeholder]",
  "input[aria-label]",
  "textarea[placeholder]",
  "textarea[aria-label]",
  "select[aria-label]"
].join(",");
const COLUMN_HEADER_SELECTOR = ["th", "[role='columnheader']", "td[role='columnheader']"].join(",");
const COLUMN_HEADER_FALLBACK_SELECTOR = [".dt-column-title", "[data-column-title]", "[data-header]", "[aria-label]"].join(
  ","
);
const MAX_FORM_LABEL_VALUES = 800;
const MAX_COLUMN_HEADER_VALUES = 400;
const MAX_LINK_SNAPSHOT = 400;
const MAX_DOM_SCOPES = 16;

// Tous les extracteurs DOM opèrent sur le DOM final rendu (équivalent onglet Elements),
// en explorant également les ShadowRoot et iframes same-origin lorsque c'est possible.
export function extractDomMarkers(root = document) {
  const context = createTraversalContext(root);
  const markers = [];
  if (!context) {
    return markers;
  }
  markers.push(...extractInteractiveText(context));
  markers.push(...extractBusinessLabels(context));
  markers.push(...extractDataAttributes(context));
  markers.push(...extractClassMarkers(context));
  markers.push(...extractFormAttributes(context));
  markers.push(...extractHeadingMarkers(context));
  markers.push(...extractLinkMarkers(context));
  markers.push(...extractFormStructureSummary(context));
  return markers;
}

function extractInteractiveText(context) {
  const markers = [];
  const elements = context.queryAll(INTERACTIVE_SELECTOR);
  elements.forEach((element) => {
    const text = cleanText(element.innerText || element.textContent);
    if (!text || text.length < 3) {
      return;
    }
    const selector = buildSelector(element);
    markers.push(
      makeMarker({
        category: inferCategoryFromContent(text, MarkerCategory.FEATURE),
        source: MarkerSource.DOM_TEXT,
        label: text,
        description: "Texte interactif détecté dans le DOM",
        location: selector,
        context: truncateContext(element.outerHTML),
        confidence: combineConfidence([0.7, Math.min(1, text.length / 30)])
      })
    );
  });
  return markers;
}

function extractBusinessLabels(context) {
  const markers = [];
  const labels = context.queryAll(BUSINESS_TEXT_SELECTOR);
  labels.forEach((element) => {
    const text = cleanText(element.textContent);
    if (!text || text.length < 2) {
      return;
    }
    const selector = buildSelector(element);
    markers.push(
      makeMarker({
        category: MarkerCategory.BUSINESS_DATA,
        source: MarkerSource.DOM_TEXT,
        label: text,
        description: "Libellé ou en-tête métier",
        location: selector,
        context: truncateContext(element.outerHTML),
        confidence: combineConfidence([0.8, Math.min(1, text.length / 25)])
      })
    );
  });
  return markers;
}

function extractDataAttributes(context) {
  const markers = [];
  const elements = context.queryAll("[data-*], [data-testid], [data-feature], [data-key]");
  elements.forEach((element) => {
    const dataset = element.dataset ?? {};
    Object.entries(dataset).forEach(([key, value]) => {
      if (!value) {
        return;
      }
      const selector = buildSelector(element);
      markers.push(
        makeMarker({
          category: inferCategoryFromKey(key),
          source: MarkerSource.DOM_ATTRIBUTE,
          label: `data-${camelToKebab(key)}`,
          description: `Attribut data détecté (${value})`,
          location: selector,
          context: truncateContext(value),
          confidence: combineConfidence([0.75])
        })
      );
    });
  });
  return markers;
}

function extractClassMarkers(context) {
  const markers = [];
  const seen = new Set();
  context.queryAll("[class]").forEach((element) => {
    element.classList.forEach((className) => {
      if (!className || className.length < 4) {
        return;
      }
      if (!/[-_]/.test(className) && !/[A-Z][a-z]+/.test(className)) {
        return;
      }
      const key = `${className}:${buildSelector(element)}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      markers.push(
        makeMarker({
          category: inferCategoryFromContent(className),
          source: MarkerSource.DOM_CLASS,
          label: className,
          description: "Classe CSS descriptive détectée",
          location: buildSelector(element),
          context: truncateContext(element.outerHTML),
          confidence: combineConfidence([0.55])
        })
      );
    });
  });
  return markers;
}

function extractFormAttributes(context) {
  const markers = [];
  const fields = context.queryAll("[name], [id]");
  fields.forEach((element) => {
    const name = element.getAttribute("name");
    const id = element.getAttribute("id");
    const identifier = name || id;
    if (!identifier) {
      return;
    }
    const selector = buildSelector(element);
    markers.push(
      makeMarker({
        category: inferCategoryFromKey(identifier),
        source: MarkerSource.DOM_ATTRIBUTE,
        label: identifier,
        description: name ? "Attribut name" : "Attribut id",
        location: selector,
        context: truncateContext(element.outerHTML),
        confidence: combineConfidence([0.85])
      })
    );
  });
  return markers;
}

function extractHeadingMarkers(context) {
  const markers = [];
  if (!context) {
    return markers;
  }
  const levels = ["h1", "h2", "h3"];
  levels.forEach((tagName) => {
    const elements = context.queryAll(tagName);
    const entries = elements
      .map((element) => {
        const text = cleanText(element.textContent);
        if (!text) {
          return null;
        }
        return {
          text,
          selector: buildSelector(element)
        };
      })
      .filter(Boolean);
    markers.push(
      makeMarker({
        category: MarkerCategory.FEATURE,
        source: MarkerSource.DOM_HEADING,
        label: tagName.toUpperCase(),
        description: `Titres ${tagName.toUpperCase()} détectés`,
        location: tagName,
        payload: {
          level: tagName,
          entries
        },
        confidence: combineConfidence([0.6, Math.min(1, entries.length / 5)])
      })
    );
  });
  return markers;
}

function extractLinkMarkers(context) {
  if (!context) {
    return [];
  }
  const anchors = collectAnchorsWithShadow(context);
  if (!anchors.length) {
    return [];
  }
  const seen = new Set();
  const hrefs = [];
  for (const anchor of anchors) {
    const normalized = normalizeHrefValue(anchor);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    if (hrefs.length < MAX_LINK_SNAPSHOT) {
      hrefs.push(normalized);
    }
  }
  if (!hrefs.length) {
    return [];
  }
  const preview = hrefs.slice(0, 10).join("\n");
  return [
    makeMarker({
      category: MarkerCategory.FEATURE,
      source: MarkerSource.DOM_LINK,
      label: "Liens href détectés",
      description: `${seen.size} lien${seen.size > 1 ? "s" : ""} détecté${seen.size > 1 ? "s" : ""}`,
      location: "a[href]",
      context: truncateContext(preview),
      confidence: combineConfidence([0.5, Math.min(1, seen.size / 80)]),
      payload: {
        hrefs,
        total: seen.size,
        truncated: seen.size > hrefs.length
      }
    })
  ];
}

function extractFormStructureSummary(context) {
  if (!context) {
    return [];
  }
  const formLabels = collectFormLabelValues(context);
  const columnHeaders = collectColumnHeaderValues(context);
  if (!formLabels.length && !columnHeaders.length) {
    return [];
  }
  const preview = [...formLabels.slice(0, 5), ...columnHeaders.slice(0, 5)].join("\n");
  const totalCount = formLabels.length + columnHeaders.length;
  return [
    makeMarker({
      category: MarkerCategory.FEATURE,
      source: MarkerSource.DOM_FORM_STRUCTURE,
      label: buildFormStructureLabel({ hasForms: !!formLabels.length, hasColumns: !!columnHeaders.length }),
      description: "Résumé des libellés de formulaires et en-têtes de colonnes détectés",
      location: "form,label,th",
      context: truncateContext(preview),
      payload: {
        formLabels,
        columnHeaders,
        counts: {
          formLabels: formLabels.length,
          columnHeaders: columnHeaders.length
        }
      },
      confidence: combineConfidence([0.65, Math.min(1, totalCount / 30)])
    })
  ];
}

function collectFormLabelValues(context) {
  const candidates = new Set();
  appendElementsForSelector(candidates, context, FORM_LABEL_SELECTOR);
  appendElementsForSelector(candidates, context, FORM_LABEL_FALLBACK_SELECTOR);
  const collected = [];
  candidates.forEach((element) => {
    const text = extractLabelCandidateText(element);
    if (text) {
      collected.push(text);
    }
  });
  collected.push(...collectControlDerivedLabels(context));
  return dedupeTextValues(collected, MAX_FORM_LABEL_VALUES);
}

function collectColumnHeaderValues(context) {
  const candidates = new Set();
  appendElementsForSelector(candidates, context, COLUMN_HEADER_SELECTOR);
  appendElementsForSelector(candidates, context, COLUMN_HEADER_FALLBACK_SELECTOR);
  const values = [];
  candidates.forEach((element) => {
    const text = extractHeaderText(element);
    if (text) {
      values.push(text);
    }
  });
  return dedupeTextValues(values, MAX_COLUMN_HEADER_VALUES);
}

function collectControlDerivedLabels(context) {
  const controls = safeQuerySelectorAll(context, FORM_CONTROL_TEXT_SELECTOR);
  return controls
    .map((control) => extractControlLabel(control))
    .filter((text) => typeof text === "string" && text.length >= 2);
}

function appendElementsForSelector(set, context, selector) {
  if (!set || !context || !selector) {
    return;
  }
  safeQuerySelectorAll(context, selector).forEach((element) => set.add(element));
}

function safeQuerySelectorAll(context, selector) {
  if (!selector) {
    return [];
  }
  if (context?.queryAll) {
    return context.queryAll(selector);
  }
  const scope =
    context instanceof Document || context instanceof ShadowRoot || context instanceof DocumentFragment
      ? context
      : context?.ownerDocument ?? document;
  if (!scope || typeof scope.querySelectorAll !== "function") {
    return [];
  }
  try {
    return Array.from(scope.querySelectorAll(selector));
  } catch {
    return [];
  }
}

function extractLabelCandidateText(element) {
  if (!element) {
    return "";
  }
  const directText = normalizeLabelText(cleanText(element.textContent));
  if (directText) {
    return directText;
  }
  const attributeFallbacks = [
    element.getAttribute?.("data-label"),
    element.getAttribute?.("data-field-label"),
    element.getAttribute?.("aria-label"),
    element.getAttribute?.("title"),
    element.getAttribute?.("data-original-title"),
    element.dataset?.label
  ];
  for (const candidate of attributeFallbacks) {
    const value = normalizeLabelText(cleanText(candidate));
    if (value) {
      return value;
    }
  }
  if (element.tagName?.toLowerCase() === "label") {
    const controlFallback = extractAssociatedControlLabel(element);
    if (controlFallback) {
      return normalizeLabelText(controlFallback);
    }
  }
  return "";
}

function extractAssociatedControlLabel(labelElement) {
  const controlId = labelElement?.getAttribute?.("for");
  if (!controlId) {
    return "";
  }
  const ownerDocument = labelElement.ownerDocument;
  if (!ownerDocument) {
    return "";
  }
  const control = ownerDocument.getElementById(controlId);
  return extractControlLabel(control);
}

function extractControlLabel(controlElement) {
  if (!controlElement) {
    return "";
  }
  const attributeFallbacks = [
    controlElement.getAttribute?.("aria-label"),
    controlElement.getAttribute?.("placeholder"),
    controlElement.getAttribute?.("data-placeholder"),
    controlElement.getAttribute?.("title")
  ];
  for (const candidate of attributeFallbacks) {
    const value = normalizeLabelText(cleanText(candidate));
    if (value) {
      return value;
    }
  }
  return "";
}

function extractHeaderText(element) {
  if (!element) {
    return "";
  }
  const directText = cleanText(element.textContent);
  if (directText && directText.length >= 2) {
    return directText;
  }
  const attributeFallbacks = [
    element.getAttribute?.("data-column-title"),
    element.getAttribute?.("data-header"),
    element.getAttribute?.("aria-label"),
    element.getAttribute?.("title")
  ];
  for (const candidate of attributeFallbacks) {
    const value = cleanText(candidate);
    if (value && value.length >= 2) {
      return value;
    }
  }
  return "";
}

function dedupeTextValues(values = [], limit = Infinity) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (!value) {
      continue;
    }
    const normalized = value.toLowerCase();
    if (seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(value);
    if (result.length >= limit) {
      break;
    }
  }
  return result;
}

function normalizeLabelText(text = "") {
  if (!text) {
    return "";
  }
  return text.replace(/\s*[:：]\s*$/u, "").trim();
}

function buildFormStructureLabel({ hasForms, hasColumns }) {
  if (hasForms && hasColumns) {
    return "Formulaires et colonnes détectés";
  }
  if (hasForms) {
    return "Libellés de formulaires détectés";
  }
  return "En-têtes de colonnes détectés";
}

function camelToKebab(value = "") {
  return value
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replace(/\s+/g, "-")
    .toLowerCase();
}

function normalizeHrefValue(anchor) {
  if (!anchor) {
    return "";
  }
  const attrValue = anchor.getAttribute("href") ?? "";
  const candidate = (typeof attrValue === "string" && attrValue.trim()) || anchor.href || "";
  const trimmed = candidate.trim();
  if (!trimmed) {
    return "";
  }
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
      return trimmed;
    }
    return new URL(trimmed, window.location.href).href;
  } catch {
    return trimmed;
  }
}

function collectAnchorsWithShadow(context) {
  if (!context?.scopes?.length) {
    return [];
  }
  return queryWithinScopes(context.scopes, "a[href]");
}

function createTraversalContext(root = document) {
  const scopeRoot = resolveScopeRoot(root);
  const scopes = collectSearchScopes(scopeRoot);
  if (!scopes.length) {
    return null;
  }
  return {
    root: scopeRoot,
    scopes,
    queryAll: (selector) => queryWithinScopes(scopes, selector)
  };
}

function resolveScopeRoot(root) {
  if (!root) {
    return document;
  }
  if (
    root instanceof Document ||
    root instanceof ShadowRoot ||
    root instanceof DocumentFragment ||
    typeof root.querySelectorAll === "function"
  ) {
    return root;
  }
  if (root.ownerDocument) {
    return root.ownerDocument;
  }
  return document;
}

function collectSearchScopes(root) {
  const scopes = [];
  const visited = new Set();
  const queue = [];

  function enqueue(scope) {
    if (!scope || typeof scope.querySelectorAll !== "function" || visited.has(scope)) {
      return;
    }
    visited.add(scope);
    queue.push(scope);
  }

  enqueue(root);

  while (queue.length && scopes.length < MAX_DOM_SCOPES) {
    const scope = queue.shift();
    scopes.push(scope);
    if (scopes.length >= MAX_DOM_SCOPES) {
      break;
    }
    let elements;
    try {
      elements = scope.querySelectorAll("*");
    } catch {
      continue;
    }
    for (let index = 0; index < elements.length && scopes.length < MAX_DOM_SCOPES; index += 1) {
      const element = elements[index];
      if (element.shadowRoot) {
        enqueue(element.shadowRoot);
      }
      if (isFrameElement(element)) {
        try {
          const doc = element.contentDocument;
          if (doc) {
            enqueue(doc);
          }
        } catch {
          // Cross-origin iframe, ignore
        }
      }
    }
  }

  return scopes;
}

function queryWithinScopes(scopes = [], selector) {
  if (!selector || !scopes.length) {
    return [];
  }
  const matches = [];
  scopes.forEach((scope) => {
    if (!scope || typeof scope.querySelectorAll !== "function") {
      return;
    }
    try {
      matches.push(...Array.from(scope.querySelectorAll(selector)));
    } catch {
      // ignore invalid selectors for this scope
    }
  });
  return matches;
}

function isFrameElement(element) {
  if (!element || !element.tagName) {
    return false;
  }
  return element.tagName === "IFRAME" || element.tagName === "FRAME";
}

