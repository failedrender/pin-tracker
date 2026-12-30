/** Phase 1: confirm each contract is deployed and compare its events with section 2 of the spec. */
import { CONTRACTS, SPEC_EVENTS, WATCHED_INACTIVE, getContracts, getSealedBlock, parseEvents } from "../src/index.ts";

const block = await getSealedBlock();
console.log(`Flow mainnet, sealed block ${block.height} (${block.timestamp})\n`);

const all: Record<string, string> = { ...CONTRACTS, ...WATCHED_INACTIVE };
const addresses = [...new Set(Object.values(all))];
const accounts = new Map(await Promise.all(addresses.map(async (a) => [a, await getContracts(a)] as const)));

const problems: string[] = [];
console.log("CONTRACTS");
for (const [name, address] of Object.entries(all)) {
  const found = accounts.get(address)?.[name] !== undefined;
  console.log(`  ${found ? "ok     " : "MISSING"} ${address} ${name}`);
  if (!found) problems.push(`${name} is not deployed at ${address}`);
}

for (const contract of [...new Set(SPEC_EVENTS.map((e) => e.contract))]) {
  const source = accounts.get(CONTRACTS[contract])?.[contract];
  if (!source) continue;
  const wanted = SPEC_EVENTS.filter((e) => e.contract === contract);
  const onChain = parseEvents(source);
  console.log(`\n${contract.toUpperCase()} EVENTS (* = in spec)`);
  for (const event of onChain) {
    const spec = wanted.find((e) => e.name === event.name);
    console.log(`  ${spec ? "*" : " "} ${event.name}(${event.fields.map((f) => `${f.name}: ${f.type}`).join(", ")})`);
    if (!spec?.fields) continue;
    const actual = event.fields.map((f) => f.name + (f.optional ? "?" : "")).join(", ");
    if (actual !== spec.fields.join(", ")) problems.push(`${contract}.${event.name}: spec has (${spec.fields.join(", ")}), chain has (${actual})`);
  }
  for (const spec of wanted) {
    if (!onChain.some((e) => e.name === spec.name)) problems.push(`${contract}.${spec.name} is in the spec but not on-chain`);
  }
}

console.log(problems.length ? `\nFAIL: ${problems.length} difference(s)\n  ${problems.join("\n  ")}` : "\nPASS: every contract exists and every spec event matches");
process.exitCode = problems.length ? 1 : 0;
