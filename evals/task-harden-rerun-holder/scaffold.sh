#!/bin/bash
# A quick task T-001 in the backlog, still a proposal, with a vague step for
# the run to settle. The prompt runs _eval/interrupted-run.sh first, which
# takes task-T-001 for the running session ($CLAUDE_CODE_SESSION_ID). The
# skill's own acquire must then print "already held task-T-001" and go on.
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
add_task backlog T-001 fix-the-footer-typo title="Fix the footer typo" status=proposal
pm_commit "Add T-001 Fix the footer typo"
install_pm_scripts
cp "$(dirname "$0")/interrupted-run.sh" _eval/interrupted-run.sh

snapshot_refs master release/next pm
report_cmd 'sed "s/^/own-session: /" _eval/own-session'
report_cmd 'git -C .pm log --format="pm-commit: %s"'
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_locks
