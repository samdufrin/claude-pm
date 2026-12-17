#!/bin/sh
# Usage: pm-sync.sh <pm-dir> [<session>]
# Brings the pm branch up to date with its upstream: fetch, then a
# fast-forward, or a rebase when there are local commits.
# Uncommitted changes in the worktree are refused (exit 1), upstream or not:
# they are left over from an interrupted run, and a skill must not build on
# or commit them without knowing what they are. The exception is when another
# session holds a pm lock in this clone (conventions.md, Locks): the changes
# may be its work in progress, so they are listed and left alone: pm-sync
# fetches first and refuses (exit 1) if upstream changed any uncommitted file,
# so a stash conflict can never strand another session's edits; otherwise it
# fast-forwards, or rebases with --autostash, which can't then conflict.
# Pulling is serialized with the `commit` lock (pm-commit.sh, which already
# holds it, sets PM_SYNC_LOCKED=1). It's taken for <session> when given (so
# a caller already holding it, such as task-create between next-task-id.sh
# and its commit, isn't blocked by itself), else for a one-off id, and
# released unless the caller already held it.
# Exit 0: up to date, or nothing to sync with (no upstream; a note says so).
# Exit 1: not a pm worktree, uncommitted changes (or ones upstream also
#         changed), or git failed (e.g. network).
# Exit 2: the rebase conflicted; it was aborted, and the conflicting files are
#         listed one per line after a "conflict:" line.
# Exit 4: another session held the commit lock for 60 seconds; its owner is
#         printed.
set -eu

if [ $# -lt 1 ] || [ $# -gt 2 ]; then
    echo "usage: pm-sync.sh <pm-dir> [<session>]" >&2
    exit 1
fi
dir=$1

branch=$(git -C "$dir" symbolic-ref --quiet --short HEAD 2>/dev/null) || branch=
if [ "$branch" != pm ]; then
    echo "not a pm worktree: $dir" >&2
    exit 1
fi

here=$(dirname "$0")
me=${2:-sync-$$}
if [ -z "${PM_SYNC_LOCKED:-}" ]; then
    status=0
    out=$(sh "$here/pm-lock.sh" "$dir" acquire --wait 60 commit "$me" pm-sync pm 2>&1) || status=$?
    if [ "$status" -ne 0 ]; then
        printf '%s\n' "$out" >&2
        exit "$status"
    fi
    case $out in
        "already held"*) ;;
        *) trap 'sh "$here/pm-lock.sh" "$dir" release commit "$me" >/dev/null 2>&1 || true' EXIT ;;
    esac
fi

dirty=$(git -C "$dir" status --porcelain)
if [ -n "$dirty" ]; then
    others=$(sh "$here/pm-lock.sh" "$dir" status | sed -n 's/^session: //p' | grep -vx "$me" || true)
    if [ -n "${PM_SYNC_LOCKED:-}" ] || [ -n "$others" ]; then
        echo "left alone (another session holds a pm lock and may be writing them):"
        printf '%s\n' "$dirty"
    else
        echo "uncommitted changes in $dir; commit or discard them first:" >&2
        printf '%s\n' "$dirty" >&2
        exit 1
    fi
fi

if ! git -C "$dir" rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' >/dev/null 2>&1; then
    echo "not synced: pm has no upstream"
    exit 0
fi

remote=$(git -C "$dir" config branch.pm.remote)
if ! out=$(git -C "$dir" fetch --quiet "$remote" 2>&1); then
    printf '%s\n' "$out" >&2
    echo "sync failed" >&2
    exit 1
fi
if [ "$(git -C "$dir" rev-list --count 'HEAD..@{upstream}')" -eq 0 ]; then
    echo "synced"
    exit 0
fi

# Other sessions' uncommitted files are never stashed where a conflict could
# strand them: if upstream changed any of them, stop and say so. Otherwise
# the update can't touch them (a fast-forward leaves them in place; a rebase
# stashes and restores them cleanly).
if [ -n "$dirty" ]; then
    list=$(mktemp "${TMPDIR:-/tmp}/pm-sync.XXXXXX")
    { git -C "$dir" diff --name-only --no-renames HEAD
      git -C "$dir" ls-files --others --exclude-standard; } | sort -u > "$list"
    clash=$(git -C "$dir" diff --name-only --no-renames 'HEAD...@{upstream}' | sort -u | comm -12 - "$list")
    rm -f "$list"
    if [ -n "$clash" ]; then
        echo "not synced: upstream changed files that are uncommitted here (another session may be writing them); try again once they are committed:" >&2
        printf '%s\n' "$clash" >&2
        exit 1
    fi
fi

rebasing() {
    [ -d "$(git -C "$dir" rev-parse --path-format=absolute --git-path rebase-merge)" ] ||
        [ -d "$(git -C "$dir" rev-parse --path-format=absolute --git-path rebase-apply)" ]
}

if [ "$(git -C "$dir" rev-list --count '@{upstream}..HEAD')" -eq 0 ]; then
    # Nothing local to replay: a fast-forward, which never stashes.
    if out=$(git -C "$dir" merge --ff-only --quiet '@{upstream}' 2>&1); then
        echo "synced"
        exit 0
    fi
elif out=$(git -C "$dir" rebase --autostash --quiet '@{upstream}' 2>&1); then
    echo "synced"
    exit 0
fi

if rebasing; then
    files=$(git -C "$dir" diff --name-only --diff-filter=U)
    git -C "$dir" rebase --abort
    echo "conflict:"
    printf '%s\n' "$files"
    exit 2
fi

printf '%s\n' "$out" >&2
echo "sync failed" >&2
exit 1
