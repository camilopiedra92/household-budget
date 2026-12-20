/**
 * Entry order between two ids (docs/decisions/0005): one device's monotonic UUIDv7 ids sort in
 * the order they were entered, and any ids in a stable order the same everywhere. Hex order:
 * lowercased, since an id may arrive in uppercase while the server's uuid column returns
 * lowercase; and not localeCompare, which follows the locale.
 */
export function byId(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}
