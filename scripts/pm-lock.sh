#!/bin/sh
# Usage:
#   pm-lock.sh <root> acquire [--wait <seconds>] <lock> <session> <skill> <subject>
#   pm-lock.sh <root> release <lock> <session>
#   pm-lock.sh <root> release-all <session>
#   pm-lock.sh <root> note <session> <phase> [detail]
#   pm-lock.sh <root> break <lock> <session> <skill> <subject>
#   pm-lock.sh <root> status
#   pm-lock.sh <root> check <session>
#
# Locks that let several Claude sessions share one clone (conventions.md,
# Locks). <root> is any folder in the clone, normally the code checkout.
# <lock> is `task-T-042`, `commit` or `workbench`. Task and commit locks live
# in the clone's shared git dir ($(git rev-parse --git-common-dir)/pm-locks),
# the workbench lock in the checkout's own git dir
# ($(git rev-parse --git-dir)/pm-locks). A lock is a directory, taken with
# mkdir (atomic, and on macOS too, unlike flock), holding an `owner` file of
# `key: value` lines: session, skill, subject, user, started, phase, detail,
# noted. Nothing here is committed.
#
# acquire      takes the lock for <session>. Taking a lock the same session
#              already holds succeeds ("already held"), so a rerun or a
#              resumed session carries on. --wait retries for up to that many
#              seconds while another session holds it (for the short-lived
#              commit lock). A commit lock older than 10 minutes is taken
#              over as stale (commits take seconds).
# release      frees the lock if <session> holds it; a lock that isn't held
#              is fine (exit 0, "not held").
# release-all  frees every lock <session> holds, in every worktree of the
#              clone, and forgets any takeover notices for it (the SessionEnd
#              hook runs this).
# note         records <phase> (and an optional detail) in every lock
#              <session> holds. <phase> is one of: kickoff build checks review
#              full-check audit merge report waiting.
# break        takes the lock over from whoever holds it, for <session>. The
#              old owner file is kept as `broken-from`, and the old session's
#              next `note` or `release` exits 5. Only a skill calls this, after
#              the user confirmed the takeover.
# check        exits 5 if another session took over one of <session>'s
#              locks, 0 otherwise (pm-commit.sh runs it before committing).
# status       prints every held lock: a `lock: <name>` line, its owner file,
#              then a blank line.
#
# Exit 0: done. Exit 1: usage, an unknown lock name or phase, or not a git
# repo. Exit 4: held by another session (its owner file is printed).
# Exit 5: <session> held this lock, or one it notes, but another session took
# it over ("taken over by <session> at <time>"); stop at once and commit
# nothing more.
set -eu

PHASES='kickoff build checks review full-check audit merge report waiting'
# Paths may hold spaces: split command output on newlines only.
NL='
'

usage() {
    sed -n '2,8p' "$0" | sed 's/^# //' >&2
    exit 1
}

[ $# -ge 2 ] || usage
root=$1
cmd=$2
shift 2

common=$(git -C "$root" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || {
    echo "not a git repository: $root" >&2
    exit 1
}
own=$(git -C "$root" rev-parse --path-format=absolute --git-dir)
shared_dir=$common/pm-locks
own_dir=$own/pm-locks

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

check_name() {
    case $1 in
        commit | workbench) return 0 ;;
        task-T-[0-9][0-9][0-9]*)
            if printf '%s\n' "$1" | grep -Eq '^task-T-[0-9]{3,}$'; then return 0; fi ;;
    esac
    echo "not a lock name: $1 (use task-T-042, commit or workbench)" >&2
    exit 1
}

check_session() {
    if [ -z "$1" ] || printf '%s' "$1" | grep -q '[^A-Za-z0-9._-]'; then
        echo "not a session id: '$1' (letters, digits, '.', '_' and '-' only)" >&2
        exit 1
    fi
}

# The folder a lock lives in.
lock_dir() {
    if [ "$1" = workbench ]; then echo "$own_dir/$1"; else echo "$shared_dir/$1"; fi
}

# Every pm-locks folder in the clone: the shared one and each worktree's own.
all_dirs() {
    echo "$shared_dir"
    for d in "$common"/worktrees/*/pm-locks; do
        [ -d "$d" ] && echo "$d"
    done
    return 0
}

# Every held lock in the clone, one folder per line.
all_locks() {
    all_dirs | while IFS= read -r d; do
        for l in "$d"/*; do
            [ -d "$l" ] || continue
            case ${l##*/} in commit | workbench | task-T-*) echo "$l" ;; esac
        done
    done
}

field() { # field <owner-file> <key>
    sed -n "s/^$2: //p" "$1" 2>/dev/null | head -n 1
}

# write_owner <lock-dir> <session> <skill> <subject> [phase detail noted started]
write_owner() {
    tmp=$1/owner.tmp.$$
    {
        echo "session: $2"
        echo "skill: $3"
        echo "subject: $4"
        echo "user: $(git -C "$root" config user.name 2>/dev/null || true)"
        echo "started: ${8:-$(now)}"
        echo "phase: ${5:-}"
        echo "detail: ${6:-}"
        echo "noted: ${7:-}"
    } > "$tmp"
    mv -f "$tmp" "$1/owner"
}

# A takeover notice for <session>, if another session broke one of its locks.
taken_over() {
    for f in "$shared_dir"/.taken/"$1"--*; do
        [ -f "$f" ] || continue
        cat "$f"
        return 0
    done
    return 1
}

refuse_taken() {
    if msg=$(taken_over "$1"); then
        echo "$msg" >&2
        exit 5
    fi
}

try_acquire() { # try_acquire <name> <session> <skill> <subject>; 0 taken, 4 held
    d=$(lock_dir "$1")
    mkdir -p "${d%/*}"
    if mkdir "$d" 2>/dev/null; then
        write_owner "$d" "$2" "$3" "$4"
        rm -f "$shared_dir/.taken/$2--$1"
        echo "acquired $1"
        return 0
    fi
    holder=$(field "$d/owner" session)
    if [ "$holder" = "$2" ]; then
        echo "already held $1"
        return 0
    fi
    # The commit lock is held for seconds; one older than 10 minutes was left
    # by a crash, so take it over rather than block every later commit.
    if [ "$1" = commit ] && [ -f "$d/owner" ] && [ -n "$(find "$d/owner" -mmin +10 2>/dev/null)" ]; then
        cp "$d/owner" "$d/broken-from"
        write_owner "$d" "$2" "$3" "$4"
        echo "acquired $1 (took over a stale lock from ${holder:-unknown})"
        return 0
    fi
    return 4
}

print_holder() {
    d=$(lock_dir "$1")
    echo "held by another session: $1"
    if [ -f "$d/owner" ]; then
        cat "$d/owner"
    else
        echo "(being taken right now; no owner file yet)"
    fi
}

case $cmd in
    acquire)
        wait=0
        if [ "${1:-}" = --wait ]; then
            [ $# -ge 2 ] || usage
            wait=$2
            shift 2
            case $wait in '' | *[!0-9]*) echo "--wait takes whole seconds" >&2; exit 1 ;; esac
        fi
        [ $# -eq 4 ] || usage
        check_name "$1"
        check_session "$2"
        waited=0
        while :; do
            status=0
            try_acquire "$1" "$2" "$3" "$4" || status=$?
            [ "$status" -eq 0 ] && exit 0
            if [ "$waited" -ge "$wait" ]; then
                print_holder "$1"
                exit 4
            fi
            sleep 1
            waited=$((waited + 1))
        done
        ;;

    release)
        [ $# -eq 2 ] || usage
        check_name "$1"
        check_session "$2"
        d=$(lock_dir "$1")
        if [ ! -d "$d" ]; then
            refuse_taken "$2"
            echo "not held $1"
            exit 0
        fi
        holder=$(field "$d/owner" session)
        if [ "$holder" != "$2" ]; then
            refuse_taken "$2"
            print_holder "$1"
            exit 4
        fi
        rm -rf "$d"
        echo "released $1"
        ;;

    release-all)
        [ $# -eq 1 ] || usage
        check_session "$1"
        all_locks | while IFS= read -r d; do
            if [ "$(field "$d/owner" session)" = "$1" ]; then
                rm -rf "$d"
                echo "released ${d##*/}"
            fi
        done
        rm -f "$shared_dir"/.taken/"$1"--*
        ;;

    note)
        [ $# -ge 2 ] && [ $# -le 3 ] || usage
        check_session "$1"
        case " $PHASES " in
            *" $2 "*) ;;
            *) echo "not a phase: $2 (use one of: $PHASES)" >&2; exit 1 ;;
        esac
        detail=$(printf '%s' "${3:-}" | tr '\n\r' '  ')
        refuse_taken "$1"
        n=0
        IFS=$NL
        for d in $(all_locks); do
            [ "$(field "$d/owner" session)" = "$1" ] || continue
            o=$d/owner
            write_owner "$d" "$1" "$(field "$o" skill)" "$(field "$o" subject)" \
                "$2" "$detail" "$(now)" "$(field "$o" started)"
            n=$((n + 1))
        done
        if [ "$n" -eq 0 ]; then echo "no locks held"; else echo "noted $2 in $n lock(s)"; fi
        ;;

    break)
        [ $# -eq 4 ] || usage
        check_name "$1"
        check_session "$2"
        d=$(lock_dir "$1")
        if [ ! -d "$d" ]; then
            try_acquire "$1" "$2" "$3" "$4"
            exit 0
        fi
        old=$(field "$d/owner" session)
        if [ "$old" = "$2" ]; then
            echo "already held $1"
            exit 0
        fi
        if [ -f "$d/owner" ]; then cp "$d/owner" "$d/broken-from"; else : > "$d/broken-from"; fi
        write_owner "$d" "$2" "$3" "$4"
        if [ -n "$old" ]; then
            mkdir -p "$shared_dir/.taken"
            echo "taken over by $2 at $(now) ($1)" > "$shared_dir/.taken/$old--$1"
        fi
        echo "broke $1 (was ${old:-unknown}), now held by $2"
        ;;

    check)
        [ $# -eq 1 ] || usage
        check_session "$1"
        refuse_taken "$1"
        echo "not taken over"
        ;;

    status)
        [ $# -eq 0 ] || usage
        found=0
        IFS=$NL
        for d in $(all_locks); do
            found=1
            echo "lock: ${d##*/}"
            cat "$d/owner" 2>/dev/null || echo "(no owner file yet)"
            if [ -f "$d/broken-from" ]; then
                echo "broken-from: $(field "$d/broken-from" session)"
            fi
            echo
        done
        [ "$found" -eq 1 ] || echo "no locks held"
        ;;

    *)
        usage
        ;;
esac
