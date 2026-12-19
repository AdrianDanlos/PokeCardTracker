const FRANKFURTER_URL =
  "https://api.frankfurter.app/latest?from=USD&to=EUR";

async function fetchUsdToEurFromFrankfurter() {
  const res = await fetch(FRANKFURTER_URL, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;
  const body = await res.json();
  const rate = body?.rates?.EUR;
  if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
    return rate;
  }
  return null;
}

export default async function handler(_req, res) {
  try {
    const usdToEur = await fetchUsdToEurFromFrankfurter();
    if (usdToEur == null) {
      res.status(502).json({ error: "FX rate unavailable" });
      return;
    }
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.status(200).json({ usdToEur });
  } catch {
    res.status(500).json({ error: "FX fetch failed" });
  }
}