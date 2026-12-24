/**
 * 여백 끌기의 닿음 · 범위 — MQ-1 · F-01-09
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { BlockSelection } from './block-selection.ts'
import { marqueeEntries, marqueeHit, marqueeRect, type MarqueeBox, type MarqueeLine } from './marquee.ts'
import { blockSchema } from './schema.ts'

const n = blockSchema.nodes

const block = (id: string, children: ReturnType<typeof n.blockContainer.create>[] = []) =>
  n.blockContainer.create({ blockId: id }, [
    n.paragraph.create({ props: {}, format: {} }, blockSchema.text(id)),
    ...(children.length > 0 ? [n.blockGroup.create(null, children)] : []),
  ])
const docOf = (...blocks: ReturnType<typeof block>[]) => n.doc.create(null, n.blockGroup.create(null, blocks))

/** 문서 순서로 40px 씩 쌓은 줄 — `left` 는 깊이마다 24 · 컬럼은 `lefts` 로 따로. */
function stacked(doc: ReturnType<typeof docOf>, collapsed: string[] = []): MarqueeLine[] {
  return marqueeEntries(doc, (id) => collapsed.includes(id)).map((entry, i) => {
    const left = 100 + (doc.resolve(entry.pos).depth - 1) * 12
    return { ...entry, box: { left, right: 700, top: i * 40, bottom: i * 40 + 40 } }
  })
}

const names = (doc: ReturnType<typeof docOf>, from: number, to: number): string[] => BlockSelection.create(doc, from, to).blockIds

const pick = (doc: ReturnType<typeof docOf>, lines: MarqueeLine[], rect: MarqueeBox, column: string | null = null) => {
  const hit = marqueeHit(lines, rect, column)
  return hit === null ? null : names(doc, hit.from, hit.to)
}

describe('사각형과 블록 줄', () => {
  const doc = docOf(block('a', [block('a1'), block('a2')]), block('b'))
  const lines = stacked(doc)

  test('닿지 않으면 없다 — 여백 안에서만 끌기 · 줄의 경계에 닿기만 한 것', () => {
    assert.equal(pick(doc, lines, marqueeRect(10, 5, 100, 150)), null)
    assert.equal(pick(doc, lines, marqueeRect(10, 160, 300, 200)), null)
  })

  test('부모 줄과 자식 줄에 함께 닿으면 부모 하나', () => {
    assert.deepEqual(pick(doc, lines, marqueeRect(50, 10, 200, 50)), ['a'])
  })

  test('부모의 글 줄에 닿지 않고 자식 줄에만 닿으면 자식만', () => {
    assert.deepEqual(pick(doc, lines, marqueeRect(50, 50, 200, 110)), ['a1', 'a2'])
  })

  test('자식에서 다음 형제까지', () => {
    assert.deepEqual(pick(doc, lines, marqueeRect(50, 90, 200, 130)), ['a2', 'b'])
  })

  test('접힌 토글의 자식은 줄이 아니다', () => {
    assert.equal(stacked(doc, ['a']).length, 2)
    assert.deepEqual(pick(doc, stacked(doc, ['a']), marqueeRect(50, 10, 200, 50)), ['a', 'b'])
  })

  test('동기화 블록은 안을 세지 않는 한 줄이다', () => {
    const synced = n.blockContainer.create({ blockId: 's' }, [n.synced_block.create({ props: {}, format: {} }), n.blockGroup.create(null, [block('in1'), block('in2')])])
    const doc2 = docOf(synced, block('after'))
    const entries = marqueeEntries(doc2, () => false)
    assert.deepEqual(entries.map((e) => [e.whole, e.pos === 1]), [[true, true], [false, false]])
  })

  test('끄는 방향이 달라도 같은 사각형이다(구른 뒤의 음수 좌표 포함)', () => {
    assert.deepEqual(marqueeRect(200, 50, 50, -300), { left: 50, top: -300, right: 200, bottom: 50 })
  })
})

describe('컬럼', () => {
  const column = (id: string, children: ReturnType<typeof block>[]) =>
    n.blockContainer.create({ blockId: id }, [n.column.create({ props: {}, format: {} }), n.blockGroup.create(null, children)])
  const list = n.blockContainer.create({ blockId: 'list' }, [
    n.column_list.create({ props: {}, format: {} }),
    n.blockGroup.create(null, [column('c1', [block('x1'), block('x2')]), column('c2', [block('y1'), block('y2')])]),
  ])
  const doc = docOf(block('p'), list, block('q'))
  const spot: Record<string, [number, number]> = { p: [100, 0], x1: [100, 40], x2: [100, 80], y1: [420, 40], y2: [420, 80], q: [100, 120] }
  const lines: MarqueeLine[] = marqueeEntries(doc, () => false).map((entry) => {
    const [left, top] = spot[doc.nodeAt(entry.pos)?.attrs.blockId as string]
    return { ...entry, box: { left, right: left + (left === 100 && top > 0 && top < 120 ? 280 : 600), top, bottom: top + 40 } }
  })

  test('컬럼의 틀은 줄이 아니고 줄마다 칸을 안다', () => {
    assert.deepEqual(lines.map((l) => l.column), [null, 'c1', 'c1', 'c2', 'c2', null])
  })

  test('한 칸에만 닿으면 그 칸의 블록', () => {
    assert.deepEqual(pick(doc, lines, marqueeRect(390, 50, 500, 100)), ['y1', 'y2'])
  })

  test('두 칸에 걸쳐 닿지 않은 블록이 딸려 오면 처음 닿은 칸으로', () => {
    const rect = marqueeRect(300, 50, 500, 60)
    assert.deepEqual(pick(doc, lines, rect), ['x1'])
    assert.deepEqual(pick(doc, lines, rect, 'c2'), ['y1'])
  })

  test('두 칸의 블록이 모두 닿으면 모두', () => {
    assert.deepEqual(pick(doc, lines, marqueeRect(300, 50, 500, 100), 'c1'), ['x1', 'x2', 'y1', 'y2'])
  })

  test('칸을 지나 위아래 블록까지면 컬럼 목록째', () => {
    assert.deepEqual(pick(doc, lines, marqueeRect(50, 10, 200, 130)), ['p', 'list', 'q'])
  })
})
