/**
 * AI 대화의 스킬 — 순수한 부분: 멘션 모으기 · 글 뽑기 · 이어 붙이기 (SK-3 · DB 없음)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { pageMentionRun, textRun, userMentionRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { assembleSkill, skillMentionIds, skillTextOf } from './chat-skill.ts'

const block = (title: EditorBlock['title'], children: EditorBlock[] = []): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title, properties: {}, format: {}, children })

test('★ 페이지 멘션만 · 문서 순서 · 겹침 없음 · 자식 블록까지 · 소문자 · 사람 멘션은 건너뛴다', () => {
  const a = randomUUID()
  const b = randomUUID()
  const c = randomUUID()
  const doc = {
    blocks: [
      block([textRun('먼저 '), pageMentionRun(a), userMentionRun(randomUUID()), pageMentionRun(a)], [block([pageMentionRun(c.toUpperCase())])]),
      block([pageMentionRun(b)]),
    ],
  }
  assert.deepEqual(skillMentionIds(doc), [a, c, b])
  assert.deepEqual(skillMentionIds({ blocks: [] }), [])
})

test('글 뽑기 — 평문 · 빈 줄 없음 · 자르지 않는다', () => {
  const page = { title: 't', doc: { blocks: [block([textRun('첫 줄')]), block([textRun('   ')]), block([textRun('가'.repeat(5000))])] } }
  const text = skillTextOf(page)
  assert.equal(text.split('\n').length, 2)
  assert.ok(text.startsWith('첫 줄\n가가'))
  assert.equal(text.length, 3 + 1 + 5000)
})

test('★ 이어 붙이기 — 고른 것이 먼저 · 가리킨 것은 (referenced skill) 머리 · 상한 안 · 모자라는 쪽에서 잘린다 · 뒤의 것은 빠진다', () => {
  const sections = [
    { title: '고른 스킬', text: 'a'.repeat(30), depth: 0 },
    { title: '가리킨 스킬', text: 'b'.repeat(30), depth: 1 },
  ]
  const whole = assembleSkill(sections, 1000)
  assert.equal(whole.truncated, false)
  assert.equal(whole.text, `# 고른 스킬\n${'a'.repeat(30)}\n\n# (referenced skill) 가리킨 스킬\n${'b'.repeat(30)}`)
  const cut = assembleSkill(sections, 50)
  assert.equal(cut.truncated, true)
  assert.equal(cut.text.length, 50)
  assert.ok(cut.text.startsWith('# 고른 스킬\naaaa') && !cut.text.includes('가리킨'), '뒤의 스킬은 빠진다')
  assert.equal(assembleSkill([{ title: '  ', text: 'x', depth: 0 }], 100).text, '# (untitled)\nx')
})
