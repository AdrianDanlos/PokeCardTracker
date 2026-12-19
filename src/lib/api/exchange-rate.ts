let cachedUsdToEur: number | null = null;
let inFlight: Promise<number | null> | null = null;

const MAX_ATTEMPTS = 3;
const RETRY_MS = 1500;

/** EUR per 1 USD. Cached for the session; fetched via same-origin API. */
export async function fetchUsdToEurRate(): Promise<number | null> {
  if (cachedUsdToEur != null) return cachedUsdToEur;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, RETRY_MS));
        }
        try {
          const res = await fetch("/api/fx-usd-eur", { cache: "no-store" });
          if (!res.ok) continue;
          const body = (await res.json()) as { usdToEur?: unknown };
          const rate = body.usdToEur;
          if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
            cachedUsdToEur = rate;
            return rate;
          }
        } catch {
          /* retry */
        }
      }
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function getCachedUsdToEur(): number | null {
  return cachedUsdToEur;
}