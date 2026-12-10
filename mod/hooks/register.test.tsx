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

test('a pause asks Haiku, and Enter asks only about what was typed since and sends the fixes', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  mock.env(on, { USERPROFILE: 'C:/home' })
  let draft = ''
  const asked: string[] = []
  on('fs.exists', () => ({ value: false }) as never)
  on('fs.write', () => ({ value: undefined }) as never)
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }) as never)
  on('prompt.paint', () => ({ value: undefined }) as never)
  on('prompt.edit', () => ({ text: draft, cursor: draft.length }) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('model.complete', (_, e) => {
    asked.push(e.prompt as string)
    const fixes = /<message>\n.*\bteh\b/.test(e.prompt as string) ? [{ n: 4, count: 1, right: 'the' }] : null
    return { value: { isAnswered: true, text: JSON.stringify({ fixes }), usage: { input_tokens: 1, output_tokens: 1 } } } as never
  })
  const type = async (more: string) => {
    const before = draft
    draft += more
    // The laid types leave prompt.edit off the test's $; the engine has it.
    await ($.prompt as unknown as { edit(e: unknown): Promise<unknown> }).edit({ origin: { kind: 'composer' }, text: before, cursor: before.length, start: before.length, end: before.length, inputText: more })
    await clock.settle()
  }
  await type('can you fix teh build? ')
  expect(asked.length).toBe(0)
  await clock.advance(1000)
  expect(asked.length).toBe(1)
  await type('then run the tests')
  const sent = await $.prompt.submit({ text: draft, origin: { kind: 'composer' } } as never)
  expect(asked.length).toBe(2)
  expect(asked[1]).toContain('<message>\nthen run the tests\n</message>')
  expect((sent as { text: string }).text).toBe('Can you fix the build? Then run the tests.')
})
