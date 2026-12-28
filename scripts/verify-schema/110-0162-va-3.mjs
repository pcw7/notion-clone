import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail }) {
  console.log('\n[107] 편집 수 — 편집한 사람은 사람만 · "API 로" 는 행위자 설정이 정한다 · 페이지와 함께 사라진다 (0162 / §3.8 [보강 VA-0] [VA-3] ① ② · VA-3조각)')
  {
    const asToken = () => client.query(`SELECT set_config('notion.actor_kind', 'api_token', true), set_config('notion.actor_token', $1, true)`, [randomUUID()])
    const asHuman = () => client.query(`SELECT set_config('notion.actor_kind', '', true), set_config('notion.actor_token', '', true)`)
    const rejectsBy = async (label, constraint, sql, params = []) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — 거부됨 (23514 ${constraint})`)
        else fail(`${label} — 다른 까닭으로 떨어졌다 (${e.code} ${e.constraint ?? ''} ${String(e.message).split('\n')[0]})`)
      }
    }
    await asHuman()
    const me = randomUUID()
    const bot = randomUUID()
    const ws = randomUUID()
    const page = randomUUID()
    await client.query(`INSERT INTO "user" (id, name, created_at) VALUES ($1, 'VA-3 프로브', now())`, [me])
    await client.query(`INSERT INTO "user" (id, type, bot_integration_id, name, created_at) VALUES ($1, 'bot', $2, 'VA-3 봇', now())`, [bot, randomUUID()])
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, 'VA-3 프로브', 'local', now())`, [ws])
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'zs107a', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [page, ws],
    )
    const edit = `INSERT INTO page_edit (workspace_id, page_id, user_id) VALUES ($1, $2, $3) RETURNING via_api`

    // ② 편집한 사람은 사람만 — 봇의 행 · 사람의 행을 봇에게 옮기기 모두 거부
    await rejectsBy('VA-3 ② 봇의 편집', 'tg_page_edit_person', edit, [ws, page, bot])
    const human = (await client.query(edit, [ws, page, me])).rows[0]
    await rejectsBy('VA-3 ② 사람의 편집을 봇에게 옮긴다', 'tg_page_edit_person', `UPDATE page_edit SET user_id = $1 WHERE page_id = $2`, [bot, page])
    // ① "API 로" 는 칸의 기본값이 행위자 설정을 읽는다 — 사람(빈 설정)은 거짓 · 토큰은 참 · 토큰의 편집도 막지 않는다(그 사람의 편집이다)
    await asToken()
    const viaToken = (await client.query(edit, [ws, page, me])).rows[0]
    await asHuman()
    if (human?.via_api === false && viaToken?.via_api === true) ok('VA-3 ① 사람의 편집은 via_api 거짓 · 토큰의 편집은 참(막지 않는다)')
    else fail(`VA-3 ① via_api 가 행위자를 따르지 않는다: ${JSON.stringify({ human, viaToken })}`)

    // ① 페이지를 물리 삭제하면 편집 수도 함께 사라진다(CASCADE)
    await client.query('SAVEPOINT cascade')
    try {
      await client.query(`DELETE FROM block WHERE id = $1`, [page])
      const { rows } = await client.query(`SELECT count(*)::int AS n FROM page_edit WHERE page_id = $1`, [page])
      if (rows[0].n === 0) ok('VA-3 ① 페이지를 지우면 편집 수가 함께 사라진다')
      else fail(`VA-3 ① 페이지를 지웠는데 편집 수가 남았다: ${rows[0].n}`)
    } catch (e) {
      fail(`VA-3 ① 페이지 삭제의 연쇄가 막혔다 (${e.code} ${e.constraint ?? ''} ${String(e.message).split('\n')[0]})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT cascade')

    // ③ 요금제 — Enterprise 만 워크스페이스 분석을 읽는다(모든 요금제가 같은 종류로 갖는다)
    const { rows: ent } = await client.query(
      `SELECT p.code, e.kind, e.value FROM plan_entitlement e JOIN plan p ON p.id = e.plan_id WHERE e.key = 'analytics.workspace' ORDER BY p.code`,
    )
    if (JSON.stringify(ent.map((r) => [r.code, r.kind, r.value])) === JSON.stringify([['business', 'boolean', false], ['enterprise', 'boolean', true], ['free', 'boolean', false], ['plus', 'boolean', false]])) {
      ok('VA-3 ③ 엔타이틀먼트 analytics.workspace — Enterprise 만 true')
    } else fail(`VA-3 ③ 엔타이틀먼트 analytics.workspace 가 요금제와 맞지 않는다 — ${JSON.stringify(ent)}`)
  }
}
