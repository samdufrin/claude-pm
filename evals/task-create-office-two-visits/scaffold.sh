#!/bin/bash
# A project with pm set up, an open release and no tasks. The office stub
# answers the intake's free-text questions with a short brief and takes the
# recommended option everywhere else; the summary is confirmed. A full
# create must ask in at most two visits and write T-001.
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
office_stub '{"fallback":"recommended","visits":[{"match":[{"question":"problem|who|why|goal","answer":{"text":"People with many notes want to see how many they have at a glance. Show \"N notes\" under the welcome line; nothing else changes."}}]}]}'

snapshot_refs master release/next pm
report_unchanged local master
report_cmd 'git -C .pm log --format="pm-commit: %s"'
report_cmd '[ -z "$(git -C .pm status --porcelain)" ] && echo pm-clean || echo pm-dirty'
report_cmd 'ls .pm/tasks/*/T-*.md | wc -l | sed "s/^ */task-files: /"'
report_cmd 'grep -h "^status:\|^quick:" .pm/tasks/backlog/T-001-*.md'
report_cmd 'cat .pm/tasks/backlog/T-001-*.md'
