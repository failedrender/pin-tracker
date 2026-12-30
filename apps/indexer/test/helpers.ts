import type { Db, Queryable } from "@pin-tracker/db";
import { DUC_VAULT_TYPE, PIN_TYPE, typeId, type CadenceValue, type Catalog, type ChainEvent } from "@pin-tracker/flow";

export const ALICE = "0x00000000000000a1", BOB = "0x00000000000000b2";
type Spec = [type: string, data: { [key: string]: CadenceValue }];

let nextTx = 1;
export function tx(height: number, time: string, ...specs: Spec[]): ChainEvent[] {
  const txId = (nextTx++).toString(16).padStart(64, "0");
  return specs.map(([type, data], index) => ({ txId, txIndex: 0, index, height, time, type, data }));
}
export const out = (id: string, from: string): Spec => [typeId("Pinnacle", "Withdraw"), { id, from }];
export const into = (id: string, to: string): Spec => [typeId("Pinnacle", "Deposit"), { id, to }];
export const mint = (id: string, editionID = "1"): Spec => [typeId("Pinnacle", "PinNFTMinted"), { id, renderID: "R", editionID, serialNumber: null, maturityDate: null }];
export const destroy = (id: string, editionID = "1"): Spec => [typeId("Pinnacle", "NFT.ResourceDestroyed"), { id, editionID, serialNumber: null, xp: null }];
export const adminBurn = (id: string, editionID = "1"): Spec => [typeId("Pinnacle", "OpenEditionNFTBurned"), { id, editionID }];
export const list = (listing: string, id: string, seller: string, price: string, expiry = "4000000000"): Spec => [typeId("NFTStorefrontV2", "ListingAvailable"), {
  storefrontAddress: seller, listingResourceID: listing, nftType: PIN_TYPE, nftUUID: id, nftID: id, salePaymentVaultType: DUC_VAULT_TYPE,
  salePrice: price, customID: null, commissionAmount: "0.00000000", commissionReceivers: null, expiry }];
export const complete = (listing: string, id: string, purchased: boolean, price = "5.00000000"): Spec => [typeId("NFTStorefrontV2", "ListingCompleted"), {
  listingResourceID: listing, storefrontResourceID: "1", purchased, nftType: PIN_TYPE, nftUUID: id, nftID: id, salePaymentVaultType: DUC_VAULT_TYPE,
  salePrice: price, customID: null, commissionAmount: "0.00000000", commissionReceiver: null, expiry: "4000000000" }];

export const catalog = (height: number, minted = "100"): Catalog => ({
  height, series: [{ id: "1", name: "2026" }],
  sets: [{ id: "1", renderID: "S", name: " Studio • Set One", seriesID: "1", editionType: "Open Edition" }],
  shapes: [{ id: "1", renderID: "H", setID: "1", name: "Shape", metadata: {} }],
  editionTypes: [{ id: "1", name: "Open Edition", isLimited: false, isMaturing: false }],
  editions: [{ id: "1", renderID: "R", seriesID: "1", setID: "1", shapeID: "1", editionTypeID: "1", variant: null, printing: "1", isChaser: false,
    maxMintSize: null, numberMinted: minted, creationDate: "1700000000", closedDate: null, traits: {} }],
});

const TABLES = ["raw_events", "pins", "capsules", "transfers", "listings", "sales", "burns", "trades", "trade_items", "editions"];
/** Every row of every table, in a stable order, for comparing two databases. */
export async function dump(db: Db): Promise<Record<string, string[]>> {
  const result: Record<string, string[]> = {};
  for (const table of TABLES) {
    const row = table === "raw_events" ? "(to_jsonb(t) - 'type_id')" : "to_jsonb(t)";
    result[table] = (await db.query(`select ${row}::text as j from ${table} t order by 1`)).rows.map((r) => r.j as string);
  }
  result.cursors = (await db.query("select name || ':' || height as j from cursors")).rows.map((r) => r.j as string);
  return result;
}

/** A database whose transactions die at a random statement, as if the process were killed. */
export function crashy(db: Db, chance: number): Db & { crashes: number } {
  const wrapped = {
    ...db, crashes: 0,
    transaction: <T>(work: (tx: Queryable) => Promise<T>) => db.transaction((tx) => work({
      query: async (text, params) => {
        if (Math.random() < chance) { wrapped.crashes++; throw new Error("simulated crash"); }
        return tx.query(text, params);
      },
    })),
  };
  return wrapped;
}
