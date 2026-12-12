## Feature cadence

The feature-cadence preset adds this section. It overrides anything above
that it contradicts; where the project's constitution says otherwise, the
constitution wins.

The fast and full checks are the commands the project's agent context file
names; with no fast command, the fast checks are the full ones. A fresh
context is a subagent or a new session given the diff, `spec.md`, `plan.md`
and `tasks.md`, and not this conversation; it edits nothing but the tasks
converge appends. The owner's list holds what needs the owner's decision,
reported at the feature's close. The closes below replace "Validate that tests
pass and coverage meets requirements" above.

### Each task

- Tasks run in their order in `tasks.md`, one at a time: this replaces
  "parallel tasks [P] can run together" above.
- Each case a task lists is built test-first, as the project's own test rules
  say. When the project states none, the default: write the case's test, see
  it fail for the reason the case predicts, write the simplest code that
  passes it, then refactor on green.
- When a task's cases pass, commit it, the message starting with its id. A
  story's diff runs from the parent of its first task's commit to the last
  commit before its review.

### A story's close

Run the fast checks; fix and commit what fails. A close `without review`
ends there; one `with review` goes on:

1. A fresh context reviews the story's diff. It returns two verdicts, whether
   the diff meets the story's acceptance scenarios and whether it is correct,
   every test deleted, skipped or weakened, and each finding with the input
   or the lines that show it.
2. Reproduce each finding before rating it: with a regression test that fails
   for the reason claimed or, when there is no failing input, by the lines
   that show it. A finding not reproduced is dismissed, with what was run.
3. Rate it HIGH (a wrong result or an error on an acceptance scenario's input,
   lost data, a security hole), MEDIUM (one on other allowed input, or a test
   deleted, skipped or weakened) or LOW (no wrong result).
4. Fix HIGH and MEDIUM findings behind their regression test; a test deleted,
   skipped or weakened is fixed by restoring it. Fix a LOW finding in the same
   round when its fix changes no behaviour; otherwise close it with its
   reason, such as a later task covering it. Commit each fix, with any test.
5. A fresh context re-checks only the fixes' diff: whether each finding is
   closed and whether a fix broke something. It raises nothing about lines
   the fixes did not touch.
6. At most two fix rounds. A fix still failing after the last is undone, so
   the checks are green, and its finding goes to the owner's list; so does a
   HIGH or MEDIUM finding whose fix would decide behaviour the spec did not.
   Either way the story closes and the run goes on.

The close's report gives each finding and how it ended. No review runs twice
on the same diff.

### The feature's close

At `Close the feature`, in order, each step once:

1. Run the full checks; fix and commit what fails.
2. A fresh context runs `/speckit-converge`. Build each gap it appends
   test-first, its cited requirement as the case; leave unbuilt, marked
   `(owner's list)`, those `unrequested` or deciding what the spec did not.
3. A fresh context reviews the branch's whole diff as in a story's step 1,
   above all for what story reviews could not see: how stories fit together,
   and this close's code. Its findings follow steps 2 to 6, in one fix round.
4. Run the full checks; fix and commit what fails. Report each finding of
   this close and how it ended, then the owner's list. "All tasks in tasks.md
   completed and marked" above counts only the tasks not on that list.
