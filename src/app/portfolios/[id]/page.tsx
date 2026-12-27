"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { SimulateSellModal } from "@/components/simulate-sell-modal";
import { CashModal } from "@/components/cash-modal";
import { PositionMenu } from "@/components/position-menu";
import { type FeeModel } from "@/lib/sim-fees";
import { EFFECTIVE_RATE } from "@/lib/german-tax";

interface Lot {
  tradeId: string;
  buyDate: string;
  originalShares: number;
  shares: number;
  pricePerShare: number;
  totalFees: number;
  totalCost: number;
  spyPriceAtBuy: number | null;
  sectorEtfPriceAtBuy: number | null;
}

interface Position {
  ticker: string;
  companyName: string;
  shares: number;
  totalCost: number;
  totalFees: number;
  avgCostBasis: number;
  avgPrice: number;
  firstBuyDate: string;
  sectorEtfTicker: string | null;
  spyPriceAtFirstBuy: number | null;
  sectorEtfPriceAtFirstBuy: number | null;
  dividendsReceived: number;
  lots: Lot[];
}

interface Trade {
  id: string;
  ticker: string;
  companyName: string;
  tradeType: string;
  shares: number;
  pricePerShare: number;
  fees: number;
  totalCost: number;
  realizedGain: number | null;
  notes: string | null;
  executedAt: string;
}

interface TaxYear {
  year: number;
  realizedGains: number;
  realizedLosses: number;
  netRealized: number;
  taxableAmount: number;
  tax: number;
  effectiveRate: number;
}

interface PortfolioData {
  portfolio: {
    id: string;
    name: string;
    description: string | null;
    startingCash: number;
    feeModel: string;
    createdAt: string;
  };
  summary: {
    cashRemaining: number;
    totalInvested: number;
    totalDividends: number;
    realizedGains: number;
    positionCount: number;
    tradeCount: number;
  };
  taxByYear: TaxYear[];
  positions: Position[];
  trades: Trade[];
}

function fmt(v: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(v);
}

function fmtPct(v: number): string {
  return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(2)}%`;
}

function fmtWeight(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

function PnlText({ value, basis }: { value: number; basis: number }) {
  const pnl = value - basis;
  const pct = basis > 0 ? pnl / basis : 0;
  const color = pnl >= 0
    ? "text-emerald-600 dark:text-emerald-400"
    : "text-red-600 dark:text-red-400";
  return <span className={color}>{fmt(pnl)} ({fmtPct(pct)})</span>;
}

// After-tax P&L: a gain is reduced by the 26.375% effective rate; a loss keeps
// the same rate as its tax-loss-harvesting shield against other gains.
function EffectivePnlText({ value, basis }: { value: number; basis: number }) {
  const pnl = value - basis;
  const afterTax = pnl * (1 - EFFECTIVE_RATE);
  const pct = basis > 0 ? afterTax / basis : 0;
  const color = afterTax >= 0
    ? "text-emerald-600 dark:text-emerald-400"
    : "text-red-600 dark:text-red-400";
  return <span className={color}>{fmt(afterTax)} ({fmtPct(pct)})</span>;
}

export default function PortfolioDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  const [data, setData] = useState<PortfolioData | null>(null);
  const [livePrices, setLivePrices] = useState<Record<string, number>>({});
  const [prevCloses, setPrevCloses] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [sellTarget, setSellTarget] = useState<Position | null>(null);
  const [showCashModal, setShowCashModal] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [duplicating, setDuplicating] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deletingPortfolio, setDeletingPortfolio] = useState(false);

  const loadData = useCallback(() => {
    return fetch(`/api/portfolios/${id}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setData(d))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Fetch live prices for positions + SPY + sector ETFs
  useEffect(() => {
    if (!data?.positions.length) return;
    const tickers = new Set<string>();
    tickers.add("SPY");
    data.positions.forEach((p) => {
      tickers.add(p.ticker);
      if (p.sectorEtfTicker) tickers.add(p.sectorEtfTicker);
    });

    // Fetch from price endpoint
    Promise.all(
      [...tickers].map(async (ticker) => {
        try {
          const res = await fetch(`/api/stocks/${ticker}/price`, { cache: "no-store" });
          if (!res.ok) return null;
          const json = await res.json();
          return {
            ticker,
            price: json.price ?? json.regularMarketPrice ?? null,
            previousClose: json.previousClose ?? null,
          };
        } catch { return null; }
      })
    ).then((results) => {
      const prices: Record<string, number> = {};
      const closes: Record<string, number> = {};
      results.forEach((r) => {
        if (r?.price) prices[r.ticker] = r.price;
        if (r?.previousClose) closes[r.ticker] = r.previousClose;
      });
      setLivePrices(prices);
      setPrevCloses(closes);
    });
  }, [data]);

  if (loading) {
    return (
      <div className="min-h-screen bg-zinc-50 dark:bg-black">
        <div className="mx-auto w-full px-4 py-10 sm:px-6 lg:px-8">
          <div className="h-64 animate-pulse rounded-2xl bg-zinc-100 dark:bg-zinc-800" />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-zinc-50 dark:bg-black">
        <div className="mx-auto w-full px-4 py-10 sm:px-6 lg:px-8">
          <p className="text-zinc-500">Portfolio not found.</p>
        </div>
      </div>
    );
  }

  const { portfolio, summary, positions, trades, taxByYear } = data;
  const currentYear = new Date().getFullYear();
  const currentYearTax =
    taxByYear?.find((t) => t.year === currentYear) ?? taxByYear?.[0] ?? null;

  const deletePosition = async (ticker: string) => {
    if (!window.confirm(`Delete ${ticker} entirely? This removes all its trades and dividends from this portfolio.`)) {
      return;
    }
    setDeleting(ticker);
    try {
      const res = await fetch(`/api/portfolios/${id}/trades?ticker=${encodeURIComponent(ticker)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setLoading(true);
        await loadData();
      }
    } finally {
      setDeleting(null);
    }
  };

  const toggleExpanded = (ticker: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(ticker)) next.delete(ticker);
      else next.add(ticker);
      return next;
    });
  };

  const saveName = async () => {
    const name = (editingName ?? "").trim();
    if (!name || name === portfolio.name) {
      setEditingName(null);
      return;
    }
    setSavingName(true);
    try {
      const res = await fetch(`/api/portfolios/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (res.ok) {
        setEditingName(null);
        await loadData();
      }
    } finally {
      setSavingName(false);
    }
  };

  const duplicatePortfolio = async () => {
    setDuplicating(true);
    try {
      const res = await fetch(`/api/portfolios/${id}/duplicate`, { method: "POST" });
      const json = await res.json();
      if (res.ok && json.id) {
        router.push(`/portfolios/${json.id}`);
      } else {
        setDuplicating(false);
      }
    } catch {
      setDuplicating(false);
    }
  };

  const deletePortfolio = async () => {
    setDeletingPortfolio(true);
    try {
      const res = await fetch(`/api/portfolios/${id}`, { method: "DELETE" });
      if (res.ok) {
        router.push("/portfolios");
      } else {
        setDeletingPortfolio(false);
      }
    } catch {
      setDeletingPortfolio(false);
    }
  };

  // Compute live portfolio value
  const positionsWithLive = positions.map((pos) => {
    const livePrice = livePrices[pos.ticker];
    const currentValue = livePrice ? pos.shares * livePrice : null;
    const unrealizedPnl = currentValue ? currentValue - pos.totalCost : null;

    // Today's move: shares held × change since the previous close.
    const prevClose = prevCloses[pos.ticker];
    const prevValue = livePrice && prevClose ? pos.shares * prevClose : null;

    const spyNow = livePrices["SPY"];
    const etfNow = pos.sectorEtfTicker ? livePrices[pos.sectorEtfTicker] : null;

    // Each remaining buy, valued on its own: what it cost, what it's worth now
    // and what the same money would be worth in SPY / the sector ETF had it
    // been invested on that buy's date.
    const lots = (pos.lots ?? []).map((lot) => ({
      ...lot,
      currentValue: livePrice ? lot.shares * livePrice : null,
      prevValue: livePrice && prevClose ? lot.shares * prevClose : null,
      spyReturn: lot.spyPriceAtBuy && spyNow ? (lot.totalCost / lot.spyPriceAtBuy) * spyNow : null,
      etfReturn: lot.sectorEtfPriceAtBuy && etfNow ? (lot.totalCost / lot.sectorEtfPriceAtBuy) * etfNow : null,
    }));

    // Benchmarks: sum the per-lot benchmarks so each buy is compared from its
    // own date; fall back to the first-buy price when a lot lacks one.
    const sumLots = (key: "spyReturn" | "etfReturn") =>
      lots.length > 0 && lots.every((l) => l[key] != null)
        ? lots.reduce((s, l) => s + l[key]!, 0)
        : null;
    const spyReturn = sumLots("spyReturn") ?? ((pos.spyPriceAtFirstBuy && spyNow)
      ? (pos.totalCost / pos.spyPriceAtFirstBuy) * spyNow
      : null);
    const etfReturn = sumLots("etfReturn") ?? ((pos.sectorEtfPriceAtFirstBuy && etfNow)
      ? (pos.totalCost / pos.sectorEtfPriceAtFirstBuy) * etfNow
      : null);

    return { ...pos, lots, livePrice, currentValue, unrealizedPnl, prevValue, spyReturn, etfReturn };
  });

  // Column totals for the Positions table footer. Percentages use the cost
  // basis of only the positions that contribute to each metric.
  const totals = positionsWithLive.reduce(
    (a, p) => {
      a.divs += p.dividendsReceived;
      if (p.currentValue != null) {
        a.value += p.currentValue;
        a.costForValue += p.totalCost;
      }
      if (p.currentValue != null && p.prevValue != null) {
        a.dayValue += p.currentValue;
        a.dayPrev += p.prevValue;
      }
      if (p.spyReturn != null) {
        a.spy += p.spyReturn;
        a.costForSpy += p.totalCost;
      }
      if (p.etfReturn != null) {
        a.etf += p.etfReturn;
        a.costForEtf += p.totalCost;
      }
      return a;
    },
    { divs: 0, value: 0, costForValue: 0, dayValue: 0, dayPrev: 0, spy: 0, costForSpy: 0, etf: 0, costForEtf: 0 }
  );

  const totalCurrentValue = positionsWithLive.reduce((s, p) => s + (p.currentValue ?? 0), 0);
  const totalPortfolioValue = summary.cashRemaining + totalCurrentValue;

  // Position weights: share of invested equity, plus share of the whole
  // portfolio (cash included) as a secondary figure.
  const weightOfInvested = (value: number | null) =>
    value != null && totalCurrentValue > 0 ? value / totalCurrentValue : null;
  const weightOfPortfolio = (value: number | null) =>
    value != null && totalPortfolioValue > 0 ? value / totalPortfolioValue : null;
  const totalPnl = totalPortfolioValue - portfolio.startingCash;
  const totalPnlPct = portfolio.startingCash > 0 ? totalPnl / portfolio.startingCash : 0;
  const pnlColor = totalPnl >= 0
    ? "text-emerald-600 dark:text-emerald-400"
    : "text-red-600 dark:text-red-400";

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-black">
      <div className="mx-auto w-full px-4 py-10 sm:px-6 lg:px-8 space-y-6">
        {/* Header */}
        <div>
          <div className="flex items-center gap-2 text-xs text-zinc-400 dark:text-zinc-500 mb-2">
            <Link href="/portfolios" className="hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors">
              Portfolios
            </Link>
            <span>/</span>
            <span className="text-zinc-600 dark:text-zinc-300">{portfolio.name}</span>
          </div>
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              {editingName === null ? (
                <div className="group flex items-center gap-2">
                  <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">{portfolio.name}</h1>
                  <button
                    onClick={() => setEditingName(portfolio.name)}
                    aria-label="Rename portfolio"
                    title="Rename portfolio"
                    className="rounded-md p-1 text-zinc-400 opacity-0 transition-opacity hover:text-zinc-600 focus:opacity-100 group-hover:opacity-100 dark:hover:text-zinc-200"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                      <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.379-8.379-2.828-2.828z" />
                    </svg>
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <input
                    value={editingName}
                    onChange={(e) => setEditingName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") saveName();
                      if (e.key === "Escape") setEditingName(null);
                    }}
                    disabled={savingName}
                    maxLength={120}
                    autoFocus
                    className="w-full max-w-sm rounded-lg border border-zinc-300 bg-white px-2 py-1 text-2xl font-bold text-zinc-900 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-50"
                  />
                  <button
                    onClick={saveName}
                    disabled={savingName || editingName.trim().length === 0}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                  >
                    {savingName ? "Saving…" : "Save"}
                  </button>
                  <button
                    onClick={() => setEditingName(null)}
                    disabled={savingName}
                    className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:border-zinc-400 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {portfolio.description && (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">{portfolio.description}</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                onClick={duplicatePortfolio}
                disabled={duplicating}
                className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:border-blue-400 hover:text-blue-600 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-blue-500 dark:hover:text-blue-400 transition-colors"
              >
                {duplicating ? "Duplicating…" : "Duplicate"}
              </button>
              <button
                onClick={() => setShowDelete(true)}
                className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:border-red-400 hover:text-red-600 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-red-500 dark:hover:text-red-400 transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Portfolio Value</p>
            <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">{fmt(totalPortfolioValue)}</p>
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Total P&L</p>
            <p className={`text-lg font-semibold ${pnlColor}`}>{fmt(totalPnl)} ({fmtPct(totalPnlPct)})</p>
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-start justify-between">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Cash Remaining</p>
              <button
                onClick={() => setShowCashModal(true)}
                title="Add cash or set an exact cash balance"
                className="rounded-md border border-zinc-300 px-2 py-0.5 text-xs font-medium text-zinc-600 hover:border-emerald-400 hover:text-emerald-600 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-emerald-500 dark:hover:text-emerald-400 transition-colors"
              >
                Edit
              </button>
            </div>
            <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">{fmt(summary.cashRemaining)}</p>
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Dividends</p>
            <p className="text-lg font-semibold text-emerald-600 dark:text-emerald-400">{fmt(summary.totalDividends)}</p>
          </div>
        </div>

        {/* Positions table */}
        {positionsWithLive.length > 0 && (
          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <div className="border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">Positions</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1200px]">
                <thead>
                  <tr className="border-b border-zinc-100 text-left text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    <th className="px-4 py-3 font-medium">Stock</th>
                    <th className="px-3 py-3 text-right font-medium">Shares</th>
                    <th className="px-3 py-3 text-right font-medium">Avg Cost</th>
                    <th className="px-3 py-3 text-right font-medium">Live Price</th>
                    <th className="px-3 py-3 text-right font-medium" title="Change in position value since the previous close">
                      Day P&L
                    </th>
                    <th className="px-3 py-3 text-right font-medium">Value</th>
                    <th
                      className="px-3 py-3 text-right font-medium"
                      title="Share of invested value; below it, share of the whole portfolio including cash"
                    >
                      Weight
                    </th>
                    <th className="px-3 py-3 text-right font-medium">P&L</th>
                    <th className="px-3 py-3 text-right font-medium" title="P&L after 26.375% German capital gains tax (Abgeltungssteuer + Soli)">
                      Eff. P&L
                    </th>
                    <th className="px-3 py-3 text-right font-medium">vs SPY</th>
                    <th className="px-3 py-3 text-right font-medium">vs Sector</th>
                    <th className="px-3 py-3 text-right font-medium">Divs</th>
                    <th className="px-3 py-3 text-right font-medium"></th>
                  </tr>
                </thead>
                <tbody>
                  {positionsWithLive.map((pos) => {
                    const hasLots = pos.lots.length > 1;
                    const isOpen = hasLots && expanded.has(pos.ticker);
                    return (
                    <Fragment key={pos.ticker}>
                    <tr className="border-b border-zinc-50 dark:border-zinc-800/50">
                      <td className="px-4 py-3">
                        <div className="flex items-start gap-2">
                          {hasLots ? (
                            <button
                              onClick={() => toggleExpanded(pos.ticker)}
                              aria-expanded={isOpen}
                              aria-label={`${isOpen ? "Hide" : "Show"} ${pos.ticker} purchases`}
                              title={`${pos.lots.length} purchases`}
                              className="mt-0.5 rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 transition-colors"
                            >
                              <svg className={`h-4 w-4 transition-transform ${isOpen ? "rotate-90" : ""}`} viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clipRule="evenodd" />
                              </svg>
                            </button>
                          ) : (
                            <span className="w-5 shrink-0" />
                          )}
                          <Link href={`/stocks/${pos.ticker}/valuation`} className="group">
                            <p className="text-sm font-medium text-zinc-900 group-hover:text-blue-600 dark:text-zinc-100 dark:group-hover:text-blue-400 transition-colors">
                              {pos.ticker}
                            </p>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400">{pos.companyName}</p>
                            {hasLots && (
                              <p className="text-[11px] text-zinc-400 dark:text-zinc-500">{pos.lots.length} purchases</p>
                            )}
                          </Link>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right text-sm text-zinc-700 dark:text-zinc-300">
                        {pos.shares}
                      </td>
                      <td
                        className="px-3 py-3 text-right text-sm text-zinc-700 dark:text-zinc-300"
                        title={`Pure price ${fmt(pos.avgPrice)} + fees ${fmt(pos.totalFees)} → incl. fees ${fmt(pos.avgCostBasis)}/share`}
                      >
                        {fmt(pos.avgPrice)}
                        {pos.totalFees > 0 && (
                          <span className="block text-[11px] text-zinc-400 dark:text-zinc-500">
                            +{fmt(pos.totalFees)} fees
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right text-sm text-zinc-700 dark:text-zinc-300">
                        {pos.livePrice ? fmt(pos.livePrice) : "-"}
                      </td>
                      <td className="px-3 py-3 text-right text-sm">
                        {pos.currentValue && pos.prevValue ? <PnlText value={pos.currentValue} basis={pos.prevValue} /> : "-"}
                      </td>
                      <td className="px-3 py-3 text-right text-sm text-zinc-700 dark:text-zinc-300">
                        {pos.currentValue ? fmt(pos.currentValue) : "-"}
                      </td>
                      <td className="px-3 py-3 text-right text-sm text-zinc-700 dark:text-zinc-300">
                        {weightOfInvested(pos.currentValue) != null ? (
                          <>
                            {fmtWeight(weightOfInvested(pos.currentValue)!)}
                            <span className="block text-[11px] text-zinc-400 dark:text-zinc-500">
                              {fmtWeight(weightOfPortfolio(pos.currentValue)!)} of total
                            </span>
                          </>
                        ) : "-"}
                      </td>
                      <td className="px-3 py-3 text-right text-sm">
                        {pos.currentValue ? <PnlText value={pos.currentValue} basis={pos.totalCost} /> : "-"}
                      </td>
                      <td className="px-3 py-3 text-right text-sm">
                        {pos.currentValue ? <EffectivePnlText value={pos.currentValue} basis={pos.totalCost} /> : "-"}
                      </td>
                      <td className="px-3 py-3 text-right text-sm">
                        {pos.spyReturn ? <PnlText value={pos.spyReturn} basis={pos.totalCost} /> : "-"}
                      </td>
                      <td className="px-3 py-3 text-right text-sm">
                        {pos.etfReturn ? (
                          <span title={pos.sectorEtfTicker ?? ""}>
                            <PnlText value={pos.etfReturn} basis={pos.totalCost} />
                          </span>
                        ) : "-"}
                      </td>
                      <td className="px-3 py-3 text-right text-sm text-emerald-600 dark:text-emerald-400">
                        {pos.dividendsReceived > 0 ? fmt(pos.dividendsReceived) : "-"}
                      </td>
                      <td className="px-3 py-3 text-right">
                        {deleting === pos.ticker ? (
                          <span className="text-xs text-zinc-400 dark:text-zinc-500">Deleting…</span>
                        ) : (
                          <PositionMenu
                            onSell={() => setSellTarget(pos)}
                            onDelete={() => deletePosition(pos.ticker)}
                          />
                        )}
                      </td>
                    </tr>
                    {isOpen && pos.lots.map((lot) => (
                      <tr
                        key={lot.tradeId}
                        className="border-b border-zinc-50 bg-zinc-50/60 text-zinc-600 dark:border-zinc-800/50 dark:bg-zinc-800/20 dark:text-zinc-400"
                      >
                        <td className="py-2 pl-11 pr-4 text-xs">
                          Bought {new Date(lot.buyDate).toLocaleDateString()}
                          {lot.shares < lot.originalShares && (
                            <span className="block text-[11px] text-zinc-400 dark:text-zinc-500">
                              {+(lot.originalShares - lot.shares).toFixed(4)} of {lot.originalShares} sold
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-xs">{lot.shares}</td>
                        <td
                          className="px-3 py-2 text-right text-xs"
                          title={lot.totalFees > 0 ? `Pure price ${fmt(lot.pricePerShare)} + fees ${fmt(lot.totalFees)}` : undefined}
                        >
                          {fmt(lot.pricePerShare)}
                          {lot.totalFees > 0 && (
                            <span className="block text-[11px] text-zinc-400 dark:text-zinc-500">
                              +{fmt(lot.totalFees)} fees
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2"></td>
                        <td className="px-3 py-2 text-right text-xs">
                          {lot.currentValue && lot.prevValue ? <PnlText value={lot.currentValue} basis={lot.prevValue} /> : "-"}
                        </td>
                        <td className="px-3 py-2 text-right text-xs">
                          {lot.currentValue ? fmt(lot.currentValue) : "-"}
                        </td>
                        <td className="px-3 py-2 text-right text-xs">
                          {weightOfInvested(lot.currentValue) != null ? fmtWeight(weightOfInvested(lot.currentValue)!) : "-"}
                        </td>
                        <td className="px-3 py-2 text-right text-xs">
                          {lot.currentValue ? <PnlText value={lot.currentValue} basis={lot.totalCost} /> : "-"}
                        </td>
                        <td className="px-3 py-2 text-right text-xs">
                          {lot.currentValue ? <EffectivePnlText value={lot.currentValue} basis={lot.totalCost} /> : "-"}
                        </td>
                        <td className="px-3 py-2 text-right text-xs">
                          {lot.spyReturn ? <PnlText value={lot.spyReturn} basis={lot.totalCost} /> : "-"}
                        </td>
                        <td className="px-3 py-2 text-right text-xs">
                          {lot.etfReturn ? <PnlText value={lot.etfReturn} basis={lot.totalCost} /> : "-"}
                        </td>
                        <td className="px-3 py-2"></td>
                        <td className="px-3 py-2"></td>
                      </tr>
                    ))}
                    </Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-zinc-200 text-sm font-medium dark:border-zinc-700">
                    <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">Total</td>
                    <td className="px-3 py-3"></td>
                    <td className="px-3 py-3"></td>
                    <td className="px-3 py-3"></td>
                    <td className="px-3 py-3 text-right">
                      {totals.dayPrev > 0 ? <PnlText value={totals.dayValue} basis={totals.dayPrev} /> : "-"}
                    </td>
                    <td className="px-3 py-3 text-right text-zinc-900 dark:text-zinc-100">{fmt(totals.value)}</td>
                    <td className="px-3 py-3 text-right text-zinc-900 dark:text-zinc-100">
                      {totalCurrentValue > 0 ? (
                        <>
                          {fmtWeight(1)}
                          <span className="block text-[11px] font-normal text-zinc-400 dark:text-zinc-500">
                            {fmtWeight(weightOfPortfolio(totalCurrentValue)!)} of total
                          </span>
                        </>
                      ) : "-"}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <PnlText value={totals.value} basis={totals.costForValue} />
                    </td>
                    <td className="px-3 py-3 text-right">
                      <EffectivePnlText value={totals.value} basis={totals.costForValue} />
                    </td>
                    <td className="px-3 py-3 text-right">
                      {totals.costForSpy > 0 ? <PnlText value={totals.spy} basis={totals.costForSpy} /> : "-"}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {totals.costForEtf > 0 ? <PnlText value={totals.etf} basis={totals.costForEtf} /> : "-"}
                    </td>
                    <td className="px-3 py-3 text-right text-emerald-600 dark:text-emerald-400">
                      {totals.divs > 0 ? fmt(totals.divs) : "-"}
                    </td>
                    <td className="px-3 py-3"></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Empty state */}
        {positionsWithLive.length === 0 && (
          <div className="rounded-2xl border border-zinc-200 bg-white px-6 py-16 text-center dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-zinc-500 dark:text-zinc-400">
              No positions yet. Browse stocks and click &quot;Simulate Buy&quot; to add positions.
            </p>
            <div className="mt-4 flex justify-center gap-3">
              <Link href="/sectors" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors">
                Browse Sectors
              </Link>
            </div>
          </div>
        )}

        {/* Capital gains & German tax */}
        {taxByYear && taxByYear.length > 0 && (
          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <div className="border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
                Capital Gains &amp; Tax
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                German capital gains tax (Abgeltungssteuer 25% + 5.5% Soli = 26.375%).
                Realized losses offset gains (tax-loss harvesting).
              </p>
            </div>

            {currentYearTax && (
              <div className="grid grid-cols-2 gap-px bg-zinc-100 sm:grid-cols-4 dark:bg-zinc-800">
                <div className="bg-white px-4 py-3 dark:bg-zinc-900">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Realized Gains {currentYearTax.year}</p>
                  <p className="text-base font-semibold text-emerald-600 dark:text-emerald-400">
                    {fmt(currentYearTax.realizedGains)}
                  </p>
                </div>
                <div className="bg-white px-4 py-3 dark:bg-zinc-900">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Harvested Losses</p>
                  <p className="text-base font-semibold text-red-600 dark:text-red-400">
                    {fmt(currentYearTax.realizedLosses)}
                  </p>
                </div>
                <div className="bg-white px-4 py-3 dark:bg-zinc-900">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Net Realized</p>
                  <p
                    className={`text-base font-semibold ${
                      currentYearTax.netRealized >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-red-600 dark:text-red-400"
                    }`}
                  >
                    {fmt(currentYearTax.netRealized)}
                  </p>
                </div>
                <div className="bg-white px-4 py-3 dark:bg-zinc-900">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Est. Tax Owed</p>
                  <p className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
                    {fmt(currentYearTax.tax)}
                  </p>
                </div>
              </div>
            )}

            {currentYearTax && (
              <div className="border-t border-zinc-100 px-6 py-4 text-sm dark:border-zinc-800">
                <div className="flex justify-between py-1">
                  <span className="text-zinc-700 dark:text-zinc-300">Taxable amount</span>
                  <span className="text-zinc-900 dark:text-zinc-100">{fmt(currentYearTax.taxableAmount)}</span>
                </div>
                <div className="flex justify-between py-1 font-medium">
                  <span className="text-zinc-700 dark:text-zinc-300">Estimated tax @ 26.375%</span>
                  <span className="text-zinc-900 dark:text-zinc-100">{fmt(currentYearTax.tax)}</span>
                </div>
              </div>
            )}

            {/* Per-year breakdown when more than one year of sells exists */}
            {taxByYear.length > 1 && (
              <div className="overflow-x-auto border-t border-zinc-100 dark:border-zinc-800">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-zinc-500 dark:text-zinc-400">
                      <th className="px-6 py-2 font-medium">Year</th>
                      <th className="px-3 py-2 text-right font-medium">Gains</th>
                      <th className="px-3 py-2 text-right font-medium">Losses</th>
                      <th className="px-3 py-2 text-right font-medium">Net</th>
                      <th className="px-3 py-2 text-right font-medium">Taxable</th>
                      <th className="px-6 py-2 text-right font-medium">Tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {taxByYear.map((ty) => (
                      <tr key={ty.year} className="border-t border-zinc-50 dark:border-zinc-800/50">
                        <td className="px-6 py-2 text-zinc-700 dark:text-zinc-300">{ty.year}</td>
                        <td className="px-3 py-2 text-right text-emerald-600 dark:text-emerald-400">{fmt(ty.realizedGains)}</td>
                        <td className="px-3 py-2 text-right text-red-600 dark:text-red-400">{fmt(ty.realizedLosses)}</td>
                        <td className="px-3 py-2 text-right text-zinc-700 dark:text-zinc-300">{fmt(ty.netRealized)}</td>
                        <td className="px-3 py-2 text-right text-zinc-700 dark:text-zinc-300">{fmt(ty.taxableAmount)}</td>
                        <td className="px-6 py-2 text-right font-medium text-zinc-900 dark:text-zinc-100">{fmt(ty.tax)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Recent trades */}
        {trades.length > 0 && (
          <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <div className="border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">Trade History</h2>
            </div>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800/50">
              {trades.slice(0, 20).map((t) => (
                <div key={t.id} className="px-6 py-3 flex items-center gap-4">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      <span className={t.tradeType === "sell" ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"}>
                        {t.tradeType === "buy" ? "Buy" : "Sell"}
                      </span>{" "}
                      {t.shares}{" "}
                      <Link
                        href={`/stocks/${t.ticker}/valuation`}
                        className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                      >
                        {t.ticker}
                      </Link>
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      <Link
                        href={`/stocks/${t.ticker}/valuation`}
                        className="hover:text-zinc-700 dark:hover:text-zinc-300 transition-colors"
                      >
                        {t.companyName}
                      </Link>{" "}
                      at {fmt(t.pricePerShare)}/share
                      {t.fees > 0 && ` + ${fmt(t.fees)} fees`}
                    </p>
                    {t.notes && (
                      <p className="text-xs text-zinc-400 dark:text-zinc-500 italic mt-0.5">{t.notes}</p>
                    )}
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {t.tradeType === "sell" ? "+" : "−"}{fmt(t.totalCost)}
                    </p>
                    {t.tradeType === "sell" && t.realizedGain !== null && (
                      <p
                        className={`text-xs ${
                          t.realizedGain >= 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-red-600 dark:text-red-400"
                        }`}
                      >
                        {t.realizedGain >= 0 ? "gain" : "loss"} {fmt(t.realizedGain)}
                      </p>
                    )}
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {new Date(t.executedAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {sellTarget && (
        <SimulateSellModal
          portfolioId={portfolio.id}
          feeModel={portfolio.feeModel as FeeModel}
          ticker={sellTarget.ticker}
          companyName={sellTarget.companyName}
          sharesHeld={sellTarget.shares}
          avgCostBasis={sellTarget.avgCostBasis}
          currentPrice={livePrices[sellTarget.ticker] ?? null}
          onClose={() => setSellTarget(null)}
          onDone={() => {
            setLoading(true);
            loadData();
          }}
        />
      )}

      {showCashModal && (
        <CashModal
          portfolioId={portfolio.id}
          portfolioName={portfolio.name}
          cashRemaining={summary.cashRemaining}
          onClose={() => setShowCashModal(false)}
          onDone={() => {
            setLoading(true);
            loadData();
          }}
        />
      )}

      {showDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm"
          onClick={() => !deletingPortfolio && setShowDelete(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">Delete portfolio</h2>
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
              Delete <span className="font-medium text-zinc-700 dark:text-zinc-300">{portfolio.name}</span>?
              This permanently removes the portfolio and all {summary.tradeCount} of its trades and dividends.
              This cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                onClick={() => setShowDelete(false)}
                disabled={deletingPortfolio}
                className="rounded-lg border border-zinc-300 px-4 py-2 text-sm text-zinc-600 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={deletePortfolio}
                disabled={deletingPortfolio}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {deletingPortfolio ? "Deleting…" : "Delete portfolio"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
