import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, wsId }) {
  console.log('\n[124] 폼의 질문 타입 넷 — 최대 선택 수 · 다중 선택의 조건 (0223 / §3.6 끝 [보강 FQ-1])')
  {
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const viewId = randomUUID()
    const source = 'h' + randomUUID().replace(/-/g, '').slice(0, 20)
    const target = 'i' + randomUUID().replace(/-/g, '').slice(0, 20)
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, `z${randomUUID().replace(/-/g, '')}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '질문 폼', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx) VALUES ($1, $2, '관심', 'multi_select', 'a0')`, [source, ds])
    await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx) VALUES ($1, $2, '연락처', 'email', 'a1')`, [target, ds])
    await client.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, 'database_view', $2, $3, '폼', 'form', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbBlock, ds],
    )
    await client.query(`INSERT INTO form_view (view_id) VALUES ($1)`, [viewId])
    await client.query(`INSERT INTO form_question (view_id, property_id, order_key, max_selections) VALUES ($1, $2, 'a0', 1)`, [viewId, source])
    await client.query(
      `INSERT INTO form_question (view_id, property_id, order_key, show_if_property_id, show_if_operator, show_if_option_id)
       VALUES ($1, $2, 'a1', $3, 'contains', $4)`,
      [viewId, target, source, randomUUID()],
    )
    await client.query(`UPDATE form_question SET show_if_operator = 'not_contains' WHERE view_id = $1 AND property_id = $2`, [viewId, target])
    await client.query(`UPDATE form_question SET max_selections = 100 WHERE view_id = $1 AND property_id = $2`, [viewId, source])
    ok('★ 최대 선택 수 1 · 100 · contains · not_contains(옵션과 함께) — 통과한다')
    const rejects = async (label, property, set, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(`UPDATE form_question SET ${set} WHERE view_id = $1 AND property_id = $2`, [viewId, property])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    await rejects('★ 최대 선택 수 0', source, `max_selections = 0`, 'ck_form_question_max_selections')
    await rejects('최대 선택 수 101', source, `max_selections = 101`, 'ck_form_question_max_selections')
    await rejects('★ contains 인데 옵션이 없다', target, `show_if_option_id = NULL`, 'ck_form_question_show_if')
    await rejects('not_contains 인데 옵션이 없다', target, `show_if_operator = 'not_contains', show_if_option_id = NULL`, 'ck_form_question_show_if')
    await rejects('옛 규칙 — 같다인데 옵션이 없다', target, `show_if_operator = 'equals', show_if_option_id = NULL`, 'ck_form_question_show_if')
    await rejects('옛 규칙 — 비었다인데 옵션이 있다', target, `show_if_operator = 'is_empty'`, 'ck_form_question_show_if')
    await rejects('모르는 연산자', target, `show_if_operator = 'starts_with', show_if_option_id = NULL`, 'ck_form_question_show_if_operator')
  }
}
