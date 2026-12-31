import { haversineM } from "@/lib/geo/distance";
import type { GeocodeResult, PlaceBbox, PlaceCategory } from "./types";

/**
 * Pure normalization, classification, deduplication, and ranking helpers for global place search.
 * Prioritizes Indonesia by default without blocking or burying genuine international queries.
 */

const ID_PROVINCE_ALIASES: Record<string, string> = {
  "special capital region of jakarta": "DKI Jakarta",
  "jakarta special capital region": "DKI Jakarta",
  "daerah khusus ibukota jakarta": "DKI Jakarta",
  "special region of yogyakarta": "DI Yogyakarta",
  "daerah istimewa yogyakarta": "DI Yogyakarta",
  "west java": "Jawa Barat",
  "central java": "Jawa Tengah",
  "east java": "Jawa Timur",
  "north sumatra": "Sumatera Utara",
  "west sumatra": "Sumatera Barat",
  "south sumatra": "Sumatera Selatan",
  "north sulawesi": "Sulawesi Utara",
  "central sulawesi": "Sulawesi Tengah",
  "south sulawesi": "Sulawesi Selatan",
  "southeast sulawesi": "Sulawesi Tenggara",
  "west sulawesi": "Sulawesi Barat",
  "east kalimantan": "Kalimantan Timur",
  "west kalimantan": "Kalimantan Barat",
  "south kalimantan": "Kalimantan Selatan",
  "central kalimantan": "Kalimantan Tengah",
  "north kalimantan": "Kalimantan Utara",
  "west nusa tenggara": "Nusa Tenggara Barat",
  "east nusa tenggara": "Nusa Tenggara Timur",
  "north maluku": "Maluku Utara",
  "west papua": "Papua Barat",
  "riau islands": "Kepulauan Riau",
  "bangka belitung islands": "Kepulauan Bangka Belitung",
};

const CIRCUIT_KEYWORDS =
  /\b(sirkuit|circuit|raceway|racetrack|speedway|motorsport\s+park|autodrom|autodrome|karting|go[-\s]?kart|nürburgring|nurburgring|drag\s*strip|international\s+circuit)\b/i;

function collapseWhitespace(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export function normalizeCompareKey(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(kabupaten|kab\.?|kota|kecamatan|kec\.?|kelurahan|kel\.?|jalan|jl\.?)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Normalize Indonesian administrative names and remove awkward duplicate prefixes. */
export function normalizeIndonesianAdminPart(raw: string, isIndonesia: boolean): string {
  let text = collapseWhitespace(raw);
  if (!text) return "";

  // Fix occasional duplicated prefixes from OSM/geocoder concatenations (e.g. "Jl. Jl. Sudirman")
  text = text.replace(/(^|\s)(Jl\.?)\s+\2(?=\s|$)/gi, "$1Jl.");

  if (!isIndonesia) return text;

  const lower = text.toLowerCase();
  if (ID_PROVINCE_ALIASES[lower]) {
    return ID_PROVINCE_ALIASES[lower];
  }

  // Normalize Regency / Kabupaten / Kecamatan / Kelurahan forms cleanly
  if (/^regency of\s+/i.test(text)) {
    text = `Kab. ${text.replace(/^regency of\s+/i, "").trim()}`;
  } else if (/\s+regency$/i.test(text)) {
    text = `Kab. ${text.replace(/\s+regency$/i, "").trim()}`;
  } else if (/^kabupaten\s+/i.test(text)) {
    text = `Kab. ${text.replace(/^kabupaten\s+/i, "").trim()}`;
  } else if (/^kecamatan\s+/i.test(text)) {
    text = `Kec. ${text.replace(/^kecamatan\s+/i, "").trim()}`;
  } else if (/^kelurahan\s+/i.test(text)) {
    text = `Kel. ${text.replace(/^kelurahan\s+/i, "").trim()}`;
  }

  return collapseWhitespace(text);
}

/** Build clean primary name, normalized secondary subtitle, and deduplicated full label. */
export function formatPlaceParts(
  primaryName: string | undefined,
  contextParts: (string | undefined)[],
  countryCode?: string,
): { name: string; subtitle?: string; label: string } {
  const isIndonesia = countryCode?.toLowerCase() === "id";
  const cleanedPrimary = primaryName ? normalizeIndonesianAdminPart(primaryName, isIndonesia) : "";
  const seenKeys = new Set<string>();
  const allParts: string[] = [];

  const pushUnique = (part: string | undefined) => {
    if (!part) return;
    const normalized = normalizeIndonesianAdminPart(part, isIndonesia);
    if (!normalized) return;
    const exactLower = normalized.toLowerCase();
    const looseKey = normalizeCompareKey(normalized);
    if (seenKeys.has(exactLower)) return;
    // Avoid repeating exact city/regency token immediately (e.g. "Bandung" then "Bandung")
    if (looseKey && seenKeys.has(`loose:${looseKey}`) && allParts.length > 0 && !/^(kota|kab\.)\s/i.test(normalized)) {
      return;
    }
    seenKeys.add(exactLower);
    if (looseKey) seenKeys.add(`loose:${looseKey}`);
    allParts.push(normalized);
  };

  pushUnique(cleanedPrimary);
  for (const part of contextParts) {
    pushUnique(part);
  }

  if (allParts.length === 0) {
    return { name: "", label: "" };
  }

  const name = allParts[0];
  const subtitleParts = allParts.slice(1);
  const subtitle = subtitleParts.length > 0 ? subtitleParts.join(", ") : undefined;
  const label = allParts.join(", ");

  return { name, ...(subtitle ? { subtitle } : {}), label };
}

/** Validate and normalize a bounding box into [west, south, east, north]. */
export function normalizeBbox(raw: unknown): PlaceBbox | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined;
  const nums = raw.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  const [a, b, c, d] = nums;
  const west = Math.min(a, c);
  const east = Math.max(a, c);
  const south = Math.min(b, d);
  const north = Math.max(b, d);
  if (west < -180 || east > 180 || south < -90 || north > 90) return undefined;
  if (west === east && south === north) return undefined;
  return [west, south, east, north];
}

export function classifyPlaceCategory(hints: {
  placeTypes?: string[];
  osmKey?: string;
  osmValue?: string;
  name?: string;
  rawCategories?: string[];
}): PlaceCategory {
  const joinedText = [hints.name, ...(hints.rawCategories ?? []), hints.osmKey, hints.osmValue]
    .filter(Boolean)
    .join(" ");

  if (
    hints.osmValue === "raceway" ||
    hints.osmValue === "track" ||
    CIRCUIT_KEYWORDS.test(joinedText)
  ) {
    return "circuit";
  }

  const types = (hints.placeTypes ?? []).map((t) => t.toLowerCase());
  const osmKey = (hints.osmKey ?? "").toLowerCase();
  const osmValue = (hints.osmValue ?? "").toLowerCase();

  if (types.includes("poi") || types.includes("point_of_interest") || osmKey === "amenity" || osmKey === "tourism" || osmKey === "leisure" || osmKey === "shop") {
    return "poi";
  }
  if (types.includes("address") || types.includes("house") || osmValue === "house") {
    return "address";
  }
  if (types.includes("street") || types.includes("road") || osmKey === "highway") {
    return "street";
  }
  if (types.includes("neighbourhood") || types.includes("neighborhood") || types.includes("suburb") || osmValue === "suburb" || osmValue === "neighbourhood") {
    return "neighborhood";
  }
  if (types.includes("district") || types.includes("locality") || types.includes("subregion") || types.includes("county") || osmValue === "district" || osmValue === "county") {
    return "district";
  }
  if (types.includes("municipality") || types.includes("city") || types.includes("place") || types.includes("town") || types.includes("village") || osmValue === "city" || osmValue === "town" || osmValue === "village") {
    return "city";
  }
  if (types.includes("region") || types.includes("state") || osmValue === "state") {
    return "region";
  }
  if (types.includes("country") || osmValue === "country") {
    return "country";
  }
  return "place";
}

function richnessScore(r: GeocodeResult): number {
  let score = 0;
  if (r.source === "maptiler") score += 4;
  if (r.bbox) score += 3;
  if (r.subtitle) score += 2;
  if (r.category === "poi" || r.category === "circuit") score += 3;
  else if (r.category && r.category !== "place") score += 2;
  if (r.placeId) score += 1;
  if (typeof r.relevance === "number" && Number.isFinite(r.relevance)) {
    score += Math.max(0, Math.min(1, r.relevance));
  }
  return score;
}

/**
 * Deduplicate results with identical placeId or matching normalized names within 150 m
 * (identical full normalized labels within 350 m, or contained names within 45 m),
 * keeping the richer candidate.
 */
export function deduplicatePlaceResults(results: GeocodeResult[]): GeocodeResult[] {
  const out: GeocodeResult[] = [];
  const placeIds = new Map<string, number>();

  for (const item of results) {
    if (item.placeId) {
      const idKey = `${item.source}:${item.placeId}`;
      const existingIdx = placeIds.get(idKey);
      if (existingIdx !== undefined) {
        if (richnessScore(item) > richnessScore(out[existingIdx])) {
          out[existingIdx] = item;
        }
        continue;
      }
    }

    const itemNameKey = normalizeCompareKey(item.name ?? item.label.split(",")[0] ?? item.label);
    const itemLabelKey = normalizeCompareKey(item.label);

    let duplicateIdx = -1;
    for (let i = 0; i < out.length; i++) {
      const prev = out[i];
      const prevNameKey = normalizeCompareKey(prev.name ?? prev.label.split(",")[0] ?? prev.label);
      const prevLabelKey = normalizeCompareKey(prev.label);
      const distM = haversineM([prev.lon, prev.lat], [item.lon, item.lat]);

      const exactNameNear = Boolean(itemNameKey && itemNameKey === prevNameKey && distM <= 150);
      const exactLabelNear = Boolean(itemLabelKey && itemLabelKey === prevLabelKey && distM <= 350);
      const containedNameVeryNear = Boolean(
        distM <= 45 &&
          itemNameKey.length >= 4 &&
          prevNameKey.length >= 4 &&
          (itemNameKey.includes(prevNameKey) || prevNameKey.includes(itemNameKey)),
      );

      if (exactNameNear || exactLabelNear || containedNameVeryNear) {
        duplicateIdx = i;
        break;
      }
    }

    if (duplicateIdx >= 0) {
      if (richnessScore(item) > richnessScore(out[duplicateIdx])) {
        out[duplicateIdx] = item;
      }
      continue;
    }

    const idx = out.push(item) - 1;
    if (item.placeId) {
      placeIds.set(`${item.source}:${item.placeId}`, idx);
    }
  }

  return out;
}

function tokenizeCompareKey(norm: string): string[] {
  return norm ? norm.split(/\s+/).filter(Boolean) : [];
}

function countMatchedTokens(queryTokens: string[], targetNorm: string): number {
  if (queryTokens.length === 0 || !targetNorm) return 0;
  const targetTokens = tokenizeCompareKey(targetNorm);
  let matched = 0;
  for (const qt of queryTokens) {
    if (targetTokens.some((tt) => tt === qt || (qt.length >= 2 && tt.startsWith(qt)))) {
      matched += 1;
    }
  }
  return matched;
}

/**
 * Rank deduplicated results fairly across dual Geographic + POI streams:
 * - Strongly rewards exact, prefix, substring, and full multi-token name matches (e.g., "Shell BSD 4").
 * - Uses per-stream rank + upstream relevance so neither Geo nor POI dominates purely by array order.
 * - Gently prioritizes Indonesia ("id") by default without burying exact international matches.
 * - Uses proximity purely as a ranking preference, never as a hard geographic filter.
 */
export function rankPlaceResults(
  results: GeocodeResult[],
  query: string,
  proximity?: { lat: number; lon: number },
): GeocodeResult[] {
  const qNorm = normalizeCompareKey(query);
  const qTokens = tokenizeCompareKey(qNorm);

  return results
    .map((item, idx) => {
      const nameNorm = normalizeCompareKey(item.name ?? item.label.split(",")[0] ?? item.label);
      const labelNorm = normalizeCompareKey(item.label);
      const streamRank = item.streamRank ?? idx;
      let score = Math.max(0, 10 - streamRank) * 1.5;

      if (typeof item.relevance === "number" && Number.isFinite(item.relevance)) {
        score += Math.max(0, Math.min(1, item.relevance)) * 14;
      }

      if (qNorm) {
        const nameTokenMatches = countMatchedTokens(qTokens, nameNorm);
        const labelTokenMatches = countMatchedTokens(qTokens, labelNorm);
        const allInName = qTokens.length > 0 && nameTokenMatches === qTokens.length;
        const allInLabel = qTokens.length > 0 && labelTokenMatches === qTokens.length;

        if (nameNorm === qNorm) {
          score += 60;
        } else if (nameNorm.startsWith(qNorm)) {
          score += 44;
        } else if (nameNorm.includes(qNorm)) {
          score += 38;
        } else if (qTokens.length > 1 && allInName) {
          score += 34;
        } else if (qTokens.length > 1 && allInLabel) {
          score += 24;
        } else if (labelNorm.includes(qNorm)) {
          score += 20;
        } else if (qTokens.length > 0) {
          score += (nameTokenMatches / qTokens.length) * 18 + (labelTokenMatches / qTokens.length) * 10;
        }
      }

      // Gentle Indonesia priority (never large enough to bury an exact international match like "Tokyo")
      const isIndonesia = item.countryCode?.toLowerCase() === "id" || /\bindonesia\b/i.test(item.label);
      if (isIndonesia) {
        score += 9;
      }

      // Passive proximity ranking preference (never filters out distant or international results)
      if (proximity) {
        const distKm = haversineM([proximity.lon, proximity.lat], [item.lon, item.lat]) / 1000;
        if (distKm <= 5) score += 14;
        else if (distKm <= 25) score += 10;
        else if (distKm <= 100) score += 6;
        else if (distKm <= 400) score += 2;
      }

      return { item, idx, score };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((x) => x.item);
}

export function postProcessPlaceResults(
  results: GeocodeResult[],
  query: string,
  opts?: { limit?: number; proximity?: { lat: number; lon: number } },
): GeocodeResult[] {
  const deduped = deduplicatePlaceResults(results);
  const ranked = rankPlaceResults(deduped, query, opts?.proximity);
  const limit = opts?.limit ?? 6;
  return ranked.slice(0, limit);
}
