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
