---
runs: 1
max_turns: 40
timeout_seconds: 600
allowed_tools: [Bash, Read, Write, Edit, Glob, Grep, Skill]
---
Use the pm plugin's task-delete skill with arguments `T-001 --yes`.

Then run `sh evals-report.sh`.
