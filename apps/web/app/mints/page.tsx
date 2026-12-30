import type { Metadata } from "next";
import Link from "next/link";
import { getCapsulePulls, getCoverage, getMintSummary, getMintingEditions } from "@pin-tracker/db";
import { Address, Ago, Empty, PinName, Serial } from "@/components/pin";
import { db } from "@/lib/db";
import { count, dateTime, price } from "@/lib/format";
import type { Params } from "@/lib/filters";

export const metadata: Metadata = { title: "Mints" };
export const dynamic = "force-dynamic";

const Tile = ({ label, value, note }: { label: string; value: string; note: string }) => (
  <div className="rounded-lg border border-line bg-panel p-4"><dt className="text-sm text-soft">{label}</dt><dd className="mt-1 font-display text-2xl font-extrabold">{value}</dd><dd className="mt-1 text-sm text-soft">{note}</dd></div>
);

export default async function Mints({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const pullsTab = params.tab === "pulls";
  const shown = Math.min(500, Math.max(1, Number(params.page) || 1) * 50);
  const [coverage, summary, editions, pulls] = await Promise.all([
    getCoverage(db()), getMintSummary(db()), pullsTab ? [] : getMintingEditions(db()), pullsTab ? getCapsulePulls(db(), shown) : { rows: [], total: 0 },
  ]);
  // "Last hour" is only true while the indexer keeps up.
  const current = coverage.live;
  const wholeDay = coverage.since !== null && coverage.since <= summary.todayStart;
  const partialDay = coverage.since !== null && Date.now() - Date.parse(coverage.since) < 86_400_000;
  const hour = (n: number) => (current ? count(n) : "Indexing");

  return (
    <>
      <h1 className="text-3xl">Mints</h1>
      <p className="mt-1.5 max-w-prose text-soft">
        Open editions collectors are minting now.{" "}{coverage.since ? `Data starts ${dateTime(coverage.since)}.` : "Indexing. Nothing has been collected yet."}
      </p>
      <dl className="mt-6 grid gap-3 sm:grid-cols-3">
        <Tile label="Minted in the last hour" value={hour(summary.lastHour)} note={current ? "Unsold stock is not counted" : "The indexer is catching up"} />
        <Tile label="Usual hourly rate" value={summary.hourlyAverage === null ? "Not enough data" : summary.hourlyAverage.toFixed(1)}
          note={summary.hourlyAverage === null ? "Needs at least 6 hours of history" : `Average of the previous ${count(summary.previousHours)} hours`} />
        <Tile label="Unique minters today" value={current && wholeDay ? count(summary.mintersToday) : "Indexing"} note="Since midnight Pacific" />
      </dl>
      <nav aria-label="Mints or capsule pulls" className="mb-3 mt-6 flex gap-5">
        <Link scroll={false} href="/mints" className="tab" aria-current={pullsTab ? undefined : "page"}>Open editions</Link>
        <Link scroll={false} href="/mints?tab=pulls" className="tab" aria-current={pullsTab ? "page" : undefined}>Capsule pulls</Link>
      </nav>

      {pullsTab ? (pulls.rows.length === 0 ? <Empty title="No capsule pulls yet">Pins pulled from capsules will appear here as they are opened.</Empty> : <>
        <p className="my-3 text-sm text-soft">Showing {count(pulls.rows.length)} of {count(pulls.total)}</p>
        <table className="data">
          <thead><tr><th scope="col">Pin</th><th scope="col">Serial</th><th scope="col">Variant</th><th scope="col">Collector</th><th scope="col">Pulled</th></tr></thead>
          <tbody>{pulls.rows.map((p) => (
            <tr key={p.itemId + p.at}><td className="wide"><PinName pin={p} /></td><td data-label="Serial"><Serial pin={p} /></td><td data-label="Variant">{p.variant ?? <span className="text-soft">None</span>}</td>
              <td data-label="Collector"><Address value={p.to} /></td><td data-label="Pulled" className="text-soft"><Ago iso={p.at} /></td></tr>))}</tbody>
        </table>
        {pulls.rows.length < pulls.total && shown < 500 && <Link scroll={false} href={`/mints?tab=pulls&page=${shown / 50 + 1}`} className="mt-4 flex h-11 items-center justify-center rounded-md border border-line font-semibold text-action hover:bg-panel">Load more</Link>}
      </>) : editions.length === 0 ? <Empty title="No open editions minted recently">Editions appear here when a collector mints one.</Empty> : <>
        <p className="my-3 max-w-prose text-sm text-soft">Editions minted {partialDay ? "since data starts" : "in the last 24 hours"}. Floor is the lowest listing we have indexed, so an older, cheaper one may exist.</p>
        <table className="data">
          <thead><tr><th scope="col">Pin</th><th scope="col">Variant</th><th scope="col" className="num">Total minted</th><th scope="col" className="num">Last hour</th><th scope="col" className="num">{partialDay ? "Minters so far" : "Minters, 24h"}</th><th scope="col" className="num">Floor</th><th scope="col" className="num">Last sale</th><th scope="col">Last mint</th></tr></thead>
          <tbody>{editions.map((e) => (
            <tr key={e.editionId}><td className="wide"><PinName pin={e} /></td><td data-label="Variant">{e.variant ?? <span className="text-soft">None</span>}</td>
              <td data-label="Total minted" className="num">{count(e.minted!)}</td><td data-label="Last hour" className="num font-semibold">{hour(e.lastHour)}</td><td data-label="Minters" className="num">{count(e.minters)}</td>
              <td data-label="Floor" className="num font-semibold text-price">{e.floor ? price(e.floor) : <span className="font-normal text-soft">None seen</span>}</td>
              <td data-label="Last sale" className="num text-price">{e.lastSale ? price(e.lastSale) : <span className="text-soft">None seen</span>}</td>
              <td data-label="Last mint" className="text-soft">{e.closed ? "Closed" : <Ago iso={e.lastMintAt} />}</td></tr>))}</tbody>
        </table>
      </>}
    </>
  );
}
