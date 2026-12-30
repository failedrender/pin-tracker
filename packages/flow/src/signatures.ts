/** Reads event declarations out of Cadence source, including events nested in resources. */
export interface EventField { name: string; type: string; optional: boolean }
export interface EventSignature { name: string; fields: EventField[] }

/** Blank out comments and string contents so braces inside them are not counted. */
function clean(source: string): string {
  return source.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m[0] === '"' ? '""' : " "));
}

function splitTopLevel(list: string): string[] {
  const out: string[] = [];
  let depth = 0, current = "";
  for (const c of list) {
    if ("([{<".includes(c)) depth++;
    if (")]}>".includes(c)) depth--;
    if (c === "," && depth === 0) { out.push(current); current = ""; } else current += c;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

export function parseEvents(source: string): EventSignature[] {
  const text = clean(source);
  const events: EventSignature[] = [];
  const scopes: (string | null)[] = [];
  let pending: string | null = null;
  const token = /\b(contract|resource|struct|attachment)\s+(?:interface\s+)?([A-Za-z_]\w*)|\bevent\s+([A-Za-z_]\w*)\s*\(|[{}]/g;
  for (let m = token.exec(text); m; m = token.exec(text)) {
    if (m[0] === "{") { scopes.push(pending); pending = null; }
    else if (m[0] === "}") scopes.pop();
    else if (m[3]) {
      let depth = 1, i = token.lastIndex;
      for (; i < text.length && depth > 0; i++) {
        if (text[i] === "(") depth++;
        else if (text[i] === ")") depth--;
      }
      const fields = splitTopLevel(text.slice(token.lastIndex, i - 1)).map((raw) => {
        const [name = "", ...rest] = raw.split(":");
        const type = rest.join(":").split("=")[0]!.replace(/\s+/g, " ").trim();
        return { name: name.trim().split(/\s+/).at(-1)!, type, optional: type.endsWith("?") };
      });
      // scopes[0] is the contract itself; anything deeper is a nested type.
      const path = scopes.slice(1).filter((s): s is string => s !== null);
      events.push({ name: [...path, m[3]].join("."), fields });
      token.lastIndex = i;
    } else pending = m[2]!;
  }
  return events;
}
