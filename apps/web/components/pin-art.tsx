"use client";
import Image from "next/image";
import { useState } from "react";
import { brand } from "@/brand.config";

/** Decorative: the pin's name is always written next to it. */
export function PinArt({ renderId, name, size }: { renderId: string | null; name: string | null; size: 48 | 160 }) {
  const [failed, setFailed] = useState(false);
  if (!brand.showPinArt || !renderId || failed) {
    const initials = (name ?? "").split(/\s+/).filter((w) => /^\w/.test(w)).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
    return <span aria-hidden="true" className="grid aspect-square shrink-0 place-items-center rounded-md bg-raised font-display text-soft" style={{ width: size, fontSize: size / 3 }}>{initials || "–"}</span>;
  }
  return <Image src={`https://assets.disneypinnacle.com/render/${encodeURIComponent(renderId)}/front.png`} alt="" width={size} height={size} onError={() => setFailed(true)} className="shrink-0 object-contain" style={{ width: size, height: size }} />;
}
