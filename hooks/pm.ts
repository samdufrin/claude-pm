// Pure parsing of .pm/ files, following reference/conventions.md and
// reference/task-format.md of the pm plugin. No `$` here, so it is testable,
// and it imports only types, so it loads outside Claude Code too (an app can
// transpile and import it to read a project's .pm/ the way the skills do).

import type { PmAction, PmBoard, PmFiles, PmLock, PmRelease, PmStep, PmTask } from '../types'

export type { PmAction, PmBoard, PmFiles, PmLock, PmRelease, PmStep, PmTask }

/**
 * The highest `.pm/format` this plugin reads and writes (conventions.md,
 * Format version). scripts/pm-format.sh's KNOWN says the same.
 */
export const FORMAT_VERSION = 1

export type Frontmatter = Record<string, string>

export function splitFrontmatter(text: string): { fm: Frontmatter; body: string } {
  const fm: Frontmatter = {}
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (lines[0]?.trim() !== '---') return { fm, body: text }
  let end = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === '---') {
      end = i
      break
    }
    const m = /^([A-Za-z_][\w-]*):\s?(.*)$/.exec(lines[i] ?? '')
    if (m) fm[m[1]!] = stripComment(m[2]!.trim())
  }
  if (end < 0) return { fm: {}, body: text }
  return { fm, body: lines.slice(end + 1).join('\n') }
}

// `type: feature   # feature | fix` -> `feature`, but never inside quotes.
function stripComment(v: string): string {
  if (v.startsWith('"')) return v
  const i = v.search(/\s#/)
  return i < 0 ? v : v.slice(0, i).trim()
}

/** A YAML title as conventions.md quotes it, back to plain text. */
export function unquote(v: string): string {
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v.slice(1, -1).replace(/\\(["\\])/g, '$1')
  }
  return v
}

export function nullable(v: string | undefined): string | null {
  if (v === undefined || v === '' || v === 'null' || v === '~') return null
  return unquote(v)
}

export function inlineList(v: string | undefined): string[] {
  const m = /^\[(.*)\]$/.exec((v ?? '').trim())
  if (!m) return []
  return m[1]!
    .split(',')
    .map(s => unquote(s.trim()))
    .filter(Boolean)
}

/** `## 6. Build order` -> `Build order`, mapped to the section's text. */
export function sections(body: string): Map<string, string> {
  const out = new Map<string, string>()
  let name: string | null = null
  let buf: string[] = []
  for (const line of body.split('\n')) {
    const m = /^##\s+(?:\d+\.\s+)?(.+?)\s*$/.exec(line)
    if (m && !line.startsWith('###')) {
      if (name !== null) out.set(name, buf.join('\n'))
      name = m[1]!
      buf = []
    } else if (name !== null) {
      buf.push(line)
    }
  }
  if (name !== null) out.set(name, buf.join('\n'))
  return out
}

export function parseSteps(text: string | undefined): PmStep[] {
  if (!text) return []
  const items: { n: number; text: string }[] = []
  for (const line of text.split('\n')) {
    const m = /^(\d+)\.\s+(.*)$/.exec(line)
    if (m) items.push({ n: Number(m[1]), text: m[2]! })
    else if (items.length > 0) items[items.length - 1]!.text += '\n' + line
  }
  return items.map(({ n, text }) => {
    const name = /\*\*(.+?)\*\*/.exec(text)?.[1]?.replace(/\.$/, '') ?? `Step ${n}`
    const blocked = /\*\*Blocked:\*\*\s*([\s\S]*)$/.exec(text)?.[1]?.trim() ?? null
    return { n, name, isDone: /\*\*Done\.\*\*/.test(text), blocked }
  })
}

function shorten(s: string, max: number): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length <= max ? one : one.slice(0, max - 1) + '…'
}

/** The "Next" text of status/SKILL.md for an active task. */
export function nextStep(status: string, isQuick: boolean, steps: PmStep[]): string {
  if (status === 'built') return 'awaiting /pm:task-close'
  if (status === 'blocked') {
    const b = steps.find(s => s.blocked)
    return b ? `blocked at step ${b.n}: ${shorten(b.blocked!, 70)}` : 'blocked'
  }
  if (status === 'in-progress') {
    const s = steps.find(x => !x.isDone)
    if (s) return `step ${s.n}, ${s.name}`
    return isQuick ? 'every step done, awaiting /pm:task-close' : 'finishing up: rerun /pm:task-implement'
  }
  if (status === 'proposal') return 'harden it, then implement'
  if (status === 'ready') return 'ready to implement'
  return ''
}

export function parseTask(
  text: string,
  path: string,
  folder: PmTask['folder'],
): PmTask | null {
  const { fm, body } = splitFrontmatter(text)
  if (!fm.id) return null
  const secs = sections(body)
  const steps = parseSteps(secs.get('Build order'))
  const oq = (secs.get('Open questions') ?? '').trim()
  const openQuestions = oq === '' || /^None\.?$/.test(oq) ? 0 : (oq.match(/^\d+\./gm)?.length ?? 1)
  const manualText = secs.get('Manual acceptance')
  const manual = manualText
    ? {
        done: manualText.match(/^- \[[xX]\]/gm)?.length ?? 0,
        total: manualText.match(/^- \[[ xX]\]/gm)?.length ?? 0,
      }
    : null
  const status = fm.status ?? folderStatus(folder)
  const isQuick = fm.quick === 'true'
  return {
    id: fm.id,
    title: unquote(fm.title ?? ''),
    type: fm.type ?? 'feature',
    priority: fm.priority ?? 'normal',
    owner: unquote(fm.owner ?? ''),
    status,
    isQuick,
    created: fm.created ?? '',
    branch: nullable(fm.branch),
    release: nullable(fm.release),
    closed: nullable(fm.closed),
    folder,
    path,
    steps,
    unconfirmed: body.split('**Default, not confirmed:**').length - 1,
    openQuestions,
    manual,
    next: nextStep(status, isQuick, steps),
    lock: null,
    stalled: false,
  }
}

function folderStatus(folder: PmTask['folder']): string {
  return folder === 'done' ? 'done' : folder === 'active' ? 'in-progress' : 'proposal'
}

export function parseRelease(text: string, path: string, name: string): PmRelease {
  const { fm } = splitFrontmatter(text)
  return {
    name,
    path,
    version: nullable(fm.version),
    kind: fm.kind ?? 'release',
    status: fm.status ?? 'open',
    branch: nullable(fm.branch),
    opened: nullable(fm.opened),
    tag: nullable(fm.tag),
    tasks: inlineList(fm.tasks),
  }
}

const PRIORITY: Record<string, number> = { high: 0, normal: 1, low: 2 }

export function idNumber(id: string): number {
  return Number(/(\d+)/.exec(id)?.[1] ?? 0)
}

/** status/SKILL.md's backlog order: priority, then the lower ID. */
export function byBacklogOrder(a: PmTask, b: PmTask): number {
  return (
    (PRIORITY[a.priority] ?? 1) - (PRIORITY[b.priority] ?? 1) || idNumber(a.id) - idNumber(b.id)
  )
}

/** Workflow sections a skill needs, undefined per conventions.md. */
export function undefinedSections(
  text: string | null,
  required: string[],
  optional: string[],
): string[] {
  if (text === null) return required
  const secs = sections(text)
  const bad = (name: string) => {
    const body = secs.get(name)
    return body === undefined || body.trim() === '' || body.includes('<!-- fill in')
  }
  return [
    ...required.filter(bad),
    ...optional.filter(n => secs.has(n) && bad(n)),
  ]
}

/** The version a release would ship as, as status/SKILL.md proposes it. */
export function proposedVersion(
  current: string | null,
  taskIds: string[],
  tasks: PmTask[],
): { version: string | null; bump: 'minor' | 'patch'; why: string } {
  const feature = taskIds.find(id => tasks.find(t => t.id === id)?.type === 'feature')
  const bump = feature ? 'minor' : 'patch'
  const why = feature ? `${feature} is a feature` : 'fixes and chores only'
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(current ?? '')
  if (!m) return { version: null, bump, why }
  const [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const version = bump === 'minor' ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`
  return { version, bump, why }
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

// ---------------------------------------------------------------- locks

/** A lock's `owner` file (`key: value` lines) as a PmLock, or null without a session. */
export function parseLock(name: string, ownerText: string, brokenFromText?: string): PmLock | null {
  const kv = keyValues(ownerText)
  if (!kv.session) return null
  const opt = (k: string) => kv[k] || null
  return {
    name,
    session: kv.session,
    skill: kv.skill ?? '',
    subject: kv.subject ?? '',
    user: kv.user ?? '',
    started: kv.started ?? '',
    phase: opt('phase'),
    detail: opt('detail'),
    noted: opt('noted'),
    brokenFrom: brokenFromText === undefined ? null : keyValues(brokenFromText).session || null,
  }
}

function keyValues(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = /^([a-z-]+):\s?(.*)$/.exec(line)
    if (m && !(m[1]! in out)) out[m[1]!] = m[2]!.trim()
  }
  return out
}

/** How long ago a lock was taken: `45s`, `12m`, `3h`, `2d`. */
export function lockAge(lock: PmLock, now: number = Date.now()): string {
  const t = Date.parse(lock.started)
  if (Number.isNaN(t)) return '?'
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

/** One line for a lock: `/pm:task-implement T-042 by Jane (session ab12), build 3/7 API routes, 12m`. */
export function describeLock(lock: PmLock, now: number = Date.now()): string {
  const who = lock.user ? `${lock.user} (session ${lock.session})` : `session ${lock.session}`
  const phase = [lock.phase, lock.detail].filter(Boolean).join(' ')
  return [`/pm:${lock.skill} ${lock.subject}`.trim() + ` by ${who}`, phase, `${lockAge(lock, now)} ago`]
    .filter(Boolean)
    .join(', ')
}

// ---------------------------------------------------------------- board

const FOLDER_RE = /\/tasks\/(backlog|active|done)\/[^/]+$/

/**
 * The board from the raw files, with no I/O: tasks, releases, locks, the
 * format, stalled tasks. `base` carries what needs git (pm path, sync line,
 * current version, loose ends found from branches and workflow files); the
 * stalled tasks and a newer format are added to its loose ends here.
 */
export function buildBoard(files: PmFiles, base: Partial<PmBoard>): PmBoard {
  const locks: PmLock[] = []
  for (const l of files.locks) {
    const lock = parseLock(l.name, l.owner, l.brokenFrom)
    if (lock) locks.push(lock)
  }
  locks.sort((a, b) => (a.name === 'workbench' ? 1 : 0) - (b.name === 'workbench' ? 1 : 0) || a.name.localeCompare(b.name))
  const byName = new Map(locks.map(l => [l.name, l]))

  const tasks: PmTask[] = []
  for (const f of files.tasks) {
    const folder = FOLDER_RE.exec(f.path)?.[1] as PmTask['folder'] | undefined
    if (!folder) continue
    const t = parseTask(f.text, f.path, folder)
    if (!t) continue
    t.lock = byName.get(`task-${t.id}`) ?? null
    t.stalled = t.status === 'in-progress' && t.lock === null
    tasks.push(t)
  }
  const releases = files.releases.map(r => parseRelease(r.text, r.path, r.name))

  const raw = files.format?.trim() ?? ''
  const format = /^\d+$/.test(raw) ? Number(raw) : null
  const readOnly = format !== null && format > FORMAT_VERSION

  const looseEnds = [...(base.looseEnds ?? [])]
  if (raw !== '' && format === null) looseEnds.push(`.pm/format doesn't hold a format number.`)
  if (readOnly) looseEnds.push(formatNote(format!))
  for (const t of tasks.filter(t => t.stalled).sort((a, b) => idNumber(a.id) - idNumber(b.id))) {
    looseEnds.push(`${t.id} is in progress, but no session is building it: stalled. Resume it with /pm:task-implement ${t.id}.`)
  }

  return {
    pm: base.pm ?? null,
    error: base.error ?? null,
    sync: base.sync ?? '',
    currentVersion: base.currentVersion ?? null,
    tasks,
    releases,
    looseEnds,
    refreshedAt: base.refreshedAt ?? Date.now(),
    format,
    readOnly,
    locks,
    workbench: byName.get('workbench') ?? null,
  }
}

function formatNote(format: number): string {
  return `This .pm/ uses format ${format}, newer than this pm plugin understands (${FORMAT_VERSION}): update the pm plugin.`
}

// ---------------------------------------------------------------- actions

function action(
  id: string,
  skill: string,
  args: string,
  label: string,
  opts: { primary?: boolean; exclusive?: boolean; unavailable?: string | null } = {},
): PmAction {
  return {
    id,
    skill,
    args,
    label,
    primary: opts.primary ?? false,
    exclusive: opts.exclusive ?? false,
    unavailable: opts.unavailable ?? null,
  }
}

/** Why an action can't run, from the board alone, mirroring the skills' lock and format checks. */
function blocker(board: PmBoard, exclusive: boolean, taskLock: PmLock | null): string | null {
  if (board.readOnly) return formatNote(board.format!)
  if (taskLock) return `${taskLock.subject || 'The task'} is being worked on: ${describeLock(taskLock)}.`
  if (exclusive && board.workbench) return `The workbench is taken: ${describeLock(board.workbench)}.`
  return null
}

function openNext(board: PmBoard): PmRelease | null {
  return board.releases.find(r => r.name === 'next') ?? null
}

/**
 * What a task allows, as pm commands (D22), mirroring each skill's
 * preconditions from the files alone: the skill still checks git state and
 * is the authority. The primary action is the one to assign: proposal →
 * harden, ready → implement, in-progress/blocked → implement (resume),
 * built → close. A backlog task can also be deleted (task-delete).
 */
export function taskActions(task: PmTask, board: PmBoard): PmAction[] {
  const id = task.id
  const lock = task.lock
  const isHotfix = task.type === 'hotfix'
  const next = openNext(board)
  // task-implement builds a normal task off release/next, which exists while next.md is open.
  const noBase = !isHotfix && next?.status !== 'open'
    ? 'No release is open (release/next is missing between /pm:release-ship and /pm:release-deployed): deploy the shipped release with /pm:release-deployed first.'
    : null
  const implement = (label: string, primary: boolean) =>
    action('implement', 'task-implement', id, label, {
      primary,
      exclusive: true,
      unavailable: blocker(board, true, lock) ?? noBase,
    })
  const harden = (primary: boolean) =>
    action('harden', 'task-harden', id, 'Harden', { primary, unavailable: blocker(board, false, lock) })
  const hardenDefer = () =>
    action('harden-defer', 'task-harden', `${id} --defer-decisions`, 'Harden, Claude decides', {
      unavailable: blocker(board, false, lock),
    })
  // task-delete removes only an unstarted task; it asks before deleting.
  const del = () => action('delete', 'task-delete', id, 'Delete', { unavailable: blocker(board, false, lock) })

  switch (task.status) {
    case 'proposal':
      return [harden(true), hardenDefer(), implement('Implement', false), del()]
    case 'ready':
      return [implement('Implement', true), harden(false), del()]
    case 'in-progress':
    case 'blocked': {
      const acts = [implement('Resume build', true)]
      // A quick task with every step done can be closed straight away (task-close step 1).
      if (task.status === 'in-progress' && task.isQuick && task.steps.length > 0 && task.steps.every(s => s.isDone)) {
        acts.push(close(task, board, false))
      }
      return acts
    }
    case 'built':
      return [close(task, board, true), action('revise', 'task-implement', id, 'Revise', {
        exclusive: true,
        unavailable: blocker(board, true, lock),
      })]
    default:
      return []
  }
}

function close(task: PmTask, board: PmBoard, primary: boolean): PmAction {
  let unavailable = blocker(board, true, task.lock)
  if (!unavailable && task.folder !== 'active') unavailable = `${task.id} isn't in tasks/active/.`
  if (!unavailable && task.branch === null) unavailable = `${task.id} has no branch to close.`
  if (!unavailable) {
    if (task.type === 'hotfix') {
      const doc = board.releases.find(r => r.name === `hotfix-${task.id}`)
      if (doc) unavailable = `releases/hotfix-${task.id}.md already exists (${doc.status}).`
    } else if (openNext(board)?.status !== 'open') {
      unavailable = 'No release is open: run /pm:release-deployed once the shipped release is deployed, then close.'
    }
  }
  return action('close', 'task-close', task.id, 'Accept & close', { primary, exclusive: true, unavailable })
}

/**
 * What a release allows (D22, D43): Ship when open with tasks (a hotfix doc
 * ships by name), Deployed when shipping. Mirrors release-ship and
 * release-deployed's checks on the files; git state is the skill's to check.
 */
export function releaseActions(release: PmRelease, board: PmBoard): PmAction[] {
  const base = blocker(board, true, null)
  if (release.status === 'open') {
    const isHotfix = release.kind === 'hotfix'
    let unavailable = base
    if (!unavailable && release.tasks.length === 0) unavailable = 'Nothing to ship: no task has been closed into it yet.'
    if (!unavailable) {
      const notDone = release.tasks.find(id => board.tasks.find(t => t.id === id)?.status !== 'done')
      if (notDone) unavailable = `${notDone} isn't in tasks/done/.`
    }
    if (!unavailable && !isHotfix && board.releases.some(r => r.status === 'shipping' && r.kind !== 'hotfix')) {
      unavailable = 'A release is already shipping: deploy it with /pm:release-deployed first.'
    }
    return [
      action('ship', 'release-ship', isHotfix ? release.name : '', isHotfix ? 'Ship hotfix' : 'Ship release', {
        primary: true,
        exclusive: true,
        unavailable,
      }),
    ]
  }
  if (release.status === 'shipping') {
    return [
      action('deployed', 'release-deployed', release.version ?? '', 'Mark deployed', {
        primary: true,
        exclusive: true,
        unavailable: base ?? (release.version ? null : `releases/${release.name}.md has no version.`),
      }),
    ]
  }
  return []
}

/** An action as the command to type: `/pm:task-implement T-042`. */
export function actionCommand(a: PmAction): string {
  return `/pm:${a.skill}${a.args ? ` ${a.args}` : ''}`
}

// ---------------------------------------------------------------- task detail

export type PmDecision = { n: string; text: string; status: string; question: string }

/**
 * A task's sections for a detail view (task-format.md): the Goal line,
 * Summary, Decisions as rows (status `confirmed`, `default` or ``), Open
 * questions as items, and the Build order, Acceptance and Manual acceptance
 * text. Missing sections are empty.
 */
export function taskSections(text: string): {
  goal: string
  summary: string
  decisions: PmDecision[]
  openQuestions: string[]
  buildOrder: string
  acceptance: string
  manualAcceptance: string
} {
  const { body } = splitFrontmatter(text)
  const secs = sections(body)
  const get = (name: string) => (secs.get(name) ?? '').trim()
  const goal = /^\*\*Goal:\*\*\s*(.*)$/m.exec(body)?.[1]?.trim() ?? ''

  const decisions: PmDecision[] = []
  for (const line of get('Decisions').split('\n')) {
    const cells = splitRow(line)
    if (!cells || !/^D\d+$/.test(cells[0] ?? '')) continue
    const cell = cells[cells.length - 1] ?? ''
    const m = /^\*\*(Confirmed|Default, not confirmed)(?:\s*\([^)]*\))?:\*\*\s*/.exec(cell)
    decisions.push({
      n: cells[0]!,
      question: cells.length > 2 ? cells[1]! : '',
      text: m ? cell.slice(m[0].length) : cell,
      status: m ? (m[1] === 'Confirmed' ? 'confirmed' : 'default') : '',
    })
  }

  const oq = get('Open questions')
  const openQuestions: string[] = []
  if (oq !== '' && !/^None\.?$/.test(oq)) {
    for (const line of oq.split('\n')) {
      const m = /^\d+\.\s+(.*)$/.exec(line)
      if (m) openQuestions.push(m[1]!)
      else if (openQuestions.length > 0 && line.trim()) openQuestions[openQuestions.length - 1] += '\n' + line.trim()
    }
    if (openQuestions.length === 0) openQuestions.push(oq)
  }

  return {
    goal,
    summary: get('Summary').replace(/^\*\*Goal:\*\*.*\n?/m, '').trim(),
    decisions,
    openQuestions,
    buildOrder: get('Build order'),
    acceptance: get('Acceptance'),
    manualAcceptance: get('Manual acceptance'),
  }
}

/** `| D1 | a \| b | c |` -> [`D1`, `a | b`, `c`]; null for a non-row. */
function splitRow(line: string): string[] | null {
  const t = line.trim()
  if (!t.startsWith('|')) return null
  const cells: string[] = []
  let cur = ''
  for (let i = 1; i < t.length; i++) {
    const c = t[i]!
    if (c === '\\' && t[i + 1] === '|') {
      cur += '|'
      i++
    } else if (c === '|') {
      cells.push(cur.trim())
      cur = ''
    } else cur += c
  }
  if (cur.trim()) cells.push(cur.trim())
  return cells
}
