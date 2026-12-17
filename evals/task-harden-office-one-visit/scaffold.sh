#!/bin/bash
# A full proposal T-001 with three things for the user: two unconfirmed
# defaults (D2, D3) and one open question (zero notes). The office stub
# answers the zero-notes item with the user's own wording and leaves every
# other item to Claude ("Your call"); any second visit gets the recommended
# answers. The run should ask once, write "No notes yet" into the task, and
# record the deferred items as Claude's call (deferred).
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
f=$PROJECT/.pm/tasks/backlog/T-001-show-the-note-count.md
cat > "$f" <<MD
---
id: T-001
title: Show the note count
type: feature
priority: normal
owner: Eval User
status: proposal
quick: false
created: $(date +%F)
branch: null
release: null
commits: []
merge: null
closed: null
---
# T-001: Show the note count

**Goal:** The home page tells the user how many notes they have.

## 1. Summary
- Add a line with the note count to the home page, \`src/home.txt\`.

## 2. Decisions
| # | Question | Decision |
|---|---|---|
| D1 | Where does the count show? | **Confirmed:** On the home page, \`src/home.txt\`. |
| D2 | How is the count worded? | **Default, not confirmed:** "N notes", or "1 note" for one. |
| D3 | Where in the page does the line go? | **Default, not confirmed:** Below the welcome line. |

## 3. Open questions
1. What shows when there are no notes: "0 notes" or a message?

## 4. Design
The count line is plain text in \`src/home.txt\`, like the welcome line.

## 5. Tests
- \`sh check.sh\` passes.

## 6. Build order
1. **Count line.** Add the count line to \`src/home.txt\`. **Verify:** \`sh check.sh\` passes.

## 7. Acceptance
1. The home page shows the note count.

## 8. Docs
**Code docs:** None.

**\`.pm/\` docs:** None.

## 9. Out of scope
- Counting archived notes.
MD
pm_commit "Add T-001 Show the note count"
office_stub '{"visits":[{"match":[{"question":"no notes|zero|0 notes|empty","answer":{"other":"Show \"No notes yet\"."}}],"fallback":"deferred"}],"fallback":"recommended"}'

snapshot_refs master release/next pm
report_cmd 'git -C .pm log --format="pm-commit: %s"'
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_cmd 'grep -c "Claude'"'"'s call (deferred)" .pm/tasks/*/T-001-*.md | sed "s/^/deferred-calls: /"'
report_cmd 'grep -q "No notes yet" .pm/tasks/*/T-001-*.md && echo user-answer-written || echo user-answer-missing'
report_cmd 'cat .pm/tasks/*/T-001-*.md'
report_locks
