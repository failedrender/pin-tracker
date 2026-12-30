"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Status = { status: "connecting" | "live" | "delayed" | "indexing" | "offline"; height?: string; lag?: number };
const LABEL = { connecting: "Connecting", live: "Live", delayed: "Delayed", indexing: "Indexing", offline: "Offline" };
const REFRESH_MS = 20_000;

export function LiveStatus() {
  const router = useRouter();
  const [state, setState] = useState<Status>({ status: "connecting" });
  const seen = useRef<{ height?: string; at: number }>({ at: 0 });
  useEffect(() => {
    seen.current.at = Date.now();
    const source = new EventSource("/api/stream");
    source.onmessage = (e) => {
      const next = JSON.parse(e.data) as Status;
      setState(next);
      if (next.height && next.height !== seen.current.height && Date.now() - seen.current.at > REFRESH_MS && !document.hidden) {
        seen.current = { height: next.height, at: Date.now() };
        router.refresh();
      }
    };
    source.onerror = () => setState({ status: "offline" });
    return () => source.close();
  }, [router]);
  const color = state.status === "live" ? "bg-good" : state.status === "connecting" ? "bg-soft" : "bg-warn";
  const behind = state.status === "delayed" && state.lag ? `, ${state.lag < 5400 ? `${Math.round(state.lag / 60)} min` : `${Math.round(state.lag / 3600)} h`} behind` : "";
  return (
    <p className="flex items-center gap-2 text-sm text-soft" title={state.height ? `Indexed to Flow block ${Number(state.height).toLocaleString("en-US")}` : undefined}>
      <span className={`size-2 rounded-full ${color}`} aria-hidden="true" />{LABEL[state.status]}{behind}
    </p>
  );
}
