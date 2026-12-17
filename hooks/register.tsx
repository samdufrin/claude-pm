import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PmAction, PmBoard, PmFiles, PmTask, PmView } from '../types'
import {
  actionCommand,
  buildBoard,
  byBacklogOrder,
  describeLock,
  idNumber,
  plural,
  proposedVersion,
  releaseActions,
  splitFrontmatter,
  taskActions,
  undefinedSections,
} from './pm'

const PANE = 'pm-board'
const TITLE = 'pm'
const FOLDERS = ['backlog', 'active', 'done'] as const
const BRANCH_RE = /^(task|hotfix)\/T-[0-9]{3,}-[a-z0-9-]+$/

// Change a tag when that value's fields change: a reload then reads what the
// earlier code stored as the initial value instead.
const board = atom({ plugin: 'pm', key: 'board' } as const, null, { shape: 'board-2' })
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

/** A cheap fingerprint of the files the board is built from, locks and format included. */
async function signature($: $, pm: string): Promise<string> {
  const dirs = [...FOLDERS.map(f => `${pm}/tasks/${f}`), `${pm}/releases`, `${pm}/workflows`]
  const parts = await Promise.all(
    dirs.map(async d => (await listMd($, d)).map(f => `${d}/${f.name}:${f.mtimeMs}:${f.size}`).join('|')),
  )
  const locks = await Promise.all(
    (await lockDirs($)).map(async d => {
      try {
        return (await $.fs.list(d)).map(e => `${d}/${e.name}:${e.mtimeMs}`).join('|')
      } catch {
        return ''
      }
    }),
  )
  let format = ''
  try {
    format = (await $.fs.list(pm)).filter(f => f.name === 'format').map(f => `${f.mtimeMs}:${f.size}`).join('')
  } catch {}
  return [...parts, ...locks, format].join('\n')
}

// Where pm-lock.sh keeps locks (conventions.md, Locks): task and commit locks in
// the clone's shared git dir, this checkout's workbench in its own git dir.
let gitDirs: { common: string; own: string } | null = null

async function findGitDirs($: $): Promise<{ common: string; own: string } | null> {
  if (gitDirs) return gitDirs
  const out = await git($, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--git-dir'], cwd)
  const [common, own] = (out ?? '').split('\n').map(l => l.trim())
  if (!common || !own) return null
  gitDirs = { common, own }
  return gitDirs
}

async function lockDirs($: $): Promise<string[]> {
  const g = await findGitDirs($)
  if (!g) return []
  return g.common === g.own ? [`${g.common}/pm-locks`] : [`${g.common}/pm-locks`, `${g.own}/pm-locks`]
}

async function readLocks($: $): Promise<PmFiles['locks']> {
  const g = await findGitDirs($)
  if (!g) return []
  const out: PmFiles['locks'] = []
  const take = async (dir: string, keep: (name: string) => boolean) => {
    let entries: { name: string; kind: string }[] = []
    try {
      entries = await $.fs.list(dir)
    } catch {
      return
    }
    for (const e of entries) {
      if (e.kind !== 'dir' || !keep(e.name)) continue
      const owner = await readOrNull($, `${dir}/${e.name}/owner`)
      if (owner === null) continue
      const brokenFrom = await readOrNull($, `${dir}/${e.name}/broken-from`)
      out.push(brokenFrom === null ? { name: e.name, owner } : { name: e.name, owner, brokenFrom })
    }
  }
  await take(`${g.common}/pm-locks`, n => n === 'commit' || /^task-T-\d{3,}$/.test(n))
  await take(`${g.own}/pm-locks`, n => n === 'workbench')
  return out
}

async function readOrNull($: $, path: string): Promise<string | null> {
  try {
    return await $.fs.read(path)
  } catch {
    return null
  }
}

async function build($: $): Promise<PmBoard> {
  const pm = await findPm($)
  if (pm === null) {
    return buildBoard({ format: null, tasks: [], releases: [], locks: [] }, { error: 'pm is not set up in this clone.' })
  }
  const root = (await git($, ['rev-parse', '--show-toplevel'], cwd)) ?? cwd

  // The raw files; pm.ts's buildBoard parses them the same way for any client.
  const files: PmFiles = { format: await readOrNull($, `${pm}/format`), tasks: [], releases: [], locks: await readLocks($) }
  for (const folder of FOLDERS) {
    const dir = `${pm}/tasks/${folder}`
    for (const f of await listMd($, dir)) {
      if (!/^T-\d+/.test(f.name)) continue
      const text = await readOrNull($, `${dir}/${f.name}`)
      if (text !== null) files.tasks.push({ path: `${dir}/${f.name}`, text })
    }
  }
  for (const f of await listMd($, `${pm}/releases`)) {
    const text = await readOrNull($, `${pm}/releases/${f.name}`)
    if (text !== null) files.releases.push({ path: `${pm}/releases/${f.name}`, name: f.name.replace(/\.md$/, ''), text })
  }
  const parsed = buildBoard(files, {})
  const { tasks, releases } = parsed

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

  // Git-derived loose ends first, then buildBoard's (format, stalled tasks).
  return { ...parsed, pm, sync, currentVersion, looseEnds: [...looseEnds, ...parsed.looseEnds], refreshedAt: Date.now() }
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

const HOTKEY: Record<string, string> = { harden: 'h', 'harden-defer': 'd', implement: 'i', close: 'c', revise: 'v' }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    lastSig = ''
    gitDirs = null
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
    // An action from pm.ts: an unavailable one stays visible, dimmed, and says why when pressed.
    const actionButton = (a: PmAction, key: string, hotkey?: string) => (
      <Button
        key={key}
        hotkey={hotkey}
        variant={a.primary && !a.unavailable ? 'primary' : undefined}
        dimColor={a.unavailable !== null}
        onPress={() => (a.unavailable ? $.ui.toast(a.unavailable) : fill(actionCommand(a)))}
      >
        {a.label}
      </Button>
    )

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
          {t.lock && <Text color="warning">Held: {describeLock(t.lock)}</Text>}
          {t.stalled && <Text color="warning">Stalled: no session is building it. Resume build to pick it up.</Text>}
          {t.steps.length > 0 && <Text dimColor>Build order: {stepsDone}/{t.steps.length} steps done</Text>}
          {flags.length > 0 && <Text color="warning">{flags.join(' · ')}</Text>}
          {t.closed && <Text dimColor>Closed {t.closed}{t.release ? `, shipped in ${t.release}` : ''}</Text>}
          <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginTop={1}>
            {taskActions(t, b).map(a => actionButton(a, a.id, HOTKEY[a.id]))}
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
        {b.readOnly && (
          <Text color="error">
            .pm/ uses format {b.format}, newer than this pm plugin understands: update the pm plugin. Showing it read-only.
          </Text>
        )}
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
            const action = releaseActions(r, b)[0]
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
                  {action && actionButton(action, `relact:${r.name}`)}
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
            {active.map(t =>
              taskRow(
                t,
                [t.next || t.owner, t.lock ? [t.lock.phase, t.lock.detail].filter(Boolean).join(' ') || 'held' : t.stalled ? 'stalled' : '']
                  .filter(Boolean)
                  .join(' · '),
              ),
            )}
          </Box>
          <Box flexDirection="column">
            <Text bold>Backlog{backlog.length ? ` (${backlog.length})` : ''}</Text>
            {backlog.length === 0 && <Text dimColor>Empty.</Text>}
            {backlog.map(t => taskRow(t, `${t.priority} · ${t.type}${t.unconfirmed ? ` · ${t.unconfirmed} unconfirmed` : ''}`))}
          </Box>
          {b.locks.length > 0 && (
            <Box flexDirection="column">
              <Text bold>Held locks</Text>
              {b.locks.map(l => (
                <Text key={`lock:${l.name}`} dimColor wrap="truncate-end">
                  - {l.name}: {describeLock(l)}
                  {l.brokenFrom ? ` (taken over from session ${l.brokenFrom})` : ''}
                </Text>
              ))}
            </Box>
          )}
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
