---
type: regex
pattern: '^lock: task-T-001$'
flags: m
target: {source: file, path: eval-report.txt}
match: not_contains
---
