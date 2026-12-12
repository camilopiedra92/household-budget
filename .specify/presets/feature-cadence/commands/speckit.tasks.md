## Feature cadence

The feature-cadence preset adds this section. It overrides anything above
that it contradicts; where the project's constitution says otherwise, the
constitution wins.

- **Tests for logic.** This replaces "Tests are OPTIONAL" above: code with
  logic of its own gets tests. Which code that is, is the project's rule;
  when the project states none, the default is a branch, a computation, a
  parse or a state change, and not wiring, getters, wrappers or one-line
  delegations. A story with no such code gets tasks that list no cases.
- **One task per slice.** For a story with logic, this replaces "Within each
  story: Tests (if requested) → Models → Services → Endpoints → Integration"
  above: each task is one slice of behaviour, one acceptance scenario or a
  few related ones, and holds whatever code that slice needs. Its path is the
  code; below it, it lists the ids of the cases it covers and their test
  file. No case is a task of its own apart from its code, and a test the
  rules above would add, such as a contract test, is a case of the slice
  whose code it tests: `/speckit-implement` writes each case's test first.
  For example:

  ```markdown
  - [ ] T012 [US1] Reject an expired token in src/auth/token.py
        Cases (tests/auth/test_token.py): US1-AS2 expired → 401; EC-003 expiring now → 401
  ```

- **In order.** No task inside a story is marked `[P]`, and each story's
  parallel example says it has none.
- **Closes.** Each story's phase ends with `Close US<n> with review`, or
  `Close US<n> without review` when the feature has a single story. After the
  final phase, before the sections that follow the phases, comes
  `Close the feature`, with no story label. A close task names no file: the
  one exception to the "Checklist Format (REQUIRED)" above. What a close
  runs belongs to `/speckit-implement`.
