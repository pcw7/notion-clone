import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, wsId }) {
  console.log('\n[40] 갤러리 레이아웃 (0057 / §3.6 [보강] 갤러리 ④ · 2f-2조각)')
  {
    const root = randomUUID()
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const viewId = randomUUID()
    const putBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(putBlock, [root, wsId, 'page', 'workspace', wsId, 'zgal0', [], root])
    await client.query(putBlock, [dbBlock, wsId, 'database', 'block', root, 'zgal0', [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '갤러리 표', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    await client.query(
      `INSERT INTO view (id, database_id, data_source_id, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, $2, $3, 'gallery', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbBlock, ds],
    )
    const setConfig = `UPDATE view SET configuration = $2::jsonb WHERE id = $1`
    const layout = (over) => JSON.stringify({ other: 1, gallery: { cover: 'page_content', cover_size: 'medium', cover_aspect: 'cover', ...over } })
    const rejectBy = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
      }
    }
    await client.query('SAVEPOINT probe')
    try {
      await client.query(setConfig, [viewId, JSON.stringify({ other: 1 })])
      await client.query(setConfig, [viewId, layout({ cover: 'none', cover_size: 'large', cover_aspect: 'contain' })])
      ok('갤러리 키 없음 · 세 키 모두 — 정상 경로가 통과한다')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    // 'page_cover' 는 0125(PC-5)부터 받는다 — 모르는 미리보기의 예는 'cover_image'
    await rejectBy('★ 모르는 미리보기', 'ck_view_gallery_layout', setConfig, [viewId, layout({ cover: 'cover_image' })])
    await rejectBy('★ 키가 빠졌다(NULL 이면 통과하는 구멍)', 'ck_view_gallery_layout', setConfig,
      [viewId, JSON.stringify({ gallery: { cover: 'none', cover_size: 'small' } })])
    await rejectBy('모르는 크기', 'ck_view_gallery_layout', setConfig, [viewId, layout({ cover_size: 'huge' })])
    await rejectBy('갤러리 키가 객체가 아니다', 'ck_view_gallery_layout', setConfig, [viewId, JSON.stringify({ gallery: 'large' })])

    console.log('\n[41] 캘린더 레이아웃 (0058 / §3.6 [보강] 캘린더 · 2g-1조각)')
    const calendar = (over) => JSON.stringify({ gallery: { cover: 'none', cover_size: 'small', cover_aspect: 'cover' }, calendar: { date_property_id: 'd'.repeat(21), view_range: 'month', ...over } })
    await client.query('SAVEPOINT probe')
    try {
      await client.query(setConfig, [viewId, calendar({})])
      await client.query(setConfig, [viewId, calendar({ view_range: 'week' })])
      await client.query(setConfig, [viewId, calendar({ week_start: 'monday', show_weekends: false })])
      ok('날짜 속성 · 달 · 주 · 월요일 시작 · 주말 숨김(0117) — 정상 경로가 통과한다(갤러리 키와 함께)')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ 날짜 속성이 없다(NULL 이면 통과하는 구멍)', 'ck_view_calendar_layout', setConfig,
      [viewId, JSON.stringify({ calendar: { view_range: 'month' } })])
    await rejectBy('★ 모르는 보기 단위', 'ck_view_calendar_layout', setConfig, [viewId, calendar({ view_range: 'year' })])
    await rejectBy('날짜 속성이 글이 아니다', 'ck_view_calendar_layout', setConfig, [viewId, calendar({ date_property_id: 7 })])
    await rejectBy('★ 모르는 주의 시작(0117)', 'ck_view_calendar_layout', setConfig, [viewId, calendar({ week_start: 'friday' })])
    await rejectBy('★ 주의 시작이 null(키가 있으면 값이 있어야 한다 · 0117)', 'ck_view_calendar_layout', setConfig, [viewId, calendar({ week_start: null })])
    await rejectBy('주말 보이기가 참 · 거짓이 아니다(0117)', 'ck_view_calendar_layout', setConfig, [viewId, calendar({ show_weekends: 'no' })])

    console.log('\n[41b] 하위 항목의 표시 범위 (0119 / §3.5 [보강 P-1] ① · 23번 트랙)')
    const setScope = `UPDATE view SET sub_item_filter_scope = $2 WHERE id = $1`
    await client.query('SAVEPOINT probe')
    try {
      await client.query(setScope, [viewId, 'parents'])
      await client.query(setScope, [viewId, 'sub_items'])
      await client.query(setScope, [viewId, null])
      ok('부모만 · 하위만 · NULL(부모와 하위) — 정상 경로가 통과한다')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ 기본을 따로 적는다(both — 기본은 NULL 하나)', 'ck_view_sub_item_filter_scope', setScope, [viewId, 'both'])
    await rejectBy('모르는 표시 범위', 'ck_view_sub_item_filter_scope', setScope, [viewId, 'children'])
    // 표시 방식(0120 · P-3) — 평평한 목록 하나 · 기본(토글로 중첩)은 NULL
    const setDisplay = `UPDATE view SET sub_item_display = $2 WHERE id = $1`
    await client.query('SAVEPOINT probe')
    try {
      await client.query(setDisplay, [viewId, 'flattened'])
      await client.query(setDisplay, [viewId, null])
      ok('평평한 목록 · NULL(토글로 중첩) — 정상 경로가 통과한다(0120)')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ 기본을 따로 적는다(nested — 기본은 NULL 하나 · 0120)', 'ck_view_sub_item_display', setDisplay, [viewId, 'nested'])
    await rejectBy('모르는 표시 방식(0120)', 'ck_view_sub_item_display', setDisplay, [viewId, 'card'])
    // 휴지통에 가는 타입(0121 · 인라인 데이터베이스 I-1) — 페이지 · 데이터베이스만
    const trashableDb = (await client.query(`SELECT database_id AS id FROM view WHERE id = $1`, [viewId])).rows[0].id
    await client.query('SAVEPOINT probe')
    try {
      await client.query(
        `UPDATE block SET lifecycle = 'trashed', trashed_at = now(), trash_root_id = id, purge_after = now() + interval '30 days' WHERE id = $1`,
        [trashableDb],
      )
      ok('데이터베이스 블록이 휴지통에 간다(0121) — 정상 경로가 통과한다')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ 본문 블록(문단)은 여전히 휴지통에 가지 않는다(0121)', 'ck_lifecycle_page',
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          lifecycle, trashed_at, trash_root_id, purge_after, created_at, last_edited_at)
       SELECT $1::uuid, workspace_id, 'paragraph', 'block', id, 'zz9', ancestor_path || id, perm_scope_id, '{}'::jsonb, '{}'::jsonb,
              'trashed', now(), $1::uuid, now() + interval '30 days', now(), now()
         FROM block WHERE id = $2`,
      [randomUUID(), trashableDb])

    console.log('\n[42] 개인 필터 · 정렬 (0059 / §3.6 view_user_override · 2h-1조각)')
    const someUser = (await client.query(`SELECT id FROM "user" LIMIT 1`)).rows[0].id
    const putOverride = `INSERT INTO view_user_override (view_id, user_id, filter, sorts) VALUES ($1, $2, $3::jsonb, $4::jsonb)`
    await client.query('SAVEPOINT probe')
    try {
      await client.query(putOverride, [viewId, someUser, JSON.stringify({ op: 'and', children: [] }), null])
      await client.query(`UPDATE view_user_override SET sorts = '[]'::jsonb WHERE view_id = $1`, [viewId])
      ok('필터만 · 정렬도 — 정상 경로가 통과한다')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ 두 칸 다 비었다(덮어쓴 것이 없는 행)', 'ck_view_user_override_some', putOverride, [viewId, someUser, null, null])
    await rejectBy('필터가 객체가 아니다', 'ck_view_user_override_shape', putOverride, [viewId, someUser, JSON.stringify([1]), null])
    await rejectBy('정렬이 배열이 아니다', 'ck_view_user_override_shape', putOverride, [viewId, someUser, null, JSON.stringify({})])
    await client.query('SAVEPOINT probe')
    try {
      await client.query(putOverride, [viewId, someUser, null, JSON.stringify([])])
      await client.query(`DELETE FROM view WHERE id = $1`, [viewId])
      const left = (await client.query(`SELECT count(*)::int AS n FROM view_user_override WHERE view_id = $1`, [viewId])).rows[0].n
      if (left === 0) ok('★ 뷰를 지우면 그 뷰의 개인 설정도 사라진다(cascade)')
      else fail(`뷰를 지웠는데 개인 설정 ${left}개가 남았다`)
    } catch (e) {
      fail(`cascade 확인 중 오류 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')

    console.log('\n[43] 수식 속성 · 의존 그래프 (0060 / §3.5 property_dependency · [보강] 수식 1단계 · 2i-2조각)')
    const putProperty = `INSERT INTO property (id, data_source_id, name, type, order_idx, config, created_at, updated_at)
                         VALUES ($1, $2, $3, $4, $5, $6::jsonb, now(), now())`
    const numberProp = 'n'.repeat(21)
    const formulaProp = 'f'.repeat(21)
    const elsewhere = 'x'.repeat(21)
    const otherDs = randomUUID()
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '다른 표', now(), now())`, [otherDs, dbBlock])
    await client.query(putProperty, [numberProp, ds, '시간', 'number', 'b0', '{}'])
    await client.query(putProperty, [elsewhere, otherDs, '남의 시간', 'number', 'b0', '{}'])

    // NF-1(0211 ck_property_number_format) — 숫자 속성의 표시 형식은 아홉 이름이거나 없다
    const setFormat = `UPDATE property SET config = $2::jsonb WHERE id = $1`
    await client.query('SAVEPOINT probe')
    try {
      for (const config of ['{"format":"won"}', '{"format":"number_with_commas"}', '{}']) await client.query(setFormat, [numberProp, config])
      ok('NF-1 아는 형식 · 형식 없음이 들어간다')
    } catch (e) {
      fail(`NF-1 정상 형식이 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ NF-1 모르는 숫자 형식', 'ck_property_number_format', setFormat, [numberProp, '{"format":"ruble"}'])
    await rejectBy('★ NF-1 글이 아닌 형식', 'ck_property_number_format', setFormat, [numberProp, '{"format":1}'])
    const putEdge = `INSERT INTO property_dependency (dependent_property_id, source_property_id, via_relation_id) VALUES ($1, $2, $3)`
    await client.query('SAVEPOINT probe')
    try {
      await client.query(putProperty, [formulaProp, ds, '두 배', 'formula', 'b1', JSON.stringify({ expression: `\u27e6${numberProp}\u27e7 * 2`, result_type: 'number' })])
      await client.query(putEdge, [formulaProp, numberProp, null])
      ok('수식(식 · 결과 타입) · 같은 표의 간선 — 정상 경로가 통과한다')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ 식이 없다(NULL 이면 통과하는 구멍)', 'ck_property_formula_config', putProperty,
      [formulaProp, ds, '두 배', 'formula', 'b1', JSON.stringify({ result_type: 'number' })])
    await rejectBy('★ 모르는 결과 타입', 'ck_property_formula_config', putProperty,
      [formulaProp, ds, '두 배', 'formula', 'b1', JSON.stringify({ expression: '1', result_type: 'list' })])
    await rejectBy('식이 글이 아니다', 'ck_property_formula_config', putProperty,
      [formulaProp, ds, '두 배', 'formula', 'b1', JSON.stringify({ expression: 1, result_type: 'number' })])
    await rejectBy('칸 속성을 설정 없이 수식으로 바꾼다', 'ck_property_formula_config',
      `UPDATE property SET type = 'formula' WHERE id = $1`, [numberProp])

    await client.query(putProperty, [formulaProp, ds, '두 배', 'formula', 'b1', JSON.stringify({ expression: '1', result_type: 'number' })])
    // DF-2(0214) — 수식 · 롤업의 표시 형식도 같은 아홉이거나 없다 · 다른 타입의 config 는 전처럼 보지 않는다
    const rollupProp = 'r'.repeat(21)
    await client.query(putProperty, [rollupProp, ds, '합', 'rollup', 'b9', '{}'])
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`UPDATE property SET config = config || '{"format":"won"}'::jsonb WHERE id = ANY($1::text[])`, [[formulaProp, rollupProp]])
      await client.query(`UPDATE property SET config = '{"format":"number"}'::jsonb WHERE id = $1`, [rollupProp])
      await client.query(putProperty, ['z'.repeat(21), ds, '글', 'rich_text', 'b8', '{"format":"ruble"}'])
      ok('DF-2 수식 · 롤업의 아는 형식이 들어가고 · 다른 타입의 config 는 보지 않는다')
    } catch (e) {
      fail(`DF-2 정상 형식이 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ DF-2 수식의 모르는 숫자 형식', 'ck_property_number_format',
      `UPDATE property SET config = config || '{"format":"ruble"}'::jsonb WHERE id = $1`, [formulaProp])
    await rejectBy('★ DF-2 롤업의 모르는 숫자 형식', 'ck_property_number_format', setFormat, [rollupProp, '{"format":"ruble"}'])
    // NG-1(0215) — 막대 · 고리 설정은 없거나, 종류가 둘 중 하나이고 나눌 값이 0 보다 큰 수다
    await client.query('SAVEPOINT probe')
    try {
      await client.query(setFormat, [rollupProp, '{"show_as":{"type":"bar","divide_by":100}}'])
      await client.query(`UPDATE property SET config = config || '{"show_as":{"type":"ring","divide_by":0.5}}'::jsonb WHERE id = $1`, [formulaProp])
      ok('NG-1 막대 · 고리 설정이 들어간다')
    } catch (e) {
      fail(`NG-1 정상 설정이 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ NG-1 모르는 게이지 종류', 'ck_property_show_as', setFormat, [rollupProp, '{"show_as":{"type":"pie","divide_by":100}}'])
    await rejectBy('★ NG-1 나눌 값이 0', 'ck_property_show_as', setFormat, [rollupProp, '{"show_as":{"type":"bar","divide_by":0}}'])
    await client.query(`DELETE FROM property WHERE id = $1`, [rollupProp])
    await rejectBy('★ 자기 자신을 읽는 간선','ck_property_dependency_not_self', putEdge, [formulaProp, formulaProp, null])
    await rejectBy('★ relation 을 타지 않는데 다른 표의 속성을 읽는다', 'tg_property_dependency_same_source', putEdge, [formulaProp, elsewhere, null])
    await client.query('SAVEPOINT probe')
    try {
      await client.query(putEdge, [formulaProp, numberProp, null])
      await client.query(`DELETE FROM property WHERE id = $1`, [numberProp])
      const left = (await client.query(`SELECT count(*)::int AS n FROM property_dependency WHERE dependent_property_id = $1`, [formulaProp])).rows[0].n
      if (left === 0) ok('★ 읽던 속성의 행이 사라지면 간선도 사라진다(cascade)')
      else fail(`읽던 속성을 지웠는데 간선 ${left}개가 남았다`)
    } catch (e) {
      fail(`cascade 확인 중 오류 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')

    console.log('\n[44] 수식 값의 캐시 (0062 / §3.5 derived_value · [보강] derived_value · 2j-2조각)')
    const row = randomUUID()
    await client.query(putBlock, [row, wsId, 'page', 'data_source', ds, 'r0', [root], dbBlock])
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [row, ds])
    const otherFormula = 'y'.repeat(21)
    await client.query(putProperty, [otherFormula, otherDs, '남의 수식', 'formula', 'b1', JSON.stringify({ expression: '1', result_type: 'number' })])
    const selectProp = 's'.repeat(21)
    await client.query(putProperty, [selectProp, ds, '단계', 'select', 'b2', '{}'])
    const putDerived = `INSERT INTO derived_value (page_id, property_id, value, num_value, stale) VALUES ($1, $2, '{"type":"number","value":1}'::jsonb, 1, false)`
    const staleOf = async () => (await client.query(`SELECT stale FROM derived_value WHERE page_id = $1 AND property_id = $2`, [row, formulaProp])).rows[0]?.stale
    const fresh = () => client.query(`UPDATE derived_value SET stale = false WHERE page_id = $1`, [row])
    await client.query('SAVEPOINT probe')
    try {
      await client.query(putDerived, [row, formulaProp])
      ok('그 행의 표의 수식 — 정상 경로가 통과한다')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await rejectBy('★ 수식이 아닌 속성의 캐시', 'tg_derived_value_formula_of_row', putDerived, [row, numberProp])
    await rejectBy('★ 다른 표의 수식의 캐시', 'tg_derived_value_formula_of_row', putDerived, [row, otherFormula])

    // 무효화 — 칸 · 속성 · 옵션이 바뀌면 낡는다 · 다른 표가 바뀌면 그대로
    await client.query(
      `INSERT INTO page_property_value (page_id, property_id, value, num_value, updated_at) VALUES ($1, $2, '{"type":"number","number":3}'::jsonb, 3, now())`,
      [row, numberProp],
    )
    if ((await staleOf()) === true) ok('★ 칸이 바뀌면 그 행의 수식 값이 낡는다')
    else fail('칸을 넣었는데 수식 값이 낡지 않았다')
    await fresh()
    await client.query(`UPDATE property SET config = $2::jsonb WHERE id = $1`, [formulaProp, JSON.stringify({ expression: '2', result_type: 'number' })])
    if ((await staleOf()) === true) ok('★ 속성의 설정이 바뀌면 그 표의 수식 값이 낡는다')
    else fail('수식의 식을 바꿨는데 수식 값이 낡지 않았다')
    await fresh()
    await client.query(`INSERT INTO select_option (id, property_id, name, color, order_idx) VALUES ($1, $2, '검토', 'default', 'a0')`, [randomUUID(), selectProp])
    if ((await staleOf()) === true) ok('★ 옵션이 생기면(이름이 바뀌면) 그 표의 수식 값이 낡는다')
    else fail('옵션을 넣었는데 수식 값이 낡지 않았다')
    await fresh()
    await client.query(`UPDATE property SET name = '이름만 바꿈' WHERE id = $1`, [numberProp])
    await client.query(`UPDATE property SET config = $2::jsonb WHERE id = $1`, [otherFormula, JSON.stringify({ expression: '3', result_type: 'number' })])
    if ((await staleOf()) === false) ok('이름만 바뀌거나 다른 표가 바뀌면 그대로다')
    else fail('이름만 바꿨거나 다른 표를 바꿨는데 이 표의 수식 값이 낡았다')
    await client.query('ROLLBACK TO SAVEPOINT probe')
  }
}
