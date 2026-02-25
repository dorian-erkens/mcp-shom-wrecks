/**
 * SHOM WFS API client
 * Queries the French Naval Hydrographic Service wreck database
 * API: https://services.data.shom.fr/INSPIRE/wfs (WFS 1.1.0, no auth required)
 * Layer: EPAVES_BDD_WFS:wrecks (4796 wrecks, all French waters)
 */

const SHOM_WFS_URL = "https://services.data.shom.fr/INSPIRE/wfs";
const LAYER = "EPAVES_BDD_WFS:wrecks";

// Simple in-memory cache (5 min TTL)
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { data: WfsResponse; ts: number }>();

function getCached(key: string): WfsResponse | null {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.ts < CACHE_TTL_MS) return entry.data;
  if (entry) cache.delete(key);
  return null;
}

function setCache(key: string, data: WfsResponse): void {
  cache.set(key, { data, ts: Date.now() });
}

export interface ShomWreck {
  id: string;
  nom: string | null;
  latitude: number;
  longitude: number;
  /** Brassiage = sonde SHOM (depth of water above wreck at chart datum / zero hydrographique), in meters */
  brassiage: number | null;
  /** Precision of the sounding */
  precis_bra: string | null;
  /** Ship characteristics (type, size) */
  caract_bat: string | null;
  /** Object characteristics (condition on seabed) */
  caract_obj: string | null;
  /** Circumstances of sinking */
  circ_nauf: string | null;
  /** Object length in meters */
  long_obj: number | null;
  /** Location precision in meters */
  precis_loc: number | null;
  /** Object type */
  type_obj: string | null;
  /** INSPIRE ID */
  inspireid: string | null;
}

interface WfsFeature {
  type: "Feature";
  id: string;
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: {
    brassiage: number | null;
    caract_bat: string | null;
    caract_obj: string | null;
    circ_nauf: string | null;
    inspireid: string | null;
    latitude: number | null;
    long_obj: number | null;
    longitude: number | null;
    nom: string | null;
    precis_bra: string | null;
    precis_loc: number | null;
    type_obj: string | null;
  };
}

interface WfsResponse {
  type: "FeatureCollection";
  features: WfsFeature[];
  totalFeatures: number;
  numberMatched: number;
  numberReturned: number;
}

function featureToWreck(f: WfsFeature): ShomWreck {
  const p = f.properties;
  return {
    id: f.id,
    nom: p.nom,
    latitude: p.latitude ?? f.geometry.coordinates[1],
    longitude: p.longitude ?? f.geometry.coordinates[0],
    brassiage: p.brassiage,
    precis_bra: p.precis_bra,
    caract_bat: p.caract_bat,
    caract_obj: p.caract_obj,
    circ_nauf: p.circ_nauf,
    long_obj: p.long_obj,
    precis_loc: p.precis_loc,
    type_obj: p.type_obj,
    inspireid: p.inspireid,
  };
}

async function wfsRequest(params: Record<string, string>): Promise<WfsResponse> {
  const base: Record<string, string> = {
    SERVICE: "WFS",
    VERSION: "1.1.0",
    REQUEST: "GetFeature",
    TYPENAME: LAYER,
    OUTPUTFORMAT: "application/json",
    SRSNAME: "EPSG:4326",
  };
  const allParams = { ...base, ...params };
  const cacheKey = JSON.stringify(allParams);
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const url = `${SHOM_WFS_URL}?${new URLSearchParams(allParams).toString()}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`SHOM WFS error: ${response.status} ${response.statusText}`);
  }
  const data = (await response.json()) as WfsResponse;
  setCache(cacheKey, data);
  return data;
}

/**
 * Search wrecks by bounding box
 * BBOX format for WFS 1.1.0 with EPSG:4326: minLon,minLat,maxLon,maxLat
 */
export async function searchWrecksByBbox(
  minLon: number,
  minLat: number,
  maxLon: number,
  maxLat: number,
  maxResults?: number
): Promise<{ wrecks: ShomWreck[]; total: number }> {
  const params: Record<string, string> = {
    BBOX: `${minLon},${minLat},${maxLon},${maxLat},EPSG:4326`,
  };
  if (maxResults) {
    params.MAXFEATURES = String(maxResults);
  }
  const data = await wfsRequest(params);
  return {
    wrecks: data.features.map(featureToWreck),
    total: data.totalFeatures,
  };
}

/**
 * Search wrecks by name using OGC filter
 */
export async function searchWreckByName(name: string): Promise<{ wrecks: ShomWreck[]; total: number }> {
  // Use CQL_FILTER with LIKE for name search (case insensitive)
  // GeoServer supports CQL_FILTER on WFS
  // Sanitize: strip everything except letters, digits, spaces, and hyphens
  const sanitized = name.replace(/[^a-zA-ZÀ-ÿ0-9 \-]/g, "");
  if (!sanitized) {
    return { wrecks: [], total: 0 };
  }
  const filter = `nom ILIKE '%${sanitized}%'`;
  const params: Record<string, string> = {
    CQL_FILTER: filter,
  };
  const data = await wfsRequest(params);
  return {
    wrecks: data.features.map(featureToWreck),
    total: data.totalFeatures,
  };
}

/**
 * Search wrecks by name using BBOX of all France + client-side filter
 * Fallback if CQL_FILTER doesn't work
 */
export async function searchWreckByNameFallback(name: string): Promise<{ wrecks: ShomWreck[]; total: number }> {
  // Fetch all wrecks (limited) and filter client-side
  const data = await wfsRequest({ MAXFEATURES: "5000" });
  const nameUpper = name.toUpperCase();
  const filtered = data.features
    .filter((f) => f.properties.nom?.toUpperCase().includes(nameUpper))
    .map(featureToWreck);
  return {
    wrecks: filtered,
    total: filtered.length,
  };
}

/**
 * Smart name search: try CQL first, fallback to client-side
 */
export async function smartSearchByName(name: string): Promise<{ wrecks: ShomWreck[]; total: number }> {
  try {
    const result = await searchWreckByName(name);
    if (result.total > 0) return result;
  } catch {
    // CQL_FILTER not supported, use fallback
  }
  return searchWreckByNameFallback(name);
}

/**
 * Get wrecks near a position (within radius in nautical miles)
 */
export async function getNearbyWrecks(
  lat: number,
  lon: number,
  radiusNm: number,
  maxResults?: number
): Promise<{ wrecks: (ShomWreck & { distance_nm: number; bearing_deg: number })[]; total: number }> {
  // Convert radius to approximate degrees for bbox
  // 1 Nm ≈ 1/60 degree latitude
  const dLat = radiusNm / 60;
  const dLon = radiusNm / (60 * Math.cos((lat * Math.PI) / 180));

  const result = await searchWrecksByBbox(lon - dLon, lat - dLat, lon + dLon, lat + dLat);

  // Calculate distance for each wreck and filter by actual radius
  const withDistance = result.wrecks
    .map((w) => {
      const { distance, bearing } = calcDistanceBearing(lat, lon, w.latitude, w.longitude);
      return { ...w, distance_nm: distance, bearing_deg: bearing };
    })
    .filter((w) => w.distance_nm <= radiusNm)
    .sort((a, b) => a.distance_nm - b.distance_nm);

  if (maxResults) {
    return { wrecks: withDistance.slice(0, maxResults), total: withDistance.length };
  }
  return { wrecks: withDistance, total: withDistance.length };
}

/**
 * Get wreck by SHOM ID (e.g. "wrecks.123")
 */
export async function getWreckById(id: string): Promise<ShomWreck | null> {
  const featureId = id.startsWith("wrecks.") ? id : `wrecks.${id}`;
  try {
    const params: Record<string, string> = {
      FEATUREID: featureId,
    };
    const data = await wfsRequest(params);
    if (data.features.length > 0) {
      return featureToWreck(data.features[0]);
    }
  } catch {
    // FEATUREID not supported, try filtering
  }
  return null;
}

/**
 * Plane sailing distance (Nm) and bearing between two points
 */
function calcDistanceBearing(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): { distance: number; bearing: number } {
  const dLatMin = (lat2 - lat1) * 60;
  const dLonMin = (lon2 - lon1) * 60;
  const meanLat = ((lat1 + lat2) / 2) * (Math.PI / 180);
  const departure = dLonMin * Math.cos(meanLat);
  const distance = Math.sqrt(dLatMin * dLatMin + departure * departure);
  let bearing = (Math.atan2(departure, dLatMin) * 180) / Math.PI;
  if (bearing < 0) bearing += 360;
  return { distance: Math.round(distance * 100) / 100, bearing: Math.round(bearing * 10) / 10 };
}
