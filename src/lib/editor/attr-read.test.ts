/**
 * 남이 보낸 적대적 attr 를 읽는 도우미 (AT-1 · F-05-01 · DOM 없음)
 *
 * 협업 참여자는 Y attr 에 JSON 으로 나타낼 수 있는 무엇이든 쓴다. 도우미는 어떤 값에도 던지지 않고 타입이 틀리면 기본값을 준다.
 * 그리고 노드 · 마크의 `toDOM`(DOMOutputSpec 만 돌려준다 — DOM 없이 부를 수 있다)이 적대값에 던지지 않는다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  asArray, asBoolean, asNumber, asRecord, asString,
  attrArray, attrBoolean, attrNumber, attrRecord, attrString, blockIdOf,
} from './attr-read.ts'
import { blockSchema } from './schema.ts'

/** JSON 이 만들 수 있는 적대값 — `String(x)` 가 던지는 것(`toString` 을 덮은 객체)을 포함한다. */
const HOSTILE: readonly (readonly [string, unknown])[] = [
  ['{}', {}],
  ['[]', []],
  ['0', 0],
  ['-1e308', -1e308],
  ['null', null],
  ['undefined', undefined],
  ['true', true],
  ['10만 자 글', 'x'.repeat(100_000)],
  ["'javascript:alert(1)'", 'javascript:alert(1)'],
  ['[null]', [null]],
  ['{a:{}}', { a: {} }],
  ['{toString:1,valueOf:1}', { toString: 1, valueOf: 1 }],
  ['[{toString:1}]', [{ toString: 1 }]],
]

/** 글이 아니면 `String` 이 던지는 값인가(전제 — 이 시험이 막으려는 것이 실제로 던진다). */
const stringifyThrows = (value: unknown): boolean => {
  try {
    String(value)
    return false
  } catch {
    return true
  }
}

describe('값 읽기 — 던지지 않고 기본값을 준다', () => {
  test('전제 — `String()` 은 toString 을 덮은 객체에 던진다', () => {
    assert.equal(stringifyThrows({ toString: 1, valueOf: 1 }), true)
  })

  for (const [label, value] of HOSTILE) {
    test(`적대값 ${label}`, () => {
      const isString = typeof value === 'string'
      assert.equal(asString(value, '기본'), isString ? value : '기본')
      assert.equal(asString(value), isString ? value : '')
      assert.equal(asNumber(value, 7), typeof value === 'number' && Number.isFinite(value) ? value : 7)
      assert.equal(asBoolean(value, false), value === true)
      assert.equal(asBoolean(value, true), typeof value === 'boolean' ? value : true)
      assert.deepEqual(asArray(value), Array.isArray(value) ? value : [])
      const record = asRecord(value)
      assert.equal(typeof record, 'object')
      assert.equal(Array.isArray(record), false)
      assert.notEqual(record, null)

      const source = { attrs: { x: value } }
      assert.equal(attrString(source, 'x', 'f'), isString ? value : 'f')
      assert.equal(attrNumber(source, 'x', 3), typeof value === 'number' ? value : 3)
      assert.equal(attrBoolean(source, 'x', true), typeof value === 'boolean' ? value : true)
      assert.deepEqual(attrArray(source, 'x'), Array.isArray(value) ? value : [])
      assert.equal(typeof attrRecord(source, 'x'), 'object')
      assert.equal(attrString(source, '없는 키', 'f'), 'f')
      assert.equal(blockIdOf({ attrs: { blockId: value } }), isString ? value : '')
    })
  }

  test('정상 값은 그대로', () => {
    assert.equal(asString('글'), '글')
    assert.equal(asNumber(1.5), 1.5)
    assert.equal(asBoolean(true), true)
    assert.deepEqual(asRecord({ a: 1 }), { a: 1 })
    assert.equal(blockIdOf({ attrs: { blockId: 'b1' } }), 'b1')
  })

  test('NaN · Infinity 는 수가 아니다', () => {
    assert.equal(asNumber(Number.NaN, 2), 2)
    assert.equal(asNumber(Number.POSITIVE_INFINITY, 2), 2)
  })
})

describe('attrs 의 validate 는 원격 노드를 만드는 길에서 돌지 않는다', () => {
  // y-prosemirror 는 `schema.mark` · `schema.node`(→ `create`)로 원격 요소를 만든다. `create` 는 attr 모양을 검사하지 않고(`checkAttrs` 는
  // `Node.check` · `fromJSON` 이 부른다) — 그래서 `validate` 가 던져 Y 요소가 지워지는 길은 열리지 않지만, 적대값이 **그대로 노드 · 마크에 든다.**
  // 읽는 쪽이 안전해야 하는 까닭이다(이 파일의 도우미).
  test('제안 마크는 글이 아닌 sid 로도 만들어진다 · 검사는 check() 가 한다', () => {
    const type = blockSchema.marks.suggestion_insert
    const mark = type.create({ sid: { toString: 1 }, author_id: [] })
    assert.deepEqual(mark.attrs.author_id, [])
    // `checkAttrs` 는 런타임에 있지만 타입 선언에 없다(`Node.check` · `fromJSON` 이 부른다).
    assert.throws(() => (type as typeof type & { checkAttrs(attrs: unknown): void }).checkAttrs(mark.attrs))
  })
})

describe('toDOM — 적대 attr 에도 던지지 않는다', () => {
  const nodeNames = Object.keys(blockSchema.nodes).filter((name) => name !== 'text' && name !== 'doc')

  for (const [label, value] of HOSTILE) {
    test(`노드 ${label}`, () => {
      for (const name of nodeNames) {
        const type = blockSchema.nodes[name]
        const toDOM = type.spec.toDOM
        if (toDOM === undefined) continue
        // `NodeType.create` 는 attr 모양을 검사하지 않는다(y-prosemirror 가 그렇게 만든다) — 모든 attr 을 적대값으로 채운다
        const attrs = Object.fromEntries(Object.keys(type.spec.attrs ?? {}).map((key) => [key, value]))
        const node = type.create(attrs)
        assert.doesNotThrow(() => toDOM(node), `${name} 의 toDOM`)
        // 값이 객체인 칸의 안쪽(props · format)도 — 안쪽 키마다 적대값
        if (type.spec.attrs !== undefined && 'props' in type.spec.attrs) {
          const inner = { kind: value, original_type: value, has_column_header: value, has_row_header: value }
          const nested = type.create({ ...attrs, props: inner, format: { block_color: value } })
          assert.doesNotThrow(() => toDOM(nested), `${name} 의 toDOM(안쪽)`)
        }
      }
    })

    test(`마크 ${label}`, () => {
      for (const [name, type] of Object.entries(blockSchema.marks)) {
        const toDOM = type.spec.toDOM
        if (toDOM === undefined) continue
        const attrs = Object.fromEntries(Object.keys(type.spec.attrs ?? {}).map((key) => [key, value]))
        let mark
        try {
          mark = type.create(attrs)
        } catch {
          continue // 만들 수 없는 마크 — 협업 파사드가 버린다(`collab-schema.ts`)
        }
        assert.doesNotThrow(() => toDOM(mark, true), `${name} 의 toDOM`)
      }
    })
  }
})
