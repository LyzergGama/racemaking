
/**
 * Compares geocoding providers on Indonesian queries.
 *
 * Run:
 * npx tsx scripts/geocode-eval.ts --providers photon
 * npx tsx scripts/geocode-eval.ts --providers photon,google
 *
 * Results are printed to the console and kept in memory only.
 * NOTHING is written to disk (provider terms restrict storing results).
 *
 * Photon:
 * - Public server by default (~1 request/second).
 * - Set PHOTON_BASE_URL to use your own instance.
 *
 * Google:
 * - Requires GOOGLE_GEOCODING_API_KEY (server-side only).
 * - Hard cap via --max-requests (default 100, absolute max 200).
 * - Set a Google Cloud budget alert and daily API quota.
 * - Restrict the key to the Geocoding API.
 */

import { readFileSync } from "node:fs";
import { haversineM } from "../src/lib/geo/distance";
import { GoogleGeocodingProvider } from "../src/lib/geocoding/google";
import { PhotonProvider } from "../src/lib/geocoding/photon";
import {
  RequestBudget,
  type GeocodingProvider,
} from "../src/lib/geocoding/types";

async function main() {
  const arg = (name: string, def: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > -1 ? process.argv[i + 1] : def;
  };

  const wanted = arg("providers", "photon").split(",");
  const maxRequests = Math.min(
    Number(arg("max-requests", "100")),
    200
  );

  const set = JSON.parse(
    readFileSync(
      new URL("./geocode-testset.json", import.meta.url),
      "utf8"
    )
  ) as {
    queries: {
      query: string;
      category: string;
      lat: number;
      lon: number;
      toleranceKm: number;
    }[];
  };

  const providers: GeocodingProvider[] = [];

  if (wanted.includes("photon")) {
    providers.push(
      new PhotonProvider({
        baseUrl: process.env.PHOTON_BASE_URL,
        userAgent:
          process.env.GEOCODING_USER_AGENT || "RaceMAKING-eval",
      })
    );
  }

  if (wanted.includes("google")) {
    const key = process.env.GOOGLE_GEOCODING_API_KEY;

    if (!key) {
      console.error("GOOGLE_GEOCODING_API_KEY is not set.");
      process.exit(1);
    }

    if (set.queries.length > maxRequests) {
      console.error(
        `Test set has ${set.queries.length} queries but --max-requests is ${maxRequests}.`
      );
      process.exit(1);
    }

    providers.push(
      new GoogleGeocodingProvider({
        apiKey: key,
        budget: new RequestBudget(maxRequests),
      })
    );
  }

  const stats = new Map<
    string,
    {
      pass: number;
      total: number;
      errs: number[];
      empty: number;
    }
  >();

  for (const p of providers) {
    stats.set(p.id, {
      pass: 0,
      total: 0,
      errs: [],
      empty: 0,
    });
  }

  for (const q of set.queries) {
    const cells: string[] = [];

    for (const p of providers) {
      const s = stats.get(p.id)!;
      s.total++;

      try {
        const top = (await p.search(q.query, { limit: 3 }))[0];

        if (!top) {
          s.empty++;
          cells.push(`${p.id}: no result`);
          continue;
        }

        const km =
          haversineM([top.lon, top.lat], [q.lon, q.lat]) / 1000;

        const ok = km <= q.toleranceKm;

        if (ok) {
          s.pass++;
        }

        s.errs.push(km);

        cells.push(
          `${p.id}: ${ok ? "PASS" : "FAIL"} ${km.toFixed(1)} km (${top.label.slice(0, 50)})`
        );
      } catch (e) {
        cells.push(
          `${p.id}: error ${(e as Error).message}`
        );
      }
    }

    console.log(
      `[${q.category}] ${q.query}  ->  ${cells.join("  |  ")}`
    );
  }

  console.log("\nSummary (top-1 within tolerance):");

  for (const [id, s] of stats) {
    const sorted = [...s.errs].sort((a, b) => a - b);

    const median = sorted.length
      ? sorted[Math.floor(sorted.length / 2)].toFixed(1)
      : "n/a";

    console.log(
      `${id}: ${s.pass}/${s.total} pass, ${s.empty} empty, median error ${median} km`
    );
  }
}

main().catch((error) => {
  console.error("Geocoding evaluation failed:", error);
  process.exitCode = 1;
});
