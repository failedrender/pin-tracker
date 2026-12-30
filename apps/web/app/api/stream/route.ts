import { getCoverage, type Coverage } from "@pin-tracker/db";
import { db } from "@/lib/db";
export const dynamic = "force-dynamic";

const POLL_MS = 5000;
let latest: { at: number; value: Promise<Coverage> } | null = null;
/** One database read every few seconds, however many people are connected. */
function coverage(): Promise<Coverage> {
  if (!latest || Date.now() - latest.at > POLL_MS - 500) latest = { at: Date.now(), value: getCoverage(db()) };
  return latest.value;
}

/** Server-Sent Events: tells the page how current the data is, so it can refresh itself. */
export function GET(request: Request) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (text: string) => { if (open) try { controller.enqueue(encoder.encode(text)); } catch { open = false; } };
      request.signal.addEventListener("abort", () => { open = false; try { controller.close(); } catch { /* already closed */ } });
      send("retry: 5000\n\n");
      while (open) {
        const c = await coverage().catch(() => null);
        send(`data: ${JSON.stringify(c ? { status: c.height === null ? "indexing" : c.live ? "live" : "delayed", height: c.height, lag: c.lagSeconds } : { status: "offline" })}\n\n`);
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
}
