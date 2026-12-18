#!/bin/bash
# Two backlog tasks: T-001 (ready) and T-002 (proposal, the highest number).
# Deleting T-002 removes only its file, in one pushed commit, and frees its
# ID: next-task-id.sh prints T-002 again.
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
add_task backlog T-001 fix-the-footer-typo title="Fix the footer typo"
add_task backlog T-002 add-dark-mode title="Add dark mode" type=feature status=proposal
pm_commit "Add T-001 and T-002"
install_pm_scripts

snapshot_refs master release/next pm
report_unchanged local master
report_unchanged local release/next
report_cmd 'git -C .pm log -1 --format="pm-head: %s"'
report_cmd 'git -C .pm log -1 --format= --name-status | sed "s/^/pm-head-file: /"'
report_cmd '[ "$(git ls-remote origin refs/heads/pm | cut -f1)" = "$(git rev-parse pm)" ] && echo pm-pushed || echo pm-not-pushed'
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_cmd 'ls .pm/tasks/*/T-002-* >/dev/null 2>&1 && echo t002-present || echo t002-gone'
report_cmd 'ls .pm/tasks/*/T-001-* 2>/dev/null'
report_cmd 'sh _eval/scripts/next-task-id.sh .pm | sed "s/^/next-id: /"'
report_locks
