#!/usr/bin/env node
// A stand-in for the Office Master app's MCP server ("office"), for evals.
// It speaks MCP over stdio (newline-delimited JSON-RPC), offers one tool,
// ask_user, with the input and result shapes of conventions.md's Asking
// section (plan D35), answers each call from a scripted answers file and
// logs every call, so a case can count the visits a skill made.
//
// Usage: node office-stub.mjs <answers.json> <calls.jsonl>
//
// answers.json (every key optional):
//   {
//     "visits": [                       // one entry per call, in order
//       { "match": [                    // first rule whose regex matches the
//           { "question": "priority",   // item's question (case-insensitive),
//             "answer": { "chosen": ["high"] } } ],  // or "id": "<id>"
//         "fallback": "deferred",       // for items no rule matches
//         "discuss": "...",             // returned as the visit's discuss
//         "cancelled": true }           // returned as cancelled
//     ],
//     "fallback": "recommended"         // for visits past the list
//   }
// A fallback is "recommended" (choice: the recommended option, else the
// first; text: "No preference: use your judgement."; confirm: yes;
// checklist: every check passed) or "deferred" ("Your call": deferred: true).
//
// calls.jsonl gets one line per call: {"visit": n, "at": ISO time,
// "input": <the tool input>, "result": <what was returned>}.
// No dependencies: plain Node (18+).

import { readFileSync, appendFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'

const [answersPath, logPath] = process.argv.slice(2)
if (!answersPath || !logPath) {
  process.stderr.write('usage: node office-stub.mjs <answers.json> <calls.jsonl>\n')
  process.exit(2)
}

const script = existsSync(answersPath) ? JSON.parse(readFileSync(answersPath, 'utf8')) : {}
let visit = 0

const inputSchema = {
  type: 'object',
  required: ['title', 'items'],
  properties: {
    title: { type: 'string' },
    intro: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'kind', 'question'],
        properties: {
          id: { type: 'string' },
          kind: { type: 'string', enum: ['choice', 'text', 'confirm', 'checklist'] },
          question: { type: 'string' },
          context: { type: 'string' },
          options: {
            type: 'array',
            items: {
              type: 'object',
              required: ['label'],
              properties: { label: { type: 'string' }, detail: { type: 'string' }, recommended: { type: 'boolean' } },
            },
          },
          multi: { type: 'boolean' },
          allowOther: { type: 'boolean', default: true },
          checks: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
}

const tool = {
  name: 'ask_user',
  description:
    'Ask the user everything you need in one desk visit. Every item can come back "Your call" (deferred: true), ' +
    'the visit can come back with discuss (the user wants to talk in the terminal) or cancelled (the user sent you home).',
  inputSchema,
}

function fallbackAnswer(item, mode) {
  if (mode === 'deferred') return { deferred: true }
  switch (item.kind) {
    case 'choice': {
      const opts = item.options || []
      const rec = opts.find((o) => o.recommended) || opts[0]
      return rec ? { chosen: [rec.label] } : { deferred: true }
    }
    case 'text':
      return { text: 'No preference: use your judgement.' }
    case 'confirm':
      return { yes: true }
    case 'checklist':
      return { checks: (item.checks || []).map((check) => ({ check, passed: true })) }
    default:
      return { deferred: true }
  }
}

function answer(input) {
  const plan = (script.visits || [])[visit] || {}
  const mode = plan.fallback || script.fallback || 'recommended'
  const result = { answers: {} }
  for (const item of Array.isArray(input?.items) ? input.items : []) {
    const rule = (plan.match || []).find(
      (r) => (r.id && r.id === item.id) || (r.question && new RegExp(r.question, 'i').test(item.question || '')),
    )
    let a = rule ? { ...rule.answer } : fallbackAnswer(item, mode)
    // A scripted free-text answer fits either kind: `text` for a text item,
    // `other` (the user's own answer) for a choice.
    if (item.kind === 'text' && a.other !== undefined && a.text === undefined) a = { text: a.other }
    if (item.kind === 'choice' && a.text !== undefined && a.chosen === undefined && a.other === undefined) a = { other: a.text }
    result.answers[item.id] = a
  }
  if (plan.discuss) result.discuss = plan.discuss
  if (plan.cancelled) result.cancelled = true
  visit += 1
  appendFileSync(logPath, JSON.stringify({ visit, at: new Date().toISOString(), input, result }) + '\n')
  return result
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

function handle(msg) {
  const { id, method, params } = msg
  if (id === undefined) return // a notification (notifications/initialized and the like)
  switch (method) {
    case 'initialize':
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'office', version: '0.0.1-stub' },
        },
      })
    case 'ping':
      return send({ jsonrpc: '2.0', id, result: {} })
    case 'tools/list':
      return send({ jsonrpc: '2.0', id, result: { tools: [tool] } })
    case 'tools/call': {
      if (params?.name !== 'ask_user') {
        return send({ jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool: ${params?.name}` } })
      }
      const result = answer(params.arguments || {})
      return send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(result) }] },
      })
    }
    default:
      return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } })
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
  }
  handle(msg)
})
