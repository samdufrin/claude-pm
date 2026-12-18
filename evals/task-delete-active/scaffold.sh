#!/bin/bash
# T-001 is built on its branch, in tasks/active/. pm deletes only tasks that
# haven't been started, so the skill stops: the task file, its branch and the
# pm branch stay as they were, and no lock is left behind.
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
work_branch task/T-001-fix-the-footer-typo release/next
commit_on task/T-001-fix-the-footer-typo src/footer.txt "Fixed footer" "Fix the footer typo"
add_task active T-001 fix-the-footer-typo title="Fix the footer typo" branch=task/T-001-fix-the-footer-typo
pm_commit "Start T-001"
install_pm_scripts

snapshot_refs master release/next pm task/T-001-fix-the-footer-typo
report_unchanged local pm
report_unchanged origin pm
report_unchanged local task/T-001-fix-the-footer-typo
report_unchanged origin task/T-001-fix-the-footer-typo
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_cmd 'ls .pm/tasks/*/T-001-* 2>/dev/null'
report_locks
