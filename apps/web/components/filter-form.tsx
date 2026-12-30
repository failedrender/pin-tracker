"use client";
import type { FilterOptions, MarketFilters } from "@pin-tracker/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useTransition } from "react";

type Props = { options: FilterOptions; filters: MarketFilters; keep: Record<string, string>; clearHref: string };
const Label = ({ text, children }: { text: string; children: React.ReactNode }) => <label className="block text-sm"><span className="mb-1 block text-soft">{text}</span>{children}</label>;

/** A normal GET form, so it works before JavaScript loads. With JavaScript it applies changes as you make them. */
export function FilterForm({ options, filters: f, keep, clearHref }: Props) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [pending, start] = useTransition();
  const apply = () => {
    clearTimeout(timer.current);
    const q = new URLSearchParams();
    for (const [k, v] of new FormData(form.current!)) if (typeof v === "string" && v.trim()) q.set(k, v.trim());
    if (q.get("active") === "1") q.delete("active");
    start(() => router.replace(`/marketplace?${q}`, { scroll: false }));
  };
  const later = () => { clearTimeout(timer.current); timer.current = setTimeout(apply, 450); };
  const select = (name: string, text: string, value: string | number | undefined, items: { id: string | number; name: string }[]) => (
    <Label text={text}><select name={name} defaultValue={value ?? ""} className="field" onChange={apply}><option value="">Any</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Label>
  );
  const same = (list: string[]) => list.map((s) => ({ id: s, name: s }));
  const range = (text: string, name: string, min?: string, max?: string) => (
    <fieldset><legend className="mb-1 text-sm text-soft">{text}</legend><div className="flex gap-2">
      <input name={`${name}Min`} defaultValue={min} aria-label={`${text}, lowest`} placeholder="Min" inputMode="decimal" className="field" onChange={later} />
      <input name={`${name}Max`} defaultValue={max} aria-label={`${text}, highest`} placeholder="Max" inputMode="decimal" className="field" onChange={later} />
    </div></fieldset>
  );
  const pins = f.asset === "pin", listings = keep.tab !== "sales";
  return (
    <form ref={form} action="/marketplace" onSubmit={(e) => { e.preventDefault(); apply(); }} aria-busy={pending} className="space-y-3.5">
      {Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {pins && <>
        <Label text="Pin name"><input type="search" name="pin" defaultValue={f.pin} className="field" onChange={later} /></Label>
        <Label text="Character"><input name="character" list="characters" defaultValue={f.character} placeholder="Choose from the list" className="field" onChange={later} /></Label>
        <datalist id="characters">{options.characters.map((c) => <option key={c} value={c} />)}</datalist>
        {select("studio", "Studio", f.studio, same(options.studios))}
        {select("type", "Edition type", f.type, options.types)}
        {select("set", "Set", f.set, options.sets)}
        {select("series", "Series", f.series, options.series)}
        {select("variant", "Variant", f.variant, same(options.variants))}
        {range("Serial number", "serial", f.serialMin, f.serialMax)}
      </>}
      {range("Price in USD", "price", f.priceMin, f.priceMax)}
      {listings && select("active", "Show", f.activeOnly === false ? "0" : "1", [{ id: "1", name: "Active listings only" }, { id: "0", name: "All, including ended" }])}
      {listings && pins && <label className="flex min-h-10 items-center gap-2.5 text-sm"><input type="checkbox" name="lowest" value="1" defaultChecked={f.lowestOnly} onChange={apply} className="size-4 accent-action" />Lowest price per edition only</label>}
      <div className="flex items-center gap-4"><noscript><button className="h-10 rounded-md bg-action px-4 font-semibold text-on-action">Apply</button></noscript>
        <Link href={clearHref} className="inline-flex h-10 items-center text-sm text-action hover:underline">Clear filters</Link></div>
    </form>
  );
}
