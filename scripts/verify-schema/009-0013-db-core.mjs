import { randomUUID } from 'node:crypto'

/**
 * **없어야 하는 컬럼.** 정본의 부정 요구사항을 그대로 옮긴 것이다.
 *
 * "컬럼을 추가하지 않는다"는 규칙은 주석으로 두면 반드시 깨진다 — 편해 보이는
 * 순간이 오기 때문이다. 그 순간 순서나 삭제의 진실이 둘이 된다.
 */
const FORBIDDEN_COLUMNS = [
  // 불변식 R4: 행 순서는 block.order_key, 삭제는 block.lifecycle 이다.
  ['page', 'order_idx'], ['page', 'lifecycle'], ['page', 'deleted_at'],
  // [X-9] 잠금은 node_lock 하나로 통합됐다. 04 문서 DDL 에 남아 있던 컬럼이다.
  ['database', 'is_locked'],
  // 불변식 DS2: is_linked 는 파생값이다.
  ['data_source', 'is_linked'],
  // 불변식 V2: 고정은 열별 boolean 이 아니라 경계 포인터 하나다
  // (view.frozen_upto_property_id). boolean 이면 "3번째와 5번째만 고정" 같은
  // 표현 불가능한 상태를 만들 수 있다.
  ['view_property', 'frozen'],
  // F-03-17 은 `(property_type, operator) → sql_template` 을 권했지만 SQL 을 DB 에
  // 두지 않는다 — 같은 절이 "절대 문자열 연결로 SQL 을 만들지 말라"고도 경고한다.
  // SQL 조각은 filter.ts 의 화이트리스트 맵이고 일치는 filter.db.test.ts 가 본다.
  ['filter_operator', 'sql_template'],
  // [X-8] U-3 이 폐기했다. perm_scope_id 가 유일한 권한 축이다.
  ['search_document', 'principals'],
  // [X-7] ancestor_path uuid[] 단일 유지. block.path text 는 폐기됐다.
  ['block', 'path'],
  // 불변식 M5: "pin 되었다" = area='heading' 이다. 열로 두면 고정의 진실이 둘이 된다.
  ['layout_module', 'pinned'],
  // 불변식 PE2: 좌석은 workspace_seat_count 뷰가 유일한 원천이다. 구독에 좌석 수를 두면 진실이 둘이 된다.
  ['billing_subscription', 'seats'],
]

export default async function run({ client, ok, fail, mustReject, wsId }) {
  console.log('\n[9] DB 코어 (0013 / W8-a §3.5)')
  {
    // 3계층을 실제로 세워 본다. 정상 경로가 통과하지 않으면 아래 거부 검사가
    // 무의미하다 — "막혔다"가 "제약이 동작한다"가 아니라 "설정이 틀렸다"일 수 있다.
    const dbBlockId = randomUUID()
    const dsId = randomUUID()
    const rootId = randomUUID()

    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'd0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rootId, wsId],
    )
    // DB 컨테이너 블록. `type='database'` 는 블록 타입 레지스트리(애플리케이션)에
    // 아직 없지만, `block.type` 은 text 라 DB 는 받는다 — 레지스트리 추가는 에디터
    // 스키마에 영향이 있어 별도 변경이다.
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'd0', $4, $3, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlockId, wsId, rootId, [rootId]],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlockId])
    await client.query(
      `INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at)
       VALUES ($1, $2, '표', now(), now())`,
      [dsId, dbBlockId],
    )
    await client.query(
      `INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`,
      [dbBlockId, dsId],
    )
    ok('3계층 생성 — block(database) → database → data_source → 부착')
    // 데이터베이스 노드도 색인 행을 갖는다(0108 · 정본 §3.9 [보강] 데이터베이스 자신의 이름 색인 ①) — 트리거의 WHEN 이 넓어졌는가
    {
      const { rows } = await client.query(`SELECT type, page_id, perm_scope_id FROM search_document WHERE doc_id = $1`, [dbBlockId])
      if (rows.length === 1 && rows[0].type === 'database' && rows[0].page_id === dbBlockId && rows[0].perm_scope_id === rootId) {
        ok('데이터베이스 INSERT → 색인 행 1건 (0108 — 노드 단위 색인 · perm_scope_id 동기)')
      } else fail(`데이터베이스를 만들었는데 색인 행이 ${JSON.stringify(rows)} 다 — 트리거의 WHEN 이 데이터베이스를 받지 않는다`)
    }

    // ── 프로퍼티 ──
    const pid = (n) => `p${String(n).padStart(20, '0')}` // nanoid(21) 자리 흉내
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
       VALUES ($1, $2, '이름', 'title', 'a0', now(), now())`,
      [pid(1), dsId],
    )
    ok('title 프로퍼티 생성')

    // 불변식 P1: 살아있는 title 은 정확히 1개.
    await mustReject(
      'P1: data_source 당 살아있는 title 은 1개뿐',
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
       VALUES ($1, $2, '제목2', 'title', 'a1', now(), now())`,
      [pid(2), dsId],
    )
    // P1 의 나머지 절반 — title 은 soft delete 할 수 없다.
    await mustReject(
      'P1: title 프로퍼티는 soft delete 할 수 없다',
      `UPDATE property SET deleted_at = now() WHERE id = $1`,
      [pid(1)],
    )

    await mustReject(
      'C-4: property.id 는 21자여야 한다 (nanoid)',
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
       VALUES ('too-short', $1, '짧은id', 'rich_text', 'a2', now(), now())`,
      [dsId],
    )
    await mustReject(
      '모르는 writable 값',
      `INSERT INTO property (id, data_source_id, name, type, order_idx, writable, created_at, updated_at)
       VALUES ($1, $2, '쓰기', 'rich_text', 'a3', 'sometimes', now(), now())`,
      [pid(3), dsId],
    )

    // 이름 UNIQUE — 대소문자는 **구분한다** <V-7>.
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
       VALUES ($1, $2, '상태', 'select', 'a4', now(), now())`,
      [pid(4), dsId],
    )
    await mustReject(
      'V-7: 같은 이름의 살아있는 프로퍼티 두 개',
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
       VALUES ($1, $2, '상태', 'rich_text', 'a5', now(), now())`,
      [pid(5), dsId],
    )
    {
      // 대소문자가 다르면 **다른 이름**이다. select_option 과 반대 규칙이다.
      await client.query('SAVEPOINT casecheck')
      try {
        await client.query(
          `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
           VALUES ($1, $2, 'Status', 'rich_text', 'a6', now(), now())`,
          [pid(6), dsId],
        )
        ok('V-7: 대소문자가 다르면 다른 이름이다 (select_option 과 반대)')
        await client.query(`DELETE FROM property WHERE id = $1`, [pid(6)])
      } catch (e) {
        fail(`대소문자가 다른 이름이 막혔다: ${e.message}`)
      }
      await client.query('RELEASE SAVEPOINT casecheck')
    }

    // ★ [정정] 정본의 전체 UNIQUE 를 부분 인덱스로 좁힌 것이 실제로 동작하는가.
    //   이 검사가 없으면 "지운 이름을 다시 쓸 수 없다"는 버그가 조용히 남는다.
    {
      await client.query(`UPDATE property SET deleted_at = now() WHERE id = $1`, [pid(4)])
      await client.query('SAVEPOINT reuse')
      try {
        await client.query(
          `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
           VALUES ($1, $2, '상태', 'select', 'a7', now(), now())`,
          [pid(7), dsId],
        )
        ok('★ 지운 프로퍼티의 이름을 다시 쓸 수 있다 (정본 §3.5 [정정])')
      } catch (e) {
        fail(`지운 이름을 다시 쓸 수 없다 — 부분 UNIQUE 가 동작하지 않는다: ${e.message}`)
      }
      await client.query('RELEASE SAVEPOINT reuse')
    }

    // ── select 옵션: 이름은 대소문자 **무시** 유니크 ──
    await client.query(
      `INSERT INTO select_option (id, property_id, name, color, order_idx)
       VALUES ($1, $2, '진행중', 'blue', 'a0')`,
      [randomUUID(), pid(7)],
    )
    await mustReject(
      '옵션 이름은 대소문자 무시 유니크 (property.name 과 반대)',
      `INSERT INTO select_option (id, property_id, name, color, order_idx)
       VALUES ($1, $2, '진행중', 'red', 'a1')`,
      [randomUUID(), pid(7)],
    )
    await mustReject(
      '모르는 옵션 색 (19색 블록 컬러와 다른 10색 집합이다)',
      `INSERT INTO select_option (id, property_id, name, color, order_idx)
       VALUES ($1, $2, '보라', 'lavender', 'a2')`,
      [randomUUID(), pid(7)],
    )

    // ── ★ 불변식 R3 — 트리거가 실제로 거부하는가 ──
    //
    // CHECK 으로 쓸 수 없는 불변식(다른 표를 본다)이라 트리거로 승격했다.
    // 걸어만 두고 확인하지 않으면 걸지 않은 것과 같다.
    {
      const notDsChild = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, 'page', 'block', $3, 'd1', $4, $3, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [notDsChild, wsId, rootId, [rootId]],
      )
      await mustReject(
        '★ R3: parent_type 이 data_source 가 아닌 블록은 DB 행이 될 수 없다',
        `INSERT INTO page (id, data_source_id) VALUES ($1, $2)`,
        [notDsChild, dsId],
      )

      const paragraphInDs = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, 'paragraph', 'data_source', $3, 'd0', $4, $5, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [paragraphInDs, wsId, dsId, [rootId], dbBlockId],
      )
      await mustReject(
        '★ R3: type 이 page 가 아닌 블록은 DB 행이 될 수 없다',
        `INSERT INTO page (id, data_source_id) VALUES ($1, $2)`,
        [paragraphInDs, dsId],
      )
    }

    // ── 정상 행 ──
    const rowId = randomUUID()
    // ⚠ `order_key` 가 'd1' 인 이유: 위 R3 거부 검사가 같은 data_source 아래에
    //   'd0' 짜리 블록을 이미 만들어 뒀다. `UNIQUE (parent_id, order_key)` 가
    //   그것을 잡는다 — 처음에 'd0' 을 줬다가 여기서 걸렸다.
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'd1', $4, $5, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rowId, wsId, dsId, [rootId], dbBlockId],
    )
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowId, dsId])
    ok('★ R3: type=page AND parent_type=data_source 인 블록은 DB 행이 된다')

    // `data_source_id` 가 `block.parent_id` 의 파생 캐시라는 것도 트리거가 본다.
    {
      const otherDs = randomUUID()
      await client.query(
        `INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at)
         VALUES ($1, $2, '다른 표', now(), now())`,
        [otherDs, dbBlockId],
      )
      await client.query(
        `INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'b0')`,
        [dbBlockId, otherDs],
      )
      await mustReject(
        '★ R3: page.data_source_id 가 block.parent_id 와 어긋날 수 없다',
        `UPDATE page SET data_source_id = $2 WHERE id = $1`,
        [rowId, otherDs],
      )
    }

    // ── 셀 ──
    await client.query(
      `INSERT INTO page_property_value (page_id, property_id, value, text_value, updated_at)
       VALUES ($1, $2, '{"type":"title","title":[{"type":"text","text":{"content":"첫 행"}}]}'::jsonb, '첫 행', now())`,
      [rowId, pid(1)],
    )
    ok('셀 삽입 — value + 사이드카(text_value)')

    await mustReject(
      '같은 (행, 프로퍼티)에 셀 두 개 — 병합 단위가 이 쌍이다 [X-4]',
      // 봉투는 올바르게 — 0053(CV1)이 먼저 거부하면 이 검사가 PK 가 아니라 봉투 때문에 통과한다.
      `INSERT INTO page_property_value (page_id, property_id, value, updated_at)
       VALUES ($1, $2, '{"type":"title","title":[]}'::jsonb, now())`,
      [rowId, pid(1)],
    )
    await mustReject(
      '거꾸로 된 기간 — 기간 필터가 조용히 0건이 된다',
      `INSERT INTO page_property_value (page_id, property_id, value, date_start, date_end, updated_at)
       VALUES ($1, $2, '{"type":"select","select":null}'::jsonb, '2026-02-01', '2026-01-01', now())`,
      [rowId, pid(7)],
    )
    await mustReject(
      'date_end 만 있는 값',
      `INSERT INTO page_property_value (page_id, property_id, value, date_end, updated_at)
       VALUES ($1, $2, '{"type":"select","select":null}'::jsonb, '2026-01-01', now())`,
      [rowId, pid(7)],
    )
    await mustReject(
      '모르는 filled_by',
      `INSERT INTO page_property_value (page_id, property_id, value, filled_by, updated_at)
       VALUES ($1, $2, '{"type":"select","select":null}'::jsonb, 'telepathy', now())`,
      [rowId, pid(7)],
    )

    // ── relation_edge 는 자리만 예약했지만 제약은 동작해야 한다 ──
    await mustReject(
      '모르는 relation role',
      `INSERT INTO relation_edge (property_id, from_page_id, to_page_id, order_idx, role)
       VALUES ($1, $2, $2, 'a0', 'sibling')`,
      [pid(7), rowId],
    )
    await mustReject(
      '모르는 relation owner — sync 가 사용자 엣지를 지우지 못하게 하는 축이다 (E3)',
      `INSERT INTO relation_edge (property_id, from_page_id, to_page_id, order_idx, owner)
       VALUES ($1, $2, $2, 'a0', 'robot')`,
      [pid(7), rowId],
    )

    // ── order_idx 가 이진 순서인가 (0008 과 같은 함정) ──
    {
      // ⚠ `b` 로 시작하는 키를 쓴다. 위에서 만든 옵션이 이미 'a0' 을 점유하고
      //   있어서 `IN ('a0', …)` 가 그 행까지 끌어온다 — 처음에 그렇게 써서
      //   "정렬이 ICU 로 돈다"는 거짓 실패를 봤다. 정렬은 맞았고 단언이 틀렸다.
      for (const [i, k] of ['ba', 'bZ', 'b0'].entries()) {
        await client.query(
          `INSERT INTO select_option (id, property_id, name, color, order_idx)
           VALUES ($1, $2, $3, 'default', $4)`,
          [randomUUID(), pid(7), `옵션${i}`, k],
        )
      }
      const { rows } = await client.query(
        `SELECT order_idx FROM select_option WHERE property_id = $1 AND order_idx IN ('ba','bZ','b0')
          ORDER BY order_idx`,
        [pid(7)],
      )
      const got = rows.map((r) => r.order_idx).join(' ')
      // ICU + ko-KR 로 돌면 'bZ' 가 'ba' 보다 뒤에 온다(마이그레이션 0008 의 그 함정).
      if (got === 'b0 bZ ba') ok('order_idx 가 이진 순서로 비교된다 (b0 bZ ba)')
      else fail(`order_idx 정렬이 ICU 로 돌고 있다: ${got} (b0 bZ ba 여야 한다)`)
    }

    // ── ⑩ 파생 캐시 트리거 (0014 / 불변식 R2) ──
    //
    // "캐시는 트리거로만 갱신된다"는 규칙은 트리거가 실제로 도는지 확인해야
    // 성립한다. 특히 **CASCADE DELETE 도 트리거를 돈다**는 것을 본다 — 안 돌면
    // 프로퍼티를 물리 삭제했을 때 캐시에 유령 키가 남는다.
    {
      // rich_text 컬럼 하나를 더 만든다. 위의 pid(7) 은 **select** 라서 그 셀의
      // text_value 는 옵션 id 이고, 트리거가 타입으로 걸러야 한다 — 두 방향을
      // 모두 보려면 사람이 쓴 텍스트 컬럼이 따로 있어야 한다.
      //
      // ⚠ 처음에 select 셀에 텍스트를 넣고 rich_text 를 기대해서 거짓 실패를 봤다.
      //   트리거는 옳게 걸렀고 단언이 틀렸다.
      await client.query(
        `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
         VALUES ($1, $2, '메모', 'rich_text', 'c0', now(), now())`,
        [pid(8), dsId],
      )
      await client.query(
        `INSERT INTO page_property_value (page_id, property_id, value, text_value, updated_at)
         VALUES ($1, $2, '{"type":"rich_text","rich_text":[]}'::jsonb, '사람이쓴텍스트', now())`,
        [rowId, pid(8)],
      )
      // select 셀에는 옵션 id 모양의 값을 넣는다. 이것이 벡터에 들어가면 안 된다.
      await client.query(
        `INSERT INTO page_property_value (page_id, property_id, value, text_value, updated_at)
         VALUES ($1, $2, '{"type":"select","select":null}'::jsonb, '옵션아이디값', now())`,
        [rowId, pid(7)],
      )
      const read = async () => {
        const { rows } = await client.query(
          `SELECT properties_cache, cache_version, search_tsv::text AS tsv FROM page WHERE id = $1`,
          [rowId],
        )
        return rows[0]
      }

      const after = await read()
      // title(pid 1) · select(pid 7) · rich_text(pid 8) 세 셀이 전부 캐시에 있어야 한다.
      const keys = Object.keys(after.properties_cache)
      if (keys.length === 3) ok('셀을 쓰면 properties_cache 가 따라온다 (R2 · 3개 셀)')
      else fail(`properties_cache 에 ${keys.length}개가 있다: ${JSON.stringify(after.properties_cache)}`)

      if (Number(after.cache_version) > 0) ok(`cache_version 이 오른다 (${after.cache_version})`)
      else fail('cache_version 이 오르지 않았다')

      // ★ 문장마다 한 번(0210 · CE-1) — 한 문장이 한 행의 칸 셋을 고쳐도 캐시는 한 번만 다시 만들고, 셋의 새 값이 모두 있다.
      {
        await client.query(
          `UPDATE page_property_value SET value = value || '{"ce1":true}'::jsonb WHERE page_id = $1`,
          [rowId],
        )
        const once = await read()
        const steps = Number(once.cache_version) - Number(after.cache_version)
        const fresh = Object.values(once.properties_cache).filter((v) => v.ce1 === true).length
        if (steps === 1 && fresh === 3) ok('★ 한 문장이 고친 칸 셋 — 캐시는 한 번 다시 만들고 셋 다 새 값이다 (R2 · CE-1)')
        else fail(`한 문장에 캐시를 ${steps}번 다시 만들었다 · 새 값 ${fresh}/3`)
        await client.query(`UPDATE page_property_value SET value = value - 'ce1' WHERE page_id = $1`, [rowId])
      }

      // ★ 눌리지 않는 긴 글(한글 2,000자 · 6,000바이트)도 칸에 들어간다 — b-tree 는 앞 400글자만 담는다(0210)
      {
        let long = ''
        for (let i = 0, seed = 7; i < 2000; i++) {
          seed = (seed * 48271) % 2147483647
          long += String.fromCharCode(0xac00 + (seed % 11172))
        }
        await client.query('SAVEPOINT ce1_long')
        try {
          await client.query(`UPDATE page_property_value SET text_value = $3 WHERE page_id = $1 AND property_id = $2`, [rowId, pid(8), long])
          ok('★ 눌리지 않는 한글 2,000자 칸이 들어간다 (ix_ppv_text 는 앞 400글자)')
        } catch (error) {
          fail(`긴 글 칸이 거부됐다: ${error.message}`)
        }
        await client.query('ROLLBACK TO SAVEPOINT ce1_long')
      }

      // ★ 양방향으로 본다: 사람이 쓴 텍스트는 들어가고, select 의 옵션 id 는 안 들어간다.
      const tsv = after.tsv ?? ''
      if (/사람이쓴텍스트/.test(tsv)) ok('search_tsv 에 rich_text 가 들어간다')
      else fail(`search_tsv 에 rich_text 가 없다: ${tsv}`)

      if (!/옵션아이디값/.test(tsv)) {
        ok('★ search_tsv 에 select 의 text_value(옵션 id)가 들어가지 않는다')
      } else {
        fail(`옵션 id 가 검색 벡터에 색인됐다 — 사람이 찾을 수 없는 토큰이다: ${tsv}`)
      }

      // ★ 검색 색인의 속성 값(0207 · PS-1) — 트리거가 사람이 쓴 글만 모은다 · 옵션 id 는 안 넣는다 · 지운 속성은 뺀다
      {
        const propText = async () =>
          (await client.query(`SELECT prop_text FROM search_document WHERE doc_id = $1`, [rowId])).rows[0]?.prop_text ?? null
        const text = await propText()
        if (text === '사람이쓴텍스트') ok('★ search_document.prop_text 에 rich_text 셀이 들어간다(트리거 — 옵션 id · 제목은 안 들어간다)')
        else fail(`prop_text 가 기대와 다르다: ${JSON.stringify(text)}`)

        await client.query(`UPDATE property SET deleted_at = now() WHERE id = $1`, [pid(8)])
        if ((await propText()) === null) ok('★ 속성을 지우면(soft) prop_text 에서 빠진다')
        else fail('지운 속성의 값이 prop_text 에 남았다')
        await client.query(`UPDATE property SET deleted_at = NULL WHERE id = $1`, [pid(8)])
        if ((await propText()) === '사람이쓴텍스트') ok('속성을 되살리면 prop_text 가 돌아온다')
        else fail('되살린 속성의 값이 prop_text 에 안 돌아왔다')

        await client.query(`UPDATE page_property_value SET text_value = '고친텍스트' WHERE page_id = $1 AND property_id = $2`, [rowId, pid(8)])
        if ((await propText()) === '고친텍스트') ok('셀을 고치면 prop_text 가 따라온다')
        else fail('셀을 고쳤는데 prop_text 가 안 따라왔다')
        await client.query(`UPDATE page_property_value SET text_value = '사람이쓴텍스트' WHERE page_id = $1 AND property_id = $2`, [rowId, pid(8)])
      }

      // ★ CASCADE 로 셀이 사라져도 캐시가 따라오는가. "CASCADE 는 트리거를 안
      //   돈다"고 착각하기 쉬운 지점이다.
      await client.query(`DELETE FROM property WHERE id = $1`, [pid(8)])
      const purged = await read()
      if (!(pid(8) in purged.properties_cache) && !/사람이쓴텍스트/.test(purged.tsv ?? '')) {
        ok('★ 프로퍼티 물리 삭제 → CASCADE 가 트리거를 돌려 캐시·벡터에서 사라진다')
      } else {
        fail(`프로퍼티를 지웠는데 캐시에 유령이 남았다: ${JSON.stringify(purged.properties_cache)} / ${purged.tsv}`)
      }
    }

    // ── ⑪ 뷰 (0015 / W8-b §3.6) ──
    {
      const viewId = randomUUID()
      await client.query(
        `INSERT INTO view (id, database_id, data_source_id, type, order_idx, configuration,
                           created_at, updated_at)
         VALUES ($1, $2, $3, 'table', 'a0', '{}'::jsonb, now(), now())`,
        [viewId, dbBlockId, dsId],
      )
      ok('뷰 생성 (table)')

      await mustReject(
        '모르는 owner_kind',
        `INSERT INTO view (id, database_id, data_source_id, owner_kind, type, order_idx,
                           configuration, created_at, updated_at)
         VALUES ($1, $2, $3, 'sidebar', 'table', 'a1', '{}'::jsonb, now(), now())`,
        [randomUUID(), dbBlockId, dsId],
      )
      await mustReject(
        '모르는 open_pages_in',
        `INSERT INTO view (id, database_id, data_source_id, type, order_idx, open_pages_in,
                           configuration, created_at, updated_at)
         VALUES ($1, $2, $3, 'table', 'a2', 'new_window', '{}'::jsonb, now(), now())`,
        [randomUUID(), dbBlockId, dsId],
      )
      // ★ DB 뷰인데 data_source 가 없으면 어떤 행을 보여줄지 알 수 없다.
      await mustReject(
        'database_view 인데 data_source 가 없다',
        `INSERT INTO view (id, database_id, type, order_idx, configuration, created_at, updated_at)
         VALUES ($1, $2, 'table', 'a3', '{}'::jsonb, now(), now())`,
        [randomUUID(), dbBlockId],
      )
      await mustReject(
        'load_limit 범위 밖',
        `INSERT INTO view (id, database_id, data_source_id, type, order_idx, load_limit,
                           configuration, created_at, updated_at)
         VALUES ($1, $2, $3, 'table', 'a4', 0, '{}'::jsonb, now(), now())`,
        [randomUUID(), dbBlockId, dsId],
      )

      // ── view_property ──
      await client.query(
        `INSERT INTO view_property (view_id, property_id, visible, order_idx)
         VALUES ($1, $2, true, 'a0')`,
        [viewId, pid(1)],
      )
      ok('view_property 생성')
      await mustReject(
        '같은 (뷰, 프로퍼티)에 두 행 — 순서 변경은 단일 행 UPDATE 다 (V1)',
        `INSERT INTO view_property (view_id, property_id, order_idx) VALUES ($1, $2, 'a1')`,
        [viewId, pid(1)],
      )
      await mustReject(
        '폭이 0 이하',
        `INSERT INTO view_property (view_id, property_id, order_idx, width)
         VALUES ($1, $2, 'a5', 0)`,
        [viewId, pid(4)],
      )

      // ★ 불변식 V2 의 경계 포인터가 실제로 프로퍼티를 가리킨다.
      await client.query(`UPDATE view SET frozen_upto_property_id = $2 WHERE id = $1`, [
        viewId,
        pid(1),
      ])
      ok('frozen 은 경계 포인터 하나다 (V2 — 열별 boolean 이 아니다)')

      // DF-1(0212) — 날짜 · 시간 형식은 아는 이름이거나 NULL 이다. 제약 이름까지 본다(다른 까닭의 거부를 통과로 읽지 않게)
      const setLook = (column) => `UPDATE view_property SET ${column} = $3 WHERE view_id = $1 AND property_id = $2`
      await client.query('SAVEPOINT probe')
      try {
        await client.query(setLook('date_format'), [viewId, pid(1), 'relative'])
        await client.query(setLook('time_format'), [viewId, pid(1), '12_hour'])
        ok('DF-1 아는 날짜 · 시간 형식이 들어간다')
      } catch (e) {
        fail(`DF-1 정상 형식이 거부됐다 (${e.constraint ?? e.code})`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
      for (const [column, value, constraint] of [
        ['date_format', 'iso', 'ck_view_property_date_format'],
        ['time_format', '24h', 'ck_view_property_time_format'],
      ]) {
        await client.query('SAVEPOINT probe')
        try {
          await client.query(setLook(column), [viewId, pid(1), value])
          fail(`★ DF-1 모르는 ${column} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          if (e.constraint === constraint) ok(`★ DF-1 모르는 ${column} — 거부됨 (${constraint})`)
          else fail(`★ DF-1 모르는 ${column} — 다른 까닭으로 떨어졌다 (${e.constraint ?? e.code})`)
        }
        await client.query('ROLLBACK TO SAVEPOINT probe')
      }

      // 뷰가 사라지면 view_property 도 사라진다 — 유령 설정이 남지 않는다.
      await client.query(`DELETE FROM view WHERE id = $1`, [viewId])
      {
        const { rows } = await client.query(
          `SELECT 1 FROM view_property WHERE view_id = $1`,
          [viewId],
        )
        if (rows.length === 0) ok('뷰 삭제 → view_property CASCADE 삭제')
        else fail('뷰를 지웠는데 view_property 가 남았다')
      }
    }

    // ── ⑫ 연산자 카탈로그 (0015 / F-03-17) ──
    {
      const { rows } = await client.query(
        `SELECT property_type::text AS t, count(*)::int AS n
           FROM filter_operator GROUP BY property_type ORDER BY property_type`,
      )
      const byType = new Map(rows.map((r) => [r.t, r.n]))
      // MVP 6종 + relation(0113 · 0114 — 비어 있음 · 비어 있지 않음 · 포함 · 포함하지 않음)이 시딩됐는가. 날짜는 비교 7 + 상대 날짜 7(0116 · R-1).
      // TS 맵과의 일치는 filter.db.test.ts 가 본다.
      const expected = { title: 8, rich_text: 8, number: 8, select: 4, checkbox: 2, date: 14, relation: 4 }
      const wrong = Object.entries(expected).filter(([t, n]) => byType.get(t) !== n)
      if (wrong.length === 0) ok(`연산자 카탈로그 7종 시딩 (${rows.reduce((a, r) => a + r.n, 0)}행)`)
      else fail(`카탈로그 개수가 다르다: ${wrong.map(([t, n]) => `${t} ${byType.get(t)}≠${n}`).join(', ')}`)

      await mustReject(
        'arity 는 0 또는 1 뿐이다',
        `INSERT INTO filter_operator (property_type, operator, arity, label_ko, order_idx)
         VALUES ('number', 'between', 2, '사이', 9)`,
      )
      await mustReject(
        '같은 (타입, 연산자)를 두 번',
        `INSERT INTO filter_operator (property_type, operator, arity, label_ko, order_idx)
         VALUES ('number', 'equals', 1, '중복', 9)`,
      )
    }

    // ── ⑬ row_position · view.type (0022 / §3.6 · 보드 4a조각) ──
    {
      const viewId = randomUUID()
      const boardRow = randomUUID()
      await client.query(
        `INSERT INTO view (id, database_id, data_source_id, type, order_idx, group_by, configuration,
                           created_at, updated_at)
         VALUES ($1, $2, $3, 'board', 'b0', '{"property_id": "p1"}'::jsonb, '{}'::jsonb, now(), now())`,
        [viewId, dbBlockId, dsId],
      )
      ok('뷰 생성 (board · group_by jsonb)')
      await mustReject(
        '정본에 없는 뷰 타입 (ck_view_type — 0022 가 승격)',
        `INSERT INTO view (id, database_id, data_source_id, type, order_idx, configuration, created_at, updated_at)
         VALUES ($1, $2, $3, 'kanban', 'b1', '{}'::jsonb, now(), now())`,
        [randomUUID(), dbBlockId, dsId],
      )

      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, 'page', 'data_source', $3, 'z0', $4, $5, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [boardRow, wsId, dsId, [rootId, dbBlockId], dbBlockId],
      )
      await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [boardRow, dsId])

      // 빈 값 그룹은 '' 다 — DEFAULT 가 그 자리를 준다.
      await client.query(`INSERT INTO row_position (view_id, row_id, order_idx) VALUES ($1, $2, 'a0')`, [viewId, boardRow])
      await client.query(
        `INSERT INTO row_position (view_id, group_key, row_id, order_idx) VALUES ($1, $2, $3, 'a0')`,
        [viewId, randomUUID(), boardRow],
      )
      {
        const { rows } = await client.query(`SELECT group_key FROM row_position WHERE view_id = $1 ORDER BY group_key`, [viewId])
        if (rows.length === 2 && rows[0].group_key === '') ok("row_position 생성 — group_key 기본값 '' · 같은 행이 다른 그룹에 자리를 가질 수 있다(PK 가 그룹을 포함)")
        else fail(`row_position 이 예상과 다르다: ${JSON.stringify(rows)}`)
      }
      await mustReject(
        '같은 (뷰, 그룹, 행)에 두 자리',
        `INSERT INTO row_position (view_id, group_key, row_id, order_idx) VALUES ($1, '', $2, 'a1')`,
        [viewId, boardRow],
      )
      await mustReject(
        '빈 order_idx',
        `INSERT INTO row_position (view_id, group_key, row_id, order_idx) VALUES ($1, 'g', $2, '')`,
        [viewId, boardRow],
      )
      await mustReject(
        '없는 뷰 (FK)',
        `INSERT INTO row_position (view_id, group_key, row_id, order_idx) VALUES ($1, '', $2, 'a0')`,
        [randomUUID(), boardRow],
      )
      await mustReject(
        '행이 아닌 것 (FK → page — 일반 페이지 · 아무 uuid 는 자리를 가질 수 없다)',
        `INSERT INTO row_position (view_id, group_key, row_id, order_idx) VALUES ($1, '', $2, 'a0')`,
        [viewId, randomUUID()],
      )
      {
        const { rows } = await client.query(
          `SELECT collation_name FROM information_schema.columns
            WHERE table_name = 'row_position' AND column_name = 'order_idx'`,
        )
        if (rows[0]?.collation_name === 'C') ok('row_position.order_idx 는 COLLATE "C" (fractional index 는 이진 순서)')
        else fail(`row_position.order_idx collation: ${rows[0]?.collation_name}`)
      }

      // 뷰가 사라지면 자리도 사라진다 · 행이 사라져도 사라진다.
      await client.query(`DELETE FROM view WHERE id = $1`, [viewId])
      {
        const { rows } = await client.query(`SELECT 1 FROM row_position WHERE view_id = $1`, [viewId])
        if (rows.length === 0) ok('뷰 삭제 → row_position CASCADE 삭제')
        else fail('뷰를 지웠는데 row_position 이 남았다')
      }
    }

    // ── ⑭ status_group (0023 / §3.5 [보강] · 보드 4c-1조각) ──
    // 불변식 SG1~SG4. status 는 "그룹이 강제되는 select" 다 — 그 강제를 DB 가 실제로 하는지 본다.
    {
      const statusProp = pid(91)
      const otherStatus = pid(92)
      const selectProp = pid(93)
      for (const [id, name, type, key] of [
        [statusProp, '진행 상태', 'status', 'm1'],
        [otherStatus, '검수 상태', 'status', 'm2'],
        [selectProp, '분류', 'select', 'm3'],
      ]) {
        await client.query(
          `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
           VALUES ($1, $2, $3, $4::property_type, $5, now(), now())`,
          [id, dsId, name, type, key],
        )
      }
      const todo = randomUUID()
      const otherTodo = randomUUID()
      await client.query(`INSERT INTO status_group (id, property_id, kind) VALUES ($1, $2, 'todo')`, [todo, statusProp])
      await client.query(`INSERT INTO status_group (id, property_id, kind) VALUES ($1, $2, 'complete')`, [randomUUID(), statusProp])
      await client.query(`INSERT INTO status_group (id, property_id, kind) VALUES ($1, $2, 'todo')`, [otherTodo, otherStatus])
      ok('status_group 생성 (프로퍼티마다 kind 별로)')

      await mustReject(
        'SG1: 같은 (프로퍼티, kind) 의 그룹 두 개',
        `INSERT INTO status_group (id, property_id, kind) VALUES ($1, $2, 'todo')`,
        [randomUUID(), statusProp],
      )
      await mustReject(
        '모르는 kind (세 범주는 고정이다 — ENUM)',
        `INSERT INTO status_group (id, property_id, kind) VALUES ($1, $2, 'blocked')`,
        [randomUUID(), statusProp],
      )
      await mustReject(
        'SG4: status 가 아닌 프로퍼티에 그룹',
        `INSERT INTO status_group (id, property_id, kind) VALUES ($1, $2, 'todo')`,
        [randomUUID(), selectProp],
      )

      await client.query(
        `INSERT INTO select_option (id, property_id, name, color, group_id, order_idx)
         VALUES ($1, $2, '시작 전', 'gray', $3, 'a0')`,
        [randomUUID(), statusProp, todo],
      )
      ok('status 옵션 생성 (그룹과 함께)')
      await mustReject(
        'SG3: 그룹 없는 status 옵션',
        `INSERT INTO select_option (id, property_id, name, color, order_idx) VALUES ($1, $2, '그룹 없음', 'gray', 'a1')`,
        [randomUUID(), statusProp],
      )
      await mustReject(
        'SG3: 그룹을 가진 select 옵션',
        `INSERT INTO select_option (id, property_id, name, color, group_id, order_idx)
         VALUES ($1, $2, '그룹 있음', 'gray', $3, 'a0')`,
        [randomUUID(), selectProp, todo],
      )
      await mustReject(
        'SG2: **남의 프로퍼티의** 그룹을 가리키는 옵션 (복합 FK — 단일 FK 로는 못 막는다)',
        `INSERT INTO select_option (id, property_id, name, color, group_id, order_idx)
         VALUES ($1, $2, '남의 그룹', 'gray', $3, 'a2')`,
        [randomUUID(), statusProp, otherTodo],
      )
      await mustReject(
        'SG2: 없는 그룹',
        `INSERT INTO select_option (id, property_id, name, color, group_id, order_idx)
         VALUES ($1, $2, '없는 그룹', 'gray', $3, 'a3')`,
        [randomUUID(), statusProp, randomUUID()],
      )
      await mustReject(
        'SG3: 있던 status 옵션의 그룹을 NULL 로',
        `UPDATE select_option SET group_id = NULL WHERE property_id = $1`,
        [statusProp],
      )

      // 타입 바꾸기의 SG3 · SG4 (0111 · 10n-25) — 지연 제약이라 `SET CONSTRAINTS … IMMEDIATE` 로 그 자리에서 돌려 본다
      {
        const mustRejectShape = async (label, statements) => {
          await client.query('SAVEPOINT probe')
          try {
            for (const [sql, params] of statements) await client.query(sql, params)
            await client.query('SET CONSTRAINTS tg_property_status_shape IMMEDIATE')
            await client.query('ROLLBACK TO SAVEPOINT probe')
            fail(`${label} — 거부되어야 하는데 통과했다`)
          } catch (e) {
            await client.query('ROLLBACK TO SAVEPOINT probe')
            // 그 제약 이름으로 떨어져야 거부다 — 트리거가 없으면 `SET CONSTRAINTS` 가 42704 로 떨어져 "거부됨" 으로 보였다(스키마 반사실이 잡았다)
            if (e.constraint === 'tg_property_status_shape') ok(`${label} — 거부됨 (${e.code})`)
            else fail(`${label} — 다른 까닭으로 떨어졌다 (${e.code} ${String(e.message).split('\n')[0]})`)
          }
        }
        await client.query(
          `INSERT INTO select_option (id, property_id, name, color, order_idx) VALUES ($1, $2, '고를 것', 'gray', 'a0')`,
          [randomUUID(), selectProp],
        )
        await mustRejectShape('SG3: 타입을 status 로 바꾸고 옵션을 그룹에 넣지 않았다', [
          [`UPDATE property SET type = 'status' WHERE id = $1`, [selectProp]],
        ])
        await mustRejectShape('SG3: status 를 select 로 바꾸고 옵션의 그룹을 남겼다', [
          [`UPDATE property SET type = 'select' WHERE id = $1`, [statusProp]],
        ])
        await mustRejectShape('SG4: status 를 select 로 바꾸고 옵션의 그룹만 비웠다(그룹 행이 남았다)', [
          [`UPDATE property SET type = 'select' WHERE id = $1`, [statusProp]],
          [`UPDATE select_option SET group_id = NULL WHERE property_id = $1`, [statusProp]],
        ])
        await client.query('SAVEPOINT shape')
        try {
          await client.query(`UPDATE property SET type = 'select' WHERE id = $1`, [statusProp])
          await client.query(`UPDATE select_option SET group_id = NULL WHERE property_id = $1`, [statusProp])
          await client.query(`DELETE FROM status_group WHERE property_id = $1`, [statusProp])
          await client.query('SET CONSTRAINTS tg_property_status_shape IMMEDIATE')
          await client.query('SET CONSTRAINTS tg_property_status_shape DEFERRED')
          ok('SG3 · SG4: 타입을 바꾸고 그룹을 비우고 지우면 통과한다(변환 명령의 순서)')
        } catch (e) {
          fail(`SG3 · SG4: 바르게 정리한 타입 바꾸기가 거부됐다 (${e.code})`)
        }
        // 뒤의 CASCADE 검사가 status 프로퍼티를 쓴다 — 되돌린다(위에서 떨어졌어도 이 저장점으로 트랜잭션이 산다)
        await client.query('ROLLBACK TO SAVEPOINT shape')
        await client.query('RELEASE SAVEPOINT shape')
      }

      {
        const { rows } = await client.query(
          `SELECT operator FROM filter_operator WHERE property_type = 'status' ORDER BY order_idx`,
        )
        const got = rows.map((r) => r.operator).join(',')
        // select 와 같은 넷(0023) + 그룹 단위 둘(0110 · 10n-23)
        if (got === 'equals,does_not_equal,is_empty,is_not_empty,group_is,group_is_not') ok('status 의 필터 연산자 — select 와 같은 넷 + 그룹 단위 둘')
        else fail(`status 연산자: ${got}`)
      }

      // 프로퍼티가 사라지면 그룹 · 옵션이 함께 사라진다(둘 다 property 를 CASCADE 로 가리킨다 · 복합 FK 가 막지 않는다).
      await client.query(`DELETE FROM property WHERE id = $1`, [statusProp])
      {
        const { rows } = await client.query(
          `SELECT (SELECT count(*) FROM status_group WHERE property_id = $1)::int AS groups,
                  (SELECT count(*) FROM select_option WHERE property_id = $1)::int AS options`,
          [statusProp],
        )
        if (rows[0].groups === 0 && rows[0].options === 0) ok('프로퍼티 삭제 → status_group · select_option CASCADE 삭제')
        else fail(`프로퍼티를 지웠는데 남았다: ${JSON.stringify(rows[0])}`)
      }
    }

    // ── ⑮ relation_edge 의 규칙 (0024 / §3.5 C2 · E1 · [보강] RE1 · relation 5a조각) ──
    // 캐시 투영 · 끝점 검사 · 양방향 대칭. E1 의 트리거는 **지연**(커밋 시점)이라 `SET CONSTRAINTS … IMMEDIATE` 로
    // 그 자리에서 검사를 돌려 본다 — 안 그러면 이 트랜잭션이 끝날 때에야 터진다.
    {
      const otherDb = randomUUID()
      const otherDs = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, 'database', 'block', $3, 'zz', $4, $3, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [otherDb, wsId, rootId, [rootId]],
      )
      await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [otherDb])
      await client.query(
        `INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '대상', now(), now())`,
        [otherDs, otherDb],
      )
      await client.query(
        `INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`,
        [otherDb, otherDs],
      )
      const rowIn = async (ds, container, key) => {
        const id = randomUUID()
        await client.query(
          `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                              ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
           VALUES ($1, $2, 'page', 'data_source', $3, $4, $5, $6, '{}'::jsonb, '{}'::jsonb, now(), now())`,
          [id, wsId, ds, key, [rootId, container], container],
        )
        await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [id, ds])
        return id
      }
      const from = await rowIn(dsId, dbBlockId, 'r1')
      const to = await rowIn(otherDs, otherDb, 'r1')
      const to2 = await rowIn(otherDs, otherDb, 'r2')

      const oneWay = pid(94)
      const pairA = pid(95)
      const pairB = pid(96)
      const property = (id, ds, name, key, config) =>
        client.query(
          `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
           VALUES ($1, $2, $3, 'relation', $4::jsonb, $5, now(), now())`,
          [id, ds, name, JSON.stringify(config), key],
        )
      await property(oneWay, dsId, '단방향', 'n1', { target_data_source_id: otherDs })
      await property(pairA, dsId, '양방향 A', 'n2', { target_data_source_id: otherDs, synced_property_id: pairB })
      await property(pairB, otherDs, '양방향 B', 'n1', { target_data_source_id: dsId, synced_property_id: pairA })

      const edge = `INSERT INTO relation_edge (property_id, from_page_id, to_page_id, order_idx) VALUES ($1, $2, $3, $4)`
      await client.query(edge, [oneWay, from, to2, 'a1'])
      await client.query(edge, [oneWay, from, to, 'a0'])
      {
        const { rows } = await client.query(`SELECT properties_cache -> $2 AS v FROM page WHERE id = $1`, [from, oneWay])
        const v = rows[0]?.v
        if (v?.type === 'relation' && v.count === 2 && v.relation?.map((r) => r.id).join() === [to, to2].join()) {
          ok('C2: 엣지가 properties_cache 에 렌더용 배열로 투영된다 — order_idx 순 · count')
        } else fail(`relation 캐시가 예상과 다르다: ${JSON.stringify(v)}`)
      }
      await client.query(`DELETE FROM relation_edge WHERE property_id = $1 AND to_page_id = $2`, [oneWay, to])
      {
        const { rows } = await client.query(`SELECT (properties_cache -> $2 ->> 'count')::int AS n FROM page WHERE id = $1`, [from, oneWay])
        if (rows[0]?.n === 1) ok('엣지를 지우면 캐시가 따라간다 (DELETE 트리거)')
        else fail(`엣지를 지웠는데 캐시의 count 가 ${rows[0]?.n} 이다`)
      }

      await mustReject('RE1: relation 이 아닌 프로퍼티의 엣지', edge, [pid(1), from, to, 'a0'])
      await mustReject('RE1: 시작이 그 프로퍼티의 data_source 의 행이 아니다', edge, [oneWay, to, to2, 'a0'])
      await mustReject('RE1: 끝이 대상 data_source 의 행이 아니다', edge, [oneWay, from, from, 'a0'])

      // E1 — 지연 제약. 그 자리에서 돌려 본다.
      const mustRejectDeferred = async (label, statements) => {
        await client.query('SAVEPOINT probe')
        try {
          for (const [sql, params] of statements) await client.query(sql, params)
          await client.query('SET CONSTRAINTS tg_relation_edge_mirror IMMEDIATE')
          await client.query('ROLLBACK TO SAVEPOINT probe')
          fail(`${label} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT probe')
          // 그 제약 이름으로 떨어져야 거부다 — 트리거가 없으면 `SET CONSTRAINTS` 의 42704 도 "거부됨" 으로 보인다(10n-25)
          if (e.constraint === 'tg_relation_edge_mirror') ok(`${label} — 거부됨 (${e.code})`)
          else fail(`${label} — 다른 까닭으로 떨어졌다 (${e.code} ${String(e.message).split('\n')[0]})`)
        }
      }
      await mustRejectDeferred('E1: 짝이 있는 프로퍼티의 엣지에 거울상이 없다', [[edge, [pairA, from, to, 'a0']]])

      await client.query('SAVEPOINT pair')
      await client.query(edge, [pairA, from, to, 'a0'])
      await client.query(edge, [pairB, to, from, 'a0'])
      try {
        await client.query('SET CONSTRAINTS tg_relation_edge_mirror IMMEDIATE')
        ok('E1: 엣지와 거울상을 함께 넣으면 통과한다')
      } catch (e) {
        fail(`E1: 대칭 엣지가 거부됐다 (${e.code})`)
      }
      await client.query('SET CONSTRAINTS tg_relation_edge_mirror DEFERRED')
      await mustRejectDeferred('E1: 한쪽만 지우면 거울상이 남는다', [
        [`DELETE FROM relation_edge WHERE property_id = $1 AND from_page_id = $2`, [pairA, from]],
      ])
      // 페이지가 사라지면 양쪽 엣지가 함께 CASCADE 된다 — 검사에 걸리지 않는다.
      await client.query(`DELETE FROM block WHERE id = $1`, [to])
      try {
        await client.query('SET CONSTRAINTS tg_relation_edge_mirror IMMEDIATE')
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM relation_edge WHERE property_id IN ($1, $2)`, [pairA, pairB])
        if (rows[0].n === 0) ok('페이지 영구 삭제 → 양쪽 엣지 CASCADE (E1 검사에 걸리지 않는다)')
        else fail(`페이지를 지웠는데 엣지가 ${rows[0].n}개 남았다`)
      } catch (e) {
        fail(`페이지 영구 삭제가 E1 에 걸렸다 (${e.code})`)
      }
      await client.query('SET CONSTRAINTS tg_relation_edge_mirror DEFERRED')
      await client.query('RELEASE SAVEPOINT pair')

      // ── ⑯ 셀을 갖지 않는 타입 (0025 / §3.5 C1 · C2 · [보강] rollup v1 · rollup 5c-1조각) ──
      // relation 의 정본은 엣지이고 rollup 은 읽을 때 계산한다 — 그 프로퍼티들에 셀 행이 생기면 캐시에 걸러지지 않은
      // 값이 실린다. `from` 은 위에서 만든 이 표의 행, `oneWay` 는 이 표의 relation 프로퍼티다.
      const cell = `INSERT INTO page_property_value (page_id, property_id, value, updated_at) VALUES ($1, $2, $3::jsonb, now())`
      // 수식은 설정(식 · 결과 타입)이 있어야 수식이다(0060 ck_property_formula_config) — 그 밖의 타입은 빈 설정
      const typed = async (n, type, key, config = {}) => {
        await client.query(
          `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
           VALUES ($1, $2, $3, $4::property_type, $6::jsonb, $5, now(), now())`,
          [pid(n), dsId, `셀 없는 ${type}`, type, key, JSON.stringify(config)],
        )
        return pid(n)
      }
      await mustReject('C2: relation 프로퍼티에 셀 행', cell, [from, oneWay, '{"type":"relation","relation":[]}'])
      await mustReject('C1: rollup 프로퍼티에 셀 행', cell, [from, await typed(97, 'rollup', 'q1'), '{"type":"number","number":1}'])
      await mustReject('C1: formula 프로퍼티에 셀 행', cell, [from, await typed(98, 'formula', 'q2', { expression: '1', result_type: 'number' }), '{"type":"number","number":1}'])
      await mustReject('C1: 자동 메타(created_time) 프로퍼티에 셀 행', cell, [from, await typed(99, 'created_time', 'q3'), '{"type":"date","date":null}'])
      {
        await client.query('SAVEPOINT plain')
        try {
          await client.query(cell, [from, await typed(100, 'number', 'q4'), '{"type":"number","number":1}'])
          ok('셀 타입(number) 프로퍼티의 셀 행은 통과한다 — 막는 것은 셀 없는 타입뿐이다')
        } catch (e) {
          fail(`셀 타입의 셀 행이 거부됐다 (${e.code} ${e.message})`)
        }
        await client.query('ROLLBACK TO SAVEPOINT plain')
      }

      // ── ⑰ 뷰의 기본 템플릿 (0026 / §3.6 · F-08-03 · 템플릿 6c-1조각) ──
      // `view.default_template_page_id` 는 0015 부터 아무것도 검사하지 않는 컬럼이었다. 일반 행을 가리키면
      // 뷰 질의에는 보이는 행이 `New` 의 원본이 되고(R1 의 반대쪽이 무너진다), 다른 표의 템플릿을 가리키면
      // 셀 복사가 프로퍼티를 하나도 못 맞춰 조용히 빈 행을 만든다.
      {
        const templateIn = async (ds, container, key) => {
          const id = await rowIn(ds, container, key)
          await client.query(`UPDATE page SET is_template = true WHERE id = $1`, [id])
          return id
        }
        const mine = await templateIn(dsId, dbBlockId, 't1')
        const theirs = await templateIn(otherDs, otherDb, 't1')
        const viewId = randomUUID()
        const insertView = `INSERT INTO view (id, database_id, data_source_id, name, type, order_idx, configuration,
                                              default_template_page_id, created_at, updated_at)
                            VALUES ($1, $2, $3, '표', 'table', 'a0', '{}'::jsonb, $4, now(), now())`

        await client.query('SAVEPOINT tmpl')
        try {
          await client.query(insertView, [viewId, dbBlockId, dsId, mine])
          ok('이 표의 템플릿을 기본으로 지정하면 통과한다')
        } catch (e) {
          fail(`이 표의 템플릿이 거부됐다 (${e.code} ${e.message})`)
        }

        // FK — 템플릿을 영구 삭제하면 지정이 풀린다. 휴지통(lifecycle)은 행이 남으므로 여기 걸리지 않는다.
        await client.query(`DELETE FROM block WHERE id = $1`, [mine])
        {
          const { rows } = await client.query(`SELECT default_template_page_id AS id FROM view WHERE id = $1`, [viewId])
          if (rows[0].id === null) ok('템플릿을 영구 삭제하면 기본 지정이 NULL 이 된다 (ON DELETE SET NULL)')
          else fail('템플릿을 지웠는데 기본 지정이 남았다')
        }
        await client.query('ROLLBACK TO SAVEPOINT tmpl')

        await mustReject('F-08-03: 일반 행을 기본 템플릿으로', insertView, [viewId, dbBlockId, dsId, from])
        await mustReject('F-08-03: 다른 표의 템플릿을 기본 템플릿으로', insertView, [viewId, dbBlockId, dsId, theirs])
        // FK 보다 트리거가 먼저 잡는다(23514) — `EXISTS` 가 실패하기 때문이다. FK 가 혼자 일하는 자리는
        // 위의 `ON DELETE SET NULL` 하나다.
        await mustReject('F-08-03: 없는 페이지를 기본 템플릿으로', insertView, [
          viewId,
          dbBlockId,
          dsId,
          randomUUID(),
        ])
        // UPDATE 쪽도 같은 트리거를 탄다 — INSERT 만 막으면 만든 뒤에 바꿔 끼울 수 있다.
        await client.query(insertView, [viewId, dbBlockId, dsId, null])
        await mustReject(
          'F-08-03: 만든 뒤 UPDATE 로 일반 행을 끼울 수 없다',
          `UPDATE view SET default_template_page_id = $2 WHERE id = $1`,
          [viewId, from],
        )
      }
    }

    // ── 부정 요구사항 — 없어야 하는 컬럼 ──
    {
      const { rows } = await client.query(
        `SELECT table_name, column_name FROM information_schema.columns
          WHERE table_schema = 'public'
            AND (table_name, column_name) IN (${FORBIDDEN_COLUMNS.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(', ')})`,
        FORBIDDEN_COLUMNS.flat(),
      )
      if (rows.length === 0) {
        ok(`부정 요구사항 ${FORBIDDEN_COLUMNS.length}건 — 폐기된 컬럼이 되살아나지 않았다`)
      } else {
        fail(`폐기된 컬럼이 존재한다: ${rows.map((r) => `${r.table_name}.${r.column_name}`).join(', ')}`)
      }
    }
  }
}
