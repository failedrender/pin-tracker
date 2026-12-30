import type { MarketFilters } from "@pin-tracker/db";

export type Params = Record<string, string | string[] | undefined>;
export const PAGE_SIZES = [30, 50, 100];
const MAX_ROWS = 500;
const one = (p: Params, key: string): string | undefined => {
  const v = p[key]; const s = (Array.isArray(v) ? v[0] : v)?.trim();
  return s ? s.slice(0, 100) : undefined;
};
const id = (s?: string): number | undefined => (s && /^\d{1,6}$/.test(s) ? Number(s) : undefined);
const wholeNumber = (s?: string) => (s && /^\d{1,18}$/.test(s) ? s : undefined);
const money = (s?: string) => (s && /^\d{1,9}(\.\d{1,8})?$/.test(s) ? s : undefined);

export interface MarketView { tab: "listings" | "sales"; per: number; page: number; filters: MarketFilters }

/** Read the page's state from its URL. Anything malformed is ignored rather than passed on. */
export function parseMarket(p: Params): MarketView {
  const per = PAGE_SIZES.includes(Number(one(p, "per"))) ? Number(one(p, "per")) : 30;
  const page = Math.min(Math.max(1, id(one(p, "page")) ?? 1), Math.ceil(MAX_ROWS / per));
  const sort = one(p, "sort");
  return {
    tab: one(p, "tab") === "sales" ? "sales" : "listings", per, page,
    filters: {
      asset: one(p, "asset") === "capsule" ? "capsule" : "pin",
      pin: one(p, "pin"), character: one(p, "character"), studio: one(p, "studio"), variant: one(p, "variant"),
      type: id(one(p, "type")), set: id(one(p, "set")), series: id(one(p, "series")),
      serialMin: wholeNumber(one(p, "serialMin")), serialMax: wholeNumber(one(p, "serialMax")),
      priceMin: money(one(p, "priceMin")), priceMax: money(one(p, "priceMax")),
      activeOnly: one(p, "active") !== "0", lowestOnly: one(p, "lowest") === "1",
      sort: sort === "price_asc" || sort === "price_desc" || sort === "serial_asc" ? sort : "newest",
      limit: Math.min(per * page, MAX_ROWS),
    },
  };
}

/** The current URL with some values changed. Undefined removes a value. */
export function href(path: string, p: Params, changes: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const key of Object.keys({ ...p, ...changes })) {
    const v = key in changes ? changes[key] : one(p, key);
    if (v) q.set(key, v);
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}
