/** Wait until the indexer has caught up, then compare the database with the contract. Read-only. */
import { connect, redact } from "@pin-tracker/db";
import { sumMinted } from "@pin-tracker/flow";
try {
  const db = connect(undefined, 1);
  try {
    const deadline = Date.now() + 25 * 60_000;
    for (;;) {
      const { rows: [c] } = await db.query("select height::text h, extract(epoch from now() - block_time)::int lag from cursors where name = 'live'");
      if (c && c.lag < 60) break;
      if (Date.now() > deadline) throw new Error(`Not caught up: ${c?.lag} seconds behind`);
      await new Promise((r) => setTimeout(r, 10_000));
    }
    let bad = 0;
    for (let i = 1; i <= 3; i++) {
      const { rows: [s] } = await db.query(`select (select height::text from cursors where name = 'live') h, sum(number_minted)::text total, max(id) last, min(minted_as_of)::text snap from editions`);
      const chain = await sumMinted(s!.last, Number(s!.h)), ok = chain === BigInt(s!.total); if (!ok) bad++;
      console.log(`${ok ? "PASS" : "FAIL"} sum of numberMinted at block ${s!.h}: database ${s!.total}, contract ${chain} (snapshot at ${s!.snap})`);
      if (i < 3) await new Promise((r) => setTimeout(r, 60_000));
    }
    const { rows: [n] } = await db.query(`select (select count(*)::int from raw_events) raw, (select count(*)::int from listings) listings, (select count(*)::int from active_listings) active,
      (select count(*)::int from sales where asset='pin') pin_sales, (select count(*)::int from sales where asset='capsule') capsule_sales, (select count(*)::int from sales where seller is null or buyer is null) sales_missing_party,
      (select count(*)::int from pins where minted_at is not null and not mint_stock) collector_mints, (select count(*)::int from transfers where kind='unresolved') unexplained,
      (select count(*)::int from active_listings l join pins p on p.id=l.item_id where l.asset='pin' and p.edition_id is null) active_without_edition,
      (select extract(epoch from max(block_time)-min(block_time))::int/3600 from raw_events) hours, round(pg_database_size(current_database())/1048576.0)::int mb`);
    console.log(JSON.stringify(n));
    console.log("health", await (await fetch("http://localhost:8080/health")).text());
    process.exitCode = bad ? 1 : 0;
  } finally { await db.close(); }
} catch (err) { console.error(redact((err as Error).message)); process.exitCode = 1; }
