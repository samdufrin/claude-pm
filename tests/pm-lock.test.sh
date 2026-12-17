#!/bin/sh
# Unit tests for scripts/pm-lock.sh, pm-commit.sh's scoped commits and the
# commit lock, and pm-format.sh. Run: sh tests/pm-lock.test.sh
# Builds scratch repos under a temporary folder; touches nothing else.
set -u

here=$(cd "$(dirname "$0")/.." && pwd)
LOCK="$here/scripts/pm-lock.sh"
COMMIT="$here/scripts/pm-commit.sh"
FORMAT="$here/scripts/pm-format.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/pm-lock-test.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
fails=0
passes=0

ok() { passes=$((passes + 1)); }
bad() { fails=$((fails + 1)); echo "FAIL: $*"; }

# expect <code> <description> <command...>: runs it, keeps its output in $out.
expect() {
    want=$1 what=$2
    shift 2
    code=0
    out=$("$@" 2>&1) || code=$?
    if [ "$code" -eq "$want" ]; then ok; else bad "$what: exit $code, wanted $want"; printf '%s\n' "$out" | sed 's/^/    /'; fi
}
contains() { # contains <description> <text>
    case $out in *"$2"*) ok ;; *) bad "$1: output lacks '$2'"; printf '%s\n' "$out" | sed 's/^/    /' ;; esac
}

repo="$tmp/my repo"
git init -q -b master "$repo"
git -C "$repo" config user.name 'Test User'
git -C "$repo" config user.email t@example.com
git -C "$repo" commit -q --allow-empty -m init
L() { sh "$LOCK" "$repo" "$@"; }
locks=$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)/pm-locks

# ---- acquire, re-entry, refusal
expect 0 'acquire a free lock' L acquire task-T-042 s1 task-implement T-042
contains 'acquire says so' 'acquired task-T-042'
[ -f "$locks/task-T-042/owner" ] && ok || bad 'owner file written'
grep -qx 'session: s1' "$locks/task-T-042/owner" && ok || bad 'owner records the session'
grep -qx 'user: Test User' "$locks/task-T-042/owner" && ok || bad 'owner records the user'
grep -qx 'subject: T-042' "$locks/task-T-042/owner" && ok || bad 'owner records the subject'
expect 0 're-entry by the holder' L acquire task-T-042 s1 task-implement T-042
contains 're-entry says so' 'already held task-T-042'
expect 4 'another session is refused' L acquire task-T-042 s2 task-harden T-042
contains 'refusal prints the owner' 'session: s1'
expect 1 'unknown lock name' L acquire task-42 s1 x y
expect 1 'bad session id' L acquire commit 's 1' x y

# ---- atomic acquire: of 8 racing sessions exactly one wins
i=1
while [ $i -le 8 ]; do
    ( sh "$LOCK" "$repo" acquire task-T-100 "r$i" task-harden T-100 >/dev/null 2>&1; echo $? > "$tmp/race.$i" ) &
    i=$((i + 1))
done
wait
wins=$(cat "$tmp"/race.* | grep -c '^0$')
[ "$wins" -eq 1 ] && ok || bad "racing acquire: $wins winners"
winner=$(sed -n 's/^session: //p' "$locks/task-T-100/owner")
expect 0 'winner releases' L release task-T-100 "$winner"

# ---- --wait
L acquire commit c1 task-create new-task >/dev/null
( sleep 2; sh "$LOCK" "$repo" release commit c1 >/dev/null ) &
expect 0 'acquire --wait gets the lock once freed' L acquire --wait 10 commit c2 task-create new-task
wait
expect 4 'acquire --wait gives up' L acquire --wait 1 commit c3 task-create new-task
expect 0 'release commit' L release commit c2
L acquire commit dead task-create new-task >/dev/null
touch -t 202001010000 "$locks/commit/owner"
expect 0 'a stale commit lock is taken over' L acquire commit c4 pm-commit x
contains 'says it was stale' 'stale lock from dead'
grep -qx 'session: dead' "$locks/commit/broken-from" && ok || bad 'stale commit lock keeps broken-from'
L acquire task-T-500 dead task-harden T-500 >/dev/null
touch -t 202001010000 "$locks/task-T-500/owner"
expect 4 'a stale task lock is never taken over on its own' L acquire task-T-500 c4 task-harden T-500
L release-all dead >/dev/null; L release-all c4 >/dev/null

# ---- release
expect 4 'release by a non-holder is refused' L release task-T-042 s2
[ -d "$locks/task-T-042" ] && ok || bad 'lock survives a refused release'
expect 0 'release of a free lock is fine' L release task-T-077 s2
contains 'says not held' 'not held'

# ---- note
L acquire workbench s1 task-implement T-042 >/dev/null
expect 0 'note a phase' L note s1 build '3/7 API routes'
contains 'note counts locks' 'noted build in 2 lock(s)'
own=$(git -C "$repo" rev-parse --path-format=absolute --git-dir)/pm-locks
grep -qx 'phase: build' "$own/workbench/owner" && ok || bad 'workbench phase'
grep -qx 'detail: 3/7 API routes' "$locks/task-T-042/owner" && ok || bad 'task detail'
grep -q '^noted: 20' "$locks/task-T-042/owner" && ok || bad 'noted time'
grep -qx 'skill: task-implement' "$locks/task-T-042/owner" && ok || bad 'note keeps the skill'
expect 1 'unknown phase refused' L note s1 testing
contains 'names the phases' 'kickoff build checks'
grep -qx 'phase: build' "$own/workbench/owner" && ok || bad 'refused note changes nothing'
expect 0 'note with no locks' L note s9 review
contains 'nothing held' 'no locks held'

# ---- status
expect 0 'status' L status
contains 'status lists the task lock' 'lock: task-T-042'
contains 'status lists the workbench' 'lock: workbench'

# ---- break, and exit 5 for the old holder
expect 0 'break takes over' L break task-T-042 s2 task-harden T-042
grep -qx 'session: s2' "$locks/task-T-042/owner" && ok || bad 'new owner'
grep -qx 'session: s1' "$locks/task-T-042/broken-from" && ok || bad 'broken-from keeps the old owner'
expect 5 'old holder note exits 5' L note s1 review
contains 'names the new holder' 'taken over by s2'
expect 5 'old holder release exits 5' L release task-T-042 s1
grep -qx 'session: s2' "$locks/task-T-042/owner" && ok || bad 'old holder release leaves the lock'
expect 0 'break a free lock just takes it' L break task-T-200 s2 task-harden T-200

# ---- release-all
expect 0 'release-all' L release-all s2
[ ! -d "$locks/task-T-042" ] && [ ! -d "$locks/task-T-200" ] && ok || bad 'release-all frees s2 locks'
[ -d "$own/workbench" ] && ok || bad "release-all leaves s1's workbench"
expect 0 'release-all for s1' L release-all s1
[ ! -d "$own/workbench" ] && ok || bad 'workbench freed'
expect 0 'after release-all, s1 notes cleanly' L note s1 review

# ---- worktree: workbench per checkout, task locks shared
git -C "$repo" worktree add -q "$tmp/wt" -b other 2>/dev/null
expect 0 'workbench in the main checkout' L acquire workbench w1 task-implement T-001
expect 0 'a separate workbench in a worktree' sh "$LOCK" "$tmp/wt" acquire workbench w2 task-implement T-002
expect 4 'task locks are shared across worktrees' sh "$LOCK" "$tmp/wt" acquire workbench w3 task-close T-003
L acquire task-T-001 w1 task-implement T-001 >/dev/null
expect 4 'task lock seen from the worktree' sh "$LOCK" "$tmp/wt" acquire task-T-001 w2 task-harden T-001
expect 0 'release-all reaches worktree locks' L release-all w2
expect 0 'freed workbench in the worktree' sh "$LOCK" "$tmp/wt" acquire workbench w3 task-close T-003
L release-all w1 >/dev/null; L release-all w3 >/dev/null

# ---- session-end hook
printf '{"session_id":"h1","cwd":"%s","hook_event_name":"SessionEnd","reason":"exit"}' "$repo" > "$tmp/hook.json"
L acquire task-T-300 h1 task-harden T-300 >/dev/null
expect 0 'SessionEnd hook' sh "$here/scripts/session-end.sh" < "$tmp/hook.json"
[ ! -d "$locks/task-T-300" ] && ok || bad 'SessionEnd hook releases the session'
printf '{"session_id":"h1","cwd":"/nonexistent"}' | sh "$here/scripts/session-end.sh" >/dev/null 2>&1 && ok || bad 'hook outside a repo exits 0'

# ---- pm-format.sh
pm="$tmp/pm"
mkdir -p "$pm"
expect 0 'no format file' sh "$FORMAT" "$pm"
contains 'missing format' 'none'
echo 1 > "$pm/format"
expect 0 'current format' sh "$FORMAT" "$pm"
echo 99 > "$pm/format"
expect 6 'newer format refused' sh "$FORMAT" "$pm"
contains 'says to update' 'update the pm plugin'
known=$(sed -n 's/^KNOWN=//p' "$FORMAT")
ts=$(sed -n 's/^export const FORMAT_VERSION = \([0-9]*\).*/\1/p' "$here/hooks/pm.ts")
[ "$known" = "$ts" ] && ok || bad "pm-format.sh KNOWN=$known but pm.ts FORMAT_VERSION=$ts"

# ---- pm-commit.sh: scoped commits, the commit lock, adding .pm/format
proj="$tmp/proj"
git init -q -b master "$proj"
git -C "$proj" config user.name 'Test User'; git -C "$proj" config user.email t@example.com
git -C "$proj" commit -q --allow-empty -m init
git -C "$proj" worktree add -q --orphan -b pm "$proj/.pm" 2>/dev/null || {
    git -C "$proj" checkout -q --orphan pm && git -C "$proj" rm -rq --cached . 2>/dev/null; git -C "$proj" commit -q --allow-empty -m 'pm root'
    git -C "$proj" checkout -q master && git -C "$proj" worktree add -q "$proj/.pm" pm
}
p="$proj/.pm"
mkdir -p "$p/tasks/backlog" "$p/tasks/active"
echo a > "$p/tasks/backlog/T-001-a.md"
echo 1 > "$p/format"
git -C "$p" add -A && git -C "$p" commit -q -m 'Set up pm docs'
echo b > "$p/tasks/backlog/T-002-b.md"
echo half > "$p/tasks/backlog/T-003-other-session.md"
expect 0 'scoped commit' sh "$COMMIT" "$p" k1 'Add T-002 B' tasks/backlog/T-002-b.md
[ "$(git -C "$p" show --name-only --format= HEAD)" = 'tasks/backlog/T-002-b.md' ] && ok || bad 'only the named path committed'
git -C "$p" status --porcelain | grep -q 'T-003-other-session' && ok || bad "another session's file left alone"
git -C "$p" mv tasks/backlog/T-001-a.md tasks/active/T-001-a.md
expect 0 'commit a move by naming both paths' sh "$COMMIT" "$p" k1 'Start T-001' tasks/backlog/T-001-a.md tasks/active/T-001-a.md
git -C "$p" show --name-status --format= HEAD | grep -q '^R' && ok || bad 'move committed as a rename'
expect 1 'no path named' sh "$COMMIT" "$p" k1 'Nothing'
[ ! -d "$(git -C "$p" rev-parse --path-format=absolute --git-common-dir)/pm-locks/commit" ] && ok || bad 'commit lock released'
sh "$LOCK" "$proj" acquire commit other task-create new-task >/dev/null
echo c > "$p/tasks/backlog/T-004-c.md"
expect 4 'commit lock held elsewhere' env PM_COMMIT_WAIT=1 sh "$COMMIT" "$p" k1 'Add T-004 C' tasks/backlog/T-004-c.md
sh "$LOCK" "$proj" release commit other >/dev/null
sh "$LOCK" "$proj" acquire commit k1 task-create new-task >/dev/null
expect 0 'commit under a lock the caller already holds' sh "$COMMIT" "$p" k1 'Add T-004 C' tasks/backlog/T-004-c.md
[ -d "$(git -C "$p" rev-parse --path-format=absolute --git-common-dir)/pm-locks/commit" ] && ok || bad "the caller's own commit lock is kept"
sh "$LOCK" "$proj" release commit k1 >/dev/null
sh "$LOCK" "$proj" acquire commit k1 task-create new-task >/dev/null
sh "$LOCK" "$proj" acquire task-T-003 other task-harden T-003 >/dev/null
expect 0 "sync with the caller's session while it holds the commit lock" env PM_COMMIT_WAIT=1 sh "$here/scripts/pm-sync.sh" "$p" k1
[ -d "$(git -C "$p" rev-parse --path-format=absolute --git-common-dir)/pm-locks/commit" ] && ok || bad 'sync keeps the caller-held commit lock'
contains 'sync leaves other sessions files alone' 'left alone'
sh "$LOCK" "$proj" release commit k1 >/dev/null
sh "$LOCK" "$proj" release-all other >/dev/null
expect 1 'sync refuses leftovers when no other session holds a lock' sh "$here/scripts/pm-sync.sh" "$p"
git -C "$p" rm -q format && git -C "$p" commit -q -m 'drop format'
echo d > "$p/tasks/backlog/T-005-d.md"
expect 0 'commit adds a missing format file' sh "$COMMIT" "$p" k1 'Add T-005 D' tasks/backlog/T-005-d.md
git -C "$p" show --name-only --format= HEAD | grep -qx format && ok || bad '.pm/format added by the first commit'
[ "$(cat "$p/format")" = 1 ] && ok || bad 'format is 1'
echo 99 > "$p/format" && git -C "$p" commit -q -am 'newer'
echo e > "$p/tasks/backlog/T-006-e.md"
expect 6 'commit refused on a newer format' sh "$COMMIT" "$p" k1 'Add T-006 E' tasks/backlog/T-006-e.md

echo "pm-lock tests: $passes passed, $fails failed"
[ "$fails" -eq 0 ]
