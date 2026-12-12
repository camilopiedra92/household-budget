# Changelog

All notable changes to this preset are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [2.0.0] - 2026-12-01

A lean cadence: fewer tasks, one review per story that ends, and a feature
close that runs converge and the whole-branch review once each. The
fragments total 115 lines, against 1.2.0's 331.

### Changed

- `speckit.tasks`: a story with logic is laid out as one task per slice of
  behaviour, listing the ids of the cases it covers and their test file,
  replacing 1.1.0's test task and implementation task per case. A test core
  would add, such as a contract test, is a case of its slice. Each story's
  close is `with review` unless the feature has a single story.
- `speckit.implement`: each task is committed when its cases pass, and a
  story's diff runs from its first task's parent to the last commit before
  its review. A story's close reviews that diff in a fresh context with two
  verdicts (meets the acceptance scenarios; is correct), reproduces each
  finding, fixes HIGH and MEDIUM behind a regression test, fixes a LOW when
  its fix changes no behaviour and otherwise closes it with its reason,
  re-checks only the fixes' diff, and stops after two rounds. The owner's
  list holds only decisions: findings still open, fixes that would decide
  behaviour the spec did not, and converge's gaps that are `unrequested` or
  would decide such behaviour.
- The feature's close runs the full checks, converge once, one whole-branch
  review with one fix round, and the full checks again, then reports each
  finding and the owner's list.
- `speckit.converge`: leaves the close tasks out of its inventory and hands
  back to the feature's close.

### Removed

- The `speckit.specify` and `speckit.plan` fragments: the owner approves the
  spec and the plan by running the next command.
- The `## Review findings` table in `tasks.md`, the origin check in a
  temporary worktree, the throwaway-index diff base, the endings by kind and
  the combined-diff review.
- From this repository: the behaviour eval and its scoring
  (`tests/eval.sh`, `tests/score.sh`, their tests and fixtures). Each rule
  now names its source in the README instead (constitution 2.0.0).

### Moving from 1.2.0

`specify preset update feature-cadence --from
https://github.com/camilopiedra92/spec-kit-preset-feature-cadence/archive/refs/tags/v2.0.0.zip`.
A feature already in progress is best finished on 1.2.0; finished features'
`tasks.md`, with their `## Review findings` tables, stay as they are.

## [1.2.0] - 2026-12-01

### Changed

- The project's own rules now decide, under the constitution's principle IV
  (1.2.0): which tests run after a task or a refactoring step, how a
  regression test's failure is judged, and which code deserves a test. The
  fragments name each as the project's, and keep 1.1.0's text as the default
  for a project that states no such rule: every test exercising the changed
  code; an assertion or the unhandled error named; logic of its own, not
  wiring, getters, wrappers or one-line delegations. A regression test's own
  import, collection or syntax error is never a reproduction. Deferral at the
  feature's start judges the failure as its reproduction was.

## [1.1.0] - 2026-12-01

### Changed

- `speckit.tasks`: a story with logic is laid out as its test list, each case
  a test task immediately followed by its implementation task (Kent Beck's
  Canon TDD), replacing all of a story's test tasks first; so is a
  Foundational phase with logic, and neither runs tasks in parallel. An empty
  `## Review findings` section follows `Close the feature`.
- `speckit.implement`: tasks run in that order. Every finding is reproduced
  before any fix and ends by kind, the first that applies: dismissed with its
  reason, deferred when its regression test fails the same way at the
  feature's start, a decision for the owner, or fixed at any severity.
  Severity is the implementer's, from the reproduced impact, and gates no
  ending; an origin that cannot be decided at the feature's start ends as a
  decision. Findings are fixed one at a time: a fix is done when its test
  passes and the fast checks fail on nothing but the other open findings'
  regression tests, and is undone after a second failed attempt. A converge
  gap that is an open finding's defect joins it on the owner's list. One review of the combined fix diff, against
  a base tree recorded before the first fix, replaces the scoped check per
  fix. Every finding is a row of `## Review findings`.
- `speckit.implement`: "the tests it touches" means every test that
  exercises the changed code, not only the edited test files; a story's close
  marks its close task only after its review.
- The eval's core arm runs `/speckit-converge` and `/speckit-implement` after
  implement, as the owner's route does.

### Not measured

- No eval ran for this release, on the owner's decision of 2026-12-01; the
  README records each changed rule and the metric the next eval uses.

## [1.0.2] - 2026-12-01

### Fixed

- `speckit.implement`: the fresh context that runs `/speckit-converge` sets
  `SPECIFY_FEATURE_DIRECTORY` to the feature's directory. 1.0.1 only handed
  it the directory, which converge's scripts never read: they resolve the
  feature from that variable or `.specify/feature.json`, so a `feature.json`
  naming another feature sent converge to the wrong one.

### Changed

- `speckit.tasks`: `Close the feature` sits after the final phase and before
  the sections that follow the phases; the convergence phase converge appends
  at the file's end belongs to that close, and implement sorts it there.

Both from the review of dotfiles #177. Like 1.0.1's two entries, which said
they kept each rule's meaning and in fact changed where the close sits and
what converge is given, these change behaviour; none was re-run, on the
owner's decision to run no more evals.

## [1.0.1] - 2026-12-01

### Changed

- `speckit.tasks`: the feature's close comes after the final phase, and the
  tasks converge appends at that close land below it; it no longer claims to
  be the file's last task.
- `speckit.implement`: the fresh context that runs `/speckit-converge` is
  given the feature's directory.

Both from the review of dotfiles #176; wording that keeps each rule's
meaning, not re-run.

## [1.0.0] - 2026-12-01

### Added

- Fragments for `speckit.specify` and `speckit.plan`: a summary of ten lines
  or fewer and a stop for the owner's approval.
- Fragment for `speckit.tasks`: test tasks first for a story with logic, a
  close task per story marked with or without review, and one feature close.
- Fragment for `speckit.implement`: the checks inside a story and at its
  close, the feature's close in a fixed order, how a finding ends, and the
  reviewer's brief.
- Fragment for `speckit.converge`: once per feature, handed back to the close.
- `tests/compose.sh`, `tests/compose-test.sh`, `tests/eval.sh`,
  `tests/score.sh` and their tests; CI on Spec Kit 1.4.6 and weekly on latest.
