import {
  MarkerCategory,
  MarkerSource,
  makeMarker
} from "../../shared/markers.js";
import { inferCategoryFromKey, truncateContext } from "../normalizer.js";

export async function extractStorageMarkers() {
  const markers = [
    ...readKeyValueStorage(window.localStorage, MarkerSource.LOCAL_STORAGE),
    ...readKeyValueStorage(window.sessionStorage, MarkerSource.SESSION_STORAGE),
    ...readCookies()
  ];

  const indexedDbMarkers = await readIndexedDB().catch(() => []);
  return markers.concat(indexedDbMarkers);
}

function readKeyValueStorage(storage, source) {
  if (!storage) {
    return [];
  }
  const markers = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key) {
      continue;
    }
    const value = storage.getItem(key);
    const category = inferCategoryFromKey(key);
    markers.push(
      makeMarker({
        category,
        source,
        label: `${key}`,
        description: `Entrée ${source === MarkerSource.LOCAL_STORAGE ? "localStorage" : "sessionStorage"}`,
        location: key,
        context: truncateContext(value ?? ""),
        confidence: category === MarkerCategory.BUSINESS_DATA ? 0.9 : 0.7
      })
    );
  }
  return markers;
}

function readCookies() {
  if (typeof document === "undefined" || !document.cookie) {
    return [];
  }
  return document.cookie.split(";").map((rawCookie) => {
    const [name, ...rest] = rawCookie.split("=");
    const value = rest.join("=");
    const key = name.trim();
    const category = inferCategoryFromKey(key);
    return makeMarker({
      category,
      source: MarkerSource.COOKIE,
      label: key,
      description: "Cookie accessible côté document",
      location: key,
      context: truncateContext(value),
      confidence: category === MarkerCategory.BUSINESS_DATA ? 0.75 : 0.6
    });
  });
}

async function readIndexedDB() {
  if (!indexedDB || typeof indexedDB.databases !== "function") {
    return [];
  }
  const databases = await indexedDB.databases();
  if (!Array.isArray(databases)) {
    return [];
  }
  return databases.map((db) =>
    makeMarker({
      category: inferCategoryFromKey(db?.name ?? "indexedDB"),
      source: MarkerSource.INDEXED_DB,
      label: `indexeddb:${db?.name ?? "unknown"}`,
      description: "Base IndexedDB détectée",
      location: db?.name ?? "indexedDB",
      context: { version: db?.version ?? "unknown" },
      confidence: 0.55
    })
  );
}

