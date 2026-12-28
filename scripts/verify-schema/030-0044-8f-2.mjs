import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, wsId }) {
  console.log('\n[30] 행의 레이아웃 (0044 / §3.6 T1 · M1 · M2 · [보강] 행의 레이아웃 · 8f-2조각)')
  {
    // 데이터베이스 하나 · 소스 둘(A · B) · 소스마다 속성 하나 · 소스마다 레이아웃 한 벌(머리 · content 탭 · heading · 그룹).
    const root = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 's0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [root, wsId],
    )
    const dbId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 's1', $4, $3, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, root, [root]],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    const source = async (key) => {
      const id = randomUUID()
      await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '소스', now(), now())`, [id, dbId])
      await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, $3)`, [dbId, id, key])
      return id
    }
    const property = async (ds) => {
      const id = randomUUID().replaceAll('-', '').slice(0, 21)
      await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx) VALUES ($1, $2, '수량', 'number', 'a0')`, [id, ds])
      return id
    }
    const layout = async (ds) => {
      const ids = { tab: randomUUID(), heading: randomUUID(), group: randomUUID() }
      await client.query(`INSERT INTO page_layout (data_source_id) VALUES ($1)`, [ds])
      await client.query(`INSERT INTO layout_tab (id, data_source_id, kind, order_idx) VALUES ($1, $2, 'content', 'a0')`, [ids.tab, ds])
      await client.query(`INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, order_idx) VALUES ($1, $2, $3, 'heading', 'heading', 'a0')`, [ids.heading, ds, ids.tab])
      await client.query(`INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, order_idx) VALUES ($1, $2, $3, 'property_group', 'main', 'a0')`, [ids.group, ds, ids.tab])
      return ids
    }
    const a = await source('a0')
    const b = await source('a1')
    const pa = await property(a)
    const pb = await property(b)
    const la = await layout(a)
    const lb = await layout(b)
    const mod = `INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, parent_module_id, property_id, visible, order_idx)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`
    // 숨김 — 그룹을 부모로 진 property 행 · 보이지 않음 · 자기 순서 없음(스키마 순서를 따른다)
    await client.query(mod, [randomUUID(), a, la.tab, 'property', 'main', la.group, pa, false, null])
    ok('레이아웃 한 벌과 숨긴 속성 행(순서 없음) — 정상 경로가 통과한다')

    // 겨냥한 제약이 막았는지 이름으로 본다 — 다른 제약이 먼저 걸리면 그 제약을 뺀 반사실이 살아남는다(§3.3-261 ①).
    const mustRejectBy = async (label, constraint, sql, params) => {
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
    await mustRejectBy('★ T1: 소스의 둘째 content 탭', 'layout_tab_one_content',
      `INSERT INTO layout_tab (id, data_source_id, kind, order_idx) VALUES ($1, $2, 'content', 'a1')`, [randomUUID(), a])
    await mustRejectBy('linked_view 탭인데 뷰가 없다', 'ck_layout_tab_view',
      `INSERT INTO layout_tab (id, data_source_id, kind, order_idx) VALUES ($1, $2, 'linked_view', 'a1')`, [randomUUID(), a])
    await mustRejectBy('★ M1: 탭의 둘째 heading', 'layout_module_one_heading', mod, [randomUUID(), a, la.tab, 'heading', 'heading', null, null, true, 'a1'])
    await mustRejectBy('★ M1: heading 을 heading 영역 밖으로', 'ck_layout_module_heading_area',
      `UPDATE layout_module SET area = 'main' WHERE id = $1`, [la.heading])
    await mustRejectBy('★ M2: 탭의 둘째 property_group', 'layout_module_one_group', mod, [randomUUID(), a, la.tab, 'property_group', 'main', null, null, true, 'a1'])
    // 숨김 행의 모양(그룹 아래 · 보이지 않음 · 순서 없음)으로 넣는다 — 그래야 자리 CHECK(0065 ck_layout_module_place)를 지나 겨냥한 제약에 닿는다
    await mustRejectBy('한 탭에 같은 속성을 두 번', 'layout_module_prop_once', mod, [randomUUID(), a, la.tab, 'property', 'main', la.group, pa, false, null])
    await mustRejectBy('property 모듈인데 속성이 없다', 'ck_layout_module_property', mod, [randomUUID(), a, la.tab, 'property', 'main', la.group, null, false, null])
    await mustRejectBy('★ 순서 없는 모듈은 property 행뿐 — 순서 없는 섹션', 'ck_layout_module_order', mod, [randomUUID(), a, la.tab, 'section', 'main', la.group, null, true, null])
    await mustRejectBy('★ 모듈의 탭이 다른 소스의 것', 'fk_layout_module_tab_source', mod, [randomUUID(), b, la.tab, 'section', 'main', null, null, true, 'a1'])
    await mustRejectBy('★ 다른 소스의 속성을 숨긴다', 'fk_layout_module_property_source', mod, [randomUUID(), a, la.tab, 'property', 'main', la.group, pb, false, null])
    await mustRejectBy('★ 부모 모듈이 다른 탭의 것', 'fk_layout_module_parent_tab', mod, [randomUUID(), b, lb.tab, 'property', 'main', la.group, pb, false, null])

    // ── 비었을 때 숨기기(0217 · HE-1) — 그룹 아래의 보이는 property 행 · 순서 없음만 ──
    const emptyMod = `INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, parent_module_id, property_id, visible, order_idx, hide_when_empty)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)`
    await client.query('SAVEPOINT whenempty')
    await client.query(emptyMod, [randomUUID(), b, lb.tab, 'property', 'main', lb.group, pb, true, null])
    ok('비었을 때 숨기기 행(그룹 아래 · 보임 · 순서 없음)이 통과한다')
    await client.query('ROLLBACK TO SAVEPOINT whenempty')
    await mustRejectBy('★ 비었을 때 숨기기인데 늘 숨김', 'ck_layout_module_hide_empty', emptyMod, [randomUUID(), b, lb.tab, 'property', 'main', lb.group, pb, false, null])
    await mustRejectBy('★ 비었을 때 숨기기인 본문 모듈(부모 없음)', 'ck_layout_module_hide_empty', emptyMod, [randomUUID(), b, lb.tab, 'property', 'main', null, pb, true, 'a1'])
    await mustRejectBy('★ 비었을 때 숨기기에 자기 순서', 'ck_layout_module_hide_empty', emptyMod, [randomUUID(), b, lb.tab, 'property', 'heading', lb.heading, pb, true, 'a1'])
    await mustRejectBy('★ 비었을 때 숨기기인 그룹 모듈', 'ck_layout_module_hide_empty', `UPDATE layout_module SET hide_when_empty = true WHERE id = $1`, [lb.group])
    await mustRejectBy('★ 그룹 아래의 보이는 행은 비었을 때 숨기기만', 'ck_layout_module_place', mod, [randomUUID(), b, lb.tab, 'property', 'main', lb.group, pb, true, null])

    // ── 관련 데이터베이스 탭(0183 · LT-1) — linked_view 탭의 뷰 · 관계 속성 · 뷰의 모양 ──
    const tabViewSql = `INSERT INTO view (id, owner_kind, database_id, data_source_id, type, order_idx, configuration, created_at, updated_at)
                        VALUES ($1, $2, $3, $4, 'table', 'a0', '{}'::jsonb, now(), now())`
    const tabView = randomUUID()
    await client.query(tabViewSql, [tabView, 'layout_tab', null, b])
    ok('탭 뷰(owner_kind=layout_tab · database_id NULL)가 통과한다')
    const dbView = randomUUID()
    await client.query(tabViewSql, [dbView, 'database_view', dbId, a])
    const tabSql = `INSERT INTO layout_tab (id, data_source_id, kind, name, view_id, relation_property_id, order_idx)
                    VALUES ($1, $2, 'linked_view', '관련', $3, $4, $5)`
    await mustRejectBy('★ 탭 뷰가 데이터베이스에 붙어 있다', 'ck_view_layout_tab_detached', tabViewSql, [randomUUID(), 'layout_tab', dbId, a])
    await mustRejectBy('★ linked_view 탭의 관계 속성이 다른 소스의 것', 'fk_layout_tab_relation_source', tabSql, [randomUUID(), a, tabView, pb, 'a1'])
    await mustRejectBy('★ linked_view 탭의 뷰가 보통 DB 뷰다(VW2 가 뒤집힌다)', 'trg_layout_tab_view', tabSql, [randomUUID(), a, dbView, pa, 'a1'])
    await mustRejectBy('★ linked_view 탭의 뷰가 없는 id 다', 'trg_layout_tab_view', tabSql, [randomUUID(), a, randomUUID(), pa, 'a1'])
    const goodTab = randomUUID()
    await client.query(tabSql, [goodTab, a, tabView, pa, 'a1'])
    ok('linked_view 탭(탭 뷰 · 이 소스의 관계 속성)이 통과한다')
    await mustRejectBy('★ 한 뷰를 두 탭이 나눠 쓴다', 'layout_tab_one_view', tabSql, [randomUUID(), a, tabView, pa, 'a2'])
    // 관계 속성을 지우면 그 칸만 비운다 — 탭 · 뷰는 남는다("구성 오류"로 보인다 · 자동으로 지우지 않는다)
    await client.query('SAVEPOINT tabprop')
    await client.query(`DELETE FROM property WHERE id = $1`, [pa])
    const orphan = (await client.query(`SELECT relation_property_id, data_source_id FROM layout_tab WHERE id = $1`, [goodTab])).rows[0]
    if (orphan && orphan.relation_property_id === null && orphan.data_source_id === a) ok('관계 속성을 지워도 탭은 남고 그 칸만 비워진다(ON DELETE SET NULL (relation_property_id))')
    else fail(`관계 속성 삭제 뒤 탭이 ${JSON.stringify(orphan)}`)
    await client.query('ROLLBACK TO SAVEPOINT tabprop')
    // 뷰를 지우면 탭도 함께(CASCADE) — 탭 뷰가 DB 뷰 목록에 없으니 사용자가 뷰를 지울 길은 탭 지우기뿐이다
    await client.query('SAVEPOINT tabview')
    await client.query(`DELETE FROM view WHERE id = $1`, [tabView])
    const gone = (await client.query(`SELECT count(*)::int AS n FROM layout_tab WHERE id = $1`, [goodTab])).rows[0].n
    if (gone === 0) ok('탭 뷰를 지우면 탭 행이 CASCADE 로 함께 사라진다')
    else fail('탭 뷰를 지웠는데 탭이 남았다')
    await client.query('ROLLBACK TO SAVEPOINT tabview')

    // CASCADE — 속성을 영구히 지우면 그 모듈만, 소스를 영구히 지우면 레이아웃 한 벌이 사라진다.
    const count = async (sql, params) => (await client.query(sql, params)).rows[0].n
    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM property WHERE id = $1`, [pa])
    const afterProperty = await count(`SELECT count(*)::int AS n FROM layout_module WHERE data_source_id = $1`, [a])
    await client.query(`DELETE FROM data_source WHERE id = $1`, [a])
    const afterSource = await count(
      `SELECT (SELECT count(*) FROM page_layout WHERE data_source_id = $1) + (SELECT count(*) FROM layout_tab WHERE data_source_id = $1)
            + (SELECT count(*) FROM layout_module WHERE data_source_id = $1) AS n`, [a])
    const otherSource = await count(`SELECT count(*)::int AS n FROM layout_module WHERE data_source_id = $1`, [b])
    if (afterProperty === 2 && Number(afterSource) === 0 && otherSource === 2) ok('속성을 지우면 그 모듈만 · 소스를 지우면 레이아웃 한 벌이 CASCADE 된다 — 다른 소스는 그대로')
    else fail(`CASCADE 가 어긋났다 — 속성 뒤 모듈 ${afterProperty} · 소스 뒤 ${afterSource} · 다른 소스 모듈 ${otherSource}`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }
}
