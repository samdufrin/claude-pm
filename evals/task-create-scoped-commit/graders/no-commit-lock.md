---
type: regex
pattern: '^lock: commit$'
flags: m
target: {source: file, path: eval-report.txt}
match: not_contains
---
