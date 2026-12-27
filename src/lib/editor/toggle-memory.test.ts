/**
 * 토글의 접힘 기억 — 저장 모양 · 상한 · 문서에 없는 id (TG-1 · F-01-13)
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { textRun } from '../contracts/rich-text.ts'
import type { BlockType } from '../block/types.ts'
import type { EditorBlock } from './document.ts'
import { docToPm } from './pm-adapter.ts'
import {
  MAX_BLOCKS,
  MAX_PAGES,
  TOGGLE_STORAGE_KEY,
  parseToggleMemory,
  presentIds,
  readCollapsed,
  withPageCollapsed,
  writeCollapsed,
  type StorageSource,
} from './toggle-memory.ts'

function memoryStorage(initial?: string) {
  const data = new Map<string, string>()
  if (initial !== undefined) data.set(TOGGLE_STORAGE_KEY, initial)
  const source: StorageSource = () => ({
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  })
  return { source, data }
}

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
const blk = (id: string, type: BlockType, children: EditorBlock[] = []): EditorBlock => ({
  id, type, title: [textRun('글')], properties: {}, format: {}, children,
})

describe('저장 모양', () => {
  test('손상된 값 · 모양이 아닌 칸은 버린다', () => {
    for (const raw of [null, '', '{', '[1]', '"a"', '3', 'null']) assert.deepEqual(parseToggleMemory(raw), {})
    assert.deepEqual(parseToggleMemory(JSON.stringify({ a: 'x', b: [1, '', 'ok'], c: [], d: null })), { b: ['ok'] })
  })

  test('최근에 바꾼 페이지가 뒤로 · 다른 페이지는 그대로 · 빈 목록은 칸을 지운다', () => {
    const before = { a: ['1'], b: ['2'] }
    assert.deepEqual(Object.keys(withPageCollapsed(before, 'a', ['3'])), ['b', 'a'])
    assert.deepEqual(withPageCollapsed(before, 'a', ['3']).b, ['2'])
    assert.deepEqual(withPageCollapsed(before, 'a', []), { b: ['2'] })
  })

  test('페이지 · 블록 상한 — 오래된 것부터 버린다', () => {
    let memory = {}
    for (let i = 0; i <= MAX_PAGES; i += 1) memory = withPageCollapsed(memory, `p${i}`, ['x'])
    const pages = Object.keys(memory)
    assert.equal(pages.length, MAX_PAGES)
    assert.equal(pages[0], 'p1')
    assert.equal(pages.at(-1), `p${MAX_PAGES}`)
    const ids = Array.from({ length: MAX_BLOCKS + 2 }, (_, i) => `b${i}`)
    const kept = withPageCollapsed({}, 'a', ids).a
    assert.equal(kept.length, MAX_BLOCKS)
    assert.equal(kept[0], 'b2')
  })

  test('읽고-고쳐-쓴다 · 모두 펼치면 키까지 지운다', () => {
    const { source, data } = memoryStorage(JSON.stringify({ other: ['9'] }))
    writeCollapsed('a', ['1'], source)
    assert.deepEqual(JSON.parse(data.get(TOGGLE_STORAGE_KEY)!), { other: ['9'], a: ['1'] })
    assert.deepEqual([...readCollapsed('a', source)], ['1'])
    assert.deepEqual([...readCollapsed('none', source)], [])
    writeCollapsed('a', [], source)
    writeCollapsed('other', [], source)
    assert.equal(data.has(TOGGLE_STORAGE_KEY), false)
  })

  test('저장소가 던져도 조용히 넘긴다 — 접근 · 쓰기(용량)', () => {
    const denied: StorageSource = () => {
      throw new Error('SecurityError')
    }
    assert.deepEqual([...readCollapsed('a', denied)], [])
    writeCollapsed('a', ['1'], denied)
    const full: StorageSource = () => ({
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => undefined,
    })
    writeCollapsed('a', ['1'], full)
  })
})

test('문서에 없는 id 는 뺀다 — 중첩까지 · 집합에 든 차례', () => {
  const outer = nextId()
  const inner = nextId()
  const gone = nextId()
  const doc = docToPm({ blocks: [blk(outer, 'toggle', [blk(inner, 'toggle', [blk(nextId(), 'paragraph')])])] })
  assert.deepEqual(presentIds(doc, new Set([inner, gone, outer])), [inner, outer])
  assert.deepEqual(presentIds(doc, new Set()), [])
})
