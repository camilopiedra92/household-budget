# 0007. Where YNAB's client code stands in the order of evidence

- Status: accepted, 2026-12-20. Feature 002,
  [research R0](../../specs/002-engine-complete/research.md#r0-where-ynabs-client-code-stands-in-the-order-of-evidence).

## Context

Constitution VI ranks the evidence for a YNAB behaviour, highest first:

1. YNAB's own figures and the Lab plan.
2. support.ynab.com.
3. The independent analysis's level-A rules.
4. The independent analysis's level-B and level-C rules.

Feature 002 also read YNAB's web-client code, from the independent analysis's evidence
(`wrapper.pretty.js`). The constitution does not name that source. Every later feature that
mirrors YNAB (screens, flows, sync) will read it again, so its rank has to be fixed once.

## Options

1. **Rank it with the level-A rules (item 3).** It is a primary hypothesis where the article is
   silent and yields to the article where they disagree. Only YNAB's figures or the Lab
   settle it.
2. **Rank it with YNAB's own figures (item 1).** It is YNAB's own code, but a server rule can
   override what the client does, and code read is not behaviour observed.
3. **Leave it out.** That throws away the most precise source there is for how YNAB names,
   orders and rounds things.

## Outcome

Option 1. Each rule written from client code is labelled in the spec, research and
[register](../ynab-reference.md) as one of:

- **settled**: an oracle or the Lab agrees;
- **hypothesis**: named with the oracle or Lab question that settles it;
- **conflict**: named with the source that wins meanwhile.

A hypothesis is never written as a finding.

## Consequences

- Feature 002 found client code that only serialises a figure the server computed. The
  loan estimate's `Math.round` is one example (research R9). Such code decides nothing about
  the rule. The Lab and the real plans settled the rounding, and later features check a client
  computation the same way before adopting it.
- Interface features (003 to 006) may cite client code for a screen's behaviour as a
  hypothesis, and settle it in the web app on the Lab plan.
