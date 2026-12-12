import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import type { View } from '../types'

const ROW = {
  plugin: 'spellfix',
  component: 'AbovePrompt',
  props: { isWorking: false, hasSurvey: false, bodyColumns: 100 },
} as const

const base: View = { text: 'can you fix teh build', stage: 'idle', fixes: [], note: null, sendWhenDone: false, frame: 0 }

/** The row's text with the check in `view`. */
async function rowText($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], view: View) {
  on('state.get', () => ({ value: { value: view, version: 1 } }))
  on('store.get', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...ROW, surface: 'terminal' } as never)
  const text = (await ui.find({ type: 'Text', text: /spelling/ }))?.text ?? ''
  await ui.unmount()
  return text
}

const states: View[] = [
  { ...base, stage: 'waiting' },
  { ...base, stage: 'clean' },
  { ...base, stage: 'checking' },
  { ...base, stage: 'fixes', fixes: [{ wrong: 'teh', right: 'the', nth: 0 }] },
  { ...base, stage: 'fixes', busy: true, fixes: [{ wrong: 'teh', right: 'the', nth: 0 }, { wrong: 'naem', right: 'name' }] },
  { ...base, stage: 'failed' },
]

for (const view of states) {
  test(`the row keeps its columns: ${view.stage}${view.busy ? ' (checking again)' : ''}`, async ($, on) => {
    const text = await rowText($, on, view)
    // The word "spelling" always starts at the third column.
    expect(text.indexOf('spelling')).toBe(2)
    // Keys, where there are any, start at the same column in every state.
    const keys = text.indexOf('⏎')
    if (keys >= 0) expect(keys).toBe(99 - '⏎ send fixed · tab note · esc ignore'.length)
  })
}

test('a fix shows its word both ways', async ($, on) => {
  const text = await rowText($, on, { ...base, stage: 'fixes', fixes: [{ wrong: 'teh', right: 'the', nth: 0 }] })
  expect(text).toContain('teh→the')
})

const withFix: View = { ...base, stage: 'fixes', fixes: [{ wrong: 'teh', right: 'the', nth: 0 }] }

test('row "never": no row, even with fixes', { options: { row: 'never' } }, async ($, on) => {
  expect(await rowText($, on, withFix)).toBe('')
})

for (const stage of ['waiting', 'clean', 'checking'] as const) {
  test(`row "fixes": no row while ${stage}`, { options: { row: 'fixes' } }, async ($, on) => {
    expect(await rowText($, on, { ...base, stage })).toBe('')
  })
}

test('row "fixes": the row once there are fixes', { options: { row: 'fixes' } }, async ($, on) => {
  expect(await rowText($, on, withFix)).toContain('teh→the')
})

test('row "fixes": the row while Enter waits on the check', { options: { row: 'fixes' } }, async ($, on) => {
  expect(await rowText($, on, { ...base, stage: 'checking', sendWhenDone: true })).toContain('sends when checked')
})

/** Claude Code around the mod: a prompt box that takes keys and pastes, and a Haiku that fixes "teh" wherever it is asked about. */
function session($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], env: Record<string, string> = {}) {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:/home', ...env })
  let draft = ''
  const asked: string[] = []
  on('fs.exists', () => ({ value: false }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }) as never)
  on('prompt.paint', () => ({ value: undefined }) as never)
  on('prompt.edit', () => ({ text: draft, cursor: draft.length }) as never)
  on('prompt.change', () => ({ text: draft }) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('model.complete', (_, e) => {
    const prompt = e.prompt as string
    // Who wrote a chat's message: software, when it has a header.
    if (JSON.stringify(e.system).includes('who wrote')) return { value: { isAnswered: true, text: JSON.stringify({ writer: prompt.includes('From: ') ? 'software' : 'person' }), usage: { input_tokens: 1, output_tokens: 1 } } } as never
    asked.push(prompt)
    const words = [...prompt.matchAll(/^(\d+) teh$/gm)]
    const fixes = words.length ? words.map(m => ({ n: Number(m[1]), count: 1, right: 'the' })) : null
    return { value: { isAnswered: true, text: JSON.stringify({ fixes }), usage: { input_tokens: 1, output_tokens: 1 } } } as never
  })
  // The laid types leave prompt.edit and prompt.change off the test's $; the engine has them.
  const engine = $.prompt as unknown as { edit(e: unknown): Promise<unknown>; change(e: unknown): Promise<unknown> }
  /** One edit: what arrives in the box at once. */
  const insert = async (text: string) => {
    const before = draft
    draft += text
    await engine.edit({ origin: { kind: 'composer' }, text: before, cursor: before.length, start: before.length, end: before.length, inputText: text })
    await clock.settle()
  }
  const type = async (text: string) => {
    for (const key of text) await insert(key)
  }
  /** Enter: Claude Code empties the box, then sends what was in it. */
  const enter = async (text = draft) => {
    draft = ''
    await engine.change({ text: '', cursor: 0, origin: { kind: 'clear' } })
    const sent = await $.prompt.submit({ text, origin: { kind: 'composer' } } as never)
    return (sent as { text: string }).text
  }
  const message = async (text: string, kind: string) => ((await $.prompt.submit({ text, origin: { kind } } as never)) as { text: string }).text
  return { clock, asked, insert, type, enter, message }
}

test('a pause asks Haiku, and Enter asks again about the piece typed into since and sends the fixes', async ($, on) => {
  const s = session($, on)
  await s.type('can you fix teh build? ')
  expect(s.asked.length).toBe(0)
  await s.clock.advance(1000)
  expect(s.asked.length).toBe(1)
  await s.type('then run the tests')
  const sent = await s.enter()
  expect(s.asked.length).toBe(2)
  expect(s.asked[1]).toContain('<message>\ncan you fix teh build? then run the tests\n</message>')
  expect(sent).toBe('Can you fix the build? Then run the tests.')
})

test('Enter on a draft unchanged since the pause asks nothing more', async ($, on) => {
  const s = session($, on)
  await s.type('can you fix teh build')
  await s.clock.advance(1000)
  expect(await s.enter()).toBe('Can you fix the build?')
  expect(s.asked.length).toBe(1)
})

test('checks on Enter only: a pause asks nothing, and Enter asks once and sends the fixes', { options: { checks: 'enter' } }, async ($, on) => {
  const s = session($, on)
  await s.type('can you fix teh build')
  await s.clock.advance(1000)
  expect(s.asked.length).toBe(0)
  expect(await s.enter()).toBe('Can you fix the build?')
  expect(s.asked.length).toBe(1)
})

const BRIEF = 'reach it with these commands\nbelow: ask, report teh blocker\nand finish'

test('a message pasted and sent, or written by a program, goes as it came', async ($, on) => {
  const s = session($, on)
  await s.insert(BRIEF)
  await s.clock.advance(1000)
  expect(await s.enter()).toBe(BRIEF)
  // In pieces, as a terminal may hand it over, and a short one.
  for (const piece of BRIEF.match(/[^]{1,7}/g)!) await s.insert(piece)
  expect(await s.enter()).toBe(BRIEF)
  await s.insert('fix teh bug')
  expect(await s.enter()).toBe('fix teh bug')
  expect(s.asked.length).toBe(0)
})

test('typed words around a paste are fixed and the paste is not', async ($, on) => {
  const s = session($, on)
  await s.type('look at teh log: ')
  await s.insert('teh build failed at step two')
  await s.type(' and fix teh cause')
  expect(await s.enter()).toBe('Look at the log: teh build failed at step two and fix the cause.')
})

test('a long paste, written out when the prompt is sent, is neither asked about nor changed', async ($, on) => {
  const s = session($, on)
  const paste = '\n\n<pasted_content id="1">\nteh first line\nteh second line\n</pasted_content id="1">\n'
  await s.type('look at teh log ')
  await s.insert('[Pasted text #1 +2 lines]')
  await s.type(' and fix teh cause')
  expect(await s.enter('look at teh log ' + paste + ' and fix teh cause')).toBe('Look at the log ' + paste + ' and fix the cause.')
  expect(s.asked.join('\n')).not.toContain('second line')
})

test('a message a person sent in an Orca chat is fixed, and one software sent is not', async ($, on) => {
  const s = session($, on, { CLAUDE_CODE_ENTRYPOINT: 'orca' })
  expect(await s.message('can you fix teh build', 'sdk')).toBe('Can you fix the build?')
  const mail = '──── From: WORKER (term_1) (status) ────\nSubject: teh build\nteh build is fixed'
  expect(await s.message(mail, 'sdk')).toBe(mail)
})

test('messages from scripts, other sessions and schedules are not checked', async ($, on) => {
  const s = session($, on, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' })
  for (const kind of ['sdk', 'peer', 'task-notification', 'scheduled-trigger', 'bridge', 'unclassified']) expect(await s.message('fix teh build', kind)).toBe('fix teh build')
  // Nor a prompt no typing accounts for, such as the one claude is started with.
  expect(await s.message('fix teh build', 'composer')).toBe('fix teh build')
  expect(s.asked.length).toBe(0)
})
