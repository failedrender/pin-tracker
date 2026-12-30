/** Kill the real indexer at random moments, then compare every saved event with Flow. */
import { spawn } from "node:child_process";
import { connect, redact } from "@pin-tracker/db";
import { fetchRange, pool } from "@pin-tracker/flow";

const KILLS = 4;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
try {
  const db = connect();
  try {
    const cursor = async () => Number((await db.query("select height::text h from cursors where name = 'live'")).rows[0]?.h ?? 0);
    let first = await cursor();
    for (let i = 1; i <= KILLS; i++) {
      const before = await cursor();
      const child = spawn(process.execPath, ["--import", "tsx", "--env-file=.env", "apps/indexer/src/main.ts"], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HEALTH_PORT: "8099" } });
      let log = ""; child.stdout.on("data", (d) => log += d); child.stderr.on("data", (d) => log += d);
      const exited = new Promise((r) => child.once("exit", r));
      for (let t = 0; t < 40 && !log.includes("Indexing from"); t++) await sleep(500);
      const from = Number(log.match(/Indexing from block (\d+)/)?.[1]);
      if (!first) first = from - 1;
      await sleep(4000 + Math.random() * 5000);
      child.kill("SIGKILL"); await exited;
      await sleep(500);
      const after = await cursor();
      const ok = from === (before || first) + 1;
      console.log(`kill ${i}: started at ${from}${ok ? "" : ` (EXPECTED ${before + 1})`}, killed with ${after} saved (+${after - from + 1} blocks)${/failed|Error/.test(log) ? "  log: " + redact(log).slice(-300) : ""}`);
      if (!ok) process.exitCode = 1;
    }
    const last = await cursor();
    const starts: number[] = []; for (let h = first + 1; h <= last; h += 250) starts.push(h);
    const chain = (await pool(starts, 2, (h) => fetchRange(h, Math.min(h + 249, last), 5))).flatMap((r) => r.events.map((e) => `${e.txId}:${e.index}`)).sort();
    const saved = (await db.query("select encode(tx_id,'hex') || ':' || event_index k from raw_events where block_height between $1 and $2", [first + 1, last])).rows.map((r) => r.k as string).sort();
    const a = new Set(saved), b = new Set(chain);
    const missing = chain.filter((k) => !a.has(k)).length, extra = saved.filter((k) => !b.has(k)).length;
    const pass = !missing && !extra && saved.length === a.size && last > first;
    console.log(`${pass ? "PASS" : "FAIL"}: blocks ${first + 1}-${last}: Flow has ${chain.length} events, database has ${saved.length}; missing ${missing}, extra ${extra}, duplicates ${saved.length - a.size}`);
    if (!pass) process.exitCode = 1;
  } finally { await db.close(); }
} catch (err) { console.error(redact((err as Error).message)); process.exitCode = 1; }
