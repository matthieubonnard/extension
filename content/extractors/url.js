import {
  MarkerCategory,
  MarkerSource,
  makeMarker
} from "../../shared/markers.js";
import { inferCategoryFromKey, truncateContext } from "../normalizer.js";

export function extractUrlMarkers(locationRef = window.location) {
  const markers = [];
  if (!locationRef) {
    return markers;
  }
  const { href, pathname, search, hash } = locationRef;
  markers.push(
    makeMarker({
      category: MarkerCategory.FEATURE,
      source: MarkerSource.URL,
      label: pathname || "/",
      description: "Chemin de la page courante",
      location: href,
      context: truncateContext(href),
      confidence: 0.8
    })
  );

  const segments = pathname.split("/").filter(Boolean);
  segments.forEach((segment, index) => {
    const category = inferCategoryFromKey(segment);
    markers.push(
      makeMarker({
        category,
        source: MarkerSource.URL,
        label: `segment:${segment}`,
        description: `Segment ${index + 1} de l'URL`,
        location: pathname,
        context: truncateContext(href),
        confidence: category === MarkerCategory.BUSINESS_DATA ? 0.85 : 0.65
      })
    );
  });

  if (search) {
    const params = new URLSearchParams(search);
    params.forEach((value, key) => {
      const category = inferCategoryFromKey(key);
      markers.push(
        makeMarker({
          category,
          source: MarkerSource.URL,
          label: `${key}=${value}`,
          description: "Paramètre de requête détecté",
          location: href,
          context: { key, value },
          confidence: category === MarkerCategory.BUSINESS_DATA ? 0.9 : 0.7
        })
      );
    });
  }

  if (hash) {
    markers.push(
      makeMarker({
        category: MarkerCategory.FEATURE,
        source: MarkerSource.URL,
        label: `hash:${hash.replace("#", "")}`,
        description: "Ancre URL / mode d'affichage",
        location: href,
        context: hash,
        confidence: 0.65
      })
    );
  }

  return markers;
}

export function watchUrlChanges(callback) {
  if (typeof callback !== "function") {
    return () => {};
  }
  let lastHref = window.location.href;
  const notify = () => {
    const { href } = window.location;
    if (href === lastHref) {
      return;
    }
    lastHref = href;
    callback(extractUrlMarkers(window.location));
  };

  window.addEventListener("popstate", notify);
  window.addEventListener("hashchange", notify);
  const originals = new Map();
  const wrapHistory = (type) => {
    const original = history[type];
    originals.set(type, original);
    history[type] = function wrappedHistory(...args) {
      const result = original.apply(this, args);
      queueMicrotask(() => notify());
      return result;
    };
  };
  wrapHistory("pushState");
  wrapHistory("replaceState");

  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener("hashchange", notify);
    originals.forEach((fn, type) => {
      if (fn) {
        history[type] = fn;
      }
    });
  };
}

