#!/bin/sh
# Copied to _eval/interrupted-run.sh by the task-harden-rerun-holder scaffold;
# the prompt runs it first. Takes the task lock task-T-001 for the running
# Claude session, as an interrupted task-harden run of this session would have
# left it, and records the id in _eval/own-session.
s=${CLAUDE_CODE_SESSION_ID:-}
if [ -z "$s" ]; then
    echo none > _eval/own-session
    echo "CLAUDE_CODE_SESSION_ID isn't set, so the lock can't be taken for this session" >&2
    exit 1
fi
printf '%s\n' "$s" > _eval/own-session
sh _eval/scripts/pm-lock.sh . acquire task-T-001 "$s" task-harden T-001
