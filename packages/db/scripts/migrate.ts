/** Apply migrations, then prove Supabase's public roles can reach nothing. */
import { connect, findPublicAccess, redact } from "../src/index.ts";
import { migrate } from "../src/migrate.ts";
try {
  const db = connect();
  try {
    const ran = await migrate(db);
    console.log(ran.length ? `Applied: ${ran.join(", ")}` : "Already up to date");
    const problems = await findPublicAccess(db);
    console.log(problems.length ? `FAIL: public access found\n  ${problems.join("\n  ")}` : "PASS: anon and authenticated can reach nothing");
    if (problems.length) process.exitCode = 1;
  } finally { await db.close(); }
} catch (err) {
  console.error("Migration failed:", redact((err as Error).message));
  process.exitCode = 1;
}
