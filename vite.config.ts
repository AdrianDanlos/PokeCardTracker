import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { parseTcgOsSetHtml } from "./src/lib/tcgos-html-parse.ts";
import {
  tcgplayerUsdPricesForProductIds,
  parseTcgplayerProductIdsParam,
} from "./src/lib/tcgplayer-product-prices-server.ts";
import { resolveTcgplayerProductId } from "./src/lib/tcgplayer-search-server.ts";

const TCGOS_ORIGIN = "https://www.thetcgos.com";
const FRANKFURTER_FX_URL =
  "https://api.frankfurter.app/latest?from=USD&to=EUR";

async function fetchUsdToEurFromFrankfurter(): Promise<number | null> {
  const res = await fetch(FRANKFURTER_FX_URL, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { rates?: { EUR?: unknown } };
  const rate = body.rates?.EUR;
  if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
    return rate;
  }
  return null;
}

function tcgOsSetParseApiPlugin(): Plugin {
  return {
    name: "tcgos-set-parse-api",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/api/tcgos-set-parse")) {
          next();
          return;
        }
        try {
          const url = new URL(req.url, "http://localhost");
          const slug = url.searchParams.get("slug")?.trim() ?? "";
          if (!slug || !/^jp-[a-z0-9-]+-pokemon-japan$/i.test(slug)) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "Invalid or missing slug" }));
            return;
          }
          const pageRes = await fetch(`${TCGOS_ORIGIN}/g/pokemon/sets/${slug}`, {
            headers: { "User-Agent": "PokeCardTracker/1.0 (dev tcgos-set-parse)" },
          });
          if (!pageRes.ok) {
            res.statusCode = 502;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "Could not load TCG OS set page" }));
            return;
          }
          const parsed = parseTcgOsSetHtml(await pageRes.text());
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(parsed));
        } catch {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "Parse failed" }));
        }
      });

      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/api/tcgplayer-product-prices")) {
          next();
          return;
        }
        try {
          const url = new URL(req.url, "http://localhost");
          const ids = parseTcgplayerProductIdsParam(url.searchParams.get("ids"));
          if (ids.length === 0) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "Missing or invalid ids" }));
            return;
          }
          const prices = await tcgplayerUsdPricesForProductIds(ids);
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "private, no-store");
          res.end(JSON.stringify({ prices }));
        } catch {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "TCGplayer price fetch failed" }));
        }
      });

      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/api/fx-usd-eur")) {
          next();
          return;
        }
        try {
          const usdToEur = await fetchUsdToEurFromFrankfurter();
          if (usdToEur == null) {
            res.statusCode = 502;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "FX rate unavailable" }));
            return;
          }
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "private, max-age=3600");
          res.end(JSON.stringify({ usdToEur }));
        } catch {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "FX fetch failed" }));
        }
      });

      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/api/tcgplayer-search")) {
          next();
          return;
        }
        try {
          const url = new URL(req.url, "http://localhost");
          const name = url.searchParams.get("name")?.trim() ?? "";
          if (!name) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "Missing name" }));
            return;
          }
          const productId = await resolveTcgplayerProductId({
            cardName: name,
            setName: url.searchParams.get("setName")?.trim() || null,
            setSlug: url.searchParams.get("setSlug")?.trim() || null,
            language: url.searchParams.get("language")?.trim() || "jp",
          });
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "private, no-store");
          res.end(JSON.stringify({ productId }));
        } catch {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "Search failed" }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), tcgOsSetParseApiPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
  },
});
