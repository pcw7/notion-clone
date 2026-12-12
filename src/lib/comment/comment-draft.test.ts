/**
 * 코멘트 입력 글 ↔ 런 — 왕복에서 멘션이 남는가 (CM-1)
 *
 * DB 도 DOM 도 쓰지 않는다. 확인하는 것: 왕복 · 이름 글자를 고치면 평문 · 같은 이름 · 페이지 멘션 · 서식 손실 표시 · 줄바꿈 · 빈 글.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { groupMentionRun, mentionTarget, textRun, userMentionRun, pageMentionRun, toPlainText } from '../contracts/rich-text.ts'
import { draftToRuns, runsToDraft, pruneMentions, type DraftMention } from './comment-draft.ts'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const P = '33333333-3333-4333-8333-333333333333'

const names: Record<string, string> = { [A]: '철수', [B]: '철수', [P]: '기획 문서' }
const nameOf = (t: { id: string }): string | null => names[t.id] ?? null

const targets = (runs: ReturnType<typeof draftToRuns>) => runs.map((r) => mentionTarget(r))

describe('runsToDraft', () => {
  test('사람 · 페이지 멘션을 @이름 글로 펼치고 목록에 넣는다', () => {
    const d = runsToDraft([textRun('안녕 '), userMentionRun(A), textRun(' 이거 '), pageMentionRun(P)], nameOf)
    assert.equal(d.text, '안녕 @철수 이거 @기획 문서')
    assert.deepEqual(d.mentions.map((m) => [m.label, m.target.kind, m.target.id]), [
      ['@철수', 'user', A],
      ['@기획 문서', 'page', P],
    ])
    assert.equal(d.lossy, false)
  })

  test('그룹 멘션(GM-1) — @이름 글로 펼쳤다 같은 런으로 되돌린다 · 이름을 모르면 알 수 없는 그룹', () => {
    const G = '55555555-5555-4555-8555-555555555555'
    const d = runsToDraft([groupMentionRun(G)], () => '디자인팀')
    assert.equal(d.text, '@디자인팀')
    assert.deepEqual(targets(draftToRuns(d.text, d.mentions)), [{ kind: 'group', id: G }])
    assert.deepEqual(draftToRuns(d.text, d.mentions)[0]!.mention, { type: 'group', group: { id: G } })
    assert.equal(runsToDraft([groupMentionRun(G)], () => null).text, '@알 수 없는 그룹')
  })

  test('이름을 모르면 대신 글을 쓴다', () => {
    const d = runsToDraft([userMentionRun('44444444-4444-4444-8444-444444444444')], () => null)
    assert.equal(d.text, '@알 수 없는 사용자')
  })

  test('서식 · 링크가 있었으면 lossy 이고 글만 남는다', () => {
    assert.equal(runsToDraft([textRun('굵게', { bold: true })], nameOf).lossy, true)
    const link = { ...textRun('링크'), text: { content: '링크', link: { url: 'https://example.com' } } }
    const d = runsToDraft([link], nameOf)
    assert.equal(d.lossy, true)
    assert.equal(d.text, '링크')
  })

  test('평문 런만 있으면 lossy 가 아니다', () => {
    assert.equal(runsToDraft([textRun('그냥')], nameOf).lossy, false)
  })
})

describe('draftToRuns', () => {
  test('왕복 — 런 → 글 → 런이 같다 · 멘션 id 가 남는다', () => {
    const runs = [textRun('안녕 '), userMentionRun(A), textRun(' 이거 '), pageMentionRun(P), textRun(' 봐 주세요')]
    const d = runsToDraft(runs, nameOf)
    assert.deepEqual(draftToRuns(d.text, d.mentions), runs)
  })

  test('글을 더해도 멘션이 남는다', () => {
    const d = runsToDraft([userMentionRun(A), textRun(' 확인')], nameOf)
    const back = draftToRuns(`${d.text} 부탁해요`, d.mentions)
    assert.deepEqual(targets(back).map((t) => t?.id ?? null), [A, null])
    assert.equal(toPlainText(back), ' 확인 부탁해요')
  })

  test('이름 글자를 고치면 평문이 된다', () => {
    const d = runsToDraft([textRun('안녕 '), userMentionRun(A)], nameOf)
    const back = draftToRuns('안녕 @철', d.mentions)
    assert.deepEqual(targets(back), [null])
    assert.equal(toPlainText(back), '안녕 @철')
    const gone = draftToRuns('안녕 ', d.mentions)
    assert.equal(gone.some((r) => r.type === 'mention'), false)
  })

  test('같은 사람의 이름이 여러 번이면 모두 멘션이다', () => {
    const m: DraftMention[] = [{ label: '@철수', target: { kind: 'user', id: A } }]
    const back = draftToRuns('@철수 와 @철수', m)
    assert.deepEqual(targets(back).map((t) => t?.id ?? null), [A, null, A])
  })

  test('서로 다른 사람이 같은 이름이면 고른 순서대로 앞에서부터 짝짓는다', () => {
    const m: DraftMention[] = [
      { label: '@철수', target: { kind: 'user', id: A } },
      { label: '@철수', target: { kind: 'user', id: B } },
    ]
    const back = draftToRuns('@철수 @철수', m)
    assert.deepEqual(targets(back).map((t) => t?.id ?? null), [A, null, B])
  })

  test('이름이 겹치면 긴 쪽이 먼저다', () => {
    const m: DraftMention[] = [
      { label: '@김', target: { kind: 'user', id: A } },
      { label: '@김철수', target: { kind: 'user', id: B } },
    ]
    assert.deepEqual(targets(draftToRuns('@김철수님', m)).map((t) => t?.id ?? null), [B, null])
  })

  test('페이지 멘션도 남는다', () => {
    const back = draftToRuns('@기획 문서 참고', [{ label: '@기획 문서', target: { kind: 'page', id: P } }])
    assert.deepEqual(targets(back)[0], { kind: 'page', id: P })
  })

  test('줄바꿈이 그대로다', () => {
    const d = runsToDraft([textRun('첫 줄\n'), userMentionRun(A), textRun('\n끝')], nameOf)
    assert.equal(d.text, '첫 줄\n@철수\n끝')
    assert.deepEqual(draftToRuns(d.text, d.mentions), [textRun('첫 줄\n'), userMentionRun(A), textRun('\n끝')])
  })

  test('빈 글 · 공백만은 멘션을 만들지 않고 글 하나로 넘긴다(서버가 막는다)', () => {
    const m: DraftMention[] = [{ label: '@철수', target: { kind: 'user', id: A } }]
    assert.deepEqual(draftToRuns('   ', m), [textRun('   ')])
    assert.equal(draftToRuns('', m).length, 1)
  })

  test('2000자를 넘는 글은 여러 런으로 쪼갠다', () => {
    const back = draftToRuns('가'.repeat(2500), [])
    assert.equal(back.length, 2)
    assert.equal(toPlainText(back).length, 2500)
  })
})

describe('pruneMentions', () => {
  test('글에 없는 이름표는 뺀다', () => {
    const m: DraftMention[] = [
      { label: '@철수', target: { kind: 'user', id: A } },
      { label: '@영희', target: { kind: 'user', id: B } },
    ]
    assert.deepEqual(pruneMentions('@철수 안녕', m), [m[0]])
  })
})
