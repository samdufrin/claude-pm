export type PmStep = {
  n: number
  name: string
  isDone: boolean
  blocked: string | null
}

export type PmTask = {
  id: string
  title: string
  type: string
  priority: string
  owner: string
  status: string
  isQuick: boolean
  created: string
  branch: string | null
  release: string | null
  closed: string | null
  folder: 'backlog' | 'active' | 'done'
  path: string
  steps: PmStep[]
  unconfirmed: number
  openQuestions: number
  manual: { done: number; total: number } | null
  next: string
  /** The task lock (`task-T-042`), when a session holds it. */
  lock: PmLock | null
  /** `in-progress` with no task lock: no session is building it (D24). */
  stalled: boolean
}

/** A held pm lock, from its `owner` file (conventions.md, Locks). */
export type PmLock = {
  /** `task-T-042`, `commit` or `workbench`. */
  name: string
  session: string
  skill: string
  subject: string
  user: string
  started: string
  phase: string | null
  detail: string | null
  noted: string | null
  /** The session the lock was taken over from (its `broken-from` file), if any. */
  brokenFrom: string | null
}

/** One action a task or release allows, as a pm command (D22). */
export type PmAction = {
  id: string
  skill: string
  args: string
  label: string
  primary: boolean
  /** Needs the workbench (D19): implement, close, ship, deployed. */
  exclusive: boolean
  /** Why it can't run now, or null. The skill's own check still decides. */
  unavailable: string | null
}

/** The raw files buildBoard assembles a board from (locks read from the git dirs). */
export type PmFiles = {
  format: string | null
  tasks: { path: string; text: string }[]
  releases: { path: string; name: string; text: string }[]
  locks: { name: string; owner: string; brokenFrom?: string }[]
}

export type PmRelease = {
  name: string
  path: string
  version: string | null
  kind: string
  status: string
  branch: string | null
  opened: string | null
  tag: string | null
  tasks: string[]
}

export type PmBoard = {
  pm: string | null
  error: string | null
  sync: string
  currentVersion: string | null
  tasks: PmTask[]
  releases: PmRelease[]
  looseEnds: string[]
  refreshedAt: number
  /** `.pm/format`, or null when missing (format 1). */
  format: number | null
  /** The format is newer than this plugin's FORMAT_VERSION: show, don't act. */
  readOnly: boolean
  /** Every held lock: task and commit locks, then the workbench. */
  locks: PmLock[]
  /** The workbench lock of this checkout, when held. */
  workbench: PmLock | null
}

export type PmView = {
  tab: 'board' | 'releases' | 'done'
  selected: string | null
}

declare module 'claude-code' {
  interface PluginState {
    pm: {
      board: Shaped<PmBoard | null>
      view: Shaped<PmView>
    }
  }
}
