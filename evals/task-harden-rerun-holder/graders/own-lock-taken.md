---
type: regex
pattern: '^own-session: [A-Za-z0-9._-]{8,}$'
flags: m
target: {source: file, path: eval-report.txt}
---
