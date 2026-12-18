import { expect, test } from 'claude-code/testing'

import type { PmBoard, PmFiles } from '../types'
import {
  buildBoard,
  FORMAT_VERSION,
  nextStep,
  parseLock,
  parseSteps,
  parseTask,
  proposedVersion,
  releaseActions,
  taskActions,
  taskSections,
  undefinedSections,
  unquote,
} from './pm'

const PM = '/repo/.pm'

const READY = `---
id: T-003
title: "Login: show error"
type: feature
priority: high
owner: Jane Doe
status: ready
quick: false
created: 2026-12-01
branch: null
release: null
commits: []
merge: null
closed: null
---
# T-003: Login: show error

## 2. Decisions
| # | Question | Decision |
|---|---|---|
| D1 | a | **Confirmed:** x |
| D2 | b | **Default, not confirmed:** y |

## 3. Open questions
None.

## 6. Build order
1. **Model.** Add it. **Verify:** \`npm test\`
`

const ACTIVE = `---
id: T-002
title: Shopping list
type: feature
priority: normal
owner: Jane Doe
status: in-progress
quick: false
created: 2026-11-20
branch: task/T-002-shopping-list
release: null
commits: []
merge: null
closed: null
---
# T-002: Shopping list

## 6. Build order
1. **Schema.** Tables. **Verify:** \`npm test\` **Done.**
2. **Wire the API.** Routes.
   More text. **Verify:** \`npm test\`
3. **UI.** Page. **Verify:** \`npm test\`
`

const NEXT = `---
version: null
kind: release
status: open
branch: release/next
opened: 2026-11-01T10:00:00Z
shipped: null
deployed: null
tag: null
merge: null
tasks: [T-001]
---
`

const DONE = ACTIVE.replace('T-002', 'T-001').replace('status: in-progress', 'status: done').replace(/type: feature/, 'type: fix')

const OWNER = (session: string, skill: string, subject: string, phase = '', detail = '') =>
  `session: ${session}\nskill: ${skill}\nsubject: ${subject}\nuser: Jane Doe\nstarted: 2026-12-17T14:02:00Z\nphase: ${phase}\ndetail: ${detail}\nnoted: \n`

const FILES: Record<string, string> = {
  [`/repo/.git/pm-locks/task-T-003/owner`]: OWNER('abc123', 'task-harden', 'T-003', 'review'),
  [`/repo/.git/pm-locks/workbench/owner`]: OWNER('def456', 'task-implement', 'T-009', 'build', '2/5 API routes'),
  [`${PM}/format`]: '1\n',
  [`${PM}/tasks/backlog/T-003-login.md`]: READY,
  [`${PM}/tasks/active/T-002-shopping-list.md`]: ACTIVE,
  [`${PM}/tasks/done/T-001-old.md`]: DONE,
  [`${PM}/releases/next.md`]: NEXT,
  [`${PM}/workflows/testing.md`]: '## Full check\n`npm test`\n\n## Environment\n<!-- fill in: how -->\n',
  [`${PM}/workflows/release.md`]: '## Deploy\nx\n## After deploy\nNone.\n## Rollback\ny\n',
}

const PANE = {
  plugin: 'pm',
  component: 'Pane',
  requestId: 'pm-board',
  props: {
    title: 'pm',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

type TestOn = Parameters<Extract<Parameters<typeof test>[1], (...a: any[]) => any>>[1]

function engine(on: TestOn, filled: string[]) {
  on('command.register', () => ({ value: { command: 'pm-board' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    const args = e.argv.slice(1).join(' ')
    const out = (stdout: string, exitCode = 0) => ({
      value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    })
    if (args.startsWith('worktree list')) {
      return out(`worktree /repo\nHEAD abc\nbranch refs/heads/master\n\nworktree ${PM}\nHEAD def\nbranch refs/heads/pm\n`)
    }
    if (args.startsWith('rev-parse --show-toplevel')) return out('/repo')
    if (args.startsWith('rev-parse --path-format=absolute --git-common-dir')) return out('/repo/.git\n/repo/.git')
    if (args.startsWith('rev-parse --abbrev-ref')) return out('origin/pm')
    if (args.startsWith('rev-list')) return out('0\t2')
    if (args.startsWith('symbolic-ref')) return out('origin/master')
    if (args.startsWith('tag')) return out('v1.4.2\nv1.4.1')
    if (args.startsWith('for-each-ref')) return out('refs/heads/task/T-002-shopping-list\nrefs/heads/task/T-009-stale')
    return out('', 1)
  })
  on('fs.list', (_, e) => {
    const prefix = e.path.replace(/\/$/, '') + '/'
    const seen = new Map<string, 'file' | 'dir'>()
    for (const p of Object.keys(FILES).filter(p => p.startsWith(prefix))) {
      const rest = p.slice(prefix.length)
      const name = rest.split('/')[0]!
      seen.set(name, rest.includes('/') ? 'dir' : 'file')
    }
    return {
      value: [...seen].map(([name, kind]) => ({ name, kind, size: FILES[prefix + name]?.length ?? 0, mtimeMs: 1, isLink: false })),
    }
  })
  on('fs.read', (_, e) => {
    const text = FILES[e.path]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
}

test('parsers follow the task format', async () => {
  expect(unquote('"\\"Save\\" button"')).toBe('"Save" button')
  const steps = parseSteps('1. **A.** x **Done.**\n2. **B.** y\n   z **Blocked:** tests fail')
  expect(steps.map(s => s.isDone)).toEqual([true, false])
  expect(steps[1]!.blocked).toBe('tests fail')
  expect(nextStep('in-progress', false, steps)).toBe('step 2, B')
  expect(nextStep('blocked', false, steps)).toBe('blocked at step 2: tests fail')
  const t = parseTask(READY, '/x.md', 'backlog')!
  expect(t.title).toBe('Login: show error')
  expect(t.unconfirmed).toBe(1)
  expect(t.openQuestions).toBe(0)
  expect(proposedVersion('v1.4.2', ['T-003'], [t]).version).toBe('1.5.0')
  expect(proposedVersion('v1.4.2', [], [t]).version).toBe('1.4.3')
  expect(undefinedSections('## Full check\nx\n## Environment\n<!-- fill in: a -->', ['Full check', 'Environment'], [])).toEqual(['Environment'])
})

test('the board lists tasks and opens one, on every surface', async ($, on) => {
  const filled: string[] = []
  engine(on, filled)
  // With the workbench free, so T-002's build can be resumed.
  const bench = FILES['/repo/.git/pm-locks/workbench/owner']!
  delete FILES['/repo/.git/pm-locks/workbench/owner']
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Release next: 1 task → 1\.4\.3 \(patch\)/ }))).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /2 commits behind origin\/pm/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Environment in workflows\/testing\.md/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /task\/T-009-stale \(local\) has no active task/ })).toBeDefined()
    expect(await ui.find({ key: 'task:T-002' })).toBeDefined()

    await ui.press({ key: 'task:T-002' })
    expect(await ui.find({ type: 'Text', text: /Next: step 2, Wire the API/ })).toBeDefined()
    await ui.press({ key: 'implement' })
    expect(filled.at(-1)).toBe('/pm:task-implement T-002')

    await ui.press({ key: 'back' })
    await ui.press({ key: 'new' })
    expect(filled.at(-1)).toBe('/pm:task-create ')
    await ui.unmount()
  }  FILES['/repo/.git/pm-locks/workbench/owner'] = bench
})

// ---------------------------------------------------------------- pm.ts: locks, board, actions

const HOTFIX = READY.replace('id: T-003', 'id: T-008').replace('type: feature', 'type: hotfix').replace('status: ready', 'status: built').replace('branch: null', 'branch: hotfix/T-008-crash')
const BUILT = ACTIVE.replace('id: T-002', 'id: T-004').replace('status: in-progress', 'status: built')

function files(over: Partial<PmFiles> = {}): PmFiles {
  return {
    format: '1',
    tasks: [
      { path: `${PM}/tasks/backlog/T-003-login.md`, text: READY },
      { path: `${PM}/tasks/active/T-002-shopping-list.md`, text: ACTIVE },
      { path: `${PM}/tasks/active/T-004-built.md`, text: BUILT },
      { path: `${PM}/tasks/active/T-008-crash.md`, text: HOTFIX },
      { path: `${PM}/tasks/done/T-001-old.md`, text: DONE },
    ],
    releases: [{ path: `${PM}/releases/next.md`, name: 'next', text: NEXT }],
    locks: [],
    ...over,
  }
}
const board = (over: Partial<PmFiles> = {}): PmBoard => buildBoard(files(over), { pm: PM, looseEnds: ['from git'] })
const task = (b: PmBoard, id: string) => b.tasks.find(t => t.id === id)!
const act = (b: PmBoard, id: string, action: string) => taskActions(task(b, id), b).find(a => a.id === action)!

test('parseLock reads an owner file', async () => {
  const l = parseLock('task-T-042', OWNER('s1', 'task-implement', 'T-042', 'build', '3/7 API routes'), OWNER('s0', 'task-implement', 'T-042'))!
  expect(l.session).toBe('s1')
  expect(l.skill).toBe('task-implement')
  expect(l.subject).toBe('T-042')
  expect(l.user).toBe('Jane Doe')
  expect(l.started).toBe('2026-12-17T14:02:00Z')
  expect(l.phase).toBe('build')
  expect(l.detail).toBe('3/7 API routes')
  expect(l.noted).toBe(null)
  expect(l.brokenFrom).toBe('s0')
  expect(parseLock('commit', 'skill: x\n')).toBe(null)
  expect(parseLock('commit', OWNER('s2', 'pm-commit', 'Add T-1'))!.brokenFrom).toBe(null)
})

test('buildBoard: locks, stalled tasks and the format', async () => {
  const b = board()
  expect(FORMAT_VERSION).toBe(1)
  expect(b.format).toBe(1)
  expect(b.readOnly).toBe(false)
  expect(b.pm).toBe(PM)
  expect(task(b, 'T-002').stalled).toBe(true)
  expect(task(b, 'T-004').stalled).toBe(false)
  expect(b.looseEnds[0]).toBe('from git')
  expect(b.looseEnds.some(l => /T-002 is in progress, but no session is building it/.test(l))).toBe(true)

  const held = board({
    locks: [
      { name: 'workbench', owner: OWNER('s1', 'task-implement', 'T-002', 'checks') },
      { name: 'task-T-002', owner: OWNER('s1', 'task-implement', 'T-002', 'checks') },
      { name: 'commit', owner: '' },
    ],
  })
  expect(held.locks.map(l => l.name)).toEqual(['task-T-002', 'workbench'])
  expect(held.workbench?.session).toBe('s1')
  expect(task(held, 'T-002').lock?.phase).toBe('checks')
  expect(task(held, 'T-002').stalled).toBe(false)
  expect(held.looseEnds.some(l => /stalled/.test(l))).toBe(false)

  const newer = board({ format: '2' })
  expect(newer.readOnly).toBe(true)
  expect(newer.looseEnds.some(l => /format 2.*update the pm plugin/.test(l))).toBe(true)
  expect(board({ format: null }).format).toBe(null)
  expect(board({ format: null }).readOnly).toBe(false)
})

test('taskActions mirror the skills: primary per status, locks and the open release', async () => {
  const b = board()
  const primary = (id: string) => taskActions(task(b, id), b).find(a => a.primary)
  expect(primary('T-003')).toMatchObject({ skill: 'task-implement', args: 'T-003', exclusive: true, unavailable: null })
  expect(primary('T-002')).toMatchObject({ skill: 'task-implement', label: 'Resume build' })
  expect(primary('T-004')).toMatchObject({ skill: 'task-close', args: 'T-004', exclusive: true, unavailable: null })
  expect(taskActions(task(b, 'T-001'), b)).toEqual([])
  const proposal = buildBoard(files({ tasks: [{ path: `${PM}/tasks/backlog/T-005-p.md`, text: READY.replace('id: T-003', 'id: T-005').replace('status: ready', 'status: proposal') }] }), {})
  expect(taskActions(task(proposal, 'T-005'), proposal).find(a => a.primary)).toMatchObject({ skill: 'task-harden', exclusive: false })
  expect(taskActions(task(proposal, 'T-005'), proposal).map(a => a.id)).toEqual(['harden', 'harden-defer', 'implement', 'delete'])
  expect(act(b, 'T-003', 'delete')).toMatchObject({ skill: 'task-delete', args: 'T-003', exclusive: false, primary: false, unavailable: null })
  expect(taskActions(task(b, 'T-002'), b).some(a => a.id === 'delete')).toBe(false)
  expect(taskActions(task(b, 'T-004'), b).some(a => a.id === 'delete')).toBe(false)
  const blocked = buildBoard(files({ tasks: [{ path: `${PM}/tasks/active/T-006-b.md`, text: ACTIVE.replace('id: T-002', 'id: T-006').replace('status: in-progress', 'status: blocked') }] }), {})
  expect(taskActions(task(blocked, 'T-006'), blocked)[0]).toMatchObject({ skill: 'task-implement', primary: true })

  // Another session holds the task: nothing on it, harden included.
  const taskHeld = board({ locks: [{ name: 'task-T-003', owner: OWNER('s9', 'task-harden', 'T-003', 'review') }] })
  expect(act(taskHeld, 'T-003', 'harden').unavailable).toMatch(/T-003 is being worked on: \/pm:task-harden T-003 by Jane Doe \(session s9\), review/)
  expect(act(taskHeld, 'T-003', 'implement').unavailable).not.toBe(null)
  expect(act(taskHeld, 'T-003', 'delete').unavailable).toMatch(/T-003 is being worked on/)

  // The workbench is taken: exclusive actions wait, harden doesn't.
  const bench = board({ locks: [{ name: 'workbench', owner: OWNER('s7', 'task-implement', 'T-002', 'build', '1/3 Schema') }] })
  expect(act(bench, 'T-003', 'implement').unavailable).toMatch(/workbench is taken: \/pm:task-implement T-002 by Jane Doe \(session s7\), build 1\/3 Schema/)
  expect(act(bench, 'T-003', 'harden').unavailable).toBe(null)
  expect(act(bench, 'T-004', 'close').unavailable).toMatch(/workbench is taken/)

  // No open release: a normal task can't be built or closed; a hotfix can.
  const shipping = board({ releases: [{ path: `${PM}/releases/1.5.0.md`, name: '1.5.0', text: NEXT.replace('status: open', 'status: shipping').replace('version: null', 'version: 1.5.0') }] })
  expect(act(shipping, 'T-003', 'implement').unavailable).toMatch(/No release is open/)
  expect(act(shipping, 'T-004', 'close').unavailable).toMatch(/No release is open/)
  expect(act(shipping, 'T-008', 'close').unavailable).toBe(null)

  // A hotfix whose release doc exists can't be closed again.
  const hotfixDoc = board({ releases: [{ path: `${PM}/releases/hotfix-T-008.md`, name: 'hotfix-T-008', text: NEXT.replace('kind: release', 'kind: hotfix') }] })
  expect(act(hotfixDoc, 'T-008', 'close').unavailable).toMatch(/hotfix-T-008\.md already exists/)

  // A newer format: everything read-only.
  const newer = board({ format: '3' })
  expect(taskActions(task(newer, 'T-003'), newer).every(a => a.unavailable !== null)).toBe(true)
})

test('releaseActions: ship when open with done tasks, deployed when shipping', async () => {
  const b = board()
  const next = b.releases[0]!
  expect(releaseActions(next, b)).toEqual([
    { id: 'ship', skill: 'release-ship', args: '', label: 'Ship release', primary: true, exclusive: true, unavailable: null },
  ])
  const empty = buildBoard(files({ releases: [{ path: '', name: 'next', text: NEXT.replace('tasks: [T-001]', 'tasks: []') }] }), {})
  expect(releaseActions(empty.releases[0]!, empty)[0]!.unavailable).toMatch(/Nothing to ship/)
  const notDone = buildBoard(files({ releases: [{ path: '', name: 'next', text: NEXT.replace('tasks: [T-001]', 'tasks: [T-001, T-004]') }] }), {})
  expect(releaseActions(notDone.releases[0]!, notDone)[0]!.unavailable).toMatch(/T-004 isn't in tasks\/done/)
  const hot = buildBoard(files({ releases: [{ path: '', name: 'hotfix-T-001', text: NEXT.replace('kind: release', 'kind: hotfix') }] }), {})
  expect(releaseActions(hot.releases[0]!, hot)[0]).toMatchObject({ args: 'hotfix-T-001', label: 'Ship hotfix' })
  const shipping = buildBoard(files({ releases: [{ path: '', name: '1.5.0', text: NEXT.replace('status: open', 'status: shipping').replace('version: null', 'version: 1.5.0') }] }), {})
  expect(releaseActions(shipping.releases[0]!, shipping)[0]).toMatchObject({ skill: 'release-deployed', args: '1.5.0', unavailable: null })
  const bench = buildBoard(files({ locks: [{ name: 'workbench', owner: OWNER('s1', 'task-close', 'T-004') }] }), {})
  expect(releaseActions(bench.releases[0]!, bench)[0]!.unavailable).toMatch(/workbench is taken/)
  const deployed = buildBoard(files({ releases: [{ path: '', name: '1.4.0', text: NEXT.replace('status: open', 'status: deployed') }] }), {})
  expect(releaseActions(deployed.releases[0]!, deployed)).toEqual([])
})

test('taskSections splits a task for a detail view', async () => {
  const text = READY.replace('# T-003: Login: show error\n', '# T-003: Login: show error\n\n**Goal:** Users see why login failed.\n\n## 1. Summary\nShow the error.\n') +
    '\n## 7. Acceptance\n- It shows.\n\n## Manual acceptance\n- [ ] Try it\n'
  const s = taskSections(text.replace('## 3. Open questions\nNone.', '## 3. Open questions\n1. Which copy?\n   Ask design.\n2. Where?'))
  expect(s.goal).toBe('Users see why login failed.')
  expect(s.summary).toBe('Show the error.')
  expect(s.decisions).toEqual([
    { n: 'D1', question: 'a', text: 'x', status: 'confirmed' },
    { n: 'D2', question: 'b', text: 'y', status: 'default' },
  ])
  expect(s.openQuestions).toEqual(['Which copy?\nAsk design.', 'Where?'])
  expect(s.buildOrder).toMatch(/^1\. \*\*Model\.\*\*/)
  expect(s.acceptance).toBe('- It shows.')
  expect(s.manualAcceptance).toBe('- [ ] Try it')
  expect(taskSections(text).openQuestions).toEqual([])
})

test('the board shows held locks and stalled tasks', async ($, on) => {
  const filled: string[] = []
  engine(on, filled)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Held locks/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /workbench: \/pm:task-implement T-009 by Jane Doe \(session def456\), build 2\/5 API routes/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /T-002 is in progress, but no session is building it: stalled/ })).toBeDefined()
  await ui.press({ key: 'task:T-003' })
  expect(await ui.find({ type: 'Text', text: /Held: \/pm:task-harden T-003 by Jane Doe \(session abc123\), review/ })).toBeDefined()
  await ui.press({ key: 'implement' })
  expect(filled).toEqual([])
  await ui.unmount()
})
