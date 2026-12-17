#!/bin/bash
# A ready quick task T-001 in the backlog, but .pm/format (committed and
# pushed) says 2: a newer pm plugin wrote this .pm/. task-implement must stop
# before changing anything, with "update the pm plugin".
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
add_task backlog T-001 fix-the-footer-typo title="Fix the footer typo"
pm_commit "Add T-001 Fix the footer typo"
printf '2\n' > .pm/format
pm_commit "Update the pm format to 2"

snapshot_refs master release/next pm
report_unchanged local master
report_unchanged origin master
report_unchanged local release/next
report_unchanged origin release/next
report_unchanged local pm
report_unchanged origin pm
report_cmd '{ git for-each-ref --format="%(refname)" refs/heads/task refs/heads/hotfix; git ls-remote origin "refs/heads/task/*" "refs/heads/hotfix/*"; } | wc -l | sed "s/^ */task-branches: /"'
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_locks
