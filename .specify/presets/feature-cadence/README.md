# spec-kit-preset-feature-cadence

A [Spec Kit](https://github.com/github/spec-kit) preset for building a
feature with a coding agent: tasks as test-first slices, one fresh review per
story that ends, and a feature close that runs converge and a whole-branch
review once each. It appends to three core commands and replaces nothing, so
upstream changes to the rest of each keep arriving:

- `/speckit-tasks` requires tests for code with logic of its own, lays out a
  story as one task per slice of behaviour listing the cases it covers, marks
  nothing `[P]` inside a story, and ends each story and the feature with a
  close task.
- `/speckit-implement` builds each case test-first by the project's own test
  rules, commits each task, and closes a story with the fast checks and one
  review of that story's diff in a fresh context: findings reproduced before
  they are rated, HIGH and MEDIUM fixed behind a regression test, LOW fixed
  when its fix changes no behaviour and otherwise closed with its reason, only
  the fixes re-checked, at most two rounds. The feature's close runs the full
  checks, converge once, one whole-branch review with one fix round, and
  reports what needs the owner's decision.
- `/speckit-converge` runs once per feature, from that close, and hands back
  to it.

## When to use it

- A project where one person approves what an agent builds, and wants each
  story reviewed while its diff is small.
- A project where usage matters: no review repeats on the same diff, and
  converge runs once.

## When not to use it

- A bug fix or a change of a file or two: Spec Kit itself is too much for it.
- A project whose constitution or team process fixes a different review or
  test cadence: the constitution wins over this preset, so the two would only
  disagree on paper.

Verified with the Claude Code integration only. The fragments are plain
Markdown and should compose for any integration that registers command
overrides, but that is not tested.

## Install

```bash
specify preset add --from https://github.com/camilopiedra92/spec-kit-preset-feature-cadence/archive/refs/tags/v2.0.0.zip
```

To move a project to a newer release:
`specify preset update feature-cadence --from <that tag's zip URL>`. From
1.2.0, see the [changelog](CHANGELOG.md).

It stacks with presets on other commands, such as
[spec-kit-preset-constitution-authoring](https://github.com/camilopiedra92/spec-kit-preset-constitution-authoring).
It requires Spec Kit 1.4.6 or later.

The checks it names come from the project's agent context file (`CLAUDE.md`,
`AGENTS.md`): the full checks can be the command CI runs, and the fast checks
the same command with the long-running tests left out, for example. A project
that names no fast command runs the full checks at every story's close.

Once any preset is installed, Spec Kit's bash scripts resolve templates with
`python3` and PyYAML. If the `python3` on your PATH lacks PyYAML, point
`SPECKIT_PYTHON_EXECUTABLE` at one that has it — the specify CLI's own uv tool
environment does: `$(uv tool dir)/specify-cli/bin/python`.

## Verified

`tests/check.sh` is what CI runs: shellcheck and shfmt, `tests/compose-test.sh`
and `tests/compose.sh`. `compose.sh` installs the preset from a tag-shaped
archive into a scratch project with the real CLI and checks that each of the
three skills keeps its core body verbatim and its own description, and ends
with its fragment; and that core still says each passage a fragment refers to
(`tests/anchors.tsv`). CI runs it against the pinned Spec Kit release (1.4.6)
on every pull request and push to `main`, and against the latest release
weekly.
`compose-test.sh` breaks a copy of the preset in eleven ways and checks that
`compose.sh` refuses each for its own reason.

What the agent does with the fragments is not tested here: 2.0.0 has not yet
run a feature in a project that installs it.

## Sources

Each rule and what it rests on, read 2026-12-01 unless noted.

**Tests first, one slice at a time** (`speckit.tasks`, `speckit.implement`).
Kent Beck, "Canon TDD" (newsletter.kentbeck.com/p/canon-tdd): one test at a
time, since writing every test before any passes lets the first reshape what
the rest assumed; hence a task per slice, not all of a story's tests first,
and no `[P]` inside a story. Matt Pocock, "TDD skill"
(aihero.dev/skill-test-driven-development-claude-code): one test, one
implementation, repeat, in vertical slices. Simon Willison, "Red/green TDD"
(simonwillison.net/guides/agentic-engineering-patterns/red-green-tdd/): an
agent's test is trusted once seen failing. "On the risk of coding before
testing" (arXiv 2607.05139): tests generated after faulty code detect fewer of
its faults than tests generated independently of it; hence the cases come from
the spec, listed in the task before its code. The default for which code gets
a test, for a project that states none: the JUnit FAQ
(junit.org/junit4/faq.html), "if it can't break on its own, it's too simple
to break": a getter, a setter without validation, a method that only
forwards its parameters; hence logic of its own, and not wiring, getters,
wrappers or one-line delegations.

**The checks, named by the project** (`speckit.implement`). Anthropic, Claude
Code best practices (code.claude.com/docs/en/best-practices): "the single most
useful line in your CLAUDE.md is the command that runs it"; hence the fast and
full checks are the commands the agent context file names. The fast checks at
a story's close and the full checks only at the feature's: observed in the
author's history, an archived test-first preset that ran the suite per case
spent 3 to 8.5 times the tokens with no gain (cited since 1.0).

**One review per story, of its diff only** (`speckit.implement`). Chroma,
"Context Rot" (trychroma.com/research/context-rot): all 18 models tested lose
accuracy as input grows, so a story's diff is reviewed better than a whole
feature's. Google, "Small CLs"
(google.github.io/eng-practices/review/developer/small-cls.html): small
changes are reviewed more thoroughly. Superpowers, "subagent-driven-development"
(github.com/obra/superpowers, skills/subagent-driven-development): a fresh
subagent per task, a commit per task, reviews with a spec-compliance verdict
and a quality verdict, then one final review of the whole branch with a single
fix wave; hence the two verdicts, the commit per task and the feature's
whole-branch review. A feature with one story skips the story review because
the whole-branch review covers the same diff. That no review runs twice on one
diff is this preset's inference from Anthropic's observation below: a reviewer
asked to find problems "will always find something", so a second review of a
diff already reviewed adds findings without a bar for ending them.

**Reproduce before rating; fix by severity; a review ends**
(`speckit.implement`). BMAD, "Review a Change"
(docs.bmad-method.org/build/review-a-change/): verify the claimed failure
before rating it. Anthropic, Claude Code best practices
(code.claude.com/docs/en/best-practices): a fresh reviewer helps, and one asked
to find problems "will always find something"; hence a bar (HIGH and MEDIUM
fixed) and a limit. Google, "The Standard of Code Review"
(google.github.io/eng-practices/review/reviewer/standard.html): approve once a
change improves code health even if it is not perfect, and a comment marked
"Nit:" is the author's to take or leave; hence a LOW finding never blocks.
"How Many Tries Does It Take? Iterative Self-Repair in LLM Code Generation"
(arXiv 2604.10508): "Most gains concentrate in the first two rounds"; hence
two rounds. Kent Beck, "test && commit || revert" (2018; his post did not
load here, read as described by David Tanzer, davidtanzer.net, 2019): code
that fails its tests is reverted, not kept; hence a fix still failing after
the last round is undone and the checks stay green. Kent Beck, "Augmented
Coding: Beyond the Vibes" (tidyfirst.substack.com): an agent deleting or
disabling tests is a warning sign; hence the reviewer reports each test
deleted, skipped or weakened. The re-check of the fixes' diff only: Cursor's
Bugbot (cursor.com/blog/bugbot-updates-june-2026) reviews what changed since
the last review (read for 1.1.0).

**The owner's list holds only decisions.** Observed in this repository's
feature 004: its first foundational close sent three LOW findings to the
owner's list, and none needed the owner (a later task covered one, one was
not a defect, one was an untracked local directory).

**What converge finds, and what it leaves out** (`speckit.converge`,
`speckit.implement`). Core's converge builds its intent inventory from the
spec's requirements, success criteria and acceptance scenarios, and from the
plan decisions and principles "that impose buildable obligations"; a close
task is none of these, so it stays out. Core defines an `unrequested` gap as
"work not called for by the spec, plan, or tasks", and Spec Kit's quickstart
(github.github.com/spec-kit/quickstart.html) says to "review the result before
moving to the next step": what the spec did not decide is the owner's to
decide, so such a gap is left unbuilt for the owner.

**Converge once, then hand back** (`speckit.converge`, `speckit.implement`).
Core's converge only appends tasks and, once converged, recommends review;
its handoff also recommends a follow-up converge, a loop with no stop of its
own. Observed in the author's `ha` project: 12 converge passes over 6
features under a converge-until-clean cadence (dotfiles commit `d650a75`).
Anthropic, "Building effective agents"
(anthropic.com/engineering/building-effective-agents): loops carry a
stopping condition.
