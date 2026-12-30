/** Canonical production origin of the Flamme documentation site. */
export const SITE_ORIGIN = 'https://flamme.hebilicious.workers.dev';

function unquoteFrontMatterValue(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1);
  }
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replaceAll("''", "'");
  }
  return raw;
}

/** Parses leading YAML-style `key: value` front matter into a field map and body offset. */
export function parseFrontMatterFields(
  source: string,
): { readonly fields: ReadonlyMap<string, string>; readonly bodyStart: number } | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(source);
  if (match === null) return null;
  const fields = new Map<string, string>();
  for (const line of (match[1] ?? '').split(/\r?\n/u)) {
    const pair = /^([a-z]+):\s*(.*)$/u.exec(line.trim());
    if (pair !== null) {
      fields.set(pair[1] ?? '', unquoteFrontMatterValue((pair[2] ?? '').trim()));
    }
  }
  return { fields, bodyStart: match[0].length };
}
