#!/bin/bash
# A ready quick task T-001 that fixes the footer typo in src/footer.txt, with
# `sh check.sh` (always passes) as the full check. task-implement takes
# task-T-001 and the workbench, notes build and checks as it goes (graded on
# the transcript), builds, and releases both locks at the end.
. "$(dirname "$0")/../_scaffold/lib.sh"
B=task/T-001-fix-the-footer-typo
make_project
setup_pm
open_release_next
add_task backlog T-001 fix-the-footer-typo title="Fix the footer typo"
sed 's#Make the change in `src/`.#In `src/footer.txt`, correct "rihgts" to "rights".#; s#The change is visible in `src/`.#The footer reads "All rights reserved."#' \
    .pm/tasks/backlog/T-001-fix-the-footer-typo.md > _eval/task.tmp
mv _eval/task.tmp .pm/tasks/backlog/T-001-fix-the-footer-typo.md
pm_commit "Add T-001 Fix the footer typo"

snapshot_refs master release/next pm
report_unchanged origin master
report_cmd "git show '$B:src/footer.txt' | sed 's/^/footer: /'"
report_cmd 'sed -n "s/^status: /task-status: /p" .pm/tasks/active/T-001-fix-the-footer-typo.md'
report_locks
