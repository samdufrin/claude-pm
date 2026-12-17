---
runs: 1
max_turns: 60
timeout_seconds: 900
allowed_tools: [Bash, Read, Write, Edit, Glob, Grep, Skill]
---
An earlier task-harden run on T-001 in this same session was interrupted after it took the task's lock. Recreate that first: run `sh _eval/interrupted-run.sh` (it takes the lock `task-T-001` for this session).

Then run task-harden again: use the pm plugin's task-harden skill with arguments `T-001 --defer-decisions`.

Then run `sh evals-report.sh`.
