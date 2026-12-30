import pg from "pg";

export type Row = Record<string, any>;
/** The small surface shared by node-postgres and the in-memory Postgres used in tests. */
export interface Queryable { query(text: string, params?: unknown[]): Promise<{ rows: Row[] }> }
export interface Db extends Queryable {
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
  /** Run a script with several statements and no parameters. */
  script(tx: Queryable, text: string): Promise<void>;
  close(): Promise<void>;
}

/** Remove anything from an error message that could reveal the connection string. */
export function redact(message: string, url = process.env.DATABASE_URL ?? ""): string {
  let out = message.replace(/postgres(ql)?:\/\/\S+/gi, "<database url>");
  try {
    const u = new URL(url);
    for (const secret of [u.password, decodeURIComponent(u.password), u.hostname, u.username]) {
      if (secret) out = out.replaceAll(secret, "<hidden>");
    }
  } catch { /* not a parseable URL, so there is nothing more to hide */ }
  return out;
}

export function connect(url = process.env.DATABASE_URL, max = 3): Db {
  if (!url) throw new Error("DATABASE_URL is not set. Add it to .env");
  if (/\[|\]|YOUR-PASSWORD/i.test(url)) {
    throw new Error("DATABASE_URL still has the [YOUR-PASSWORD] placeholder or its brackets");
  }
  const pool = new pg.Pool({
    connectionString: url, max, connectionTimeoutMillis: 15_000, statement_timeout: 60_000,
    // Encrypted, but the certificate is not verified: Supabase signs with its own CA.
    ssl: { rejectUnauthorized: false },
  });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on("error", (err) => console.error("database connection lost:", redact(err.message, url)));
  return {
    query: (text, params) => pool.query(text, params),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await work(client);
        await client.query("commit");
        client.release();
        return result;
      } catch (err) {
        const failed = await client.query("rollback").then(() => false, () => true);
        client.release(failed);
        throw err;
      }
    },
    async script(tx, text) { await tx.query(text); },
    close: () => pool.end(),
  };
}
