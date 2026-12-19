/**
 * 수식 편집기의 자동완성 (FA-1 · F-03-12 · DB 없음)
 *
 *   ① ★ 낱말(영문 · 한글 · 가운데 캐럿) · 주석 · 여느 글 · 수 뒤에서는 권하지 않는다
 *   ② ★ `prop("` 안 — 닫히지 않았어도 · 이미 닫혔어도(짝이 겹치지 않는다) · 이름에 따옴표 · 역슬래시
 *   ③ ★ 넣은 결과가 실제 파서를 통과한다 · 뒤에 `(` 가 있으면 더하지 않는다 · 인자 없는 함수
 *   ④ ★ 안쪽 부름 — 겹친 괄호 · 글 속의 괄호
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { applyCompletion, completionAt, completionsFor, enclosingCall, MAX_COMPLETIONS, type CompletionItem, type Found } from './complete.ts'
import { compileFormula, type FormulaSchema } from './formula.ts'
import { FUNCTIONS } from './functions.ts'
import type { FormulaType } from './values.ts'

const PROPS: { id: string; name: string; type: FormulaType }[] = [
  { id: 'p1', name: '수량', type: 'number' },
  { id: 'p2', name: '수입', type: 'number' },
  { id: 'p3', name: '총 수량', type: 'number' },
  { id: 'p4', name: '메모 "큰"', type: 'text' },
  { id: 'p5', name: '경로\\a', type: 'text' },
]
const schema: FormulaSchema = {
  byName: (name) => {
    const p = PROPS.find((x) => x.name === name)
    return p ? { id: p.id, type: p.type } : null
  },
  byId: (id) => {
    const p = PROPS.find((x) => x.id === id)
    return p ? { name: p.name, type: p.type } : null
  },
}
const choices = {
  properties: PROPS.map((p) => ({ name: p.name, type: p.type })),
  functions: FUNCTIONS.map((f) => ({ name: f.name, description: f.description, max: f.max })),
}

/** `|` 가 캐럿이다. */
const at = (text: string) => {
  const caret = text.indexOf('|')
  const source = text.slice(0, caret) + text.slice(caret + 1)
  return { source, caret }
}
const found = (text: string) => {
  const { source, caret } = at(text)
  return completionAt(source, caret)
}
const names = (items: readonly CompletionItem[]) => items.map((i) => i.name)

describe('completionAt — 낱말', () => {
  test('영문 낱말 뒤', () => {
    assert.deepEqual(found('ab|'), { kind: 'word', from: 0, to: 2, query: 'ab' })
    assert.deepEqual(found('1 + ab|'), { kind: 'word', from: 4, to: 6, query: 'ab' })
  })
  test('한글도 낱말이다', () => {
    assert.deepEqual(found('수|'), { kind: 'word', from: 0, to: 1, query: '수' })
    assert.deepEqual(found('1 + 수량|'), { kind: 'word', from: 4, to: 6, query: '수량' })
  })
  test('낱말 가운데 — 캐럿까지가 찾는 글 · 범위는 낱말 전체', () => {
    assert.deepEqual(found('le|ngth(a)'), { kind: 'word', from: 0, to: 6, query: 'le' })
  })
  test('빈 낱말 · 공백 · 기호 뒤는 null', () => {
    assert.equal(found('|'), null)
    assert.equal(found('abs |'), null)
    assert.equal(found('abs(|'), null)
    assert.equal(found('1 +| 2'), null)
  })
  test('낱말 앞(캐럿이 낱말 시작)은 null', () => {
    assert.equal(found('|abs'), null)
  })
  test('범위를 벗어난 캐럿은 null', () => {
    assert.equal(completionAt('ab', 3), null)
    assert.equal(completionAt('ab', -1), null)
  })
  test('⟦id⟧ 는 건너뛴다', () => {
    assert.equal(found('⟦abc|⟧'), null)
    assert.deepEqual(found('⟦abc⟧ + ab|'), { kind: 'word', from: 8, to: 10, query: 'ab' })
  })
})

describe('completionAt — 권하지 않는 곳', () => {
  test('수의 뒤', () => {
    assert.equal(found('12|'), null)
    assert.equal(found('1e|'), null)
    assert.equal(found('3.5ab|'), null)
    assert.equal(found('1|2'), null)
  })
  test('주석 안', () => {
    assert.equal(found('/* ab|'), null)
    assert.equal(found('/* ab| */ 1'), null)
    assert.equal(found('1 // ab|'), null)
    assert.equal(found('// 가\nab|')?.query, 'ab')
  })
  test('주석이 닫힌 뒤는 다시 권한다', () => {
    assert.equal(found('/* a */ ab|')?.query, 'ab')
  })
  test('여느 글 안', () => {
    assert.equal(found('"ab|"'), null)
    assert.equal(found('"ab|'), null)
    assert.equal(found('concat("a", "ab|'), null)
    assert.equal(found('foo("ab|")'), null)
  })
  test('닫는 따옴표 뒤는 낱말 자리', () => {
    assert.equal(found('"ab"|'), null)
    assert.equal(found('"a\\"b" + ab|')?.query, 'ab')
  })
})

describe('completionAt — prop("…', () => {
  test('닫히지 않은 글 — 비어 있어도 뜬다', () => {
    assert.deepEqual(found('prop("|'), { kind: 'prop', from: 0, to: 6, query: '' })
    assert.deepEqual(found('1 + prop("수|'), { kind: 'prop', from: 4, to: 11, query: '수' })
  })
  test('닫히지 않은 글은 캐럿에 붙은 낱말까지만', () => {
    assert.deepEqual(found('prop("수|량\n+ 1'), { kind: 'prop', from: 0, to: 8, query: '수' })
    assert.deepEqual(found('prop("수| * 2'), { kind: 'prop', from: 0, to: 7, query: '수' })
  })
  test('있는 식 앞에 끼워 치면 새 따옴표가 다음 글의 따옴표와 짝이 맞는다 — 그 식은 범위에 들지 않는다', () => {
    assert.equal(found('prop("수| * prop("단가")')?.to, 7)
    assert.equal(found('prop("| + concat(" - ", prop("단가"))')?.to, 6)
    assert.equal(found('prop("| + concat("", prop("단가"))')?.to, 6)
  })
  test('이름에 공백이 있고 닫는 따옴표만 있으면 이름 전체', () => {
    assert.equal(found('prop("단|가 합계" + 1')?.to, 12)
  })
  test('이미 닫힌 prop("수량") 안에서 고치기 — 닫는 따옴표와 )까지', () => {
    assert.deepEqual(found('prop("수|량") + 1'), { kind: 'prop', from: 0, to: 10, query: '수' })
  })
  test('닫는 따옴표만 있으면 거기까지', () => {
    assert.deepEqual(found('prop("수|량" + 1'), { kind: 'prop', from: 0, to: 9, query: '수' })
  })
  test('주석 · 공백을 낀 prop ( "', () => {
    assert.equal(found('prop /* x */ ( "수|')?.kind, 'prop')
  })
  test('이름의 탈출을 푼 글이 찾는 글이다', () => {
    assert.equal(found('prop("메모 \\"큰|')?.query, '메모 "큰')
    assert.equal(found('prop("경로\\\\a|')?.query, '경로\\a')
  })
  test('prop 의 두 번째 글 · 다른 함수의 글은 아니다', () => {
    assert.equal(found('prop("a", "수|'), null)
    assert.equal(found('proper("수|'), null)
  })
})

describe('completionsFor — 순서와 상한', () => {
  const word = (query: string): Found => ({ kind: 'word', from: 0, to: query.length, query })
  test('앞이 맞는 것 먼저 · 그다음 가운데 · 같은 무리에서는 속성 먼저', () => {
    assert.deepEqual(names(completionsFor(word('수'), choices)), ['수량', '수입', '총 수량'])
    const sub = names(completionsFor(word('su'), choices))
    assert.ok(sub.includes('sum') && sub.includes('substring') && sub.includes('subtract'))
  })
  test('대소문자를 가리지 않는다', () => {
    assert.ok(names(completionsFor(word('ABS'), choices)).includes('abs'))
  })
  test('속성이 같은 무리의 함수보다 앞이다', () => {
    const items = completionsFor(word('s'), { properties: [{ name: 'sale', type: '숫자' }], functions: [{ name: 'sum', description: 'd', max: 2 }] })
    assert.deepEqual(names(items), ['sale', 'sum'])
  })
  test('최대 8개', () => {
    assert.equal(completionsFor(word('a'), choices).length, MAX_COMPLETIONS)
  })
  test('prop 이면 속성만 — 빈 글이면 모두', () => {
    const items = completionsFor({ kind: 'prop', from: 0, to: 6, query: '' }, choices)
    assert.ok(items.every((i) => i.kind === 'prop'))
    assert.equal(items.length, PROPS.length)
    assert.deepEqual(names(completionsFor({ kind: 'prop', from: 0, to: 6, query: '수' }, choices)), ['수량', '수입', '총 수량'])
  })
  test('맞는 것이 없으면 빈 목록', () => {
    assert.deepEqual(completionsFor(word('zzzz'), choices), [])
  })
})

describe('applyCompletion', () => {
  const prop = (name: string): CompletionItem => ({ kind: 'prop', name, detail: '숫자' })
  const fn = (name: string, max = 2): CompletionItem => ({ kind: 'fn', name, detail: '', max })
  const apply = (text: string, item: CompletionItem) => {
    const { source, caret } = at(text)
    const f = completionAt(source, caret)
    assert.ok(f)
    const r = applyCompletion(source, f, item)
    return { ...r, shown: r.source.slice(0, r.caret) + '|' + r.source.slice(r.caret) }
  }
  const compiles = (source: string) => {
    const r = compileFormula(source, schema)
    assert.equal(r.ok, true, JSON.stringify(r))
  }

  test('낱말 → prop("이름") · 캐럿은 뒤', () => {
    const r = apply('1 + 수|', prop('수량'))
    assert.equal(r.shown, '1 + prop("수량")|')
    compiles(r.source)
  })
  test('가운데 캐럿이면 낱말 전체를 바꾼다', () => {
    assert.equal(apply('수|량 + 1', prop('수량')).shown, 'prop("수량")| + 1')
  })
  test('닫히지 않은 prop(" → 짝을 채운다', () => {
    const r = apply('prop("수|', prop('수량'))
    assert.equal(r.shown, 'prop("수량")|')
    compiles(r.source)
  })
  test('있는 식 앞에 끼워 넣어도 뒤의 식이 그대로 남는다', () => {
    const r = apply('prop("수| * prop("수입")', prop('수량'))
    assert.equal(r.shown, 'prop("수량")| * prop("수입")')
    compiles(r.source)
    assert.equal(apply('prop("수| * 2', prop('수량')).shown, 'prop("수량")| * 2')
  })
  test('이미 닫힌 prop("수량") 안에서 고쳐도 짝이 겹치지 않는다', () => {
    const r = apply('prop("수|량") + 1', prop('수입'))
    assert.equal(r.shown, 'prop("수입")| + 1')
    compiles(r.source)
    const r2 = apply('prop("수|량" + 1', prop('수입'))
    assert.equal(r2.shown, 'prop("수입")| + 1')
  })
  test('이름에 따옴표 · 역슬래시가 있어도 탈출해 파서가 읽는다', () => {
    const quote = apply('prop("메|', prop('메모 "큰"'))
    assert.equal(quote.source, 'prop("메모 \\"큰\\"")')
    compiles(quote.source)
    const slash = apply('prop("경|', prop('경로\\a'))
    assert.equal(slash.source, 'prop("경로\\\\a")')
    compiles(slash.source)
  })
  test('함수 → 이름( · 캐럿은 괄호 뒤', () => {
    assert.equal(apply('ab|', fn('abs', 1)).shown, 'abs(|')
    assert.equal(apply('1 + su|', fn('sum')).shown, '1 + sum(|')
  })
  test('바로 뒤에 ( 가 이미 있으면 더하지 않고 캐럿을 그 뒤로', () => {
    assert.equal(apply('le|(a)', fn('length', 1)).shown, 'length(|a)')
    assert.equal(apply('le|ngth(a)', fn('length', 1)).shown, 'length(|a)')
  })
  test('인자 없는 함수는 이름() · 캐럿은 뒤', () => {
    const r = apply('no|', fn('now', 0))
    assert.equal(r.shown, 'now()|')
    compiles(r.source)
    assert.equal(apply('1 + p|', fn('pi', 0)).shown, '1 + pi()|')
  })
  test('인자 없는 함수 뒤에 ()가 이미 있으면 그 뒤로', () => {
    assert.equal(apply('no|()', fn('now', 0)).shown, 'now()|')
  })
  test('넣은 함수에 인자를 채우면 파서가 읽는다', () => {
    const r = apply('ab|', fn('abs', 1))
    compiles(`${r.source}prop("수량"))`)
  })
})

describe('enclosingCall', () => {
  const call = (text: string) => {
    const { source, caret } = at(text)
    return enclosingCall(source, caret)
  }
  test('첫 인자 · 다음 인자', () => {
    assert.deepEqual(call('abs(|'), { name: 'abs', argument: 0 })
    assert.deepEqual(call('round(1, |'), { name: 'round', argument: 1 })
    assert.deepEqual(call('if(a, b, c|'), { name: 'if', argument: 2 })
  })
  test('겹친 괄호 — 가장 안쪽 부름', () => {
    assert.deepEqual(call('if(a, abs(|'), { name: 'abs', argument: 0 })
    assert.deepEqual(call('if(a, abs(1), |'), { name: 'if', argument: 2 })
    assert.deepEqual(call('if(a, abs(1)|'), { name: 'if', argument: 1 })
  })
  test('묶음 괄호는 부름이 아니다', () => {
    assert.deepEqual(call('if(a, (1 + |'), { name: 'if', argument: 1 })
    assert.equal(call('(1 + |'), null)
  })
  test('닫힌 뒤 · 괄호 밖은 null', () => {
    assert.equal(call('abs(1)|'), null)
    assert.equal(call('abs|'), null)
    assert.equal(call('1 + |'), null)
  })
  test('글 · 주석 속의 괄호 · 쉼표는 세지 않는다', () => {
    assert.deepEqual(call('concat("(", ",", |'), { name: 'concat', argument: 2 })
    assert.deepEqual(call('abs(/* ( , */ |'), { name: 'abs', argument: 0 })
    assert.deepEqual(call('concat("a(|'), { name: 'concat', argument: 0 })
  })
  test('prop 도 부름으로 돌려준다(걸러내는 것은 화면)', () => {
    assert.deepEqual(call('prop("수|'), { name: 'prop', argument: 0 })
  })
})
