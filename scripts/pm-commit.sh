#!/bin/sh
# Usage: pm-commit.sh <pm-dir> <session> <message> <path>...
# Commits only the named paths (relative to the pm worktree; name both sides
# of a `git mv`), never `git add -A`, so another session's half-written file
# is never swept in. Serialized with the `commit` lock (conventions.md,
# Locks), taken for <session>: it waits up to $PM_COMMIT_WAIT seconds (60)
# while another session commits. If <session> already holds the commit lock
# (task-create holds it from next-task-id.sh until its file is committed), it
# is kept; otherwise it is released before exiting.
# A .pm/ with no `format` file gets one (format 1) in this commit (D25); one
# newer than this plugin knows is refused before anything is staged.
# Then, when pm has an upstream, it rebases onto it and pushes. A rejected
# push (someone pushed pm in between) is retried with another rebase, 3
# pushes in all. Never forces. With no upstream it only commits.
# Exit 0: committed (or nothing to commit) and pushed, or no upstream.
# Exit 1: not a pm worktree, no path named, a path that is absolute or has a
#         '.' or '..' part, or git failed for another reason.
# Exit 2: a rebase conflicted; it was aborted, the commit stays local, and the
#         conflicting files are listed after a "conflict:" line.
# Exit 3: all 3 pushes were rejected because origin's pm kept moving; the
#         commit stays local. (A push declined for another reason is exit 1.)
# Exit 4: another session held the commit lock for the whole wait; its owner
#         is printed and nothing was committed.
# Exit 5: <session>'s locks were taken over by another session (D40); nothing
#         was committed.
# Exit 6: .pm/format is newer than this plugin knows; nothing was committed.
set -eu

if [ $# -lt 3 ]; then
    echo "usage: pm-commit.sh <pm-dir> <session> <message> <path>..." >&2
    exit 1
fi
dir=$1
session=$2
message=$3
shift 3
here=$(dirname "$0")

if [ $# -eq 0 ]; then
    echo "name the paths to commit (relative to $dir)" >&2
    exit 1
fi
for p in "$@"; do
    case /$p/ in
        //* | */../* | */./*)
            echo "not a path inside the pm worktree: '$p' (relative, no '.' or '..' parts)" >&2
            exit 1 ;;
    esac
done
# Paths are literal file names, never pathspec patterns or magic (:/, *).
export GIT_LITERAL_PATHSPECS=1

branch=$(git -C "$dir" symbolic-ref --quiet --short HEAD 2>/dev/null) || branch=
if [ "$branch" != pm ]; then
    echo "not a pm worktree: $dir" >&2
    exit 1
fi

sh "$here/pm-format.sh" "$dir" >/dev/null

status=0
out=$(sh "$here/pm-lock.sh" "$dir" acquire --wait "${PM_COMMIT_WAIT:-60}" commit "$session" pm-commit "$message" 2>&1) || status=$?
if [ "$status" -ne 0 ]; then
    printf '%s\n' "$out" >&2
    exit "$status"
fi
case $out in
    "already held"*) ;;
    *) trap 'sh "$here/pm-lock.sh" "$dir" release commit "$session" >/dev/null 2>&1 || true' EXIT ;;
esac
# A takeover of one of this session's locks stops it before it commits more.
if ! sh "$here/pm-lock.sh" "$dir" check "$session" >/dev/null; then
    echo "nothing committed" >&2
    exit 5
fi

if [ ! -f "$dir/format" ]; then
    echo 1 > "$dir/format"
    set -- "$@" format
fi

for p in "$@"; do
    if [ -e "$dir/$p" ]; then
        git -C "$dir" add -A -- "$p"
    else
        git -C "$dir" rm -q --cached --ignore-unmatch -r -- "$p"
    fi
done
if git -C "$dir" diff --cached --quiet -- "$@"; then
    echo "nothing to commit"
else
    git -C "$dir" commit --quiet -m "$message" -- "$@"
    echo "committed: $(git -C "$dir" log -1 --format='%h %s')"
fi

if ! git -C "$dir" rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' >/dev/null 2>&1; then
    echo "not pushed: no upstream"
    exit 0
fi

remote=$(git -C "$dir" config branch.pm.remote)
target=$(git -C "$dir" config branch.pm.merge)

attempt=1
while :; do
    status=0
    out=$(PM_SYNC_LOCKED=1 sh "$here/pm-sync.sh" "$dir" 2>&1) || status=$?
    if [ "$status" -ne 0 ]; then
        printf '%s\n' "$out"
        exit "$status"
    fi

    if [ "$(git -C "$dir" rev-list --count '@{upstream}..HEAD')" -eq 0 ]; then
        echo "nothing to push"
        exit 0
    fi

    if out=$(git -C "$dir" push --quiet "$remote" "HEAD:$target" 2>&1); then
        echo "pushed to $remote"
        exit 0
    fi

    # Retry only when someone else moved pm first: a non-fast-forward
    # ("! [rejected] ... (fetch first)" or "(non-fast-forward)"), or the
    # remote's ref changing between git's check and its update ("incorrect
    # old value provided", "cannot lock ref"). Anything else, such as a
    # server hook declining the push, is a plain failure.
    if ! printf '%s\n' "$out" | grep -qE '! \[rejected\]|\(fetch first\)|\(non-fast-forward\)|incorrect old value provided|cannot lock ref'; then
        printf '%s\n' "$out" >&2
        echo "push failed" >&2
        exit 1
    fi

    if [ "$attempt" -ge 3 ]; then
        printf '%s\n' "$out" >&2
        echo "push rejected 3 times; the commit stays local" >&2
        exit 3
    fi
    attempt=$((attempt + 1))
done
