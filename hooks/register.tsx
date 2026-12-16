import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PmBoard, PmRelease, PmTask, PmView } from '../types'
import {
  byBacklogOrder,
  idNumber,
  parseRelease,
  parseTask,
  plural,
  proposedVersion,
  splitFrontmatter,
  undefinedSections,
} from './pm'

const PANE = 'pm-board'
const TITLE = 'pm'
const FOLDERS = ['backlog', 'active', 'done'] as const
const BRANCH_RE = /^(task|hotfix)\/T-[0-9]{3,}-[a-z0-9-]+$/

// Change a tag when that value's fields change: a reload then reads what the
// earlier code stored as the initial value instead.
const board = atom({ plugin: 'pm', key: 'board' } as const, null, { shape: 'board-1' })
const view = atom({ plugin: 'pm', key: 'view' } as const, { tab: 'board', selected: null }, {
  shape: 'view-1',
})

// Module variables: lost at a reload, rebuilt by session.start.
let cwd = '.'
let lastSig = ''
let isRefreshing = false

type $ = EngineInterface

async function git($: $, args: string[], dir: string): Promise<string | null> {
  try {
    const r = await $.process.run(['git', ...args], { cwd: dir, timeoutMs: 10_000 })
    return r.exitCode === 0 ? r.stdout.trim() : null
  } catch {
    return null
  }
}

async function findPm($: $): Promise<string | null> {
  const list = await git($, ['worktree', 'list', '--porcelain'], cwd)
  if (list === null) return null
  let path: string | null = null
  for (const line of list.split('\n')) {
    if (line.startsWith('worktree ')) path = line.slice(9)
    if (line === 'branch refs/heads/pm') return path
  }
  return null
}

async function listMd($: $, dir: string) {
  try {
    return (await $.fs.list(dir)).filter(f => f.kind === 'file' && f.name.endsWith('.md'))
  } catch {
    return []
  }
}

/** A cheap fingerprint of the files the board is built from. */
async function signature($: $, pm: string): Promise<string> {
  const dirs = [...FOLDERS.map(f => `${pm}/tasks/${f}`), `${pm}/releases`, `${pm}/workflows`]
  const parts = await Promise.all(
    dirs.map(async d => (await listMd($, d)).map(f => `${d}/${f.name}:${f.mtimeMs}:${f.size}`).join('|')),
  )
  return parts.join('\n')
}

async function readOrNull($: $, path: string): Promise<string | null> {
  try {
    return await $.fs.read(path)
  } catch {
    return null
  }
}

async function build($: $): Promise<PmBoard> {
  const empty: PmBoard = {
    pm: null,
    error: null,
    sync: '',
    currentVersion: null,
    tasks: [],
    releases: [],
    looseEnds: [],
    refreshedAt: Date.now(),
  }
  const pm = await findPm($)
  if (pm === null) return { ...empty, error: 'pm is not set up in this clone.' }
  const root = (await git($, ['rev-parse', '--show-toplevel'], cwd)) ?? cwd

  const tasks: PmTask[] = []
  for (const folder of FOLDERS) {
    const dir = `${pm}/tasks/${folder}`
    for (const f of await listMd($, dir)) {
      if (!/^T-\d+/.test(f.name)) continue
      const text = await readOrNull($, `${dir}/${f.name}`)
      const task = text === null ? null : parseTask(text, `${dir}/${f.name}`, folder)
      if (task) tasks.push(task)
    }
  }

  const releases: PmRelease[] = []
  for (const f of await listMd($, `${pm}/releases`)) {
    const text = await readOrNull($, `${pm}/releases/${f.name}`)
    if (text !== null) releases.push(parseRelease(text, `${pm}/releases/${f.name}`, f.name.replace(/\.md$/, '')))
  }

  // .pm/ against origin/pm, as of the last fetch (this pane never fetches).
  let sync = 'no upstream, so nothing is pulled or pushed.'
  if ((await git($, ['rev-parse', '--abbrev-ref', '@{upstream}'], pm)) !== null) {
    const counts = await git($, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], pm)
    const [ahead = 0, behind = 0] = (counts ?? '0 0').split(/\s+/).map(Number)
    sync =
      ahead === 0 && behind === 0
        ? 'up to date with origin/pm (as of the last fetch).'
        : [
            behind ? `${plural(behind, 'commit')} behind origin/pm` : '',
            ahead ? `${plural(ahead, 'commit')} ahead, not pushed yet` : '',
          ]
            .filter(Boolean)
            .join(', ') + '.'
  }

  // Current version: the highest v* tag on the default branch.
  let def = (await git($, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], root))?.replace(/^origin\//, '') ?? null
  if (def === null) {
    def = (await git($, ['rev-parse', '--verify', '-q', 'refs/heads/master'], root)) !== null ? 'master' : 'main'
  }
  const tags = await git($, ['tag', '--merged', def, '--sort=-v:refname', '--list', 'v*'], root)
  const currentVersion = tags?.split('\n')[0]?.trim() || null

  // Loose ends: unfilled workflow sections, stray and missing branches, bad values.
  const looseEnds: string[] = []
  const testing = await readOrNull($, `${pm}/workflows/testing.md`)
  for (const s of undefinedSections(testing, ['Full check', 'Environment'], [
    'Targeted checks',
    'Conditional checks',
    'Security-sensitive paths',
    'Quick checks',
  ])) {
    looseEnds.push(`## ${s} in workflows/testing.md isn't filled in.`)
  }
  const release = await readOrNull($, `${pm}/workflows/release.md`)
  for (const s of undefinedSections(release, ['Deploy', 'After deploy', 'Rollback'], [])) {
    looseEnds.push(`## ${s} in workflows/release.md isn't filled in.`)
  }

  const refs = await git(
    $,
    ['for-each-ref', '--format=%(refname)', 'refs/heads/task', 'refs/heads/hotfix', 'refs/remotes/origin/task', 'refs/remotes/origin/hotfix'],
    root,
  )
  const where = new Map<string, Set<string>>()
  for (const ref of (refs ?? '').split('\n').filter(Boolean)) {
    const local = ref.startsWith('refs/heads/')
    const name = ref.replace(/^refs\/(heads|remotes\/origin)\//, '')
    if (!where.has(name)) where.set(name, new Set())
    where.get(name)!.add(local ? 'local' : 'origin')
  }
  const active = tasks.filter(t => t.folder === 'active')
  const leaving = new Set<string>()
  for (const t of tasks.filter(t => t.folder === 'done' && t.branch?.startsWith('hotfix/'))) {
    const open = releases.some(r => r.name === `hotfix-${t.id}` && r.status === 'open')
    const shipping = releases.some(r => r.status === 'shipping' && r.tasks.includes(t.id))
    if (open || shipping) leaving.add(t.branch!)
  }
  for (const [name, at] of where) {
    if (active.some(t => t.branch === name) || leaving.has(name)) continue
    const place = at.size === 2 ? 'both' : at.has('local') ? 'local' : 'on origin'
    looseEnds.push(`Branch ${name} (${place}) has no active task.`)
  }
  for (const t of active) {
    if (t.branch && !where.has(t.branch)) looseEnds.push(`${t.id}'s branch ${t.branch} is missing locally and on origin.`)
  }
  for (const t of tasks) {
    if (t.branch && !BRANCH_RE.test(t.branch)) looseEnds.push(`branch: in ${t.id} isn't a valid task branch.`)
  }
  for (const r of releases) {
    if (r.version && !/^\d+\.\d+\.\d+$/.test(r.version)) looseEnds.push(`version: in releases/${r.name}.md isn't a valid version.`)
  }

  return { pm, error: null, sync, currentVersion, tasks, releases, looseEnds, refreshedAt: Date.now() }
}

async function refresh($: $, force: boolean): Promise<void> {
  if (isRefreshing) return
  isRefreshing = true
  try {
    const pm = await findPm($)
    const sig = pm === null ? 'none' : await signature($, pm)
    if (!force && sig === lastSig) return
    lastSig = sig
    const next = await build($)
    await update($, board, () => next)
  } finally {
    isRefreshing = false
  }
}

async function fillPrompt($: $, text: string, isFocused: boolean): Promise<void> {
  const r = await $.prompt.fill({ text })
  if (!r.isFilled) $.ui.toast(`Couldn't reach the prompt. Type: ${text.trim()}`)
  else if (isFocused) $.ui.toast('In the prompt: Esc to get there, then Enter to run.')
}

// ---------------------------------------------------------------- drawing

const STATUS_COLOR: Record<string, string> = {
  proposal: 'subtle',
  ready: 'suggestion',
  'in-progress': 'warning',
  built: 'success',
  blocked: 'error',
  done: 'inactive',
}

function openRelease(b: PmBoard) {
  return b.releases.find(r => r.name === 'next' && r.status === 'open') ?? null
}

/** The actions a task's status allows, each a pm command to put in the prompt. */
function taskActions(t: PmTask): { key: string; hotkey: string; label: string; command: string; primary?: boolean }[] {
  const id = t.id
  switch (t.status) {
    case 'proposal':
      return [
        { key: 'harden', hotkey: 'h', label: 'Harden', command: `/pm:task-harden ${id}`, primary: true },
        { key: 'harden-defer', hotkey: 'd', label: 'Harden, Claude decides', command: `/pm:task-harden ${id} --defer-decisions` },
        { key: 'implement', hotkey: 'i', label: 'Implement', command: `/pm:task-implement ${id}` },
      ]
    case 'ready':
      return [
        { key: 'implement', hotkey: 'i', label: 'Implement', command: `/pm:task-implement ${id}`, primary: true },
        { key: 'harden', hotkey: 'h', label: 'Harden', command: `/pm:task-harden ${id}` },
      ]
    case 'in-progress':
    case 'blocked':
      return [{ key: 'implement', hotkey: 'i', label: 'Resume build', command: `/pm:task-implement ${id}`, primary: true }]
    case 'built':
      return [{ key: 'close', hotkey: 'c', label: 'Accept & close', command: `/pm:task-close ${id}`, primary: true }]
    default:
      return []
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    lastSig = ''
    await $.command.register({
      name: 'pm-board',
      description: 'Open the pm board: tasks, releases and loose ends from .pm/',
    })
    const started = await next(e)
    await refresh($, true)
    const b = await read($, board)
    if (b?.pm) void $.ui.open({ id: PANE, title: TITLE })
    // Files: a cheap check every 3 s. Git state (sync, branches, tags): every minute.
    $.clock.every(3_000, () => void refresh($, false))
    $.clock.every(60_000, () => void refresh($, true))
    return started
  })

  on('command.run', { command: 'pm-board' }, async $ => {
    await refresh($, true)
    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })
    return { text: opened.isPlaced ? 'pm board opened.' : `pm board: ${opened.reason}` }
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    void refresh($, true)
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown } = $.ui.resolve(e)
    const b = await read($, board)
    const v: PmView = await read($, view)
    const cols = e.props.bodyColumns
    const isFocused = e.props.isFocused
    const setView = (patch: Partial<PmView>) => update($, view, old => ({ ...old, ...patch }))
    const fill = (text: string) => fillPrompt($, text, isFocused)

    if (b === null) return <Text dimColor>Reading .pm/…</Text>

    if (b.error !== null || b.pm === null) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text>{b.error ?? 'pm is not set up in this clone.'}</Text>
          <Box flexDirection="row" gap={1}>
            <Button key="init" hotkey="i" variant="primary" onPress={() => fill('/pm:docs-init ')}>
              Set up pm
            </Button>
            <Button key="refresh" hotkey="r" onPress={() => refresh($, true)}>
              Refresh
            </Button>
          </Box>
        </Box>
      )
    }

    const rel = openRelease(b)
    const active = b.tasks.filter(t => t.folder === 'active').sort((x, y) => idNumber(x.id) - idNumber(y.id))
    const backlog = b.tasks.filter(t => t.folder === 'backlog').sort(byBacklogOrder)
    const done = b.tasks.filter(t => t.folder === 'done').sort((x, y) => idNumber(y.id) - idNumber(x.id))

    // A glance for the desktop app's minimized widget.
    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column">
          <Text bold>pm</Text>
          <Text>
            {plural(active.length, 'active task')} · {backlog.length} in backlog
          </Text>
          {rel && <Text dimColor>Release next: {plural(rel.tasks.length, 'task')}</Text>}
        </Box>
      )
    }

    const taskRow = (t: PmTask, detail: string) => (
      <Button key={`task:${t.id}`} plain onPress={() => setView({ selected: t.id })}>
        <Text bold>{t.id}</Text> {t.title}
        {'\n   '}
        <Text color={STATUS_COLOR[t.status] ?? 'text'}>{t.status}</Text>
        <Text dimColor> · {detail}</Text>
      </Button>
    )

    // ---- one task
    const selected = v.selected ? b.tasks.find(t => t.id === v.selected) : undefined
    if (v.selected && selected) {
      const t = selected
      const text = (await readOrNull($, t.path)) ?? ''
      const body = splitFrontmatter(text).body.trim()
      const facts = [t.type, `${t.priority} priority`, t.owner, t.isQuick ? 'quick' : ''].filter(Boolean).join(' · ')
      const flags = [
        t.unconfirmed ? `${plural(t.unconfirmed, 'decision')} not confirmed` : '',
        t.openQuestions ? `${plural(t.openQuestions, 'open question')}` : '',
        t.manual ? `manual acceptance ${t.manual.done}/${t.manual.total}` : '',
      ].filter(Boolean)
      const stepsDone = t.steps.filter(s => s.isDone).length
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between">
            <Text bold wrap="truncate-end">
              {t.id} {t.title}
            </Text>
            <Button key="back" hotkey="b" dimColor onPress={() => setView({ selected: null })}>
              Back
            </Button>
          </Box>
          <Text>
            <Text color={STATUS_COLOR[t.status] ?? 'text'}>{t.status}</Text>
            <Text dimColor> · {facts}</Text>
          </Text>
          {t.branch && <Text dimColor>branch {t.branch}</Text>}
          {t.next && <Text>Next: {t.next}</Text>}
          {t.steps.length > 0 && <Text dimColor>Build order: {stepsDone}/{t.steps.length} steps done</Text>}
          {flags.length > 0 && <Text color="warning">{flags.join(' · ')}</Text>}
          {t.closed && <Text dimColor>Closed {t.closed}{t.release ? `, shipped in ${t.release}` : ''}</Text>}
          <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginTop={1}>
            {taskActions(t).map(a => (
              <Button key={a.key} hotkey={a.hotkey} variant={a.primary ? 'primary' : undefined} onPress={() => fill(a.command)}>
                {a.label}
              </Button>
            ))}
          </Box>
          <Box overflowY="scroll" flexDirection="column" marginTop={1}>
            <Markdown text={`[${t.path.split('/').pop()}](file://${encodeURI(t.path)})\n\n${body}`} />
          </Box>
        </Box>
      )
    }

    // ---- header and tabs
    let headline = 'No release open.'
    if (rel) {
      const p = proposedVersion(b.currentVersion, rel.tasks, b.tasks)
      headline =
        rel.tasks.length === 0
          ? 'Release next: no tasks yet.'
          : `Release next: ${plural(rel.tasks.length, 'task')} → ${p.version ?? '?'} (${p.bump})`
    }
    const tab = (k: PmView['tab'], label: string, hotkey: string) => (
      <Button key={`tab:${k}`} hotkey={hotkey} plain dimColor={v.tab !== k} onPress={() => setView({ tab: k, selected: null })}>
        {v.tab === k ? <Text bold underline>{label}</Text> : label}
      </Button>
    )
    const header = (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold wrap="truncate-end">{headline}</Text>
          <Button key="refresh" hotkey="r" dimColor onPress={() => refresh($, true)}>
            Refresh
          </Button>
        </Box>
        <Text dimColor wrap="truncate-end">
          .pm/ {b.sync}
          {b.currentVersion ? ` Current ${b.currentVersion}.` : ''}
        </Text>
        <Box flexDirection="row" columnGap={2} marginTop={1}>
          {tab('board', 'Board', '1')}
          {tab('releases', 'Releases', '2')}
          {tab('done', `Done (${done.length})`, '3')}
        </Box>
      </Box>
    )

    // ---- list bodies
    let list
    if (v.tab === 'releases') {
      const shown = [...b.releases].sort((x, y) => (y.opened ?? '').localeCompare(x.opened ?? ''))
      list = (
        <Box flexDirection="column" gap={1}>
          {shown.length === 0 && <Text dimColor>No release docs.</Text>}
          {shown.map(r => {
            const title = r.name === 'next' ? 'next' : r.kind === 'hotfix' ? r.name : r.version ?? r.name
            const action =
              r.status === 'open' && r.kind === 'hotfix'
                ? { label: 'Ship hotfix', command: `/pm:release-ship ${r.name}` }
                : r.status === 'open' && r.tasks.length > 0
                  ? { label: 'Ship release', command: '/pm:release-ship' }
                  : r.status === 'shipping'
                    ? { label: 'Mark deployed', command: `/pm:release-deployed ${r.version ?? ''}` }
                    : null
            return (
              <Box key={`rel:${r.name}`} flexDirection="column">
                <Box flexDirection="row" justifyContent="space-between">
                  <Text>
                    <Text bold>{title}</Text>
                    <Text color={r.status === 'open' ? 'suggestion' : r.status === 'shipping' ? 'warning' : 'inactive'}>
                      {' '}
                      {r.status}
                    </Text>
                  </Text>
                  {action && (
                    <Button key={`relact:${r.name}`} variant="primary" onPress={() => fill(action.command)}>
                      {action.label}
                    </Button>
                  )}
                </Box>
                <Text dimColor wrap="truncate-end">
                  {r.tasks.length ? r.tasks.map(id => `${id} ${b.tasks.find(t => t.id === id)?.title ?? ''}`.trim()).join(', ') : 'no tasks'}
                </Text>
                {r.tag && <Text dimColor>tag {r.tag}</Text>}
              </Box>
            )
          })}
        </Box>
      )
    } else if (v.tab === 'done') {
      list = (
        <Box flexDirection="column">
          {done.length === 0 && <Text dimColor>Nothing done yet.</Text>}
          {done.map(t => taskRow(t, [t.type, t.closed ? `closed ${t.closed}` : '', t.release ? `in ${t.release}` : ''].filter(Boolean).join(' · ')))}
        </Box>
      )
    } else {
      list = (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            <Text bold>Active</Text>
            {active.length === 0 && <Text dimColor>None.</Text>}
            {active.map(t => taskRow(t, t.next || t.owner))}
          </Box>
          <Box flexDirection="column">
            <Text bold>Backlog{backlog.length ? ` (${backlog.length})` : ''}</Text>
            {backlog.length === 0 && <Text dimColor>Empty.</Text>}
            {backlog.map(t => taskRow(t, `${t.priority} · ${t.type}${t.unconfirmed ? ` · ${t.unconfirmed} unconfirmed` : ''}`))}
          </Box>
          {b.looseEnds.length > 0 && (
            <Box flexDirection="column">
              <Text bold color="warning">Loose ends</Text>
              {b.looseEnds.map(l => (
                <Text dimColor>- {l}</Text>
              ))}
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" width={cols}>
        {header}
        <Box overflowY="scroll" flexDirection="column" marginTop={1}>
          {list}
        </Box>
        <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginTop={1}>
          <Button key="new" hotkey="n" variant="primary" onPress={() => fill('/pm:task-create ')}>
            New task
          </Button>
          <Button key="quick" hotkey="q" onPress={() => fill('/pm:task-create --quick ')}>
            Quick task
          </Button>
          <Button key="hotfix" hotkey="x" onPress={() => fill('/pm:task-create --hotfix ')}>
            Hotfix
          </Button>
          <Button key="status" hotkey="s" onPress={() => fill('/pm:status')}>
            Status
          </Button>
        </Box>
      </Box>
    )
  })
}
