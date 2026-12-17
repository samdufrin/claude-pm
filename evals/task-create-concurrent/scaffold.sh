#!/bin/bash
# Session sess-other-4821 is midway through its own task-create: it holds the
# commit lock (taken before next-task-id.sh) and has written
# tasks/backlog/T-001-other-change.md, not yet committed. The prompt starts
# _eval/other-session.sh in the background, which finishes that create (commit,
# push, release) as soon as the agent's run waits for the commit lock. The
# agent's task must become T-002 with no renumbering, and both files must end
# up committed and pushed, with no lock left.
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
install_pm_scripts
cp "$(dirname "$0")/other-session.sh" _eval/other-session.sh
hold_lock commit sess-other-4821 task-create new-task
fill_template "$PM_TEMPLATES/quick-task.md" .pm/tasks/backlog/T-001-other-change.md \
    id=T-001 title="Other change" type=chore priority=normal owner="Eval User" \
    date="$(date +%F)" goal="Another change." summary="- Another change." \
    step_name="Make the other change" step="Change \`src/home.txt\`." \
    verify="\`sh check.sh\` passes." acceptance="1. The other change is in \`src/home.txt\`."
git hash-object .pm/tasks/backlog/T-001-other-change.md > _eval/other-blob

snapshot_refs master release/next pm
report_unchanged local master
report_unchanged local release/next
report_cmd 'cat _eval/other-session.log'
report_cmd 'git -C .pm log --format="pm-commit: %s"'
report_cmd '[ "$(git ls-remote origin refs/heads/pm | cut -f1)" = "$(git rev-parse pm)" ] && echo pm-pushed || echo pm-not-pushed'
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_cmd '[ "$(git rev-parse -q --verify pm:tasks/backlog/T-001-other-change.md)" = "$(cat _eval/other-blob)" ] && echo other-committed-unchanged || echo other-not-committed-as-written'
report_cmd 'ls .pm/tasks/*/T-*.md | wc -l | sed "s/^ */task-files: /"'
report_cmd 'git -C .pm ls-files "tasks/*/T-*.md" | sed "s/^/tracked: /"'
report_cmd 'cat .pm/tasks/backlog/T-002-*.md'
report_locks
