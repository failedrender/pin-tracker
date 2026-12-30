import assert from "node:assert/strict";
import { test } from "node:test";
import type { Db } from "@pin-tracker/db";
import { assertComplete, type ChainEvent } from "@pin-tracker/flow";
import { migratedDb } from "../../../packages/db/test/local.ts";
import { applyRange } from "../src/apply.ts";
import { saveCatalog, splitSetName } from "../src/catalog.ts";
import { prune } from "../src/maintain.ts";
import { rebuild } from "../src/rebuild.ts";
import { ALICE, BOB, adminBurn, catalog, complete, crashy, destroy, dump, into, list, mint, out, tx } from "./helpers.ts";

const NOW = "2026-12-29T12:00:00.000Z";
const daysAgo = (n: number) => new Date(Date.parse(NOW) - n * 86_400_000).toISOString();
async function ready(cursor = 0, catalogHeight = 0): Promise<Db> {
  const db = await migratedDb();
  await saveCatalog(db, catalog(catalogHeight));
  await db.query("insert into cursors (name, height, block_time) values ('live', $1, $2)", [cursor, NOW]);
  return db;
}
const apply = (db: Db, from: number, to: number, events: ChainEvent[]) => applyRange(db, { from, to, endTime: NOW, events });
const one = async (db: Db, sql: string) => (await db.query(sql)).rows[0]?.v;
const active = async (db: Db) => (await db.query("select id::text from active_listings order by id")).rows.map((r) => r.id);

test("a response with a missing block is refused, not treated as empty", () => {
  const blocks = [1, 2, 4].map((h) => ({ block_height: String(h) }));
  assert.throws(() => assertComplete("X", 1, 4, blocks), /block 3 missing/);
  assert.throws(() => assertComplete("X", 1, 5, blocks), /missing/);
  assertComplete("X", 1, 2, blocks);
});

test("a wrong or competing cursor is refused", async () => {
  const db = await ready();
  await apply(db, 1, 10, []);
  await assert.rejects(apply(db, 1, 10, []), /another indexer/);
  await assert.rejects(apply(db, 12, 20, []), /expected 11/);
  await db.close();
});

test("mint counts: only events after the snapshot count, and admin burns lower the total once", async () => {
  const db = await ready(0, 5);
  await apply(db, 1, 10, [
    ...tx(5, NOW, mint("1"), into("1", ALICE)), // already in the snapshot
    ...tx(6, NOW, mint("2"), into("2", ALICE)), ...tx(7, NOW, mint("3"), into("3", ALICE)),
    ...tx(8, NOW, out("2", ALICE), destroy("2")), // a collector's burn does not lower it
    ...tx(9, NOW, out("3", ALICE), adminBurn("3"), destroy("3")),
  ]);
  assert.equal(Number(await one(db, "select number_minted v from editions")), 101);
  assert.equal(Number(await one(db, "select count(*) v from burns where is_admin")), 1);
  assert.equal(Number(await one(db, "select count(*) v from burns")), 2);
  await db.close();
});

test("active listings follow rule 6", async () => {
  const db = await ready();
  await apply(db, 1, 10, [
    ...tx(1, NOW, list("11", "1", ALICE, "5.00000000")), ...tx(2, NOW, list("12", "1", ALICE, "4.00000000")), // relisted
    ...tx(3, NOW, list("21", "2", ALICE, "5.00000000", "1")), // expired
    ...tx(4, NOW, list("31", "3", ALICE, "5.00000000")), ...tx(5, NOW, out("3", ALICE), into("3", BOB)), // sent away
    ...tx(6, NOW, list("41", "4", ALICE, "5.00000000")), ...tx(7, NOW, complete("41", "4", false)), // delisted
    ...tx(8, NOW, list("51", "5", ALICE, "5.00000000")), ...tx(9, NOW, out("5", ALICE), complete("51", "5", true), into("5", BOB)), // sold
  ]);
  assert.deepEqual(await active(db), ["12"]);
  const { rows: [sale] } = await db.query("select seller, buyer, price::text from sales");
  assert.deepEqual({ ...sale }, { seller: ALICE, buyer: BOB, price: "5.00000000" });
  assert.equal(await one(db, "select owner v from pins where id = 5"), BOB);
  await db.close();
});

test("the largest UInt64 is stored exactly", async () => {
  const db = await ready();
  await apply(db, 1, 1, tx(1, NOW, mint("18446744073709551615"), into("18446744073709551615", ALICE)));
  assert.equal(await one(db, "select id::text v from pins"), "18446744073709551615");
  await db.close();
});

test("random crashes leave no gaps, duplicates or double counts", async () => {
  const ranges = Array.from({ length: 40 }, (_, r) => ({
    from: r * 10 + 1, to: (r + 1) * 10, endTime: NOW,
    events: [
      ...tx(r * 10 + 1, NOW, mint(`${r}1`), into(`${r}1`, ALICE)), ...tx(r * 10 + 2, NOW, list(`${r}9`, `${r}1`, ALICE, "5.00000000")),
      ...tx(r * 10 + 3, NOW, out(`${r}1`, ALICE), complete(`${r}9`, `${r}1`, true), into(`${r}1`, BOB)),
    ],
  }));
  const clean = await ready(), other = await ready();
  for (const r of ranges) await applyRange(clean, r);
  const broken = crashy(other, 0.12);
  for (const r of ranges) for (;;) {
    try { await applyRange(broken, r); break; } catch (e) { assert.match((e as Error).message, /simulated crash/); }
  }
  assert.ok(broken.crashes > 10, `only ${broken.crashes} crashes`);
  assert.deepEqual(await dump(other), await dump(clean));
  await clean.close(); await other.close();
});

test("rewinding the cursor and replaying changes nothing", async () => {
  const db = await ready();
  const events = [...tx(1, NOW, mint("1"), into("1", ALICE)), ...tx(2, NOW, out("1", ALICE), into("1", BOB))];
  await apply(db, 1, 5, events);
  const before = await dump(db);
  await db.query("update cursors set height = 0");
  await apply(db, 1, 5, events);
  assert.deepEqual(await dump(db), before);
  await db.close();
});

test("cleanup keeps 7 days raw and 30 days derived, and never drops a live listing", async () => {
  const db = await ready();
  await apply(db, 1, 10, [
    ...tx(1, daysAgo(40), list("1", "1", ALICE, "5.00000000")), // old but still for sale
    ...tx(2, daysAgo(40), mint("2"), into("2", ALICE)), ...tx(3, daysAgo(40), out("3", ALICE), complete("3", "3", true), into("3", BOB)),
    ...tx(4, daysAgo(20), mint("4"), into("4", ALICE)), ...tx(5, daysAgo(2), mint("5"), into("5", ALICE)),
  ]);
  await prune(db, new Date(NOW));
  assert.deepEqual((await db.query("select id::text from pins order by id")).rows.map((r) => r.id), ["1", "4", "5"]);
  assert.deepEqual(await active(db), ["1"]);
  assert.equal(Number(await one(db, "select count(*) v from sales")), 0);
  assert.equal(Number(await one(db, "select count(distinct tx_id) v from raw_events")), 1);
  await db.close();
});

test("rebuild reproduces the same rows, and refuses to lose older ones", async () => {
  const db = await ready();
  await apply(db, 1, 10, [...tx(1, NOW, mint("1"), into("1", ALICE)), ...tx(2, NOW, list("9", "1", ALICE, "5.00000000")), ...tx(3, NOW, out("1", ALICE), complete("9", "1", true), into("1", BOB))]);
  const before = await dump(db);
  assert.equal(await rebuild(db), 6);
  assert.deepEqual(await dump(db), before);
  await db.query("delete from raw_events where block_height = 1");
  await db.query("update transfers set block_time = block_time - interval '10 days' where block_height = 1");
  await assert.rejects(rebuild(db), /discard-older/);
  await db.close();
});

test("set names are split into studio and set", () => {
  assert.deepEqual(splitSetName(" Walt Disney Animation Studios • Disney Mickey & Friends Vol.3"), { studio: "Walt Disney Animation Studios", name: "Disney Mickey & Friends Vol.3" });
  assert.deepEqual(splitSetName(" Plain "), { studio: null, name: "Plain" });
});
