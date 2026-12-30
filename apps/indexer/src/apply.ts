import type { Db, Queryable } from "@pin-tracker/db";
import { classify, typeId, type ChainEvent, type EventRange } from "@pin-tracker/flow";

export const CURSOR = "live";
const E = {
  minted: typeId("Pinnacle", "PinNFTMinted"), adminBurn: typeId("Pinnacle", "OpenEditionNFTBurned"),
  proposed: typeId("PinnacleTrade", "ProposalCreated"), cancelled: typeId("PinnacleTrade", "ProposalCancelled"),
  expired: typeId("PinnacleTrade", "ProposalExpired"), removed: typeId("PinnacleTrade", "ProposalRemoved"),
};

const epoch = (s: string): string => {
  // An expiry can be far beyond what a date can hold; the year 9999 is "never" for our purposes.
  const ms = Number(s) * 1000;
  return new Date(Math.min(ms, 253402300799000)).toISOString();
};

type Values = Record<string, unknown>;

/** Save one block range and move the cursor, in a single transaction. Nothing is half-applied. */
export async function applyRange(db: Db, range: EventRange): Promise<void> {
  await db.transaction(async (tx) => {
    const { rows } = await tx.query("select height::text from cursors where name = $1 for update", [CURSOR]);
    const at = Number(rows[0]?.height);
    if (at !== range.from - 1) throw new Error(`Cursor is at ${at}, expected ${range.from - 1}. Is another indexer running?`);
    const fresh = await saveRaw(tx, range.events);
    await applyEvents(tx, fresh, true);
    await tx.query("update cursors set height = $2, block_time = $3, updated_at = now() where name = $1", [CURSOR, range.to, range.endTime]);
  });
}

/** Store events and return those from transactions not seen before, so replays change nothing. */
async function saveRaw(tx: Queryable, events: ChainEvent[]): Promise<ChainEvent[]> {
  if (!events.length) return [];
  const types = [...new Set(events.map((e) => e.type))];
  await tx.query(`insert into event_types (name) select n from unnest($1::text[]) n
    where not exists (select 1 from event_types t where t.name = n) on conflict do nothing`, [types]);
  const { rows } = await tx.query(`
    insert into raw_events (tx_id, event_index, block_height, block_time, tx_index, type_id, payload)
    select decode(r.tx, 'hex'), r.i, r.h, r.t, r.ti, t.id, r.p
      from jsonb_to_recordset($1::jsonb) r(tx text, i int, h bigint, t timestamptz, ti int, ty text, p jsonb)
      join event_types t on t.name = r.ty
    on conflict do nothing returning encode(tx_id, 'hex') as tx`,
    [JSON.stringify(events.map((e) => ({ tx: e.txId, i: e.index, h: e.height, t: e.time, ti: e.txIndex, ty: e.type, p: e.data })))]);
  const inserted = new Set(rows.map((r) => r.tx as string));
  return events.filter((e) => inserted.has(e.txId));
}

/** Turn events, in chain order, into derived rows. `countMints` is off when rebuilding, because the catalog is already exact. */
export async function applyEvents(tx: Queryable, events: ChainEvent[], countMints: boolean): Promise<void> {
  const pins = new Map<string, Values>(), capsules = new Map<string, Values>(), burns = new Map<string, Values>();
  const listings = new Map<string, Values>(), ends = new Map<string, Values>(), sales = new Map<string, Values>();
  const trades = new Map<string, Values>(), transfers: Values[] = [], items: Values[] = [], deltas: Values[] = [];
  const patch = (map: Map<string, Values>, id: string, values: Values) => { map.set(id, { ...map.get(id), id, ...values }); };

  const byTx = new Map<string, ChainEvent[]>();
  for (const e of events) byTx.set(e.txId, [...(byTx.get(e.txId) ?? []), e]);

  for (const [txId, group] of byTx) {
    const { height, time, txIndex } = group[0]!;
    const base = { tx: txId, h: height, t: time };
    const { steps, movements } = classify(group);

    for (const m of movements) {
      transfers.push({ ...base, i: m.index, asset: m.asset, item: m.id, from: m.from, to: m.to, kind: m.kind });
      patch(m.asset === "pin" ? pins : capsules, m.id, { owner: m.to, owner_set: true, seen: time });
    }

    for (const { index, action: a } of steps) {
      switch (a.kind) {
        case "listing": {
          listings.set(a.listingId, {
            ...base, id: a.listingId, asset: a.asset, item: a.id, seller: a.seller, price: a.price, pay: a.paymentType, ti: txIndex, i: index, exp: epoch(a.expiry),
          });
          // The storefront checks that the seller holds the item, which tells us the owner of one we have never seen move.
          const map = a.asset === "pin" ? pins : capsules;
          patch(map, a.id, { seen: time, ...(map.get(a.id)?.owner_set ? {} : { owner: a.seller }) });
          break;
        }
        case "delisting": ends.set(a.listingId, { id: a.listingId, t: time, kind: "delisted" }); break;
        case "sale":
          ends.set(a.listingId, { id: a.listingId, t: time, kind: "sold" });
          sales.set(a.listingId, { ...base, id: a.listingId, asset: a.asset, item: a.id, price: a.price, pay: a.paymentType, seller: a.seller, buyer: a.buyer });
          break;
        case "mint":
          patch(pins, a.id, { edition: a.editionId, serial: a.serial, minted: time, minted_to: a.to, stock: a.stock, seen: time });
          break;
        case "burn":
          patch(pins, a.id, { edition: a.editionId, serial: a.serial, owner: null, owner_set: true, destroyed: time, seen: time });
          burns.set(a.id, { ...base, id: a.id, edition: a.editionId, serial: a.serial, wallet: a.from, reason: a.reason, admin: a.admin });
          break;
        case "capsule_mint": patch(capsules, a.id, { dist: a.distId, minted: time, seen: time }); break;
        case "capsule_open": patch(capsules, a.id, { opened: time, seen: time }); break;
        case "capsule_burn": patch(capsules, a.id, { owner: null, owner_set: true, destroyed: time, seen: time }); break;
        case "trade":
          patch(trades, a.proposalId, { status: "executed", proposer: a.proposer, counterparty: a.acceptor, ended: time, tx: txId });
          for (const pin of a.offered) items.push({ id: a.proposalId, pin, side: "offered" });
          for (const pin of a.accepted) items.push({ id: a.proposalId, pin, side: "accepted" });
          break;
      }
    }

    for (const e of group) {
      const d = e.data;
      if (e.type === E.minted) deltas.push({ id: d.editionID, h: e.height, n: 1 });
      else if (e.type === E.adminBurn) deltas.push({ id: d.editionID, h: e.height, n: -1 });
      else if (e.type === E.proposed) {
        patch(trades, d.proposalID as string, {
          status: "pending", proposer: d.proposerAddress, counterparty: d.counterpartyAddress, created: time, tx: txId,
          terms: { offered: d.offeredNFTIDs, offerAll: d.offerAll, requested: d.requestedNFTIDs, requestedEditions: d.requestedEditionIDs, requestAll: d.requestAll, expires: d.expirationTime },
        });
      } else if (e.type === E.cancelled || e.type === E.expired || e.type === E.removed) {
        // An executed proposal may be cleaned up afterwards. That does not undo the trade.
        if (trades.get(d.proposalID as string)?.status === "executed") continue;
        patch(trades, d.proposalID as string, {
          status: e.type === E.cancelled ? "cancelled" : e.type === E.expired ? "expired" : "removed", proposer: d.proposerAddress, ended: time, tx: txId,
        });
      }
    }
  }

  const run = async (rows: Iterable<Values>, sql: string) => {
    const list = [...rows];
    if (list.length) await tx.query(sql, [JSON.stringify(list)]);
  };

  await run(transfers, `insert into transfers (tx_id, event_index, block_height, block_time, asset, item_id, from_address, to_address, kind)
    select decode(tx, 'hex'), i, h, t, asset, item, "from", "to", kind
    from jsonb_to_recordset($1::jsonb) r(tx text, i int, h bigint, t timestamptz, asset text, item numeric, "from" text, "to" text, kind text)
    on conflict do nothing`);
  await run(pins.values(), `insert into pins as p (id, edition_id, serial, owner, minted_at, minted_to, mint_stock, destroyed_at, seen_at)
    select id, edition, serial, owner, minted, minted_to, stock, destroyed, seen
    from jsonb_to_recordset($1::jsonb) r(id numeric, edition int, serial numeric, owner text, minted timestamptz, minted_to text, stock boolean, destroyed timestamptz, seen timestamptz)
    on conflict (id) do update set edition_id = coalesce(excluded.edition_id, p.edition_id), serial = coalesce(excluded.serial, p.serial),
      owner = coalesce(p.owner, excluded.owner), minted_at = coalesce(excluded.minted_at, p.minted_at), minted_to = coalesce(excluded.minted_to, p.minted_to),
      mint_stock = coalesce(excluded.mint_stock, p.mint_stock), destroyed_at = coalesce(excluded.destroyed_at, p.destroyed_at), seen_at = greatest(p.seen_at, excluded.seen_at)`);
  await run([...pins.values()].filter((p) => p.owner_set), `update pins p set owner = r.owner, resolve_attempts = 0
    from jsonb_to_recordset($1::jsonb) r(id numeric, owner text) where p.id = r.id`);
  await run(capsules.values(), `insert into capsules as c (id, dist_id, owner, minted_at, opened_at, destroyed_at, seen_at)
    select id, dist, owner, minted, opened, destroyed, seen
    from jsonb_to_recordset($1::jsonb) r(id numeric, dist numeric, owner text, minted timestamptz, opened timestamptz, destroyed timestamptz, seen timestamptz)
    on conflict (id) do update set dist_id = coalesce(excluded.dist_id, c.dist_id), owner = coalesce(c.owner, excluded.owner),
      minted_at = coalesce(excluded.minted_at, c.minted_at), opened_at = coalesce(excluded.opened_at, c.opened_at), destroyed_at = coalesce(excluded.destroyed_at, c.destroyed_at), seen_at = greatest(c.seen_at, excluded.seen_at)`);
  await run([...capsules.values()].filter((c) => c.owner_set), `update capsules c set owner = r.owner
    from jsonb_to_recordset($1::jsonb) r(id numeric, owner text) where c.id = r.id`);
  await run(listings.values(), `insert into listings (id, asset, item_id, seller, price, payment_type, listed_at, block_height, tx_index, event_index, expires_at, tx_id)
    select id, asset, item, seller, price, pay, t, h, ti, i, exp, decode(tx, 'hex')
    from jsonb_to_recordset($1::jsonb) r(id numeric, asset text, item numeric, seller text, price numeric, pay text, t timestamptz, h bigint, ti int, i int, exp timestamptz, tx text)
    on conflict do nothing`);
  await run(ends.values(), `update listings l set ended_at = r.t, end_kind = r.kind
    from jsonb_to_recordset($1::jsonb) r(id numeric, t timestamptz, kind text) where l.id = r.id and l.ended_at is null`);
  await run(sales.values(), `insert into sales (listing_id, asset, item_id, price, payment_type, seller, buyer, sold_at, block_height, tx_id)
    select id, asset, item, price, pay, seller, buyer, t, h, decode(tx, 'hex')
    from jsonb_to_recordset($1::jsonb) r(id numeric, asset text, item numeric, price numeric, pay text, seller text, buyer text, t timestamptz, h bigint, tx text)
    on conflict do nothing`);
  await run(burns.values(), `insert into burns (pin_id, edition_id, serial, wallet, reason, is_admin, burned_at, tx_id)
    select id, edition, serial, wallet, reason, admin, t, decode(tx, 'hex')
    from jsonb_to_recordset($1::jsonb) r(id numeric, edition int, serial numeric, wallet text, reason text, admin boolean, t timestamptz, tx text)
    on conflict do nothing`);
  await run(trades.values(), `insert into trades as t (proposal_id, status, proposer, counterparty, terms, created_at, ended_at, tx_id)
    select id, status, proposer, counterparty, terms, created, ended, decode(tx, 'hex')
    from jsonb_to_recordset($1::jsonb) r(id numeric, status text, proposer text, counterparty text, terms jsonb, created timestamptz, ended timestamptz, tx text)
    on conflict (proposal_id) do update set status = excluded.status, counterparty = coalesce(excluded.counterparty, t.counterparty),
      terms = coalesce(excluded.terms, t.terms), created_at = coalesce(excluded.created_at, t.created_at), ended_at = excluded.ended_at, tx_id = excluded.tx_id
      where t.status <> 'executed'`);
  await run(items, `insert into trade_items (proposal_id, pin_id, side)
    select id, pin, side from jsonb_to_recordset($1::jsonb) r(id numeric, pin numeric, side text) on conflict do nothing`);
  if (countMints) {
    await run(deltas, `update editions e set number_minted = e.number_minted + d.n from (
        select r.id, sum(r.n)::bigint n from jsonb_to_recordset($1::jsonb) r(id int, h bigint, n int)
        join editions x on x.id = r.id where r.h > x.minted_as_of group by r.id) d where e.id = d.id`);
  }
}
