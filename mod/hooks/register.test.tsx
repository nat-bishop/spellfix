import { expect, test } from 'claude-code/testing'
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
