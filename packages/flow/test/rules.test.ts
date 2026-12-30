/** Constructed events for rules the six real transactions do not exercise. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPSULE_TYPE, CONTRACTS, DUC_VAULT_TYPE, PIN_TYPE, classifyTransaction, decodeCadence, parseEvents, typeId, type RawEvent } from "../src/index.ts";

const u64 = (value: string) => ({ type: "UInt64", value });
const int = (value: string) => ({ type: "Int", value });
const addr = (value: string) => ({ type: "Optional", value: { type: "Address", value } });
const none = { type: "Optional", value: null };
const nftType = (typeID: string) => ({ type: "Type", value: { staticType: { kind: "Resource", typeID } } });
const ALICE = "0x00000000000000a1", BOB = "0x00000000000000b2";

type Spec = [type: string, fields: Record<string, unknown>];
const tx = (...events: Spec[]): RawEvent[] => events.map(([type, fields], i) => ({
  type, transaction_id: "t", transaction_index: "0", event_index: String(i),
  payload: Buffer.from(JSON.stringify({ type: "Event", value: { id: type, fields: Object.entries(fields).map(([name, value]) => ({ name, value })) } })).toString("base64"),
}));
const out = (id: string, from: string): Spec => [typeId("Pinnacle", "Withdraw"), { id: u64(id), from: addr(from) }];
const into = (id: string, to: string): Spec => [typeId("Pinnacle", "Deposit"), { id: u64(id), to: addr(to) }];
const destroyed = (id: string): Spec => [typeId("Pinnacle", "NFT.ResourceDestroyed"), { id: u64(id), editionID: int("7"), serialNumber: none, xp: none }];
const completed = (id: string, purchased: boolean, type = PIN_TYPE, name = "ListingCompleted"): Spec => [typeId("NFTStorefrontV2", name), {
  listingResourceID: u64("900"), purchased: { type: "Bool", value: purchased }, nftType: nftType(type), nftID: u64(id),
  salePaymentVaultType: nftType(DUC_VAULT_TYPE), salePrice: { type: "UFix64", value: "12.50000000" },
}];
const kinds = (events: RawEvent[]) => classifyTransaction(events).map((a) => a.kind);

test("rule 1: other collections on the shared storefront are dropped", () => {
  assert.deepEqual(kinds(tx(completed("1", true, "A.0b2a3299cc857e29.TopShot.NFT"))), []);
});
test("rule 3: purchased=false is a delisting, never a sale", () => {
  assert.deepEqual(kinds(tx(completed("1", false))), ["delisting"]);
});
test("rules 4 and 5: seller and buyer come from the move, and Listing.ResourceDestroyed adds nothing", () => {
  const actions = classifyTransaction(tx(out("1", ALICE), completed("1", true), into("1", BOB), completed("1", true, PIN_TYPE, "Listing.ResourceDestroyed")));
  assert.equal(actions.length, 1);
  assert.ok(actions[0]?.kind === "sale" && actions[0].seller === ALICE && actions[0].buyer === BOB && actions[0].price === "12.50000000");
});
test("rule 9: an admin burn is one burn, flagged so supply is not reduced twice", () => {
  const actions = classifyTransaction(tx(out("1", CONTRACTS.Pinnacle), [typeId("Pinnacle", "OpenEditionNFTBurned"), { id: u64("1"), editionID: int("7") }], destroyed("1")));
  assert.equal(actions.length, 1);
  assert.ok(actions[0]?.kind === "burn" && actions[0].admin && actions[0].reason === "stock");
});
test("rule 10: a burn from the capsule wallet is a stock burn; one with no source is unknown", () => {
  const actions = classifyTransaction(tx(out("1", CONTRACTS.PDS), destroyed("1"), destroyed("2")));
  assert.deepEqual(actions.map((a) => a.kind === "burn" && a.reason), ["stock", "unknown"]);
});
test("rule 15: a plain wallet-to-wallet move is a direct send", () => {
  assert.deepEqual(kinds(tx(out("1", ALICE), into("1", BOB))), ["direct_send"]);
});
test("rule 16: a mint into a stock wallet is marked as stock", () => {
  const mint: Spec = [typeId("Pinnacle", "PinNFTMinted"), { id: u64("1"), renderID: { type: "String", value: "X" }, editionID: int("7"), serialNumber: none, maturityDate: none }];
  const actions = classifyTransaction(tx(mint, into("1", CONTRACTS.PDS)));
  assert.ok(actions.length === 1 && actions[0]?.kind === "mint" && actions[0].stock);
});
test("stock leaving without a capsule open is not called a direct send or a pull", () => {
  assert.deepEqual(kinds(tx(out("1", CONTRACTS.Pinnacle), into("1", BOB))), ["stock_release"]);
});
test("unsold capsules destroyed by the treasury are capsule burns, not pin burns", () => {
  const actions = classifyTransaction(tx(
    [typeId("PackNFT", "Withdraw"), { id: u64("1"), from: addr(CONTRACTS.PackNFT) }], [typeId("PackNFT", "NFT.ResourceDestroyed"), { id: u64("1") }]));
  assert.deepEqual(actions, [{ kind: "capsule_burn", id: "1", from: CONTRACTS.PackNFT, stock: true }]);
});
test("a withdraw with no destination stays visible as unresolved", () => {
  assert.deepEqual(kinds(tx(out("1", ALICE))), ["unresolved"]);
});
test("rule 19: the largest UInt64 and exact prices survive decoding as strings", () => {
  assert.equal(decodeCadence(u64("18446744073709551615")), "18446744073709551615");
  assert.equal(decodeCadence({ type: "UFix64", value: "0.10000000" }), "0.10000000");
  assert.throws(() => decodeCadence({ type: "Mystery", value: 5 }), /Cannot decode/);
  assert.equal(decodeCadence(nftType(CAPSULE_TYPE)), CAPSULE_TYPE);
});
test("the signature parser handles nesting, defaults, optionals and comments", () => {
  const src = `access(all) contract C { // event Fake(x: Int)
    access(all) event A(m: {String: [String]}, to: Address?)
    access(all) resource NFT { access(all) event ResourceDestroyed(id: UInt64 = self.id) init() { let s = "}" } }
    access(all) event B() }`;
  assert.deepEqual(parseEvents(src).map((e) => [e.name, e.fields.map((f) => f.name + (f.optional ? "?" : ""))]),
    [["A", ["m", "to?"]], ["NFT.ResourceDestroyed", ["id"]], ["B", []]]);
});
