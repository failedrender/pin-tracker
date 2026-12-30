import type { Queryable, Row } from "./client.ts";

/** Pages may only state facts about the period we have indexed, so they need to know what it is. */
export interface Coverage { since: string | null; indexedAt: string | null; height: string | null; lagSeconds: number | null; live: boolean }

const iso = (v: unknown): string | null => (v ? new Date(v as string).toISOString() : null);

export async function getCoverage(db: Queryable): Promise<Coverage> {
  const { rows: [r] } = await db.query(`select height::text, block_time, extract(epoch from now() - block_time)::int as lag,
    (select min(block_time) from transfers) as since from cursors where name = 'live'`);
  if (!r) return { since: null, indexedAt: null, height: null, lagSeconds: null, live: false };
  const lag = Math.max(0, Number(r.lag));
  return { since: iso(r.since), indexedAt: iso(r.block_time), height: r.height, lagSeconds: lag, live: lag <= 120 };
}

export interface MarketFilters {
  asset: "pin" | "capsule";
  pin?: string; character?: string; studio?: string; type?: number; set?: number; series?: number; variant?: string;
  serialMin?: string; serialMax?: string; priceMin?: string; priceMax?: string;
  activeOnly?: boolean; lowestOnly?: boolean;
  sort?: "newest" | "price_asc" | "price_desc" | "serial_asc";
  limit: number;
}

export interface PinInfo {
  itemId: string; editionId: number | null; name: string | null; setName: string | null; studio: string | null; type: string | null; variant: string | null;
  renderId: string | null; isLimited: boolean | null; serial: string | null; minted: string | null; size: string | null; lockedUntil: string | null;
}
export interface Listing extends PinInfo { id: string; price: string; seller: string; listedAt: string; expiresAt: string; status: "active" | "sold" | "delisted" | "expired" | "replaced" | "moved" }
export interface Sale extends PinInfo { id: string; price: string; seller: string | null; buyer: string | null; soldAt: string }

const PIN_COLUMNS = `p.edition_id, sh.name, st.name as set_name, st.studio, et.name as type, e.variant, e.render_id, et.is_limited,
  p.serial::text as serial, e.number_minted::text as minted, e.max_mint_size::text as size, p.locked_until`;
const PIN_JOINS = (item: string, asset: string) => `
  left join pins p on ${asset} = 'pin' and p.id = ${item}
  left join editions e on e.id = p.edition_id
  left join shapes sh on sh.id = e.shape_id
  left join sets st on st.id = e.set_id
  left join edition_types et on et.id = e.edition_type_id`;
const pinInfo = (r: Row): PinInfo => ({
  itemId: r.item, editionId: r.edition_id, name: r.name, setName: r.set_name, studio: r.studio, type: r.type, variant: r.variant, renderId: r.render_id,
  isLimited: r.is_limited, serial: r.serial, minted: r.minted, size: r.size, lockedUntil: iso(r.locked_until),
});

/** Conditions shared by listings and sales. Values always go through parameters. */
function conditions(f: MarketFilters, price: string): { where: string[]; params: unknown[] } {
  const params: unknown[] = [f.asset], where: string[] = [];
  const add = (value: unknown, sql: (p: string) => string) => {
    if (value === undefined || value === "") return;
    params.push(value); where.push(sql(`$${params.length}`));
  };
  add(f.priceMin, (p) => `${price} >= ${p}::numeric`);
  add(f.priceMax, (p) => `${price} <= ${p}::numeric`);
  if (f.asset === "pin") {
    add(f.pin?.replace(/[\\%_]/g, "\\$&"), (p) => `sh.name ilike '%' || ${p} || '%'`);
    add(f.character, (p) => `jsonb_exists(sh.metadata->'Characters', ${p})`);
    add(f.studio, (p) => `st.studio = ${p}`);
    add(f.type, (p) => `e.edition_type_id = ${p}::int`);
    add(f.set, (p) => `e.set_id = ${p}::int`);
    add(f.series, (p) => `e.series_id = ${p}::int`);
    add(f.variant, (p) => `e.variant = ${p}`);
    add(f.serialMin, (p) => `p.serial >= ${p}::numeric`);
    add(f.serialMax, (p) => `p.serial <= ${p}::numeric`);
  }
  return { where, params };
}

const and = (where: string[]) => where.map((w) => ` and ${w}`).join("");

export async function getListings(db: Queryable, f: MarketFilters): Promise<{ rows: Listing[]; total: number }> {
  const { where, params } = conditions(f, "l.price");
  const active = f.activeOnly !== false;
  const order = {
    newest: "listed_at desc, id desc", price_asc: "amount asc, listed_at desc, id desc", price_desc: "amount desc, listed_at desc, id desc",
    serial_asc: "serial::numeric asc nulls last, amount asc, id desc",
  }[f.sort ?? "newest"];
  params.push(f.limit);
  const { rows } = await db.query(`
    with found as (
      select l.id, l.item_id::text as item, l.price as amount, l.seller, l.listed_at, l.expires_at, ${PIN_COLUMNS},
        ${active ? "'active'" : `case when l.end_kind is not null then l.end_kind
          when l.expires_at <= now() then 'expired'
          when exists (select 1 from active_listings a where a.id = l.id) then 'active'
          when coalesce(p.owner, (select owner from capsules c where l.asset = 'capsule' and c.id = l.item_id)) = l.seller then 'replaced'
          else 'moved' end`} as status
        ${f.lowestOnly && f.asset === "pin" ? ", row_number() over (partition by p.edition_id order by l.price, l.listed_at, l.id) as place" : ""}
      from ${active ? "active_listings" : "listings"} l ${PIN_JOINS("l.item_id", "l.asset")}
      where l.asset = $1${and(where)})
    select *, id::text as id_text, amount::text as price, count(*) over ()::int as total from found
    ${f.lowestOnly && f.asset === "pin" ? "where place = 1 and edition_id is not null" : ""}
    order by ${order} limit $${params.length}`, params);
  return {
    total: rows[0]?.total ?? 0,
    rows: rows.map((r) => ({ ...pinInfo(r), id: r.id_text, price: r.price, seller: r.seller, listedAt: iso(r.listed_at)!, expiresAt: iso(r.expires_at)!, status: r.status })),
  };
}

export async function getSales(db: Queryable, f: MarketFilters): Promise<{ rows: Sale[]; total: number }> {
  const { where, params } = conditions(f, "s.price");
  const order = {
    newest: "s.sold_at desc, s.listing_id desc", price_asc: "s.price asc, s.sold_at desc", price_desc: "s.price desc, s.sold_at desc",
    serial_asc: "p.serial asc nulls last, s.sold_at desc",
  }[f.sort ?? "newest"];
  params.push(f.limit);
  const { rows } = await db.query(`
    select s.listing_id::text as id, s.item_id::text as item, s.price::text as amount, s.seller, s.buyer, s.sold_at, ${PIN_COLUMNS}, count(*) over ()::int as total
    from sales s ${PIN_JOINS("s.item_id", "s.asset")}
    where s.asset = $1 and s.sold_at > now() - interval '30 days'${and(where)}
    order by ${order} limit $${params.length}`, params);
  return {
    total: rows[0]?.total ?? 0,
    rows: rows.map((r) => ({ ...pinInfo(r), id: r.id, price: r.amount, seller: r.seller, buyer: r.buyer, soldAt: iso(r.sold_at)! })),
  };
}

export interface FilterOptions {
  studios: string[]; variants: string[]; characters: string[];
  types: { id: number; name: string }[]; sets: { id: number; name: string }[]; series: { id: number; name: string }[];
}
export async function getFilterOptions(db: Queryable): Promise<FilterOptions> {
  const { rows: [r] } = await db.query(`select
    (select coalesce(jsonb_agg(distinct studio) filter (where studio is not null), '[]') from sets) studios,
    (select coalesce(jsonb_agg(distinct variant) filter (where variant is not null), '[]') from editions) variants,
    (select coalesce(jsonb_agg(distinct c), '[]') from shapes, jsonb_array_elements_text(case jsonb_typeof(metadata->'Characters') when 'array' then metadata->'Characters' else '[]' end) c) characters,
    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from edition_types t where exists (select 1 from editions where edition_type_id = t.id)) types,
    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name), '[]') from sets) sets,
    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name desc), '[]') from series) series`);
  return r as FilterOptions;
}

export interface MintSummary { lastHour: number; previousHours: number; hourlyAverage: number | null; mintersToday: number; todayStart: string }
/** Collector mints only. Pins minted into a stock wallet do not count. */
export async function getMintSummary(db: Queryable): Promise<MintSummary> {
  const { rows: [r] } = await db.query(`
    with day as (select date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' as start),
    m as (select minted_at, minted_to from pins where minted_at is not null and not mint_stock),
    -- greatest() ignores nulls, so an empty table must be ruled out first
    span as (select case when min(block_time) is not null then
      extract(epoch from now() - interval '1 hour' - greatest(min(block_time), now() - interval '7 days')) / 3600 end as hours from transfers)
    select (select start from day) as start, coalesce((select hours from span), 0)::float8 as hours,
      (select count(*)::int from m where minted_at > now() - interval '1 hour') as last_hour,
      (select count(*)::int from m where minted_at <= now() - interval '1 hour' and minted_at > now() - interval '7 days') as before,
      (select count(distinct minted_to)::int from m where minted_at >= (select start from day)) as minters`);
  const hours = Number(r!.hours);
  return {
    lastHour: r!.last_hour, previousHours: Math.max(0, Math.floor(hours)), hourlyAverage: hours >= 6 ? r!.before / hours : null,
    mintersToday: r!.minters, todayStart: iso(r!.start)!,
  };
}

export interface MintingEdition extends Omit<PinInfo, "itemId" | "serial" | "lockedUntil"> {
  lastHour: number; seen: number; minters: number; lastMintAt: string; floor: string | null; lastSale: string | null; closed: boolean;
}
/** Editions without serial numbers that collectors minted in the last 24 hours. */
export async function getMintingEditions(db: Queryable, limit = 100): Promise<MintingEdition[]> {
  const { rows } = await db.query(`
    with m as (
      select edition_id, count(*)::int as seen, count(*) filter (where minted_at > now() - interval '1 hour')::int as last_hour,
        count(distinct minted_to)::int as minters, max(minted_at) as last_mint
      from pins where minted_at > now() - interval '24 hours' and not mint_stock group by edition_id)
    select m.*, sh.name, st.name as set_name, st.studio, et.name as type, e.variant, e.render_id, et.is_limited, e.number_minted::text as minted,
      e.max_mint_size::text as size, e.closed_on is not null as closed,
      (select min(l.price)::text from active_listings l join pins p on p.id = l.item_id where l.asset = 'pin' and p.edition_id = m.edition_id) as floor,
      (select s.price::text from sales s join pins p on p.id = s.item_id where s.asset = 'pin' and p.edition_id = m.edition_id order by s.sold_at desc limit 1) as last_sale
    from m join editions e on e.id = m.edition_id join shapes sh on sh.id = e.shape_id join sets st on st.id = e.set_id join edition_types et on et.id = e.edition_type_id
    where not et.is_limited order by m.last_hour desc, m.last_mint desc limit $1`, [limit]);
  return rows.map((r) => ({
    editionId: r.edition_id, name: r.name, setName: r.set_name, studio: r.studio, type: r.type, variant: r.variant, renderId: r.render_id, isLimited: r.is_limited,
    minted: r.minted, size: r.size, lastHour: r.last_hour, seen: r.seen, minters: r.minters, lastMintAt: iso(r.last_mint)!, floor: r.floor, lastSale: r.last_sale, closed: r.closed,
  }));
}

export interface CapsulePull extends PinInfo { to: string; at: string }
export async function getCapsulePulls(db: Queryable, limit: number): Promise<{ rows: CapsulePull[]; total: number }> {
  const { rows } = await db.query(`select t.item_id::text as item, t.to_address, t.block_time, ${PIN_COLUMNS}, count(*) over ()::int as total
    from transfers t ${PIN_JOINS("t.item_id", "t.asset")} where t.kind = 'capsule_pull'
    order by t.block_time desc, t.tx_id, t.event_index limit $1`, [limit]);
  return { total: rows[0]?.total ?? 0, rows: rows.map((r) => ({ ...pinInfo(r), to: r.to_address, at: iso(r.block_time)! })) };
}
