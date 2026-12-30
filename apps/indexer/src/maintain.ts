import type { Db } from "@pin-tracker/db";
import { STOCK_WALLETS, getSealedBlock, pool, readPins } from "@pin-tracker/flow";

export const RAW_DAYS = 7;
export const DERIVED_DAYS = 30;
export const WARN_MB = 300;
export const STOP_MB = 380;

/** Delete old rows. Listings that can still sell, and the items in them, are always kept. */
export async function prune(db: Db, now = new Date()): Promise<void> {
  const before = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const old = [before(DERIVED_DAYS)];
  await db.transaction(async (tx) => {
    await tx.query("delete from raw_events where block_time < $1", [before(RAW_DAYS)]);
    await tx.query("delete from transfers where block_time < $1", old);
    await tx.query("delete from sales where sold_at < $1", old);
    await tx.query("delete from burns where burned_at < $1", old);
    await tx.query("delete from trades where coalesce(ended_at, created_at) < $1 and status <> 'pending'", old);
    await tx.query("delete from trades where status = 'pending' and to_timestamp((terms->>'expires')::float8) < $1", old);
    await tx.query("delete from listings where coalesce(ended_at, expires_at) < $1", old);
    for (const [table, asset] of [["pins", "pin"], ["capsules", "capsule"]]) {
      await tx.query(`delete from ${table} x where seen_at < $1 and not exists
        (select 1 from listings l where l.asset = '${asset}' and l.item_id = x.id)`, old);
    }
  });
}

export async function databaseMb(db: Db): Promise<number> {
  const { rows } = await db.query("select pg_database_size(current_database())::float8 / 1048576 as mb");
  return Number(rows[0]!.mb);
}

/** Find the edition of pins minted before we started. Returns how many were identified. */
export async function resolvePins(db: Db, limit = 1000, concurrency = 8): Promise<number> {
  const { rows } = await db.query(`select id::text, owner from pins
    where edition_id is null and owner is not null and destroyed_at is null and resolve_attempts < 5
      and owner <> all($2::text[]) -- unsold stock is not shown anywhere
    order by seen_at desc limit $1`, [limit, Object.keys(STOCK_WALLETS)]);
  if (!rows.length) return 0;
  const height = (await getSealedBlock()).height - 2;
  const batches = Array.from({ length: Math.ceil(rows.length / 50) }, (_, i) => rows.slice(i * 50, (i + 1) * 50) as { id: string; owner: string }[]);
  const found = (await pool(batches, concurrency, (b) => readPins(b, height))).flat();
  await db.query(`update pins p set edition_id = r.edition, serial = r.serial, locked_until = r.locked
    from jsonb_to_recordset($1::jsonb) r(id numeric, edition int, serial numeric, locked timestamptz) where p.id = r.id`,
    [JSON.stringify(found.map((f) => ({ id: f.id, edition: f.editionId, serial: f.serial, locked: f.maturity && new Date(Number(f.maturity) * 1000).toISOString() })))]);
  const missing = new Set(rows.map((r) => r.id as string));
  for (const f of found) missing.delete(f.id);
  if (missing.size) await db.query("update pins set resolve_attempts = resolve_attempts + 1 where id = any($1::numeric[])", [[...missing]]);
  return found.length;
}
