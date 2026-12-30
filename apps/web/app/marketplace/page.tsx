import type { Metadata } from "next";
import Link from "next/link";
import { getCoverage, getFilterOptions, getListings, getSales, type Listing, type Sale } from "@pin-tracker/db";
import { FilterForm } from "@/components/filter-form";
import { Address, Ago, Empty, PinName, Serial } from "@/components/pin";
import { PinArt } from "@/components/pin-art";
import { LinkSelect } from "@/components/sort-select";
import { db } from "@/lib/db";
import { PAGE_SIZES, href, parseMarket, type Params } from "@/lib/filters";
import { count, dateTime, price } from "@/lib/format";

export const metadata: Metadata = { title: "Marketplace" };
export const dynamic = "force-dynamic";

const PATH = "/marketplace";
const STATUS: Record<Exclude<Listing["status"], "active">, string> = { sold: "Sold", delisted: "Delisted", expired: "Expired", replaced: "Relisted", moved: "Moved away" };

export default async function Marketplace({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const { tab, per, page, filters } = parseMarket(params);
  const capsule = filters.asset === "capsule";
  const [coverage, options, big, result] = await Promise.all([
    getCoverage(db()), getFilterOptions(db()), getSales(db(), { asset: "pin", sort: "price_desc", limit: 12 }),
    tab === "sales" ? getSales(db(), filters) : getListings(db(), filters),
  ]);
  const link = (changes: Record<string, string | undefined>) => href(PATH, params, { page: undefined, ...changes });
  const keep = Object.fromEntries(Object.entries({ asset: capsule ? "capsule" : "", tab: tab === "sales" ? "sales" : "", sort: filters.sort === "newest" ? "" : filters.sort!, per: per === 30 ? "" : String(per) }).filter(([, v]) => v));
  const clearHref = href(PATH, {}, keep);
  const since = coverage.since && dateTime(coverage.since);
  const partial = coverage.since && Date.now() - Date.parse(coverage.since) < 30 * 86_400_000;
  const sorts = [["newest", "Newest"], ["price_asc", "Price, low to high"], ["price_desc", "Price, high to low"], ...(capsule ? [] : [["serial_asc", "Serial, low to high"]])] as [string, string][];
  const form = <FilterForm key={JSON.stringify([filters.asset, tab, clearHref])} options={options} filters={filters} keep={keep} clearHref={clearHref} />;

  return (
    <>
      <h1 className="text-3xl">Marketplace</h1>
      <p className="mt-1.5 max-w-prose text-soft">
        {since ? <>Data starts {since}. {partial && "Pins listed before then are still indexing, so they are missing until they are relisted or sold."}</> : "Indexing. Nothing has been collected yet."}
      </p>

      {big.rows.length > 0 && (
        <section aria-labelledby="big" className="mt-6">
          <h2 id="big" className="text-lg">{partial ? "Biggest sales so far" : "Biggest sales, last 30 days"}</h2>
          <ul className="mt-3 flex gap-3 overflow-x-auto pb-3" tabIndex={0} aria-label="Biggest sales">
            {big.rows.map((s) => (
              <li key={s.id} className="flex w-44 shrink-0 flex-col rounded-lg border border-line bg-panel p-3 text-sm">
                <div className="self-center"><PinArt renderId={s.renderId} name={s.name} size={160} /></div>
                <p className="mt-2 text-lg font-semibold text-price">{price(s.price)}</p>
                <p className="font-semibold">{s.name ?? "Pin details indexing"}</p>
                <p className="text-soft">{s.setName}</p>
                <p className="mt-auto pt-2"><Serial pin={s} /></p>
                <p className="text-soft"><Ago iso={s.soldAt} /></p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-6 grid gap-x-8 gap-y-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside aria-label="Filters" className="self-start">
          <details className="group rounded-lg border border-line bg-panel lg:hidden"><summary className="flex h-12 cursor-pointer items-center px-4 font-semibold">Filters</summary><div className="px-4 pb-4">{form}</div></details>
          <div className="hidden lg:block"><h2 className="mb-3 text-lg">Filters</h2>{form}</div>
        </aside>

        <section aria-label="Results" className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <nav aria-label="What is sold" className="inline-flex rounded-lg border border-line p-1 text-sm">
              {([["pin", "Pins"], ["capsule", "Sealed packs"]] as const).map(([asset, label]) => (
                <Link key={asset} scroll={false} href={href(PATH, {}, { asset: asset === "pin" ? undefined : asset, tab: keep.tab })} aria-current={filters.asset === asset ? "page" : undefined}
                  className="inline-flex h-8 items-center rounded-md px-3 text-soft hover:text-ink aria-[current=page]:bg-action aria-[current=page]:font-semibold aria-[current=page]:text-on-action">{label}</Link>
              ))}
            </nav>
            <nav aria-label="Listings or sales" className="flex gap-5">
              <Link scroll={false} href={link({ tab: undefined })} className="tab" aria-current={tab === "listings" ? "page" : undefined}>Listings</Link>
              <Link scroll={false} href={link({ tab: "sales" })} className="tab" aria-current={tab === "sales" ? "page" : undefined}>Sales</Link>
            </nav>
            <div className="flex flex-wrap gap-4 md:ml-auto">
              <LinkSelect label="Sort" value={filters.sort!} options={sorts.map(([value, label]) => ({ value, label, href: link({ sort: value === "newest" ? undefined : value }) }))} />
              <LinkSelect label="Rows" value={String(per)} options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n), href: link({ per: n === 30 ? undefined : String(n) }) }))} />
            </div>
          </div>
          <p className="my-3 text-sm text-soft" role="status">{result.total === 0 ? "No results" : `Showing ${count(result.rows.length)} of ${count(result.total)}`}</p>

          {result.rows.length === 0 ? (
            <Empty title={`No ${tab} match`}>{capsule ? "No sealed packs have been seen here since data collection started." : "Try removing a filter. Older activity is still indexing."}</Empty>
          ) : tab === "sales" ? <Sales rows={result.rows as Sale[]} capsule={capsule} /> : <Listings rows={result.rows as Listing[]} capsule={capsule} />}

          {result.rows.length < result.total && filters.limit < 500 && (
            <Link scroll={false} href={link({ page: String(page + 1) })} className="mt-4 flex h-11 items-center justify-center rounded-md border border-line font-semibold text-action hover:bg-panel">Load more</Link>
          )}
          {filters.limit >= 500 && result.total > 500 && <p className="mt-4 text-center text-sm text-soft">Only the first 500 results are shown. Add a filter to narrow them down.</p>}
        </section>
      </div>
    </>
  );
}

function Listings({ rows, capsule }: { rows: Listing[]; capsule: boolean }) {
  return (
    <table className="data">
      <thead><tr><th scope="col">{capsule ? "Pack" : "Pin"}</th>{!capsule && <><th scope="col">Serial</th><th scope="col">Variant</th></>}<th scope="col" className="num">Price</th><th scope="col">Seller</th><th scope="col">Listed</th>{!capsule && <th scope="col"><span className="sr-only">Buy</span></th>}</tr></thead>
      <tbody>{rows.map((l) => (
        <tr key={l.id}>
          <td className="wide"><PinName pin={l} capsule={capsule} /></td>
          {!capsule && <><td data-label="Serial"><Serial pin={l} /></td><td data-label="Variant">{l.variant ?? <span className="text-soft">None</span>}</td></>}
          <td data-label="Price" className="num text-base font-semibold text-price">{price(l.price)}</td>
          <td data-label="Seller"><Address value={l.seller} /></td>
          <td data-label="Listed" className="text-soft"><Ago iso={l.listedAt} /></td>
          {!capsule && <td className="wide num">{l.status === "active"
            ? <a href={`https://disneypinnacle.com/pin/${l.itemId}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 w-full items-center justify-center rounded-md bg-action px-4 font-semibold text-on-action hover:brightness-110 md:h-9 md:w-auto">Buy<span className="sr-only"> {l.name ?? "pin"} on Disney Pinnacle, opens in a new tab</span></a>
            : <span className="text-soft">{STATUS[l.status]}</span>}</td>}
        </tr>))}</tbody>
    </table>
  );
}

function Sales({ rows, capsule }: { rows: Sale[]; capsule: boolean }) {
  return (
    <table className="data">
      <thead><tr><th scope="col">{capsule ? "Pack" : "Pin"}</th>{!capsule && <><th scope="col">Serial</th><th scope="col">Variant</th></>}<th scope="col" className="num">Price</th><th scope="col">Seller</th><th scope="col">Buyer</th><th scope="col">Sold</th></tr></thead>
      <tbody>{rows.map((s) => (
        <tr key={s.id}>
          <td className="wide"><PinName pin={s} capsule={capsule} /></td>
          {!capsule && <><td data-label="Serial"><Serial pin={s} /></td><td data-label="Variant">{s.variant ?? <span className="text-soft">None</span>}</td></>}
          <td data-label="Price" className="num text-base font-semibold text-price">{price(s.price)}</td>
          <td data-label="Seller"><Address value={s.seller} /></td>
          <td data-label="Buyer"><Address value={s.buyer} /></td>
          <td data-label="Sold" className="text-soft"><Ago iso={s.soldAt} /></td>
        </tr>))}</tbody>
    </table>
  );
}
