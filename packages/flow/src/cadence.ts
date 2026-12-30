/**
 * JSON-Cadence to plain values. Every number stays a string: IDs are UInt64 and
 * prices are UFix64, and neither fits safely in a JavaScript number.
 */
export type CadenceValue =
  | string | boolean | null | CadenceValue[] | { [key: string]: CadenceValue };

interface Raw { type: string; value?: unknown }

export function decodeCadence(raw: unknown): CadenceValue {
  const { type, value } = raw as Raw;
  switch (type) {
    case "Optional":
      return value === null || value === undefined ? null : decodeCadence(value);
    case "Void":
      return null;
    case "Bool":
      return value as boolean;
    case "Array":
      return (value as unknown[]).map(decodeCadence);
    case "Dictionary":
      return Object.fromEntries((value as { key: unknown; value: unknown }[]).map((p) => [
        String(decodeCadence(p.key)), decodeCadence(p.value),
      ]));
    case "Struct": case "Resource": case "Event": case "Contract": case "Enum":
      return Object.fromEntries((value as { fields: { name: string; value: unknown }[] }).fields
        .map((f) => [f.name, decodeCadence(f.value)]));
    case "Type": {
      const t = (value as { staticType: string | { typeID?: string } }).staticType;
      const id = typeof t === "string" ? t : t.typeID;
      if (!id) throw new Error("Type value has no typeID");
      return id;
    }
    default:
      if (typeof value === "string") return value;
      throw new Error(`Cannot decode Cadence type "${type}"`);
  }
}

export const decodePayload = (base64: string): { [key: string]: CadenceValue } =>
  decodeCadence(JSON.parse(Buffer.from(base64, "base64").toString("utf8"))) as { [key: string]: CadenceValue };
