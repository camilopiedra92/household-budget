/**
 * A list with one item moved after another, or first when no item is `after`. The caller numbers
 * the result and writes the numbers that changed (feature 004, research R6 and R7).
 */
export function withMoved<T>(
  items: readonly T[],
  isMoved: (item: T) => boolean,
  isAfter: (item: T) => boolean,
): T[] {
  const rest = items.filter((item) => !isMoved(item));
  const at = rest.findIndex(isAfter) + 1;
  return [...rest.slice(0, at), ...items.filter(isMoved), ...rest.slice(at)];
}
