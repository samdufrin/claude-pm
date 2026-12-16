// Pure parsing of .pm/ files, following reference/conventions.md and
// reference/task-format.md of the pm plugin. No `$` here, so it is testable.

import type { PmRelease, PmStep, PmTask } from '../types'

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
