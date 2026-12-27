import { NextResponse } from "next/server";
import { normalizeCurrency } from "@/lib/currency";
import { fetchHistoricalClose } from "@/lib/yahoo-history";

// Live quotes must never come from a cache: Next's stale-while-revalidate
// would hand back an old price on the first request and only refresh it in
// the background, so a page showed stale values until it was reloaded.
export const dynamic = "force-dynamic";

// GET: fetch current stock price + optional chart data
// ?chart=true&range=5y returns historical prices for charting
// ?date=YYYY-MM-DD returns the closing price on/before that date
export async function GET(
  request: Request,
  { params }: { params: Promise<{ ticker: string }> }
) {
  const { ticker } = await params;
  const upper = ticker.toUpperCase();
  const url = new URL(request.url);
  const wantChart = url.searchParams.get("chart") === "true";
  const range = url.searchParams.get("range") ?? "1d";
  const dateParam = url.searchParams.get("date");

  // Historical single-day close lookup (for backdated trade entry).
  if (dateParam) {
    const date = new Date(`${dateParam}T12:00:00Z`);
    if (isNaN(date.getTime())) {
      return NextResponse.json({ error: "Invalid date" }, { status: 400 });
    }
    const hist = await fetchHistoricalClose(upper, date);
    if (!hist) {
      return NextResponse.json({ error: "No price on that date" }, { status: 404 });
    }
    return NextResponse.json({
      ticker: upper,
      price: hist.close,
      currency: hist.currency,
      date: dateParam,
    });
  }

  // Map range to Yahoo interval
  const intervalMap: Record<string, string> = {
    "1d": "5m", "5d": "15m", "1mo": "1d", "3mo": "1d",
    "1y": "1d", "5y": "1wk", "10y": "1mo", "max": "1mo",
  };
  const interval = intervalMap[range] ?? "1d";

  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${upper}?interval=${interval}&range=${range}`,
      { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" }
    );

    if (!res.ok) {
      return NextResponse.json({ error: "Price unavailable" }, { status: 502 });
    }

    const json = await res.json();
    const result = json.chart?.result?.[0];
    const meta = result?.meta;

    if (!meta?.regularMarketPrice) {
      return NextResponse.json({ error: "No price data" }, { status: 404 });
    }

    // Yahoo quotes some markets (e.g. UK) in a minor unit like pence (GBp).
    // Normalise everything to the major unit (GBP) so prices, chart closes and
    // downstream sticker math all share one consistent currency.
    const { currency, divisor } = normalizeCurrency(meta.currency);
    const scale = (v: number | null | undefined) =>
      v === null || v === undefined ? null : v / divisor;

    const response: Record<string, unknown> = {
      ticker: upper,
      price: scale(meta.regularMarketPrice),
      previousClose: scale(meta.chartPreviousClose ?? meta.previousClose),
      timestamp: new Date((meta.regularMarketTime ?? 0) * 1000).toISOString(),
      currency,
      exchange: meta.exchangeName ?? "",
      fiftyTwoWeekHigh: scale(meta.fiftyTwoWeekHigh),
      fiftyTwoWeekLow: scale(meta.fiftyTwoWeekLow),
    };

    if (wantChart && result?.timestamp && result?.indicators?.quote?.[0]?.close) {
      const timestamps: number[] = result.timestamp;
      const q = result.indicators.quote[0];
      const closes: (number | null)[] = q.close;
      const highs: (number | null)[] = q.high ?? [];
      const lows: (number | null)[] = q.low ?? [];
      response.chart = timestamps.map((ts: number, i: number) => ({
        ts,
        close: scale(closes[i]),
        // High/low included for indicators (e.g. Stochastic); scaled the same
        high: scale(highs[i]) ?? scale(closes[i]),
        low: scale(lows[i]) ?? scale(closes[i]),
      })).filter((p: { close: number | null }) => p.close !== null);
    }

    return NextResponse.json(response);
  } catch {
    return NextResponse.json({ error: "Failed to fetch price" }, { status: 500 });
  }
}
