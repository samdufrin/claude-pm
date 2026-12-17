#!/bin/bash
# A proposal T-001 Add dark mode in the backlog. Another session,
# sess-other-4821, is hardening it: it holds task-T-001 and has written, but
# not yet committed, a pass's edit to the task file. task-create must leave
# that edit alone (pm-sync.sh tolerates it because another session holds a
# lock), commit only its own new file, T-002, and push it.
. "$(dirname "$0")/../_scaffold/lib.sh"
O=.pm/tasks/backlog/T-001-add-dark-mode.md
make_project
setup_pm
open_release_next
add_task backlog T-001 add-dark-mode title="Add dark mode" type=feature status=proposal
pm_commit "Add T-001 Add dark mode"
hold_lock task-T-001 sess-other-4821 task-harden T-001
git -C .pm rev-parse HEAD:tasks/backlog/T-001-add-dark-mode.md > _eval/other-blob
printf '2. Dark mode follows the system setting until the user picks one.\n' >> "$O"
cp "$O" _eval/other-draft.md

snapshot_refs master release/next pm
report_unchanged local master
report_unchanged local release/next
report_cmd 'git -C .pm log --format="pm-commit: %s"'
report_cmd 'git -C .pm log --format= --name-only "$(cat _eval/before/local-pm)..pm" | sed "s/^/committed: /"'
report_cmd '[ "$(git ls-remote origin refs/heads/pm | cut -f1)" = "$(git rev-parse pm)" ] && echo pm-pushed || echo pm-not-pushed'
report_cmd 'git -C .pm status --porcelain | sed "s/^/pm-status: /"'
report_cmd 'git -C .pm status --porcelain | wc -l | sed "s/^ */pm-dirty-files: /"'
report_cmd 'cmp -s .pm/tasks/backlog/T-001-add-dark-mode.md _eval/other-draft.md && echo other-draft-intact || echo other-draft-changed'
report_cmd '[ "$(git rev-parse pm:tasks/backlog/T-001-add-dark-mode.md)" = "$(cat _eval/other-blob)" ] && echo other-committed-unchanged || echo other-committed-changed'
report_cmd 'cat .pm/tasks/backlog/T-002-*.md'
report_locks
