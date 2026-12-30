import { CONTRACTS } from "../contracts.ts";
import { decodeCadence, type CadenceValue } from "./cadence.ts";
import { flowRequest, getSealedBlock } from "./client.ts";
import { pool } from "./events.ts";

type Obj = { [key: string]: CadenceValue };

/** Contract state is only readable for recent blocks (under about 1,000 back). */
export async function runScript(cadence: string, args: unknown[], height: number): Promise<CadenceValue> {
  const result = await flowRequest<string>(`/scripts?block_height=${height}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      script: Buffer.from(cadence).toString("base64"),
      arguments: args.map((a) => Buffer.from(JSON.stringify(a)).toString("base64")),
    }),
  });
  return decodeCadence(JSON.parse(Buffer.from(result, "base64").toString("utf8")));
}

const IMPORT = `import Pinnacle from ${CONTRACTS.Pinnacle}\n`;
const CATALOG = `${IMPORT}
access(all) fun main(): {String: AnyStruct} {
    return {
        "series": Pinnacle.getAllSeries(), "sets": Pinnacle.getAllSets(), "shapes": Pinnacle.getAllShapes(),
        "editionTypes": Pinnacle.getAllEditionTypes(), "latestEditionID": Pinnacle.getLatestEditionID()
    }
}`;
const EDITIONS = `${IMPORT}
access(all) fun main(from: Int, to: Int): [Pinnacle.Edition] {
    let out: [Pinnacle.Edition] = []
    var i = from
    while i <= to {
        if let e = Pinnacle.getEdition(id: i) { out.append(e) }
        i = i + 1
    }
    return out
}`;
const SUM_MINTED = `${IMPORT}
access(all) fun main(from: Int, to: Int): UInt64 {
    var sum: UInt64 = 0
    var i = from
    while i <= to {
        if let e = Pinnacle.getEdition(id: i) { sum = sum + e.numberMinted }
        i = i + 1
    }
    return sum
}`;
const PINS = `${IMPORT}
access(all) fun main(ids: [UInt64], owners: [Address]): [{String: AnyStruct}] {
    let out: [{String: AnyStruct}] = []
    var i = 0
    while i < ids.length {
        if let col = getAccount(owners[i]).capabilities.borrow<&Pinnacle.Collection>(Pinnacle.CollectionPublicPath) {
            if let p = col.borrowPinNFT(id: ids[i]) {
                out.append({"id": p.id, "editionID": p.editionID, "serial": p.serialNumber, "maturity": p.getMaturityDate()})
            }
        }
        i = i + 1
    }
    return out
}`;

export interface Catalog { height: number; series: Obj[]; sets: Obj[]; shapes: Obj[]; editionTypes: Obj[]; editions: Obj[] }

const PAGE = 100;
const pages = (last: number): [number, number][] =>
  Array.from({ length: Math.ceil(last / PAGE) }, (_, i) => [i * PAGE + 1, Math.min((i + 1) * PAGE, last)]);
const ints = (range: [number, number]) => range.map((n) => ({ type: "Int", value: String(n) }));

/** The whole catalog, every part read at one block height. */
export async function readCatalog(concurrency = 8): Promise<Catalog> {
  const height = (await getSealedBlock()).height - 2; // let slower nodes catch up
  const base = (await runScript(CATALOG, [], height)) as Obj;
  const editions = await pool(pages(Number(base.latestEditionID)), concurrency,
    async (range) => (await runScript(EDITIONS, ints(range), height)) as Obj[]);
  return {
    height, editions: editions.flat(), series: base.series as Obj[], sets: base.sets as Obj[],
    shapes: base.shapes as Obj[], editionTypes: base.editionTypes as Obj[],
  };
}

/** Total minted across editions 1..last, added up by the contract at one block. */
export async function sumMinted(last: number, height: number): Promise<bigint> {
  const parts = await pool(pages(last), 8, async (r) => BigInt((await runScript(SUM_MINTED, ints(r), height)) as string));
  return parts.reduce((a, b) => a + b, 0n);
}

export interface PinDetails { id: string; editionId: string; serial: string | null; maturity: string | null }

/** Look up pins in the wallets we believe hold them. Pins that have moved are left out. */
export async function readPins(pins: { id: string; owner: string }[], height: number): Promise<PinDetails[]> {
  const found = (await runScript(PINS, [
    { type: "Array", value: pins.map((p) => ({ type: "UInt64", value: p.id })) },
    { type: "Array", value: pins.map((p) => ({ type: "Address", value: p.owner })) },
  ], height)) as Obj[];
  return found.map((p) => ({
    id: p.id as string, editionId: p.editionID as string, serial: p.serial as string | null, maturity: p.maturity as string | null,
  }));
}
