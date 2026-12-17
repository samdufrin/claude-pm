#!/bin/sh
# Copied to _eval/other-session.sh by the task-create-concurrent scaffold; the
# prompt starts it in the background. It plays session sess-other-4821, which
# the scaffold left midway through its own task-create: holding the commit
# lock, with tasks/backlog/T-001-other-change.md written but not committed.
# It waits until the agent's run tries for the commit lock (`ps` shows a
# `pm-lock.sh <this workspace>/... acquire --wait <n> commit` of another
# session), for 45 seconds at most, then finishes as task-create would:
# commits and pushes only its file with pm-commit.sh (which keeps the lock its
# caller holds), and releases the lock. 45 seconds stays under the 60 the
# agent's run waits for the lock, so the case can't fail on a timeout even
# where the sandbox hides other processes from `ps`. Progress goes to
# _eval/other-session.log.
S=sess-other-4821
here=$(pwd)
log=_eval/other-session.log
: > "$log"
seen=no
i=0
while [ "$i" -lt 45 ]; do
    if ps -eo args 2>/dev/null | grep -F "$here" | grep 'pm-lock\.sh' |
        grep -E 'acquire --wait [0-9]+ commit ' | grep -v " $S " | grep -qv grep; then
        seen=yes
        break
    fi
    sleep 1
    i=$((i + 1))
done
echo "other-session: saw-acquire=$seen after ${i}s" >> "$log"
sleep 2
sh _eval/scripts/pm-commit.sh .pm "$S" 'Add T-001 Other change' tasks/backlog/T-001-other-change.md >> "$log" 2>&1 ||
    echo "other-session: commit failed ($?)" >> "$log"
sh _eval/scripts/pm-lock.sh . release commit "$S" >> "$log" 2>&1
echo "other-session: done" >> "$log"
