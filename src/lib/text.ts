/** Stable key for a class name, so "RA Vinyasa" and "ra  vinyasa" map to the same list. */
export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Render a UTC ISO time as Bali time (WITA, UTC+8) with an explicit offset. */
export function toBaliIso(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const local = new Date(d.getTime() + 8 * 3600 * 1000);
  return local.toISOString().replace('Z', '').replace(/\.\d{3}$/, '') + '+08:00';
}

export function csvSet(v: string | undefined): Set<string> {
  return new Set((v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
}
