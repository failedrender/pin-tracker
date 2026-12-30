import type { PinInfo } from "@pin-tracker/db";
import { count, dateTime, shortAddress, timeAgo } from "@/lib/format";
import { PinArt } from "./pin-art";

const Badge = ({ children, title }: { children: string; title: string }) => <span title={title} className="rounded bg-price px-1.5 py-0.5 text-xs font-semibold text-on-action">{children}</span>;

/** Only limited editions have serial numbers. Everything else is an open edition with a minted count. */
export function Serial({ pin }: { pin: Pick<PinInfo, "editionId" | "isLimited" | "serial" | "minted" | "size"> }) {
  if (pin.editionId === null) return <span className="text-soft">Indexing</span>;
  if (!pin.isLimited || !pin.serial) return <span className="whitespace-nowrap text-soft">OE · {count(pin.minted ?? 0)} minted</span>;
  const n = Number(pin.serial);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      #{count(pin.serial)}<span className="text-soft">/ {count(pin.size ?? pin.minted ?? 0)}</span>
      {n === 1 ? <Badge title="The first pin of its edition">#1</Badge>
        : pin.serial === pin.size ? <Badge title="The serial number matches the edition size">Perfect</Badge>
        : n <= 10 && Number(pin.size ?? 0) >= 50 ? <Badge title="One of the first ten of its edition">Low</Badge> : null}
    </span>
  );
}

export function PinName({ pin, capsule }: { pin: Pick<PinInfo, "name" | "setName" | "type" | "renderId"> & { itemId?: string }; capsule?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <PinArt renderId={pin.renderId} name={capsule ? "Sealed Pack" : pin.name} size={48} />
      <div className="min-w-0">
        <p className="font-semibold">{capsule ? "Sealed capsule" : pin.name ?? "Pin details indexing"}</p>
        <p className="text-soft">{capsule ? "Drop name: indexing" : pin.setName ? `${pin.setName} · ${pin.type}` : `Pin ${pin.itemId}`}</p>
      </div>
    </div>
  );
}

export const Address = ({ value }: { value: string | null }) => value ? <span title={value} className="whitespace-nowrap font-medium">{shortAddress(value)}</span> : <span className="text-soft">Unknown</span>;
export const Ago = ({ iso }: { iso: string }) => <time dateTime={iso} title={dateTime(iso)} className="whitespace-nowrap" suppressHydrationWarning>{timeAgo(iso)}</time>;

export const Empty = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="rounded-lg border border-line bg-panel px-6 py-12 text-center"><p className="font-semibold">{title}</p><p className="mx-auto mt-1 max-w-prose text-soft">{children}</p></div>
);
