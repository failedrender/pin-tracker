"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [["/marketplace", "Marketplace"], ["/mints", "Mints"]] as const;
export function NavLinks() {
  const path = usePathname();
  return <nav aria-label="Main" className="flex gap-5">{links.map(([to, label]) => <Link key={to} href={to} className="tab" aria-current={path === to ? "page" : undefined}>{label}</Link>)}</nav>;
}
