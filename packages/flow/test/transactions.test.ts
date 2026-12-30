/** Phase 1 acceptance: six real mainnet transactions, saved unmodified in ./fixtures. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DUC_VAULT_TYPE, classifyTransaction, type TransactionResult } from "../src/index.ts";

const classify = (tx: string) => classifyTransaction(
  (JSON.parse(readFileSync(new URL(`./fixtures/${tx}.json`, import.meta.url), "utf8")) as TransactionResult).events);

test("a5699596: one sealed capsule sale for $70, not a pin sale", () => {
  assert.deepEqual(classify("a5699596651a1ab4069798c0f526a1e8a1aa652e91206242c95ba41a2e89d53d"), [{
    kind: "sale", asset: "capsule", id: "65970700484817", listingId: "211106235374463", price: "70.00000000",
    paymentType: DUC_VAULT_TYPE, seller: "0x5f71947aea94eb43", buyer: "0xab2092d281a9248b",
  }]);
});

test("61f50781: one pin listing for $37", () => {
  assert.deepEqual(classify("61f50781684f19714724f3d2b7a0cee8e6744d89ac4bc012eb24c89629795c02"), [{
    kind: "listing", asset: "pin", id: "239693537694332", listingId: "152832119094955", seller: "0xab2092d281a9248b",
    price: "37.00000000", paymentType: DUC_VAULT_TYPE, expiry: "1801199589",
  }]);
});

test("a37abc0a: one trade and no direct sends", () => {
  const actions = classify("a37abc0a3ef33ac41ce6a3a37de0e1e6005a2e1d71ec0b4527d21cbc34b643ea");
  assert.equal(actions.length, 1);
  const [trade] = actions;
  assert.ok(trade?.kind === "trade");
  assert.equal(trade.proposalId, "179220398156538");
  assert.equal(trade.offered.length + trade.accepted.length, 5); // all five pins that moved
});

test("45b0c4b4: 13 recasts by one wallet", () => {
  const actions = classify("45b0c4b420b20bf1941a598e73a9f064d4c0a3bcc3ce88c070f9ba366a0bb9c4");
  assert.equal(actions.length, 13);
  assert.ok(actions.every((a) => a.kind === "burn" && a.reason === "recast" && !a.admin && a.from === "0x047e301bcccd9b2b"));
  assert.equal(new Set(actions.map((a) => a.kind === "burn" && a.id)).size, 13);
});

test("73432c63: one capsule pull, not a mint", () => {
  assert.deepEqual(classify("73432c63e990f950c310afb764ed9d55fd1535164c9838fe4acf11db40049f6c"), [
    { kind: "capsule_open", id: "92358979556902" },
    { kind: "capsule_pull", id: "148434072579545", capsuleIds: ["92358979556902"], to: "0x5dc50be0d8ba5921" },
  ]);
});

test("bb484d41: one mint in edition 3004", () => {
  assert.deepEqual(classify("bb484d412cbf549ab0a09e7b3bcd12c1e10bf8e4f469409de26333a5d03c3b35"), [
    { kind: "mint", id: "18691700504982", editionId: "3004", serial: null, to: "0x624d7bdcd1caf21a", stock: false },
  ]);
});
