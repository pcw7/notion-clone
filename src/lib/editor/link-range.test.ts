/**
 * 글 속 링크의 범위 · 고치기 (LH-1 · F-01-03 · DOM 없음)
 *
 *   ① ★ 서식으로 나뉜 것은 한 링크 · 바로 옆의 다른 주소 · 블록 경계는 다른 링크
 *   ② ★ 글을 고쳐도 다른 서식이 남는다 · 주소 바꾸기 · 떼기
 *   ③ 다시 찾기 — 블록 · 주소 · 글이 같아야 한다
 *   ④ 줄인 주소 · 앱 페이지의 id
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@tiptap/pm/state'

import { textRun, type RichTextRun } from '../contracts/rich-text.ts'
import { appPageIdOf, editLinkTransaction, findLinkRange, linkRangeAt, linkRefOf, shortenUrl } from './link-range.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { blockSchema } from './schema.ts'

const A = 'https://a.example'
const B = 'https://b.example'
const IDS = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']

const run = (text: string, link: string | null = null, bold = false): RichTextRun => {
  const base = textRun(text) as Extract<RichTextRun, { type: 'text' }>
  return { ...base, text: { ...base.text, link: link === null ? null : { url: link } }, annotations: { ...base.annotations, bold } }
}

const stateOf = (...blocks: RichTextRun[][]) =>
  EditorState.create({
    schema: blockSchema,
    doc: docToPm({ blocks: blocks.map((title, i) => ({ id: IDS[i]!, type: 'paragraph', title, properties: {}, format: {}, children: [] })) }),
  })

/** `needle` 의 첫 글자 위치. */
function at(state: EditorState, needle: string): number {
  let found = -1
  state.doc.descendants((node, pos) => {
    const i = node.text?.indexOf(needle) ?? -1
    if (found < 0 && i >= 0) found = pos + i
  })
  assert.ok(found >= 0, needle)
  return found
}

/** 첫 블록을 [글, 주소, 굵게] 로. */
const runsOf = (state: EditorState) =>
  pmToDoc(state.doc).blocks[0]!.title.map((r) => (r.type === 'text' ? [r.text.content, r.text.link?.url ?? null, r.annotations.bold] : [r.type]))

describe('① 범위', () => {
  test('★ 굵게로 나뉜 것은 한 링크 · 바로 옆의 다른 주소는 다른 링크', () => {
    const state = stateOf([run('앞 '), run('문', A), run('서', A, true), run(' 보기', A), run('옆', B), run(' 뒤')])
    const range = linkRangeAt(state.doc, at(state, '서'))!
    assert.equal(range.text, '문서 보기')
    assert.equal(range.href, A)
    assert.equal(range.plain, true)
    assert.equal(range.from, at(state, '문'))
    assert.equal(linkRangeAt(state.doc, range.to)!.href, B, '경계에서는 뒤의 링크')
    assert.equal(linkRangeAt(state.doc, at(state, '앞')), null)
    assert.equal(linkRangeAt(state.doc, at(state, '뒤') ), null)
  })

  test('★ 블록이 다르면 같은 주소라도 다른 링크', () => {
    const state = stateOf([run('위', A)], [run('아래', A)])
    assert.equal(linkRangeAt(state.doc, at(state, '위'))!.text, '위')
    assert.equal(linkRangeAt(state.doc, at(state, '아래'))!.text, '아래')
  })
})

describe('② 고치기', () => {
  const source = () => stateOf([run('문', A), run('서', A, true), run(' 보기', A)])
  const edit = (text: string, href: string | null) => {
    const state = source()
    const range = linkRangeAt(state.doc, at(state, '문'))!
    return state.apply(editLinkTransaction(state, range, text, href)!)
  }

  test('★ 글의 가운데만 갈아 끼운다 — 굵게가 남는다', () => {
    assert.deepEqual(runsOf(edit('문서 열기', A)), [
      ['문', A, false],
      ['서', A, true],
      [' 열기', A, false],
    ])
  })

  test('★ 갈리는 글은 첫 글자의 서식 · 끝에 더하면 앞 글자의 서식', () => {
    assert.deepEqual(runsOf(edit('문장 보기', A)), [
      ['문', A, false],
      ['장', A, true],
      [' 보기', A, false],
    ])
    assert.deepEqual(runsOf(edit('문서 보기!', A)).at(-1), [' 보기!', A, false])
  })

  test('★ 주소를 바꿔도 서식이 남고, 떼면 링크만 없어진다', () => {
    assert.deepEqual(runsOf(edit('문서 보기', B)), [
      ['문', B, false],
      ['서', B, true],
      [' 보기', B, false],
    ])
    assert.deepEqual(runsOf(edit('문서 보기', null)), [
      ['문', null, false],
      ['서', null, true],
      [' 보기', null, false],
    ])
  })

  test('바뀐 것이 없으면 null · 이모지의 짝을 가르지 않는다', () => {
    const state = source()
    const range = linkRangeAt(state.doc, at(state, '문'))!
    assert.equal(editLinkTransaction(state, range, range.text, range.href), null)
    const emoji = stateOf([run('가😀', A)])
    const found = linkRangeAt(emoji.doc, at(emoji, '가'))!
    assert.deepEqual(runsOf(emoji.apply(editLinkTransaction(emoji, found, '가😁', A)!)), [['가😁', A, false]])
  })
})

describe('③ 다시 찾기', () => {
  test('★ 앞에 글이 들어와도 찾고, 글이 지워지거나 바뀌면 null', () => {
    const state = stateOf([run('앞 '), run('문서', A)])
    const ref = linkRefOf(state.doc, linkRangeAt(state.doc, at(state, '문'))!)
    const shifted = state.apply(state.tr.insertText('더 ', at(state, '앞')))
    assert.equal(findLinkRange(shifted.doc, ref)!.from, at(shifted, '문'))
    const gone = state.apply(state.tr.delete(at(state, '문'), at(state, '문') + 2))
    assert.equal(findLinkRange(gone.doc, ref), null)
    const changed = state.apply(state.tr.insertText('새', at(state, '서')))
    assert.equal(findLinkRange(changed.doc, ref), null)
  })
})

describe('④ 주소', () => {
  test('★ 가운데를 줄인다', () => {
    assert.equal(shortenUrl(A), A)
    const long = `https://example.com/${'a'.repeat(100)}/끝`
    const short = shortenUrl(long, 30)
    assert.equal(short.length, 30)
    assert.ok(short.startsWith('https://exampl') && short.endsWith('/끝') && short.includes('…'), short)
  })

  test('★ 이 워크스페이스의 페이지 · 데이터베이스만', () => {
    const [ws, page] = IDS as [string, string]
    const origin = 'http://localhost:3000'
    assert.equal(appPageIdOf(`${origin}/w/${ws}/${page}`, origin, ws), page)
    assert.equal(appPageIdOf(`/w/${ws}/db/${page}?v=1#x`, origin, ws), page)
    assert.equal(appPageIdOf(`https://other.example/w/${ws}/${page}`, origin, ws), null)
    assert.equal(appPageIdOf(`${origin}/w/${page}/${ws}`, origin, ws), null)
    assert.equal(appPageIdOf(`${origin}/w/${ws}/settings`, origin, ws), null)
    assert.equal(appPageIdOf('http://[', origin, ws), null)
  })
})
