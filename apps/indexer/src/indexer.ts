import { redact, type Db } from "@pin-tracker/db";
import { CATALOG_EVENTS, MAX_EVENT_RANGE, fetchRange, flowRequest, getSealedBlock, readCatalog } from "@pin-tracker/flow";
import { CURSOR, applyRange } from "./apply.ts";
import { saveCatalog } from "./catalog.ts";
import { STOP_MB, WARN_MB, databaseMb, prune, resolvePins } from "./maintain.ts";

/** Stay just behind the newest block, so every node we might reach already has it. */
const TIP_MARGIN = 5;
const BLOCKS_PER_HOUR = 4500;
const HOUR = 3_600_000;
const MAX_FAILURES = 10;

export interface Options { hoursBack: number; pollMs: number; concurrency: number }
export interface Health {
  status: "starting" | "live" | "delayed" | "stopped";
  sealedBlock: number | null; indexedBlock: number | null; lagSeconds: number | null; databaseMb: number | null; lastError: string | null;
}

export class Indexer {
  #sealed: number | null = null;
  #indexed: { height: number; time: string } | null = null;
  #mb: number | null = null;
  #error: string | null = null;
  #stopped = false;
  #lastMaintenance = 0;
  readonly db: Db;
  readonly options: Options;
  constructor(db: Db, options: Options) { this.db = db; this.options = options; }

  health(): Health {
    const lag = this.#indexed && Math.max(0, Math.round((Date.now() - Date.parse(this.#indexed.time)) / 1000));
    return {
      status: this.#stopped ? "stopped" : lag === null ? "starting" : lag <= 120 ? "live" : "delayed",
      sealedBlock: this.#sealed, indexedBlock: this.#indexed?.height ?? null, lagSeconds: lag,
      databaseMb: this.#mb === null ? null : Math.round(this.#mb), lastError: this.#error,
    };
  }

  /** Load the catalog and find, or create, the starting point. */
  async start(): Promise<void> {
    await this.maintain();
    await this.refreshCatalog();
    const { rows } = await this.db.query("select height::text, block_time from cursors where name = $1", [CURSOR]);
    if (rows[0]) { this.#indexed = { height: Number(rows[0].height), time: new Date(rows[0].block_time).toISOString() }; return; }
    const height = (await getSealedBlock()).height - TIP_MARGIN - Math.round(this.options.hoursBack * BLOCKS_PER_HOUR);
    const [block] = await flowRequest<{ header: { timestamp: string } }[]>(`/blocks?height=${height}`);
    const time = block!.header.timestamp;
    await this.db.query("insert into cursors (name, height, block_time) values ($1, $2, $3)", [CURSOR, height, time]);
    this.#indexed = { height, time };
  }

  async refreshCatalog(): Promise<void> { await saveCatalog(this.db, await readCatalog(this.options.concurrency)); }

  async maintain(): Promise<void> {
    await prune(this.db);
    this.#mb = await databaseMb(this.db);
    this.#lastMaintenance = Date.now();
    if (this.#mb >= STOP_MB) throw new StorageLimitError(`Database is ${Math.round(this.#mb)} MB; the limit is ${STOP_MB} MB`);
    if (this.#mb >= WARN_MB) console.warn(`WARNING: database is ${Math.round(this.#mb)} MB (stops at ${STOP_MB} MB)`);
  }

  /** Index the next range. Returns false when there is nothing new. */
  async step(): Promise<boolean> {
    if (!this.#indexed) throw new Error("Call start() first");
    this.#sealed = (await getSealedBlock()).height;
    const from = this.#indexed.height + 1;
    const to = Math.min(from + MAX_EVENT_RANGE - 1, this.#sealed - TIP_MARGIN);
    if (to < from) return false;
    const range = await fetchRange(from, to, this.options.concurrency);
    await applyRange(this.db, range);
    this.#indexed = { height: to, time: range.endTime };
    if (range.events.some((e) => CATALOG_EVENTS.has(e.type))) await this.refreshCatalog();
    return this.#sealed - TIP_MARGIN > to;
  }

  /** Run until told to stop. A range that keeps failing stops the indexer; it is never skipped. */
  async run(signal: AbortSignal): Promise<void> {
    const pause = (ms: number) => new Promise<void>((done) => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); done(); };
      const timer = setTimeout(finish, ms);
      signal.addEventListener("abort", finish, { once: true });
    });
    let failures = 0, started = false;
    while (!signal.aborted) {
      try {
        if (!started) { await this.start(); started = true; console.log(`Indexing from block ${this.#indexed!.height + 1}`); }
        const behind = await this.step();
        await resolvePins(this.db, 1000, this.options.concurrency);
        if (Date.now() - this.#lastMaintenance > HOUR) { await this.maintain(); await this.refreshCatalog(); }
        failures = 0; this.#error = null;
        if (!behind) await pause(this.options.pollMs);
      } catch (err) {
        this.#error = redact((err as Error).message);
        failures++;
        console.error(`Attempt ${failures} of ${MAX_FAILURES} failed at block ${this.#indexed?.height ?? "start"}: ${this.#error}`);
        if (err instanceof StorageLimitError || failures >= MAX_FAILURES) {
          this.#stopped = true;
          throw new Error(`ALERT: indexer stopped. ${this.#error}`);
        }
        await pause(Math.random() * Math.min(60_000, 1000 * 2 ** failures));
      }
    }
  }
}

export class StorageLimitError extends Error {}
