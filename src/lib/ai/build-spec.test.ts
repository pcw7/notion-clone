/**
 * AI 로 데이터베이스 만들기 — 정규화 · JSON 뽑기 (76번 트랙 BA-1 · F-10-15 · 순수 · DB 없음)
 *
 *   ① 허용 타입 · 뺀 것의 목록 · 제목은 하나 · 이름 겹침 · 상한
 *   ② 보드의 그룹 · 캘린더 · 타임라인의 날짜 · 빈 뷰
 *   ③ 멱등 — 정규화한 것을 다시 정규화해도 같다
 *   ④ JSON 뽑기 — 울타리 · 앞뒤 글 · 깨진 글
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  BUILD_MAX_DATABASE_NAME,
  BUILD_MAX_NAME,
  BUILD_MAX_OPTIONS,
  BUILD_MAX_PROPERTIES,
  BUILD_MAX_VIEWS,
  extractJsonObject,
  normalizeBuildSpec,
  type BuildSpec,
} from './build-spec.ts'

const norm = (raw: unknown) => {
  const n = normalizeBuildSpec(raw)
  assert.ok(n !== null)
  return n
}

describe('normalizeBuildSpec', () => {
  test('① 허용 타입은 그대로 · 제목이 맨 앞 · 옵션은 이름과 허용 색만', () => {
    const { spec, dropped } = norm({
      name: '  독서   기록 ',
      icon: '📚',
      properties: [
        { name: '제목', type: 'title' },
        { name: '장르', type: 'select', options: [{ name: '소설', color: 'red' }, { name: '시', color: 'neon' }, '에세이', '소설', ''] },
        { name: '태그', type: 'multi_select' },
        { name: '읽은 날', type: 'date' },
        { name: '다 읽음', type: 'checkbox' },
        { name: '진행', type: 'status', options: ['무시됨'] },
      ],
      views: [{ name: '표', type: 'table' }],
    })
    assert.equal(spec.name, '독서 기록')
    assert.equal(spec.icon, '📚')
    assert.deepEqual(
      spec.properties.map((p) => [p.name, p.type]),
      [['제목', 'title'], ['장르', 'select'], ['태그', 'multi_select'], ['읽은 날', 'date'], ['다 읽음', 'checkbox'], ['진행', 'status']],
    )
    assert.deepEqual(spec.properties[1]!.options, [{ name: '소설', color: 'red' }, { name: '시' }, { name: '에세이' }], '모르는 색 · 겹친 옵션 · 빈 옵션')
    assert.deepEqual(spec.properties[2]!.options, [], '옵션이 없는 선택')
    assert.equal(spec.properties[5]!.options, undefined, '상태의 옵션은 무시')
    assert.deepEqual(dropped, [])
  })

  test('① 수식 · 롤업 · 관계 · 버튼 · 고유 ID · 모르는 타입은 빼고 까닭을 싣는다 — 전체는 거부하지 않는다', () => {
    const { spec, dropped } = norm({
      name: 'X',
      properties: [
        { name: '점수', type: 'formula' },
        { name: '합계', type: 'rollup' },
        { name: '관련', type: 'relation' },
        { name: '실행', type: 'button' },
        { name: '번호', type: 'unique_id' },
        { name: '만든 때', type: 'created_time' },
        { name: '이상한', type: 'hologram' },
        { name: '메모', type: 'rich_text' },
      ],
    })
    assert.deepEqual(spec.properties.map((p) => p.name), ['이름', '메모'])
    assert.deepEqual(
      dropped.map((d) => [d.name, d.reason]),
      [['점수', 'executable'], ['합계', 'executable'], ['관련', 'executable'], ['실행', 'executable'], ['번호', 'executable'], ['만든 때', 'executable'], ['이상한', 'unsupported_type']],
    )
    assert.ok(dropped.every((d) => d.kind === 'property' && d.message.length > 0))
  })

  test('① 제목은 정확히 하나 — 없으면 "이름" · 둘 이상이면 첫 것만 · 이름 없는 속성은 뺀다', () => {
    assert.deepEqual(norm({ properties: [{ name: '메모', type: 'rich_text' }] }).spec.properties.map((p) => [p.name, p.type]), [['이름', 'title'], ['메모', 'rich_text']])
    const two = norm({ properties: [{ name: '할 일', type: 'title' }, { name: '또', type: 'title' }, { name: '  ', type: 'number' }] })
    assert.deepEqual(two.spec.properties.map((p) => p.name), ['할 일'])
    assert.deepEqual(two.dropped.map((d) => d.reason), ['duplicate_title', 'name_empty'])
    assert.equal(norm({ properties: [{ type: 'title' }] }).spec.properties[0]!.name, '이름', '이름 없는 제목')
  })

  test('① 같은 이름(대소문자 무시)은 " 2" 를 붙여 가른다 — 제목이 먼저 이름을 가진다', () => {
    const { spec } = norm({
      properties: [
        { name: 'Name', type: 'rich_text' },
        { name: '이름', type: 'title' },
        { name: 'name', type: 'number' },
        { name: 'NAME', type: 'number' },
        { name: '이름', type: 'url' },
      ],
      views: [{ name: '표', type: 'table' }, { name: '표', type: 'list' }, { name: '표', type: 'gallery' }],
    })
    assert.deepEqual(spec.properties.map((p) => p.name), ['이름', 'Name', 'name 2', 'NAME 3', '이름 2'])
    assert.deepEqual(spec.views.map((v) => v.name), ['표', '표 2', '표 3'])
  })

  test('① 상한 — 프로퍼티 30(제목 포함) · 뷰 6 · 옵션 50 · 이름 100자 · 데이터베이스 이름 200자', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `칸${i}`, type: 'number' }))
    const props = norm({ properties: many })
    assert.equal(props.spec.properties.length, BUILD_MAX_PROPERTIES)
    assert.equal(props.dropped.filter((d) => d.reason === 'limit').length, 40 - (BUILD_MAX_PROPERTIES - 1))

    const views = norm({ views: Array.from({ length: 9 }, (_, i) => ({ name: `뷰${i}`, type: 'table' })) })
    assert.equal(views.spec.views.length, BUILD_MAX_VIEWS)
    assert.equal(views.dropped.filter((d) => d.kind === 'view' && d.reason === 'limit').length, 3)

    const options = norm({ properties: [{ name: '고르기', type: 'select', options: Array.from({ length: 80 }, (_, i) => `옵션${i}`) }] })
    assert.equal(options.spec.properties[1]!.options!.length, BUILD_MAX_OPTIONS)

    const long = norm({ name: '가'.repeat(500), properties: [{ name: '나'.repeat(300), type: 'number' }, { name: '나'.repeat(300), type: 'url' }] })
    assert.equal([...long.spec.name].length, BUILD_MAX_DATABASE_NAME)
    assert.ok(long.spec.properties.every((p) => [...p.name].length <= BUILD_MAX_NAME), '이름 100자')
    assert.equal(new Set(long.spec.properties.map((p) => p.name.toLowerCase())).size, 3, '잘려서 겹친 이름도 가른다')
  })

  test('① 객체가 아니면 null · 이름이 없으면 기본 이름 · 아이콘은 이모지 한 글자만', () => {
    for (const bad of [null, undefined, 'x', 3, [], [{}]]) assert.equal(normalizeBuildSpec(bad), null)
    assert.equal(norm({}).spec.name, '새 데이터베이스')
    assert.equal(norm({ icon: '그림' }).spec.icon, undefined)
    assert.equal(norm({ icon: '🌱' }).spec.icon, '🌱')
    assert.equal(norm({ properties: 'x', views: 7 }).spec.views.length, 1, '꼴이 틀려도 쓸 수 있는 구조')
  })

  test('② 보드 — 그룹은 선택 · 상태 속성 · 이름이 틀리면 첫 선택/상태 · 없으면 표로', () => {
    const base = [{ name: '단계', type: 'status' }, { name: '분류', type: 'select' }, { name: '메모', type: 'rich_text' }]
    const named = norm({ properties: base, views: [{ name: 'B', type: 'board', groupBy: '분류' }] })
    assert.equal(named.spec.views[0]!.groupBy, '분류')
    const wrong = norm({ properties: base, views: [{ name: 'B', type: 'board', groupBy: '메모' }] })
    assert.equal(wrong.spec.views[0]!.groupBy, '단계', '글 속성은 그룹이 못 된다 — 첫 선택/상태')
    const ignoreCase = norm({ properties: base, views: [{ type: 'board', groupBy: ' 분류 ' }] })
    assert.equal(ignoreCase.spec.views[0]!.groupBy, '분류')
    assert.equal(ignoreCase.spec.views[0]!.name, '보드', '빈 뷰 이름은 종류 이름')

    const none = norm({ properties: [{ name: '메모', type: 'rich_text' }], views: [{ name: 'B', type: 'board', groupBy: '메모' }] })
    assert.deepEqual(none.spec.views, [{ name: 'B', type: 'table' }])
    assert.deepEqual(none.dropped.map((d) => [d.kind, d.reason]), [['view', 'board_as_table']])
  })

  test('② 캘린더 · 타임라인 — 날짜 속성(틀린 이름이면 첫 날짜) · 날짜 속성이 없으면 그 뷰를 뺀다', () => {
    const props = [{ name: '시작', type: 'date' }, { name: '끝', type: 'date' }, { name: '숫자', type: 'number' }]
    const ok = norm({ properties: props, views: [{ name: 'C', type: 'calendar', dateProperty: '끝' }, { name: 'T', type: 'timeline', dateProperty: '숫자' }] })
    assert.deepEqual(ok.spec.views, [{ name: 'C', type: 'calendar', dateProperty: '끝' }, { name: 'T', type: 'timeline', dateProperty: '시작' }])

    const none = norm({ properties: [{ name: '숫자', type: 'number' }], views: [{ name: 'C', type: 'calendar' }, { name: 'T', type: 'timeline' }] })
    assert.deepEqual(none.spec.views, [{ name: '표', type: 'table' }], '둘 다 빠지고 빈 뷰 → 표')
    assert.deepEqual(none.dropped.map((d) => [d.kind, d.name, d.reason]), [['view', 'C', 'no_date'], ['view', 'T', 'no_date']])
  })

  test('② 뷰 타입은 여섯만 — 차트 · 지도 · 폼은 빼고 · 뷰가 없으면 표 하나', () => {
    const { spec, dropped } = norm({ views: [{ name: '차트', type: 'chart' }, { name: '지도', type: 'map' }, { name: '리스트', type: 'list' }, { name: '갤러리', type: 'gallery' }] })
    assert.deepEqual(spec.views.map((v) => v.type), ['list', 'gallery'])
    assert.deepEqual(dropped.map((d) => d.reason), ['unsupported_type', 'unsupported_type'])
    assert.deepEqual(norm({}).spec.views, [{ name: '표', type: 'table' }])
    assert.deepEqual(norm({ views: [] }).spec.views, [{ name: '표', type: 'table' }])
  })

  test('③ 멱등 — 정규화한 것을 다시 정규화해도 같다(적용이 저장된 제안을 다시 지난다)', () => {
    const raw = {
      name: ' 프로젝트 ',
      icon: '📋',
      properties: [
        { name: '작업', type: 'title' },
        { name: '상태', type: 'select', options: ['a', { name: 'b', color: 'blue' }] },
        { name: '상태', type: 'status' },
        { name: '마감', type: 'date' },
        { name: '점수', type: 'formula' },
      ],
      views: [{ type: 'board', groupBy: '상태' }, { type: 'calendar', dateProperty: '마감' }, { type: 'board', groupBy: '없는 속성' }, { name: '표', type: 'table' }, { name: '표', type: 'table' }],
    }
    const once = norm(raw)
    const twice = norm(once.spec)
    assert.deepEqual(twice.spec, once.spec)
    assert.deepEqual(twice.dropped, [], '다시 지나면 뺄 것이 없다')
    const spec: BuildSpec = once.spec
    assert.equal(spec.properties.length, 5 - 1)
  })
})

describe('extractJsonObject', () => {
  const obj = { name: '표', properties: [{ name: '글자 "}" 안의 중괄호 {', type: 'title' }] }

  test('④ 맨 JSON · 울타리 · 앞뒤 글', () => {
    assert.deepEqual(extractJsonObject(JSON.stringify(obj)), obj)
    assert.deepEqual(extractJsonObject('```json\n' + JSON.stringify(obj, null, 2) + '\n```'), obj)
    assert.deepEqual(extractJsonObject('네, 만들어 보았습니다.\n\n```json\n' + JSON.stringify(obj) + '\n```\n\n마음에 드시나요?'), obj)
    assert.deepEqual(extractJsonObject('앞 {말} 뒤 ' + JSON.stringify(obj)), obj, '앞 글의 중괄호는 JSON 이 아니라 건너뛴다')
  })

  test('④ 첫 객체만 · 깨진 글 · 닫히지 않은 글 · 객체가 아닌 것은 null', () => {
    assert.deepEqual(extractJsonObject('{"a":1} {"b":2}'), { a: 1 })
    assert.equal(extractJsonObject('죄송합니다. 만들 수 없습니다.'), null)
    assert.equal(extractJsonObject('{"name": "표", "properties": ['), null)
    assert.equal(extractJsonObject('{name: 표}'), null)
    assert.equal(extractJsonObject('[1, 2, 3]'), null)
    assert.equal(extractJsonObject(''), null)
  })
})
