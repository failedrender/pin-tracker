const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const whole = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const integer = new Intl.NumberFormat("en-US");

/** Prices arrive as exact strings and are only turned into text, never into floats. */
export const price = (v: string): string => (/^\d+(\.0+)?$/.test(v) ? whole : usd).format(v as `${number}`);
export const count = (v: string | number): string => integer.format(v as number);
export const shortAddress = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}
const stamp = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles", timeZoneName: "short" });
export const dateTime = (iso: string): string => stamp.format(new Date(iso));
