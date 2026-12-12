/**
 * A figure that depends on a YNAB rule the lab has not settled yet. The engine refuses to
 * guess (constitution VI): it names the docs/ynab-reference.md row that leaves the case open.
 */
export class UnsettledRule extends Error {
  override readonly name = "UnsettledRule";
  readonly conflict: string;
  constructor(conflict: string, message: string) {
    super(`${message} (unobserved; see ${conflict} in docs/ynab-reference.md)`);
    this.conflict = conflict;
  }
}
