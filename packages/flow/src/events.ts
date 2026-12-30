import { CAPSULE_TYPE, PIN_TYPE } from "../contracts.ts";
import { decodePayload, type CadenceValue } from "./cadence.ts";
import { MAX_EVENT_RANGE, flowRequest, type RawEvent } from "./client.ts";
import { INDEXED_EVENTS } from "./spec-events.ts";

export interface ChainEvent {
  txId: string; txIndex: number; index: number; height: number; time: string;
  type: string; data: { [key: string]: CadenceValue };
}
export interface EventRange { from: number; to: number; endTime: string; events: ChainEvent[] }

interface EventBlock { block_height: string; block_timestamp: string; events?: RawEvent[] }

/** Run jobs with a fixed number in flight. The first failure rejects the whole set. */
export async function pool<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; results[i] = await work(items[i]!); }
  }));
  return results;
}

/**
 * Flow answers 200 with fewer blocks when a node has not caught up. Accepting that
 * would leave a permanent gap, so every height must be present.
 */
export function assertComplete(type: string, from: number, to: number, blocks: { block_height: string }[]): void {
  const heights = new Set(blocks.map((b) => Number(b.block_height)));
  for (let h = from; h <= to; h++) {
    if (!heights.has(h)) throw new Error(`Incomplete response for ${type}: block ${h} missing from ${from}-${to}`);
  }
}

/** All indexed events in an inclusive block range, in chain order. */
export async function fetchRange(from: number, to: number, concurrency = 8): Promise<EventRange> {
  if (to < from || to - from + 1 > MAX_EVENT_RANGE) throw new Error(`Bad range ${from}-${to}`);
  let endTime = "";
  const perType = await pool(INDEXED_EVENTS, concurrency, async (type) => {
    const blocks = await flowRequest<EventBlock[]>(`/events?type=${type}&start_height=${from}&end_height=${to}`);
    assertComplete(type, from, to, blocks);
    endTime ||= blocks.find((b) => Number(b.block_height) === to)!.block_timestamp;
    return blocks.flatMap((b) => (b.events ?? []).map((e): ChainEvent => ({
      txId: e.transaction_id, txIndex: Number(e.transaction_index), index: Number(e.event_index),
      height: Number(b.block_height), time: b.block_timestamp, type: e.type, data: decodePayload(e.payload),
    })));
  });
  const events = perType.flat()
    // The storefront is shared. Other collections never reach the database.
    .filter((e) => e.data.nftType === undefined || e.data.nftType === PIN_TYPE || e.data.nftType === CAPSULE_TYPE)
    .sort((a, b) => a.height - b.height || a.txIndex - b.txIndex || a.index - b.index);
  return { from, to, endTime, events };
}
