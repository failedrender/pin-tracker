import { getCoverage } from "@pin-tracker/db";
import { db } from "@/lib/db";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const c = await getCoverage(db());
    return Response.json({ status: c.height === null ? "starting" : c.live ? "live" : "delayed", indexedBlock: c.height, indexedAt: c.indexedAt, lagSeconds: c.lagSeconds, dataSince: c.since });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
