/** Try to read everything as Supabase's public roles, on the real database. Changes nothing. */
import { connect, findPublicAccess, redact } from "@pin-tracker/db";
try {
  const db = connect();
  try {
    const { rows } = await db.query("select relname, relrowsecurity rls, relkind from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p','v','m') order by 1");
    let readable = 0, blocked = 0;
    for (const role of ["anon", "authenticated"]) for (const { relname } of rows) {
      const denied = await db.transaction(async (tx) => {
        await tx.query("set transaction read only"); await tx.query(`set local role ${role}`); await tx.query(`select 1 from public.${relname} limit 1`);
      }).then(() => false, (e: Error) => { if (/permission denied/.test(e.message)) return true; throw e; });
      if (denied) blocked++; else { readable++; console.log(`READABLE: ${relname} by ${role}`); }
    }
    const problems = await findPublicAccess(db);
    const trigger = (await db.query("select evtenabled from pg_event_trigger where evtname = 'ensure_rls'")).rows[0]?.evtenabled;
    console.log(`${rows.length} tables and views; ${blocked} reads blocked, ${readable} allowed; other findings: ${problems.length}; ensure_rls: ${trigger === "O" ? "enabled" : "MISSING"}`);
    if (readable || problems.length || trigger !== "O") { console.log(problems.join("\n")); process.exitCode = 1; }
  } finally { await db.close(); }
} catch (err) { console.error(redact((err as Error).message)); process.exitCode = 1; }
