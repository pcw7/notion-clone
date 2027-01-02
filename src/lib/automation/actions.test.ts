/**
 * 자동화 액션의 모양 (5a-1 · 5c-1 · F-08-07 · F-08-13 · 순수)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ACTION_TYPES, IMPLEMENTED_ACTIONS, MAX_ACTIONS, MAX_CELLS_PER_ACTION, notifySlotIds, parseActions, parseStoredActions } from './actions.ts'
import { actionNeedsRow } from './row-need.ts'

const edit = (cells: unknown[]) => ({ type: 'edit_property', config: { v: 1, cells } })
const cell = (propertyId: string) => ({ propertyId, value: { type: 'number', number: 1 } })

test('★ edit_property 의 모양 — 판 · 셀 목록 · 같은 속성 두 번은 안 된다', () => {
  const ok = parseActions([edit([cell('a'), cell('b')])])
  assert.ok(ok.ok)
  assert.deepEqual(ok.actions, [{ type: 'edit_property', config: { v: 1, cells: [cell('a'), cell('b')] } }])
  assert.deepEqual(parseActions([edit([cell('a'), cell('a')])]), { ok: false, problem: 'invalid', index: 0 })
  assert.deepEqual(parseActions([{ type: 'edit_property', config: { v: 2, cells: [cell('a')] } }]), { ok: false, problem: 'invalid', index: 0 })
  assert.deepEqual(parseActions([edit([{ propertyId: 'a' }])]), { ok: false, problem: 'invalid', index: 0 })
  assert.deepEqual(parseActions([edit([])]), { ok: false, problem: 'empty_cells', index: 0 })
})

test('★ add_page_to 의 모양 — 대상 표 · 템플릿(없으면 null) · 셀은 비어도 된다', () => {
  const ds = '11111111-2222-3333-4444-555555555555'
  const tpl = '66666666-7777-8888-9999-000000000000'
  assert.deepEqual(parseActions([{ type: 'add_page_to', config: { v: 1, dataSourceId: ds, cells: [] } }]), {
    ok: true,
    actions: [{ type: 'add_page_to', config: { v: 1, dataSourceId: ds, cells: [], templateId: null } }],
  })
  const withTemplate = parseActions([{ type: 'add_page_to', config: { v: 1, dataSourceId: ds, cells: [cell('a')], templateId: tpl } }])
  assert.ok(withTemplate.ok && withTemplate.actions[0].type === 'add_page_to' && withTemplate.actions[0].config.templateId === tpl)
  for (const config of [{ v: 1, cells: [] }, { v: 1, dataSourceId: '표', cells: [] }, { v: 1, dataSourceId: ds, cells: [], templateId: 7 }]) {
    assert.deepEqual(parseActions([{ type: 'add_page_to', config }]), { ok: false, problem: 'invalid', index: 0 }, JSON.stringify(config))
  }
})

test('★ 상한 · 아직 실행할 수 없는 종류 · 모르는 종류', () => {
  assert.deepEqual(parseActions(Array.from({ length: MAX_ACTIONS + 1 }, () => edit([cell('a')]))), { ok: false, problem: 'too_many_actions' })
  assert.deepEqual(parseActions([edit(Array.from({ length: MAX_CELLS_PER_ACTION + 1 }, (_, i) => cell(`p${i}`)))]), {
    ok: false,
    problem: 'too_many_cells',
    index: 0,
  })
  for (const type of ACTION_TYPES.filter((t) => !IMPLEMENTED_ACTIONS.includes(t))) {
    assert.deepEqual(parseActions([{ type, config: { v: 1 } }]), { ok: false, problem: 'unsupported_action', index: 0 }, type)
  }
  assert.deepEqual(parseActions([{ type: 'drop_table', config: {} }]), { ok: false, problem: 'unsupported_action', index: 0 })
  assert.deepEqual(parseActions('아님'), { ok: false, problem: 'invalid' })
  assert.deepEqual(parseActions([]), { ok: true, actions: [] }, '액션 0개 — 눌러도 아무 일이 없다')
})

const hook = (config: Record<string, unknown>) => ({ type: 'send_webhook', config: { v: 1, ...config } })
const URL_OK = 'https://hooks.example.com/services/T0/B0/xyz'
const REF = '11111111-2222-3333-4444-555555555555'

test('★ send_webhook 의 모양 — URL 또는 keep · 헤더 이름은 소문자로 · 값을 비우면 옮긴다(null) · 보낼 속성', () => {
  assert.deepEqual(parseActions([hook({ url: URL_OK, headers: [{ name: 'X-Token', value: 's3cret' }], properties: ['a', 'b'] })]), {
    ok: true,
    actions: [{ type: 'send_webhook', config: { v: 1, url: URL_OK, keep: null, headers: [{ name: 'x-token', value: 's3cret' }], properties: ['a', 'b'] } }],
  })
  assert.deepEqual(parseActions([hook({ keep: REF, headers: [{ name: 'x-token' }] })]), {
    ok: true,
    actions: [{ type: 'send_webhook', config: { v: 1, url: null, keep: REF, headers: [{ name: 'x-token', value: null }], properties: [] } }],
  })
  assert.deepEqual(parseActions([hook({})]), { ok: false, problem: 'invalid', index: 0 }, 'URL 도 keep 도 없다')
  assert.deepEqual(parseActions([hook({ keep: '아님' })]), { ok: false, problem: 'invalid', index: 0 })
})

test('★ send_webhook 의 URL 은 페이지 웹훅과 같은 검사 — http · 사설 주소 · 안쪽 이름 · 자격 증명 · 모양', () => {
  for (const url of ['http://hooks.example.com/x', 'https://127.0.0.1/x', 'https://10.0.0.8/x', 'https://localhost/x', 'https://u:p@hooks.example.com/x', '아님']) {
    assert.deepEqual(parseActions([hook({ url })]), { ok: false, problem: 'invalid_url', index: 0 }, url)
  }
})

test('★ send_webhook 의 헤더 — 정해진 이름 · 토큰 글자 · 같은 이름(대소문자 없이) · 값의 길이 · 줄바꿈 · 개수', () => {
  const cases: unknown[][] = [
    [{ name: 'Host', value: 'x' }],
    [{ name: 'content-type', value: 'x' }],
    [{ name: 'bad name', value: 'x' }],
    [{ name: 'x-a', value: '1' }, { name: 'X-A', value: '2' }],
    [{ name: 'x-a', value: 'x'.repeat(1025) }],
    [{ name: 'x-a', value: 'x\r\nInjected: 1' }],
    [{ name: 'x-a', value: '' }],
    Array.from({ length: 11 }, (_, i) => ({ name: `x-${i}`, value: 'v' })),
  ]
  for (const headers of cases) {
    assert.deepEqual(parseActions([hook({ url: URL_OK, headers })]), { ok: false, problem: 'invalid_header', index: 0 }, JSON.stringify(headers).slice(0, 80))
  }
})

test('send_webhook 의 상한 — automation 마다 5개 · 보낼 속성 50개 · 같은 속성 두 번은 안 된다', () => {
  const six = Array.from({ length: 6 }, () => hook({ url: URL_OK }))
  assert.deepEqual(parseActions(six), { ok: false, problem: 'too_many_webhooks', index: 5 })
  assert.ok(parseActions(six.slice(0, 5)).ok)
  assert.deepEqual(parseActions([hook({ url: URL_OK, properties: ['a', 'a'] })]), { ok: false, problem: 'invalid', index: 0 })
  assert.deepEqual(parseActions([hook({ url: URL_OK, properties: Array.from({ length: 51 }, (_, i) => `p${i}`) })]), { ok: false, problem: 'invalid', index: 0 })
})

test('저장한 send_webhook 은 봉인된 모양으로만 읽는다 — 평문 URL 은 저장한 것이 아니다', () => {
  const stored = { v: 1, urlSealed: 'AAAA', urlHint: 'hooks.example.com/…/xyz', headers: [{ name: 'x-token', valueSealed: 'BBBB' }], properties: ['a'] }
  assert.deepEqual(parseStoredActions([{ type: 'send_webhook', config: stored }]), { ok: true, actions: [{ type: 'send_webhook', config: stored }] })
  assert.deepEqual(parseStoredActions([{ type: 'send_webhook', config: { v: 1, url: URL_OK } }]), { ok: false, problem: 'invalid', index: 0 })
  assert.deepEqual(parseActions([{ type: 'send_webhook', config: stored }]), { ok: false, problem: 'invalid', index: 0 }, '봉인된 모양을 받지 않는다')
})

test('★ 값 슬롯 — 고정 값 또는 동적 값(지금 · 일하는 행의 속성) · 둘 다 · 모르는 출처는 안 된다', () => {
  const now = { propertyId: 'due', from: { kind: 'now' } }
  const copy = { propertyId: 'copy', from: { kind: 'row_property', propertyId: 'qty' } }
  assert.deepEqual(parseActions([edit([now, copy, cell('a')])]), {
    ok: true,
    actions: [{ type: 'edit_property', config: { v: 1, cells: [now, copy, cell('a')] } }],
  })
  for (const bad of [
    { propertyId: 'x', from: { kind: 'clicker' } },
    { propertyId: 'x', from: { kind: 'row_property' } },
    { propertyId: 'x', from: { kind: 'now' }, value: { type: 'date', date: null } },
    { propertyId: 'x', from: 'now' },
  ]) {
    assert.deepEqual(parseActions([edit([bad])]), { ok: false, problem: 'invalid', index: 0 }, JSON.stringify(bad))
  }
  const ds = '11111111-2222-3333-4444-555555555555'
  assert.ok(parseActions([{ type: 'add_page_to', config: { v: 1, dataSourceId: ds, cells: [copy] } }]).ok, '다른 표에 행 추가도 동적 값을 받는다')
})

test('★ 값 슬롯 수식(VS-2) — 앞뒤 공백을 떼고 · 빈 식 · 문자열이 아닌 것 · 상한을 넘는 것은 거부', () => {
  const formula = (expression: unknown) => ({ propertyId: 'x', from: { kind: 'formula', expression } })
  assert.deepEqual(parseActions([edit([formula('  prop("a") * 2 ')])]), {
    ok: true,
    actions: [{ type: 'edit_property', config: { v: 1, cells: [{ propertyId: 'x', from: { kind: 'formula', expression: 'prop("a") * 2' } }] } }],
  })
  for (const bad of ['', '   ', 5, null, 'x'.repeat(10_001)]) {
    assert.deepEqual(parseActions([edit([formula(bad)])]), { ok: false, problem: 'invalid', index: 0 }, String(bad).slice(0, 10))
  }
})

const para = (id: string, children: unknown[] = [], type = 'paragraph') => ({ id, type, title: [], properties: {}, format: {}, children })
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const insert = (config: Record<string, unknown>) => ({ type: 'insert_blocks', config: { v: 1, ...config } })

test('★ 블록 넣기 — 자리(버튼 아래 · 페이지 끝) · 하나 이상 · 글 계열만 · 50개 · 깊이 3 · 문서의 모양', () => {
  const ok = parseActions([insert({ position: 'below', blocks: [para(uid(1), [para(uid(2))]), para(uid(3), [], 'to_do')] })])
  assert.ok(ok.ok && ok.actions[0].type === 'insert_blocks' && ok.actions[0].config.blocks.length === 2, JSON.stringify(ok))
  const bad = (config: Record<string, unknown>) => assert.deepEqual(parseActions([insert(config)]), { ok: false, problem: 'invalid_blocks', index: 0 }, JSON.stringify(config).slice(0, 80))
  bad({ position: 'top', blocks: [para(uid(1))] })
  bad({ position: 'below', blocks: [] })
  for (const type of ['page', 'image', 'button', 'table_of_contents', 'column_list']) bad({ position: 'bottom', blocks: [para(uid(1), [], type)] })
  bad({ position: 'bottom', blocks: Array.from({ length: 51 }, (_, i) => para(uid(i + 1))) })
  bad({ position: 'bottom', blocks: [para(uid(1), [para(uid(2), [para(uid(3), [para(uid(4))])])])] })
  bad({ position: 'bottom', blocks: [para(uid(1)), para(uid(1))] })
  assert.ok(parseActions([insert({ position: 'bottom', blocks: [para(uid(1), [para(uid(2), [para(uid(3))])])] })]).ok, '깊이 3 까지')
})


const notify = (config: Record<string, unknown>) => ({ type: 'send_notification', config: { v: 1, ...config } })
const textRunOf = (content: string) => ({
  type: 'text',
  text: { content, link: null },
  annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' },
})

test('★ 알림 보내기 — 받는 사람(멤버 · 사람 칸) · 둘 다 비면 invalid_input · 멤버 20명 · 메시지 모양', () => {
  const ok = parseActions([notify({ to: { users: [uid(1), uid(1), uid(2)], people_property_ids: ['p1', 'p1'] }, message: [textRunOf('끝났어요 {{row:p2}}')] })])
  assert.ok(ok.ok && ok.actions[0].type === 'send_notification', JSON.stringify(ok))
  if (ok.ok && ok.actions[0].type === 'send_notification') {
    assert.deepEqual(ok.actions[0].config.to, { users: [uid(1), uid(2)], people_property_ids: ['p1'] }, '같은 사람 · 칸은 한 번')
    assert.equal(ok.actions[0].config.message[0].plain_text, '끝났어요 {{row:p2}}', 'plain_text 를 다시 계산한다')
  }
  assert.ok(parseActions([notify({ to: { people_property_ids: ['p1'] } })]).ok, '메시지는 비어도 · 멤버 없이 사람 칸만도 된다')
  assert.ok(parseActions([notify({ to: { users: [uid(1)] }, message: [] })]).ok)

  const bad = (config: Record<string, unknown>, problem = 'invalid_input') => assert.deepEqual(parseActions([notify(config)]), { ok: false, problem, index: 0 }, JSON.stringify(config).slice(0, 80))
  bad({})
  bad({ to: { users: [], people_property_ids: [] } })
  bad({ to: { users: 'x' } })
  bad({ to: { users: ['nope'] } })
  bad({ to: { users: [uid(1)], people_property_ids: [7] } })
  bad({ to: { users: Array.from({ length: 21 }, (_, i) => uid(i + 1)) } }, 'too_many_recipients')
  assert.ok(parseActions([notify({ to: { users: Array.from({ length: 20 }, (_, i) => uid(i + 1)) } })]).ok, '20명까지')
  bad({ to: { users: [uid(1)] }, message: 'hi' })
  bad({ to: { users: [uid(1)] }, message: [{ type: 'bogus' }] })
  bad({ to: { users: [uid(1)] }, message: [textRunOf('가'.repeat(501))] })
  assert.ok(parseActions([notify({ to: { users: [uid(1)] }, message: [textRunOf('가'.repeat(500))] })]).ok)
})

test('알림 보내기 — 저장한 것도 같은 모양으로 읽고 · 목록에 있다', () => {
  assert.ok((ACTION_TYPES as readonly string[]).includes('send_notification') && (IMPLEMENTED_ACTIONS as readonly string[]).includes('send_notification'))
  const stored = parseStoredActions([notify({ to: { users: [uid(1)], people_property_ids: [] }, message: [] })])
  assert.ok(stored.ok && stored.actions[0].type === 'send_notification')
})

const opening = (target: unknown) => ({ type: 'open_page_or_url', config: { v: 1, target } })
const PAGE = '11111111-2222-3333-4444-555555555555'
const adding = { type: 'add_page_to', config: { v: 1, dataSourceId: PAGE, cells: [] } }

test('★ 여는 액션의 주소 — 본문 링크처럼 다듬고 http · https 만 · 2,000자 · 제어 글자 없음', () => {
  const href = (url: string) => {
    const parsed = parseActions([opening({ kind: 'url', url })])
    return parsed.ok && parsed.actions[0].type === 'open_page_or_url' && parsed.actions[0].config.target.kind === 'url' ? parsed.actions[0].config.target.url : parsed
  }
  assert.equal(href(' https://example.com/a?b=1 '), 'https://example.com/a?b=1')
  assert.equal(href('example.com/a'), 'https://example.com/a', '스킴이 없으면 https')
  assert.equal(href('http://192.168.0.1:3000/'), 'http://192.168.0.1:3000/', '사내 주소를 여는 것은 정당하다')
  assert.equal(href('localhost:3000'), 'https://localhost:3000')
  const bad = { ok: false, problem: 'invalid_open_url', index: 0 }
  for (const url of ['', '  ', 'javascript:alert(1)', 'java\tscript:alert(1)', 'JavaScript:x', 'data:text/html,x', 'vbscript:x', 'mailto:a@b.c', 'tel:+821012345678','file:///c:/x', '/w/abc', 'https://a b', 'https://exam\nple.com', 'https://example.com/\u0000', `https://example.com/${'a'.repeat(2000)}`]) {
    assert.deepEqual(parseActions([opening({ kind: 'url', url })]), bad, JSON.stringify(url.slice(0, 40)))
  }
  assert.ok(parseActions([opening({ kind: 'url', url: `https://example.com/${'a'.repeat(1900)}` })]).ok)
})

test('★ 여는 액션의 모양 — 페이지 id · 방금 만든 페이지의 차례 · 하나뿐', () => {
  assert.deepEqual(parseActions([opening({ kind: 'page', pageId: PAGE })]), { ok: true, actions: [opening({ kind: 'page', pageId: PAGE })] })
  assert.deepEqual(parseActions([opening({ kind: 'page', pageId: '' })]), { ok: false, problem: 'unknown_page', index: 0 })
  assert.deepEqual(parseActions([opening({ kind: 'window' })]), { ok: false, problem: 'invalid', index: 0 })
  assert.deepEqual(parseActions([opening(undefined)]), { ok: false, problem: 'invalid', index: 0 })
  assert.ok(parseActions([adding, opening({ kind: 'created' })]).ok)
  assert.deepEqual(parseActions([opening({ kind: 'created' })]), { ok: false, problem: 'no_created_page', index: 0 })
  assert.deepEqual(parseActions([opening({ kind: 'created' }), adding]), { ok: false, problem: 'no_created_page', index: 0 }, '차례를 바꿔 앞이 없어졌다')
  assert.deepEqual(parseActions([adding, opening({ kind: 'created' }), opening({ kind: 'page', pageId: PAGE })]), { ok: false, problem: 'too_many_opens', index: 2 })
  // 저장한 것을 하나씩 읽는 길은 차례를 보지 않는다(읽어 주는 화면이 잃지 않게)
  assert.ok(parseStoredActions([opening({ kind: 'created' })]).ok)
})

const asking = (config: Record<string, unknown>) => ({ type: 'show_confirmation', config: { v: 1, ...config } })

test('★ 실행 전에 묻기의 모양 — 물음 1~300자(줄바꿈 허용) · 단추 글 30자 · 비우면 "계속" · "취소"', () => {
  assert.deepEqual(parseActions([asking({ text: '  정말\r\n보낼까요?  ', confirmLabel: '  ' })]), {
    ok: true,
    actions: [asking({ text: '정말\n보낼까요?', confirmLabel: '계속', cancelLabel: '취소' })],
  })
  assert.ok(parseActions([asking({ text: 'a'.repeat(300), confirmLabel: 'b'.repeat(30), cancelLabel: '<b>아니오</b>' })]).ok)
  const badText = { ok: false, problem: 'confirmation_text', index: 0 }
  for (const text of [undefined, 7, '', ' \n ', 'a'.repeat(301), 'a\tb', 'a\u0000b', 'a\u0085b']) {
    assert.deepEqual(parseActions([asking({ text })]), badText, JSON.stringify(text))
  }
  const badLabel = { ok: false, problem: 'confirmation_label', index: 0 }
  for (const label of [7, 'b'.repeat(31), '두\n줄', 'a\u0007']) {
    assert.deepEqual(parseActions([asking({ text: '?', confirmLabel: label })]), badLabel, JSON.stringify(label))
    assert.deepEqual(parseActions([asking({ text: '?', cancelLabel: label })]), badLabel, JSON.stringify(label))
  }
})

test('★ 묻는 액션의 목록 규칙 — 하나뿐 · 맨 앞', () => {
  const ask = asking({ text: '?' })
  assert.ok(parseActions([ask, edit([cell('a')])]).ok)
  assert.deepEqual(parseActions([edit([cell('a')]), ask]), { ok: false, problem: 'confirmation_not_first', index: 1 })
  assert.deepEqual(parseActions([ask, ask]), { ok: false, problem: 'too_many_confirmations', index: 1 })
  // 저장한 것을 하나씩 읽는 길은 차례를 보지 않는다
  assert.ok(parseStoredActions([ask]).ok)
})

const DS = '11111111-2222-3333-4444-555555555555'
const editingRows = (config: Record<string, unknown>) => ({ type: 'edit_pages_in', config: { v: 1, dataSourceId: DS, filter: null, cells: [cell('a')], ...config } })

test('★ edit_pages_in 의 모양(EP-1) — 표 · 조건(null 이거나 객체) · 셀 하나 이상 · 모르는 칸은 거부', () => {
  assert.deepEqual(parseActions([editingRows({})]), { ok: true, actions: [editingRows({})] })
  assert.deepEqual(parseActions([editingRows({ filter: { op: 'and', children: [] } })]), { ok: true, actions: [editingRows({})] })
  assert.deepEqual(parseActions([editingRows({ cells: [] })]), { ok: false, problem: 'empty_cells', index: 0 })
  for (const bad of [{ dataSourceId: 'x' }, { filter: undefined }, { filter: 'all' }, { filter: [] }, { templateId: null }, { filterTypes: {} }, { v: 2 }]) {
    assert.deepEqual(parseActions([editingRows(bad)]), { ok: false, problem: 'invalid', index: 0 }, JSON.stringify(bad))
  }
  // 저장한 것은 적어 둔 속성 모양을 지닌 채 읽는다
  const stored = parseStoredActions([editingRows({ filterTypes: { a: 'number' } })])
  assert.ok(stored.ok && stored.actions[0].type === 'edit_pages_in')
  assert.deepEqual(stored.actions[0].config.filterTypes, { a: 'number' })
})

test('★ edit_pages_in 은 "이 페이지" 조건(중첩 묶음 안도) · 행을 읽는 값이 있으면 일하는 행이 있어야 한다', () => {
  const here = { property_id: 'rel', operator: 'contains', value: { $context: 'current_page' } }
  const nested = { op: 'and', children: [{ op: 'or', children: [{ op: 'and', children: [here] }] }] }
  assert.equal(actionNeedsRow(editingRows({ filter: nested })), true)
  assert.equal(actionNeedsRow(editingRows({ filter: { op: 'and', children: [{ property_id: 'a', operator: 'equals', value: 1 }] } })), false)
  assert.equal(actionNeedsRow(editingRows({ cells: [{ propertyId: 'a', from: { kind: 'row_property', propertyId: 'b' } }] })), true)
})

test('알림 메시지의 값 슬롯 — {{row:속성id}} 만 (글자 s 가 든 id 도)', () => {
  const run = (plain: string) => [{ ...textRunOf(plain), plain_text: plain }] as never
  assert.deepEqual(notifySlotIds(run('a {{row:status1}} b {{row:x_Y-z}} {{row:status1}}')), ['status1', 'x_Y-z'])
  assert.deepEqual(notifySlotIds(run('{{row:}} {{ row:a }} {{col:a}}')), [])
})
