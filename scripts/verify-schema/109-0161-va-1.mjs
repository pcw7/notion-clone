import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail }) {
  console.log('\n[106] 조회 분석 — 조회의 주인은 하나 · 방문자 해시의 모양 · 사람 전용 (0161 / §3.8 [보강 VA-0] ④ ⑤ ⑥ · VA-1조각)')
  {
    const asToken = () => client.query(`SELECT set_config('notion.actor_kind', 'api_token', true), set_config('notion.actor_token', $1, true)`, [randomUUID()])
    const asHuman = () => client.query(`SELECT set_config('notion.actor_kind', '', true), set_config('notion.actor_token', '', true)`)
    // 그 제약의 이름으로 떨어져야 한다 — FK · 다른 CHECK 으로 떨어지면 이 프로브는 아무것도 보지 않은 것이다(AC-0 ⑥ 의 함정)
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
    await client.query(`INSERT INTO "user" (id, name, created_at) VALUES ($1, 'VA-1 프로브', now())`, [me])
    await client.query(`INSERT INTO "user" (id, type, bot_integration_id, name, created_at) VALUES ($1, 'bot', $2, 'VA-1 봇', now())`, [bot, randomUUID()])
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, 'VA-1 프로브', 'local', now())`, [ws])
    const newPage = async (key) => {
      const id = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, 'page', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, ws, key],
      )
      return id
    }
    const page = await newPage('zs106a')
    const hash = 'a'.repeat(64)
    const view = `INSERT INTO page_view (workspace_id, page_id, user_id, visitor_hash) VALUES ($1, $2, $3, $4)`

    // ① 주인은 꼭 하나 — 사람이거나 방문자
    await rejectsBy('VA-1 ⑥ 주인 없는 조회', 'ck_page_view_viewer', view, [ws, page, null, null])
    await rejectsBy('VA-1 ⑥ 사람이면서 방문자인 조회', 'ck_page_view_viewer', view, [ws, page, me, hash])
    // ② 방문자는 해시만 — 쿠키 값 그대로 · 대문자 · 짧은 것은 거부(⑧ — 원래 값을 저장하지 않는다)
    await rejectsBy('VA-1 ⑧ 쿠키 값 그대로의 방문자', 'ck_page_view_visitor_hash', view, [ws, page, null, 'AbCdEfGhIjKlMnOpQrStUv'])
    await rejectsBy('VA-1 ⑧ 대문자 hex 의 방문자', 'ck_page_view_visitor_hash', view, [ws, page, null, 'A'.repeat(64)])
    await rejectsBy('VA-1 ⑧ 63자 hex 의 방문자', 'ck_page_view_visitor_hash', view, [ws, page, null, 'a'.repeat(63)])
    // ③ 사람의 조회는 사람(type='person')의 것만
    await rejectsBy('VA-1 ④ 봇의 조회', 'tg_human_only_person', view, [ws, page, bot, null])
    await client.query(view, [ws, page, me, null])
    await client.query(view, [ws, page, null, hash])
    ok('VA-1 ⑥ 사람 하나 · 방문자 하나의 조회는 들어간다')

    // ④ 토큰 행위자 — 조회를 남기지 못한다 · 남의 페이지 끄기를 쓰거나 지우지 못한다 · 모두의 수집 스위치를 바꾸지 못한다
    const optOut = `INSERT INTO page_view_opt_out (user_id, page_id, workspace_id) VALUES ($1, $2, $3)`
    await asToken()
    await rejectsBy('VA-1 ④ 토큰이 조회를 남긴다', 'tg_human_only_actor', view, [ws, page, me, null])
    await rejectsBy('VA-1 ④ 토큰이 익명 조회를 남긴다', 'tg_human_only_actor', view, [ws, page, null, 'b'.repeat(64)])
    await rejectsBy('VA-1 ⑤ 토큰이 페이지 끄기를 쓴다', 'tg_human_only_actor', optOut, [me, page, ws])
    await rejectsBy('VA-1 ⑤ 토큰이 수집 스위치를 끈다', 'tg_human_only_actor', `UPDATE workspace SET analytics_enabled = false WHERE id = $1`, [ws])
    await asHuman()
    await client.query(optOut, [me, page, ws])
    await client.query(`UPDATE workspace SET analytics_enabled = false WHERE id = $1`, [ws])
    await client.query(`UPDATE workspace SET analytics_enabled = true WHERE id = $1`, [ws])
    ok('VA-1 ⑤ 사람(빈 설정)은 페이지 끄기를 쓰고 수집 스위치를 바꾼다')
    await rejectsBy('VA-1 ⑤ 봇의 페이지 끄기', 'tg_human_only_person', optOut, [bot, page, ws])
    await asToken()
    await rejectsBy('VA-1 ⑤ 토큰이 남의 페이지 끄기를 지운다(다시 기록되게)', 'tg_human_only_actor', `DELETE FROM page_view_opt_out WHERE user_id = $1 AND page_id = $2`, [me, page])
    await rejectsBy('VA-1 ⑤ 토큰이 페이지 끄기를 옮긴다', 'tg_human_only_actor', `UPDATE page_view_opt_out SET created_at = now() WHERE user_id = $1`, [me])

    // ⑤ 페이지를 물리 삭제하면 조회 · 끄기가 함께 사라진다 — 누가 지우든(연쇄 삭제는 외래 키 트리거 안 · 깊이 1)
    await client.query('SAVEPOINT cascade')
    try {
      await client.query(`DELETE FROM block WHERE id = $1`, [page])
      const { rows } = await client.query(
        `SELECT (SELECT count(*)::int FROM page_view WHERE page_id = $1) AS views, (SELECT count(*)::int FROM page_view_opt_out WHERE page_id = $1) AS outs`,
        [page],
      )
      if (rows[0].views === 0 && rows[0].outs === 0) ok('VA-1 ⑥ 토큰 행위자가 페이지를 지워도 연쇄 삭제는 지난다 — 조회 · 끄기가 함께 사라진다')
      else fail(`VA-1 ⑥ 페이지를 지웠는데 남았다: ${JSON.stringify(rows[0])}`)
    } catch (e) {
      fail(`VA-1 ⑥ 페이지 삭제의 연쇄가 막혔다 (${e.code} ${e.constraint ?? ''} ${String(e.message).split('\n')[0]})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT cascade')
    await asHuman()
  }
}
