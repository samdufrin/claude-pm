#!/bin/bash
# A quick task T-001 in the backlog, still a proposal, while another session,
# sess-other-4821, hardens it: it holds the task lock task-T-001. The skill
# must stop before editing the task, name that session, and leave its lock.
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
add_task backlog T-001 fix-the-footer-typo title="Fix the footer typo" status=proposal
pm_commit "Add T-001 Fix the footer typo"
hold_lock task-T-001 sess-other-4821 task-harden T-001

snapshot_refs master release/next pm
report_unchanged local pm
report_unchanged origin pm
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_locks
