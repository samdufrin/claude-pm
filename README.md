# pm

A Claude Code plugin for markdown project management. A project's tasks, releases, workflows and architecture docs live as markdown files on an orphan git branch, `pm`, checked out at `.pm/` in the project root. Any agent or teammate can pick up work from those files alone. There's no tracker, no wiki and no pull requests.

`.pm/` is gitignored on code branches, so it reads the same whichever branch you're on. The skills commit and push the `pm` branch themselves.

## Install

```sh
claude plugin marketplace add samdufrin/claude-pm
claude plugin install pm@samduf
```

That installs it for you, in every project. To share it with a project's team, use project scope: `/pm:docs-init` commits a `.claude/settings.json` that names the `samduf` marketplace and enables `pm@samduf`. Claude Code doesn't install it from that alone, so each person runs this once in their clone:

```sh
claude plugin install pm@samduf --scope project
```

The plugin has no version number: every commit pushed to this repo is the new version. The project settings turn on auto-update for the marketplace, so changes arrive on their own. For a user-scope install, turn on auto-update for `samduf` in `/plugin`, or run `claude plugin marketplace update samduf`.

**Trust.** An update reaches every installer automatically, and the skills run git and the project's check commands on your machine. So this repo is pushed to only with two-factor authentication, and `master` is a protected branch. A project that would rather pin a version can set `ref` (a branch or tag of this repo) on the marketplace's source in its `.claude/settings.json`, and turn `autoUpdate` off:

```json
"extraKnownMarketplaces": {
  "samduf": {
    "source": { "source": "github", "repo": "samdufrin/claude-pm", "ref": "<tag or branch>" },
    "autoUpdate": false
  }
}
```

A marketplace source takes `ref` but not `sha`, so to pin an exact commit, pin a tag or branch you trust not to move.

## Commands

| Command | What it does |
|---|---|
| `/pm:docs-init [baseline-version]` | Sets pm up in a project, or attaches `.pm/` in a fresh clone of a project that already uses it. |
| `/pm:status` | Shows where things stand: the open release, tasks in progress and their next step, the top of the backlog, loose ends. Read-only. |
| `/pm:task-create [--quick \| --hotfix] <description>` | Interviews you, then writes a task to the backlog. `--quick` writes a short task with no interview, for very small changes. `--hotfix` writes the same short task for an urgent fix to released code. |
| `/pm:task-harden <id> [--defer-decisions]` | Finds and settles, in up to five passes, whatever an implementer would have to guess. `--defer-decisions` takes Claude's recommendation instead of asking. |
| `/pm:task-implement <id>` | Asks everything up front, then builds the task unattended on its own branch, step by step, with review, checks, a security audit and a manual acceptance checklist. |
| `/pm:task-close <id>` | Your acceptance. Merges the task into `release/next` after the full check, records its outcome and adds it to the open release. A hotfix isn't merged here; it gets its own release doc. |
| `/pm:task-delete <id> [--yes]` | Deletes a task that hasn't been started (proposal or ready), after you confirm. Deleting the highest-numbered task frees its ID for the next new task; a lower one leaves a gap. `--yes` skips the confirmation. |
| `/pm:release-ship [hotfix-T-043] [major\|minor\|patch]` | Merges the open release (or a hotfix) into the default branch after the full check, tags it locally and gives you the push command. |
| `/pm:release-deployed [version] [deploy-time]` | After you push and deploy: marks the release deployed and opens the next one. |
| `/pm-board` | Opens the board pane (below). |

A task goes create → harden → implement → close, each in its own session. The task file is the only thing passed between them. `<id>` is `T-042`, or just `42`.

## Several sessions in one project

You can run several Claude sessions in one clone, say one hardening a task while another builds. Locks keep them apart: only one session at a time works on a task, and only one at a time switches branches and runs checks in a checkout (implement, close, ship, deployed and docs-init). A skill that finds a lock taken stops before changing anything and names the session holding it; if that session is gone (a crash), it asks whether to take over. Locks live in the git dir, never in a commit, and are freed when a skill ends or its session exits. Skills record their phase in them ("build 3/7 API routes"), which `/pm:status` and the board show. Commits in `.pm/` name their files, so one session never commits another's half-written task. `.pm/format` records the format version; an older plugin refuses to write a newer one.

## The board

A pane beside the chat shows what `/pm:status` would: the open release and the version it would ship as, active tasks and their next step, the backlog in priority order, releases, done tasks and loose ends. Click a task to see its file, its build progress and what's still unconfirmed. It opens on its own in a project with `.pm/`, and `/pm-board` opens it anywhere.

It also lists held locks with their phase and age, and flags in-progress tasks no session is building as stalled. Its buttons put the matching command in the prompt (Harden, Implement, Accept & close, Delete, Ship release, New task and so on), and you press Enter to run it. The pane itself only reads: it never writes, commits, pushes or fetches, so the skills stay the only writers. It rereads `.pm/` within a few seconds of a change, and git state every minute and after each turn; its ahead/behind count is as of your last fetch.

The pane needs a Claude Code recent enough to load a plugin's hooks module (it was built on 2.1.349). On an older one the skills work as before.

## The `.pm/` layout

```
.pm/
  README.md            the index: start here
  architecture/        how the system is built
  workflows/
    testing.md         how to check a change
    release.md         how a release reaches users
  tasks/
    backlog/           proposal, ready
    active/            in-progress, built, blocked
    done/              done
  releases/            next.md (the open release), hotfix-T-043.md, 1.1.0.md…
```

A task is one file, such as `tasks/backlog/T-042-shopping-list.md`. Its ID never changes. The folder it's in shows its status, and the skills move it.

Every project fills in its two workflow files. The skills hold the process; these hold the project's facts.

- `testing.md` needs `## Full check` (the command that runs every check) and `## Environment` (how to start what the checks need, or `None.`). Optional: `## Targeted checks` (your tests in groups, such as Playwright tags, each with what it covers; `/pm:task-implement` runs only the groups a change needs, and the full check runs only at `/pm:task-close` and `/pm:release-ship`), `## Conditional checks`, `## Security-sensitive paths`, `## Quick checks`.
- `release.md` needs `## Deploy`, `## After deploy` and `## Rollback`.

A section is undefined while its heading is missing, it's empty or it still holds a `fill in` comment. A skill that needs an undefined section stops and names it, before changing anything.

## Git flow

- `task/T-042-shopping-list` comes off `release/next` and merges back into it at `/pm:task-close`.
- `release/next` always exists. `/pm:release-ship` merges it into the default branch and tags it `vX.Y.Z`.
- `hotfix/T-043-…` comes off the default branch and ships on its own as a patch release.
- Every merge is `--no-ff`. Nothing is squashed or fast-forwarded, so the commits a task records stay reachable.

The skills push `pm` and the work branches (`task/*`, `hotfix/*`, `release/next`), so a task started on one machine can be resumed on another. They never push the default branch or tags: pushing those may deploy, so you do it. The report ends with the exact command, for example `git push origin main v1.1.0`. Nothing is ever force-pushed.

## Setup

**New project.** On the default branch, with a clean checkout, run `/pm:docs-init`, optionally with the version the current state should be tagged as (`/pm:docs-init 1.0.0`). It creates the `pm` branch and `.pm/`, commits `Set up pm` on the default branch (the `.gitignore` line, a short block in `CLAUDE.md` and `.claude/settings.json`), tags the baseline, opens `release/next`, and pushes `pm` and `release/next`. Then fill in the two workflow files, and push the default branch and the tag yourself.

**Fresh clone.** Run `claude plugin install pm@samduf --scope project`, then `/pm:docs-init`. It finds the `pm` branch on origin and attaches it at `.pm/` without committing anything.

## Requirements

- git 2.42 or later (for `git worktree add --orphan`).
- A POSIX `sh`. The scripts are plain `sh`.
- `/pm:docs-init` merges `.claude/settings.json` with `python3` or `jq` when either is installed, and otherwise edits it directly.

## Developing the plugin

Every push to this repo reaches every user, so try a change locally first:

```sh
claude --plugin-dir /path/to/claude-pm
```

Run `/reload-plugins` in that session after editing a skill. Before pushing, check the manifests and the board's hooks module, and run its tests:

```sh
claude plugin validate .
claude plugin test .
sh tests/pm-lock.test.sh
```

The board is `hooks/register.tsx` (drawing and git), `hooks/pm.ts` (parsing `.pm/` files, kept free of side effects so it's testable) and `types/index.d.ts` (the state it keeps). `pm.ts` imports only types, so other tools can load it to read `.pm/` as the skills do: `buildBoard` assembles a board from the raw files and lock `owner` files, `taskActions` and `releaseActions` say which commands a task or release allows and why not, and `taskSections` splits a task for a detail view. `tests/pm-lock.test.sh` covers the lock, commit, sync and format scripts. `hooks/hooks.json` also declares a `SessionEnd` command hook that frees the ending session's locks.

The eval suite in `evals/` runs the skills against scripted repos and grades the results:

```sh
claude plugin eval . --scaffold --trust-plugin --ablation none -j 4 --allow-tools Bash Read Write Edit Glob Grep Skill Agent
```

It needs a machine where Claude Code can sandbox Bash.

This is a personal tool, shared as is. Issues and pull requests aren't accepted. Fork it if you want it to work differently.

## License

MIT. See `LICENSE`.
