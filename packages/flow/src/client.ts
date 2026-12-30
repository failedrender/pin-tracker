/** Minimal read-only client for the Flow REST API. */
export const REST_BASE = "https://rest-mainnet.onflow.org/v1";
/** Inclusive number of blocks allowed in one /events request. */
export const MAX_EVENT_RANGE = 250;

export interface RawEvent {
  type: string; transaction_id: string; transaction_index: string; event_index: string; payload: string;
}
export interface TransactionResult {
  block_id: string; status: string; execution: string; error_message?: string; events: RawEvent[];
}

export class FlowHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries network failures, 429 and 5xx with exponential backoff and jitter. Other errors throw at once. */
export async function flowRequest<T>(path: string, init: RequestInit = {}, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    let failure: Error;
    try {
      const res = await fetch(REST_BASE + path, { ...init, signal: AbortSignal.timeout(20_000) });
      if (res.ok) return (await res.json()) as T;
      const body = (await res.text()).slice(0, 300);
      failure = new FlowHttpError(res.status, `Flow ${res.status} for ${path}: ${body}`);
      if (res.status !== 429 && res.status < 500) attempt = attempts;
    } catch (err) {
      failure = err as Error;
    }
    if (attempt >= attempts) throw failure;
    await sleep(Math.random() * Math.min(10_000, 400 * 2 ** attempt));
  }
}

export async function getSealedBlock(): Promise<{ id: string; height: number; timestamp: string }> {
  const [block] = await flowRequest<{ header: { id: string; height: string; timestamp: string } }[]>("/blocks?height=sealed");
  if (!block) throw new Error("Flow returned no sealed block");
  return { ...block.header, height: Number(block.header.height) };
}

export async function getContracts(address: string): Promise<Record<string, string>> {
  const account = await flowRequest<{ contracts?: Record<string, string> }>(`/accounts/${address}?expand=contracts`);
  return Object.fromEntries(Object.entries(account.contracts ?? {})
    .map(([name, code]) => [name, Buffer.from(code, "base64").toString("utf8")]));
}

export const getTransactionResult = (txId: string): Promise<TransactionResult> =>
  flowRequest<TransactionResult>(`/transaction_results/${txId}`);
