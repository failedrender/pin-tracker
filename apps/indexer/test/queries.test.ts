import assert from "node:assert/strict";
import { test } from "node:test";
import { getCapsulePulls, getCoverage, getFilterOptions, getListings, getMintSummary, getMintingEditions, getSales, type Db } from "@pin-tracker/db";
import { CONTRACTS, typeId } from "@pin-tracker/flow";
import { migratedDb } from "../../../packages/db/test/local.ts";
import { applyRange } from "../src/apply.ts";
import { saveCatalog } from "../src/catalog.ts";
import { ALICE, BOB, catalog, complete, into, list, mint, out, tx } from "./helpers.ts";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
async function market(): Promise<Db> {
  const db = await migratedDb();
  const c = catalog(0);
  c.shapes[0]!.metadata = { Characters: ["Mickey Mouse"] }; c.shapes[0]!.name = "Mickey 100%";
  c.editionTypes.push({ id: "2", name: "Limited Edition", isLimited: true, isMaturing: false });
  c.editions.push({ ...c.editions[0]!, id: "2", editionTypeID: "2", variant: "Gold", maxMintSize: "10", numberMinted: "10" });
  await saveCatalog(db, c);
  await db.query("insert into cursors (name, height, block_time) values ('live', 0, now())");
  await applyRange(db, { from: 1, to: 9, endTime: ago(0), events: [
    ...tx(1, ago(600), mint("1"), into("1", ALICE)), ...tx(2, ago(90), mint("2"), into("2", ALICE)), ...tx(3, ago(5), mint("3"), into("3", BOB)),
    ...tx(3, ago(5), mint("4"), into("4", CONTRACTS.PDS)), // stock
    ...tx(4, ago(50), list("11", "1", ALICE, "9.00000000")), ...tx(5, ago(40), list("12", "2", ALICE, "100.00000000")), ...tx(6, ago(30), list("13", "7", BOB, "20.00000000")),
    ...tx(7, ago(20), list("14", "3", BOB, "3.00000000")), ...tx(8, ago(10), out("3", BOB), complete("14", "3", true, "3.00000000"), into("3", ALICE)),
    ...tx(9, ago(1), [typeId("PackNFT", "Opened"), { id: "70" }], out("8", CONTRACTS.PDS), into("8", BOB)),
  ] });
  await db.query("update pins set edition_id = 2, serial = 1 where id = 7");
  return db;
}
const ids = async (db: Db, f: object) => (await getListings(db, { asset: "pin", limit: 50, ...f })).rows.map((r) => r.id);

test("listings: prices sort as numbers, and filters combine", async () => {
  const db = await market();
  assert.deepEqual(await ids(db, {}), ["13", "12", "11"]);
  assert.deepEqual(await ids(db, { sort: "price_asc" }), ["11", "13", "12"]);
  assert.deepEqual(await ids(db, { sort: "price_desc" }), ["12", "13", "11"]);
  assert.deepEqual(await ids(db, { priceMin: "10", priceMax: "50" }), ["13"]);
  assert.deepEqual(await ids(db, { type: 2, variant: "Gold", serialMax: "1", character: "Mickey Mouse", studio: "Studio" }), ["13"]);
  assert.deepEqual(await ids(db, { lowestOnly: true, sort: "price_asc" }), ["11", "13"]);
  assert.deepEqual(await ids(db, { pin: "100%" }), ["13", "12", "11"]);
  assert.deepEqual(await ids(db, { pin: "1_0" }), []); // wildcards are literal text
  assert.deepEqual(await ids(db, { pin: "'; drop table pins; --" }), []);
  const page = await getListings(db, { asset: "pin", limit: 1 });
  assert.equal(page.rows.length, 1); assert.equal(page.total, 3);
  await db.close();
});
test("listings: turning off 'active only' shows what happened to each", async () => {
  const db = await market();
  const rows = (await getListings(db, { asset: "pin", limit: 50, activeOnly: false })).rows;
  assert.deepEqual(rows.map((r) => [r.id, r.status]), [["14", "sold"], ["13", "active"], ["12", "active"], ["11", "active"]]);
  await db.close();
});
test("sales never mix pins and capsules", async () => {
  const db = await market();
  const { rows, total } = await getSales(db, { asset: "pin", limit: 10 });
  assert.equal(total, 1); assert.deepEqual([rows[0]!.seller, rows[0]!.buyer, rows[0]!.price], [BOB, ALICE, "3.00000000"]);
  assert.equal((await getSales(db, { asset: "capsule", limit: 10 })).total, 0);
  await db.close();
});
test("mints: stock is excluded and the usual rate needs enough history", async () => {
  const db = await market();
  const s = await getMintSummary(db);
  assert.equal(s.lastHour, 1);
  assert.ok(Math.abs(s.hourlyAverage! - 2 / 9) < 0.01, String(s.hourlyAverage));
  const [e, ...rest] = await getMintingEditions(db);
  assert.equal(rest.length, 0);
  assert.deepEqual([e!.seen, e!.lastHour, e!.minters, e!.floor, e!.lastSale, e!.minted], [3, 1, 2, "9.00000000", "3.00000000", "104"]);
  await db.query("delete from transfers where block_time < now() - interval '2 hours'");
  assert.equal((await getMintSummary(db)).hourlyAverage, null);
  await db.close();
});
test("capsule pulls, coverage and filter options", async () => {
  const db = await market();
  const pulls = await getCapsulePulls(db, 10);
  assert.deepEqual([pulls.total, pulls.rows[0]!.itemId, pulls.rows[0]!.to, pulls.rows[0]!.name], [1, "8", BOB, null]);
  const c = await getCoverage(db);
  assert.ok(c.live && c.since! < ago(599));
  assert.deepEqual((await getFilterOptions(db)).characters, ["Mickey Mouse"]);
  const empty = await migratedDb();
  assert.deepEqual(await getCoverage(empty), { since: null, indexedAt: null, height: null, lagSeconds: null, live: false });
  assert.equal((await getMintSummary(empty)).hourlyAverage, null);
  await db.close(); await empty.close();
});
