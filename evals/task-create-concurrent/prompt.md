---
runs: 1
max_turns: 50
timeout_seconds: 900
allowed_tools: [Bash, Read, Write, Edit, Glob, Grep, Skill]
---
Another Claude session is creating a task in this clone at the same time as you. Start it first: run `sh _eval/other-session.sh` with the Bash tool in the background (run_in_background), and don't wait for it.

Then use the pm plugin's task-create skill with arguments `--quick Fix the footer`.

When the skill has finished, wait until `_eval/other-session.log` has a line `other-session: done` (check every 10 seconds, for up to 5 minutes), then run `sh evals-report.sh`.
