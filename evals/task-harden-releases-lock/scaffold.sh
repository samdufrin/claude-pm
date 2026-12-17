#!/bin/bash
# A quick task T-001 in the backlog, still a proposal, with a vague step
# ("Make the change in `src/`") for the run to settle. No lock is held, so
# task-harden takes task-T-001, hardens, commits, and must release it at the
# end.
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
add_task backlog T-001 fix-the-footer-typo title="Fix the footer typo" status=proposal
pm_commit "Add T-001 Fix the footer typo"

snapshot_refs master release/next pm
report_cmd 'git -C .pm log --format="pm-commit: %s"'
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_locks
