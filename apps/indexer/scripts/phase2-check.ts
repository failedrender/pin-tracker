/**
 * Phase 2 acceptance against live Flow data, using a temporary in-memory Postgres.
 * Indexes the last half hour twice, once with random crashes, then follows the chain live.
 */
import { fetchRange, getSealedBlock, sumMinted, type EventRange } from "@pin-tracker/flow";
import { migratedDb } from "../../../packages/db/test/local.ts";
import { applyRange } from "../src/apply.ts";
import { Indexer } from "../src/indexer.ts";
import { resolvePins } from "../src/maintain.ts";
import { crashy, dump } from "../test/helpers.ts";

let failed = 0;
const check = (name: string, ok: boolean, detail: string) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail}`); };

const [db, clean] = await Promise.all([migratedDb(), migratedDb()]);
const options = { hoursBack: 0.5, pollMs: 0, concurrency: 8 };
const indexer = new Indexer(db, options);
await indexer.start();
const first = indexer.health().indexedBlock! + 1;
await new Indexer(clean, options).start();
// Same catalog and starting point in both, so any difference comes from the crashes.
await clean.query("update cursors set height = $1", [first - 1]);
await clean.query("delete from editions");
const editions = (await db.query("select to_jsonb(e) j from editions e")).rows.map((r) => r.j);
await clean.query("insert into editions select * from jsonb_populate_recordset(null::editions, $1::jsonb)", [JSON.stringify(editions)]);

const e = async (id: number) => (await db.query(`select s.name, t.name as type, t.is_limited, e.variant, e.number_minted::int minted, e.max_mint_size::int size, y.name as year
  from editions e join shapes s on s.id = shape_id join edition_types t on t.id = edition_type_id join series y on y.id = e.series_id where e.id = $1`, [id])).rows[0]!;
const a = await e(1805), b = await e(68);
check("edition 1805", a.name === "Mickey Mouse" && a.type === "Legendary Edition" && a.variant === "Xenith" && a.minted === 10 && a.size === 10 && a.year === "2026", JSON.stringify(a));
check("edition 68", b.minted === 82 && b.is_limited === false, JSON.stringify(b));
const { rows: [n] } = await db.query("select (select count(*)::int from editions) editions, (select count(*)::int from sets) sets, (select count(*)::int from shapes) shapes");
console.log("      catalog:", JSON.stringify(n));

const ranges: EventRange[] = [];
const last = first + 1999;
for (let from = first; from <= last; from += 250) ranges.push(await fetchRange(from, from + 249));
const broken = crashy(db, 0.15);
for (const r of ranges) {
  await applyRange(clean, r);
  for (;;) { try { await applyRange(broken, r); break; } catch (err) { if (!/simulated crash/.test((err as Error).message)) throw err; } }
}
const [x, y] = await Promise.all([dump(db), dump(clean)]);
const differing = Object.keys(x).filter((t) => JSON.stringify(x[t]) !== JSON.stringify(y[t]));
check("crash and resume", differing.length === 0 && broken.crashes > 0, `${broken.crashes} crashes over ${ranges.length} ranges, ${x.raw_events!.length} events, tables that differ: ${differing.join(", ") || "none"}`);

// Continue live from where the crashing run left off. A new Indexer reads the saved cursor, as a restart would.
const resumed = new Indexer(db, options);
await resumed.start();
check("restart position", resumed.health().indexedBlock === last, `resumed after block ${resumed.health().indexedBlock}`);
const minutes = Number(process.argv[2] ?? 0.5); // longer runs catch more live mints
const until = Date.now() + minutes * 60_000;
while (await resumed.step() || Date.now() < until) await new Promise((r) => setTimeout(r, 5000));

const at = resumed.health().indexedBlock!;
const { rows: [sum] } = await db.query("select sum(number_minted)::text total, max(id) last, min(minted_as_of)::text snap from editions");
const { rows: [counted] } = await db.query("select count(*)::int n from raw_events join event_types on id = type_id where name like '%PinNFTMinted' and block_height > $1", [sum!.snap]);
const chain = await sumMinted(sum!.last, at);
check("sum of numberMinted", BigInt(sum!.total) === chain, `database ${sum!.total}, contract ${chain}, both at block ${at} (snapshot ${sum!.snap} plus ${counted!.n} live mints)`);
const h = resumed.health();
check("health", h.status === "live", JSON.stringify(h));

const found = await resolvePins(db);
const { rows: [pins] } = await db.query("select count(*)::int total, count(*) filter (where edition_id is null and owner is not null)::int unknown from pins");
console.log(`      pins looked up: ${found}; still without an edition: ${pins!.unknown} of ${pins!.total}`);
check("unexplained movements", !(await db.query("select 1 from transfers where kind = 'unresolved' limit 1")).rows.length, "every movement has a reason");
console.log("      movements:", JSON.stringify(Object.fromEntries((await db.query("select kind, count(*)::int n from transfers group by 1 order by 2 desc")).rows.map((r) => [r.kind, r.n]))));
console.log("      rows:", JSON.stringify((await db.query("select (select count(*)::int from listings) listings, (select count(*)::int from active_listings) active, (select count(*)::int from sales) sales, (select count(*)::int from sales where seller is null or buyer is null) sales_missing_a_party, (select count(*)::int from burns) burns, (select count(*)::int from trades) trades")).rows[0]));
console.log(`      sealed block now ${(await getSealedBlock()).height}`);
await Promise.all([db.close(), clean.close()]);
console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
process.exitCode = failed ? 1 : 0;
