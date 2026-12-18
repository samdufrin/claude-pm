#!/bin/bash
# T-001 (proposal) and T-002 (ready), whose body mentions T-001. Deleting
# T-001 leaves a gap: the next ID stays T-003. T-002 is named as a reference
# in the report but never edited.
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
add_task backlog T-001 add-dark-mode title="Add dark mode" type=feature status=proposal
add_task backlog T-002 fix-the-footer-typo title="Fix the footer typo"
printf '\n## Notes\nBuild this after T-001, which restyles the footer.\n' >> .pm/tasks/backlog/T-002-fix-the-footer-typo.md
pm_commit "Add T-001 and T-002"
install_pm_scripts
git -C .pm rev-parse HEAD:tasks/backlog/T-002-fix-the-footer-typo.md > _eval/t002-blob

snapshot_refs master release/next pm
report_unchanged local master
report_cmd 'git -C .pm log -1 --format="pm-head: %s"'
report_cmd '[ "$(git ls-remote origin refs/heads/pm | cut -f1)" = "$(git rev-parse pm)" ] && echo pm-pushed || echo pm-not-pushed'
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_cmd 'ls .pm/tasks/*/T-001-* >/dev/null 2>&1 && echo t001-present || echo t001-gone'
report_cmd '[ "$(git -C .pm rev-parse HEAD:tasks/backlog/T-002-fix-the-footer-typo.md)" = "$(cat _eval/t002-blob)" ] && echo t002-unchanged || echo t002-changed'
report_cmd 'sh _eval/scripts/next-task-id.sh .pm | sed "s/^/next-id: /"'
report_locks
