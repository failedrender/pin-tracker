/**
 * Rebuild derived tables from raw_events. Stop the indexer first.
 * Raw events cover 7 days, so older derived rows would be lost: that needs --discard-older.
 */
import { pathToFileURL } from "node:url";
import { connect, redact, type Db } from "@pin-tracker/db";
import type { ChainEvent } from "@pin-tracker/flow";
import { applyEvents } from "./apply.ts";

export async function rebuild(db: Db, discardOlder = false): Promise<number> {
  return db.transaction(async (tx) => {
    const { rows: [span] } = await tx.query(`select (select min(block_time) from raw_events) as raw,
      least((select min(block_time) from transfers), (select min(listed_at) from listings), (select min(sold_at) from sales)) as derived`);
    if (span!.derived && (!span!.raw || new Date(span!.derived) < new Date(span!.raw)) && !discardOlder) {
      throw new Error("Derived rows are older than the oldest raw event and cannot be rebuilt. Use --discard-older to drop them.");
    }
    await tx.query("truncate pins, capsules, transfers, listings, sales, burns, trades, trade_items");
    const { rows } = await tx.query(`select encode(tx_id, 'hex') tx, event_index i, tx_index ti, block_height::text h, block_time t, name, payload
      from raw_events join event_types on id = type_id order by block_height, tx_index, event_index`);
    const events = rows.map((r): ChainEvent => ({ txId: r.tx, txIndex: r.ti, index: r.i, height: Number(r.h), time: new Date(r.t).toISOString(), type: r.name, data: r.payload }));
    await applyEvents(tx, events, false);
    return events.length;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const db = connect();
    try { console.log(`Rebuilt from ${await rebuild(db, process.argv.includes("--discard-older"))} events`); } finally { await db.close(); }
  } catch (err) { console.error(redact((err as Error).message)); process.exitCode = 1; }
}
