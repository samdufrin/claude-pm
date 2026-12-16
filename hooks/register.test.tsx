import { expect, test } from 'claude-code/testing'

import { nextStep, parseSteps, parseTask, proposedVersion, undefinedSections, unquote } from './pm'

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

const FILES: Record<string, string> = {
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
    if (args.startsWith('rev-parse --abbrev-ref')) return out('origin/pm')
    if (args.startsWith('rev-list')) return out('0\t2')
    if (args.startsWith('symbolic-ref')) return out('origin/master')
    if (args.startsWith('tag')) return out('v1.4.2\nv1.4.1')
    if (args.startsWith('for-each-ref')) return out('refs/heads/task/T-002-shopping-list\nrefs/heads/task/T-009-stale')
    return out('', 1)
  })
  on('fs.list', (_, e) => {
    const prefix = e.path.replace(/\/$/, '') + '/'
    const names = Object.keys(FILES).filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
    return {
      value: names.map(p => ({ name: p.slice(prefix.length), kind: 'file' as const, size: FILES[p]!.length, mtimeMs: 1, isLink: false })),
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
  }
})
