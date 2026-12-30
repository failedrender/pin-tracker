"use client";
import { useRouter } from "next/navigation";

export function LinkSelect({ label, value, options }: { label: string; value: string; options: { value: string; label: string; href: string }[] }) {
  const router = useRouter();
  return (
    <label className="flex items-center gap-2 text-sm text-soft">{label}
      <select className="field w-auto" value={value} onChange={(e) => router.replace(options.find((o) => o.value === e.target.value)!.href, { scroll: false })}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
