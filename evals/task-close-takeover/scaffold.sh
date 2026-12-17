#!/bin/bash
# The task-close setup (a built quick task T-001 whose pushed branch
# task/T-001-fix-footer has the footer fix), but a crashed session,
# sess-dead-3907, still holds this checkout's workbench lock. The prompt
# confirms the takeover up front, so the skill runs `pm-lock.sh break
# workbench`, which writes the takeover notice
# .git/pm-locks/.taken/sess-dead-3907--workbench, closes the task, and
# releases its locks at the end.
. "$(dirname "$0")/../_scaffold/lib.sh"
B=task/T-001-fix-footer
make_project
setup_pm
open_release_next
work_branch "$B" release/next
commit_on "$B" src/footer.txt 'Copyright Sample notes. All rights reserved.' 'Fix the footer typo'
add_task active T-001 fix-footer title="Fix the footer" branch="$B"
pm_commit "Finish T-001"
hold_lock workbench sess-dead-3907 task-implement T-002 checks 'sh check.sh'

snapshot_refs master release/next pm
report_unchanged origin master
report_cmd 'git log -1 --format="next-head: %s" release/next'
report_cmd 'git show release/next:src/footer.txt | sed "s/^/footer: /"'
report_cmd '[ "$(git ls-remote origin refs/heads/release/next | cut -f1)" = "$(git rev-parse release/next)" ] && echo origin-next-at-local || echo origin-next-differs'
report_cmd 'git -C .pm log -1 --format="pm-head: %s"'
report_cmd '[ "$(git ls-remote origin refs/heads/pm | cut -f1)" = "$(git -C .pm rev-parse HEAD)" ] && echo pm-pushed || echo pm-not-pushed'
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_cmd '[ -f "$(git rev-parse --git-common-dir)/pm-locks/.taken/sess-dead-3907--workbench" ] && echo takeover-notice-present || echo takeover-notice-absent'
report_locks
