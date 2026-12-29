const withoutExtension = (file: string) => file.replace(/\.[^./]+$/, '');
const baseName = (file: string) => withoutExtension(file).split('/').pop() ?? '';

export const titleize = (slug: string) =>
  slug
    .split(/[-_]/g)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

/** Lowercase letters, digits and dashes only, safe in any URL. */
export function slugify(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The last number in a file name is the frame number: "RR (1).jpg" is frame 01. */
export function frameNumber(file: string) {
  const digits = baseName(file).match(/\d+/g)?.pop();
  return digits?.padStart(2, '0');
}

export function photoTitle(file: string, metadata: { alt?: string; location?: string }) {
  if (metadata.alt) return metadata.alt;
  const frame = frameNumber(file);
  if (metadata.location) return frame ? `${metadata.location}, ${frame}` : metadata.location;
  return frame ? `Frame ${frame}` : titleize(baseName(file));
}

/** Short names for photograph pages, unique within one roll. */
export function photoKeys(files: string[]) {
  const used = new Set<string>();
  return files.map((file) => {
    const base = slugify(withoutExtension(file)) || 'photo';
    let key = base;
    for (let copy = 2; used.has(key); copy += 1) key = `${base}-${copy}`;
    used.add(key);
    return key;
  });
}

/** Film scanners write their own name and the scan date where a camera would. */
export function isScanner(device?: string) {
  return /scanner|noritsu|frontier|fuji photo film|pakon|coolscan|epson|plustek|opticfilm|reflecta|flextight|silverfast/i.test(device ?? '');
}

type RollOrder = { title: string; latest: string; featured: boolean };

/** `latest` is a date such as "2026-07", "2008" or empty when unknown. */
export function compareRolls(a: RollOrder, b: RollOrder) {
  return Number(b.featured) - Number(a.featured)
    || (a.latest === b.latest ? 0 : a.latest < b.latest ? 1 : -1)
    || a.title.localeCompare(b.title, undefined, { numeric: true });
}

/** Later sources win. An empty string clears a label; a missing value leaves it alone. */
export function mergeLabels<T extends object>(...sources: Array<T | undefined>): T {
  const present = sources.flatMap((source) => Object.entries(source ?? {}).filter(([, value]) => value !== undefined));
  return Object.fromEntries(present) as T;
}
