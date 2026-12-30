import { CAPSULE_TYPE, CONTRACTS, PIN_TYPE, STOCK_WALLETS, typeId } from "../contracts.ts";
import { decodePayload, type CadenceValue } from "./cadence.ts";
import type { RawEvent } from "./client.ts";

export type Asset = "pin" | "capsule";
export interface Edge { asset: Asset; id: string; from: string | null; to: string | null }

export type Action =
  | { kind: "listing"; asset: Asset; id: string; listingId: string; seller: string; price: string; paymentType: string; expiry: string }
  | { kind: "delisting"; asset: Asset; id: string; listingId: string }
  | { kind: "sale"; asset: Asset; id: string; listingId: string; price: string; paymentType: string; seller: string | null; buyer: string | null }
  | { kind: "trade"; proposalId: string; proposer: string; acceptor: string; offered: string[]; accepted: string[] }
  | { kind: "mint"; id: string; editionId: string; serial: string | null; to: string | null; stock: boolean }
  /** `admin` burns also lower numberMinted on-chain. Do not subtract them from supply again. */
  | { kind: "burn"; id: string; editionId: string; serial: string | null; from: string | null; reason: "recast" | "stock" | "unknown"; admin: boolean }
  | { kind: "capsule_mint"; id: string; distId: string; to: string | null }
  | { kind: "capsule_open"; id: string }
  | { kind: "capsule_burn"; id: string; from: string | null; stock: boolean }
  | { kind: "capsule_pull"; id: string; capsuleIds: string[]; to: string }
  /** Stock wallet to a collector with no capsule open, sale or trade to explain it. */
  | { kind: "stock_release"; asset: Asset; id: string; from: string; to: string }
  /** Collector to stock wallet, or between stock wallets. */
  | { kind: "stock_return"; asset: Asset; id: string; from: string; to: string }
  | { kind: "direct_send"; asset: Asset; id: string; from: string; to: string }
  /** A movement we cannot explain. Kept visible, never guessed at. */
  | ({ kind: "unresolved" } & Edge);

export interface DecodedEvent { index: number; type: string; data: { [key: string]: CadenceValue } }
type Decoded = DecodedEvent;

/** One item changing hands, with the reason we worked out for it. */
export interface Movement extends Edge { index: number; kind: Action["kind"] | "internal" }
export interface Classified { steps: { index: number; action: Action }[]; movements: Movement[] }

const T = {
  pinMint: typeId("Pinnacle", "PinNFTMinted"),
  pinDestroy: typeId("Pinnacle", "NFT.ResourceDestroyed"),
  adminBurn: typeId("Pinnacle", "OpenEditionNFTBurned"),
  capsuleMint: typeId("PackNFT", "Minted"),
  capsuleOpen: typeId("PackNFT", "Opened"),
  capsuleDestroy: typeId("PackNFT", "NFT.ResourceDestroyed"),
  trade: typeId("PinnacleTrade", "TradeExecuted"),
  listed: typeId("NFTStorefrontV2", "ListingAvailable"),
  completed: typeId("NFTStorefrontV2", "ListingCompleted"),
};
const MOVES: Record<string, { asset: Asset; out: boolean }> = {
  [typeId("Pinnacle", "Withdraw")]: { asset: "pin", out: true },
  [typeId("Pinnacle", "Deposit")]: { asset: "pin", out: false },
  [typeId("PackNFT", "Withdraw")]: { asset: "capsule", out: true },
  [typeId("PackNFT", "Deposit")]: { asset: "capsule", out: false },
};
const RELEVANT = new Set([...Object.values(T), ...Object.keys(MOVES)]);

const assetOf = (nftType: CadenceValue | undefined): Asset | null =>
  nftType === PIN_TYPE ? "pin" : nftType === CAPSULE_TYPE ? "capsule" : null;

const isStock = (address: string | null): boolean => address !== null && address in STOCK_WALLETS;

function str(data: Decoded["data"], key: string): string {
  const v = data[key];
  if (typeof v !== "string") throw new Error(`Expected string field "${key}", got ${JSON.stringify(v)}`);
  return v;
}
const optional = (data: Decoded["data"], key: string): string | null =>
  data[key] === null || data[key] === undefined ? null : str(data, key);
function list(data: Decoded["data"], key: string): string[] {
  const v = data[key];
  if (!Array.isArray(v)) throw new Error(`Expected array field "${key}"`);
  return v.map(String);
}

interface TrackedEdge extends Edge { start: number; end: number; kind: Movement["kind"] | null }

/** Pair each Withdraw with the next Deposit of the same item. A mint has only a Deposit; a burn only a Withdraw. */
function buildEdges(events: Decoded[]): TrackedEdge[] {
  const edges: TrackedEdge[] = [];
  const open = new Map<string, TrackedEdge>();
  for (const { index, type, data } of events) {
    const move = MOVES[type];
    if (!move) continue;
    const id = str(data, "id");
    const key = `${move.asset}:${id}`;
    if (move.out) {
      const edge: TrackedEdge = { asset: move.asset, id, from: optional(data, "from"), to: null, start: index, end: Infinity, kind: null };
      edges.push(edge);
      open.set(key, edge);
    } else {
      const edge = open.get(key);
      if (edge) { edge.to = optional(data, "to"); edge.end = index; open.delete(key); }
      else edges.push({ asset: move.asset, id, from: null, to: optional(data, "to"), start: index, end: index, kind: null });
    }
  }
  return edges;
}

/** Turn one transaction's events into marketplace actions, following section 3 of the spec. */
export function classifyTransaction(raw: RawEvent[]): Action[] {
  return classify(raw.filter((e) => RELEVANT.has(e.type))
    .map((e) => ({ index: Number(e.event_index), type: e.type, data: decodePayload(e.payload) })))
    .steps.map((s) => s.action);
}

/** The same, for events that are already decoded. Also returns every movement of a pin or capsule. */
export function classify(all: DecodedEvent[]): Classified {
  const events = all.filter((e) => RELEVANT.has(e.type)).sort((a, b) => a.index - b.index);
  const edges = buildEdges(events);
  const steps: Classified["steps"] = [];
  const add = (index: number, action: Action) => { steps.push({ index, action }); };
  const of = (type: string) => events.filter((e) => e.type === type);
  const claim = (kind: Action["kind"], match: (e: TrackedEdge) => boolean): TrackedEdge | undefined => {
    const edge = edges.find((e) => e.kind === null && match(e));
    if (edge) edge.kind = kind;
    return edge;
  };

  for (const { data, index } of of(T.listed)) {
    const asset = assetOf(data.nftType);
    if (!asset) continue; // another collection
    add(index, {
      kind: "listing", asset, id: str(data, "nftID"), listingId: str(data, "listingResourceID"),
      seller: str(data, "storefrontAddress"), price: str(data, "salePrice"),
      paymentType: str(data, "salePaymentVaultType"), expiry: str(data, "expiry"),
    });
  }

  for (const { data, index } of of(T.completed)) {
    const asset = assetOf(data.nftType);
    if (!asset) continue;
    const id = str(data, "nftID"), listingId = str(data, "listingResourceID");
    if (data.purchased !== true) { add(index, { kind: "delisting", asset, id, listingId }); continue; }
    // The item leaves the seller before the completion event and reaches the buyer after it.
    const same = (e: TrackedEdge) => e.asset === asset && e.id === id;
    const edge = claim("sale", (e) => same(e) && e.start < index && e.end > index) ?? claim("sale", same);
    add(index, {
      kind: "sale", asset, id, listingId, price: str(data, "salePrice"),
      paymentType: str(data, "salePaymentVaultType"), seller: edge?.from ?? null, buyer: edge?.to ?? null,
    });
  }

  for (const { data, index } of of(T.trade)) {
    const proposer = str(data, "proposerAddress"), acceptor = str(data, "acceptorAddress");
    const offered = list(data, "offeredNFTIDs"), accepted = list(data, "acceptedNFTIDs");
    for (const id of offered) claim("trade", (e) => e.asset === "pin" && e.id === id && e.from === proposer);
    for (const id of accepted) claim("trade", (e) => e.asset === "pin" && e.id === id && e.from === acceptor);
    add(index, { kind: "trade", proposalId: str(data, "proposalID"), proposer, acceptor, offered, accepted });
  }

  for (const { data, index } of of(T.pinMint)) {
    const id = str(data, "id");
    const to = claim("mint", (e) => e.asset === "pin" && e.id === id && e.from === null)?.to ?? null;
    add(index, { kind: "mint", id, editionId: str(data, "editionID"), serial: optional(data, "serialNumber"), to, stock: isStock(to) });
  }

  const adminBurned = new Set(of(T.adminBurn).map((e) => str(e.data, "id")));
  for (const { data, index } of of(T.pinDestroy)) {
    const id = str(data, "id");
    const from = claim("burn", (e) => e.asset === "pin" && e.id === id && e.to === null && e.start < index)?.from ?? null;
    add(index, {
      kind: "burn", id, editionId: str(data, "editionID"), serial: optional(data, "serialNumber"), from,
      reason: from === null ? "unknown" : isStock(from) ? "stock" : "recast", admin: adminBurned.has(id),
    });
  }

  for (const { data, index } of of(T.capsuleMint)) {
    const id = str(data, "id");
    const to = claim("capsule_mint", (e) => e.asset === "capsule" && e.id === id && e.from === null)?.to ?? null;
    add(index, { kind: "capsule_mint", id, distId: str(data, "distId"), to });
  }

  for (const { data, index } of of(T.capsuleDestroy)) {
    const id = str(data, "id");
    const from = claim("capsule_burn", (e) => e.asset === "capsule" && e.id === id && e.to === null && e.start < index)?.from ?? null;
    add(index, { kind: "capsule_burn", id, from, stock: isStock(from) });
  }

  const opened = of(T.capsuleOpen);
  const capsuleIds = opened.map((e) => str(e.data, "id"));
  for (const { data, index } of opened) add(index, { kind: "capsule_open", id: str(data, "id") });

  for (const edge of edges) {
    if (edge.kind !== null) continue;
    const { asset, id, from, to } = edge;
    if (from !== null && from === to) { edge.kind = "internal"; continue; } // between collections in one wallet
    const action: Action =
      from === null || to === null ? { kind: "unresolved", asset, id, from, to }
      : asset === "pin" && capsuleIds.length > 0 && from === CONTRACTS.PDS && !isStock(to) ? { kind: "capsule_pull", id, capsuleIds, to }
      : isStock(to) ? { kind: "stock_return", asset, id, from, to }
      : isStock(from) ? { kind: "stock_release", asset, id, from, to }
      : { kind: "direct_send", asset, id, from, to };
    edge.kind = action.kind;
    add(edge.start, action);
  }
  return {
    steps,
    movements: edges.map(({ asset, id, from, to, start, kind }) => ({ asset, id, from, to, index: start, kind: kind! })),
  };
}
