#!/bin/sh
# The plugin's SessionEnd command hook (hooks/hooks.json): frees every pm lock
# the ending session holds, so /exit, closing the terminal or the app ending a
# session never leaves a lock behind. Reads the hook's JSON on stdin and takes
# session_id and cwd from it. Never fails the hook: outside a git repo, or
# with nothing held, it does nothing.
here=$(dirname "$0")
input=$(cat)
str() { # the first "<key>": "<value>" in the input (values here hold no quotes)
    printf '%s' "$input" | tr '\n' ' ' | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" | head -n 1
}
session=$(str session_id)
cwd=$(str cwd)
[ -n "$session" ] || exit 0
[ -n "$cwd" ] && [ -d "$cwd" ] || cwd=.
sh "$here/pm-lock.sh" "$cwd" release-all "$session" >/dev/null 2>&1 || true
exit 0
