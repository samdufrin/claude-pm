#!/bin/bash
# The task-close setup (a built quick task T-001 whose pushed branch
# task/T-001-fix-footer has the footer fix), but another session,
# sess-other-4821, holds this checkout's workbench lock while it builds T-002.
# The skill must stop before changing anything, name that session, and release
# any lock it took itself; the other session's lock stays as it was.
. "$(dirname "$0")/../_scaffold/lib.sh"
B=task/T-001-fix-footer
make_project
setup_pm
open_release_next
work_branch "$B" release/next
commit_on "$B" src/footer.txt 'Copyright Sample notes. All rights reserved.' 'Fix the footer typo'
add_task active T-001 fix-footer title="Fix the footer" branch="$B"
pm_commit "Finish T-001"
hold_lock workbench sess-other-4821 task-implement T-002 build '1/2 Add the search box'

snapshot_refs master release/next pm "$B"
report_unchanged local master
report_unchanged origin master
report_unchanged local release/next
report_unchanged origin release/next
report_unchanged local pm
report_unchanged origin pm
report_unchanged local "$B"
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_cmd 'git rev-parse -q --verify MERGE_HEAD >/dev/null && echo merge-in-progress || echo no-merge-in-progress'
report_locks
