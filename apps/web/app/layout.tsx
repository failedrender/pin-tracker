import type { Metadata, Viewport } from "next";
import { Figtree, M_PLUS_Rounded_1c } from "next/font/google";
import Link from "next/link";
import { brand } from "@/brand.config";
import { LiveStatus } from "@/components/live-status";
import { Logo } from "@/components/logo";
import { NavLinks } from "@/components/nav-links";
import "./globals.css";

const body = Figtree({ subsets: ["latin"], variable: "--font-body" });
const rounded = M_PLUS_Rounded_1c({ subsets: ["latin"], weight: "800", variable: "--font-rounded" });

export const metadata: Metadata = { title: { default: brand.name, template: `%s | ${brand.name}` }, description: brand.description };
export const viewport: Viewport = { themeColor: brand.colors.ground };

const colors = Object.fromEntries(Object.entries(brand.colors).map(([k, v]) => [`--brand-${k}`, v])) as React.CSSProperties;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${rounded.variable}`} style={colors}>
      <body className="flex min-h-dvh flex-col bg-ground font-sans text-ink antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-10 focus:bg-action focus:px-3 focus:py-2 focus:text-on-action">Skip to content</a>
        <header className="border-b border-line bg-panel">
          <div className="mx-auto flex max-w-[90rem] flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2.5 sm:px-6">
            <Link href="/marketplace" className="flex items-center gap-2 font-display text-lg font-extrabold"><Logo />{brand.name}</Link>
            <NavLinks />
            <div className="ml-auto"><LiveStatus /></div>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[90rem] flex-1 px-4 py-6 sm:px-6">{children}</main>
        <footer className="border-t border-line px-4 py-6 text-sm text-soft sm:px-6">
          <p className="mx-auto max-w-[90rem]">
            {brand.name} is an independent, fan-made project. It is not affiliated with, endorsed by or sponsored by Disney or Dapper Labs.
            Pin artwork belongs to its owners. Data comes from the Flow blockchain, is provided as is, and is not financial advice.
          </p>
        </footer>
      </body>
    </html>
  );
}
