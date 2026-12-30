import "server-only";
import { connect, type Db } from "@pin-tracker/db";

// Development reloads modules, so keep one pool on the global object.
const store = globalThis as typeof globalThis & { __db?: Db };
export const db = (): Db => (store.__db ??= connect(process.env.DATABASE_URL, 4));
