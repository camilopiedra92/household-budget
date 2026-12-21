# Contract: Migration Additions

`pnpm migrate` and `pnpm reconcile` are unchanged in their use ([feature 002](../../002-engine-complete/contracts/migration-cli.md)).

**`migrate`** now also carries:

- for each transaction: `import_id`, `import_payee_name`, `import_payee_name_original`,
  `matched_transaction_id` and `approved`;
- each matched partner, read from the API's delta of deleted transactions (R13);
- the IS rules implied by imported transactions whose payee's name differs from the imported name, the
  latest correction winning.

**`reconcile`** now also reports:

- every difference in those fields;
- the count of matched partners it could not read;
- the implied rules, as `rules: N implied (YNAB's API publishes no CONTAINS rule, hand-made IS rule or
"don't rename" setting: copy them from Manage Payees at cutover)`;
- whether YNAB's API listed a Credit Card Interest category (R15).

A new check, `reconcile --resend-imports`, re-sends every carried import id through
`importTransactions` in a dry run, and expects 0 created (SC-001).

As built (T048): `reconcile` reads YNAB's transactions history beside the plan, both at the
export's server knowledge or exit 3. Each partner differing, held by one side only, or each resent
import id the plan would create or match, is a difference line (`partner <id>`, `import <account>
<import id>, resent, duplicate, created`). Before the total it prints `partners: N unread`, the
rules line above and, with `--resend-imports`, `imports resent: N`. The Credit Card Interest
category is compared as a category either side holds.
