import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, mustReject, userId, wsId }) {
  console.log('\n[104] 사람 전용 표 · 사람의 행만 · "API 로" 의 표지 (0159 / §3.2 [보강 AC-0] ⑪ ⑫ [AC-4] · AC-4조각)')
  {
    // 행위자는 트랜잭션 범위의 설정이다(앱은 tx.ts 가 적는다). 토큰이면 사람 전용 표의 쓰기가 그 트리거의 이름으로 떨어져야 한다 — 다른
    // 까닭(FK · CHECK)으로 떨어지면 이 프로브는 아무것도 보지 않은 것이다(AC-0 ⑥ 과 같은 함정).
    const tokenRow = randomUUID()
    const asToken = () => client.query(`SELECT set_config('notion.actor_kind', 'api_token', true), set_config('notion.actor_token', $1, true)`, [tokenRow])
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

    // 사람(설정이 비었다)이 먼저 모든 표에 쓴다 — 통과해야 아래 거부가 뜻이 있다
    const person = randomUUID()
    const personEmail = randomUUID()
    const ws = randomUUID()
    await asHuman()
    await client.query(`INSERT INTO "user" (id, name, primary_email_id, created_at) VALUES ($1, '사람 전용 프로브', $2, now())`, [person, personEmail])
    await client.query(`INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at) VALUES ($1, $2, $3, now(), true, now())`, [
      personEmail,
      person,
      `ac4-${person}@example.com`,
    ])
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, 'AC-4 프로브', 'local', now())`, [ws])
    const human = {
      workspace_member: [`INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1, $2, 'owner', 'active')`, [ws, person]],
      credential: [`INSERT INTO credential (id, user_id, kind, password_hash, created_at) VALUES ($1, $2, 'password', '$argon2id$v=19$probe', now())`, [randomUUID(), person]],
      mfa_method: [`INSERT INTO mfa_method (id, user_id, kind, label, created_at) VALUES ($1, $2, 'totp', '프로브', now())`, [randomUUID(), person]],
      mfa_backup_code: [`INSERT INTO mfa_backup_code (user_id, code_hash, batch_id) VALUES ($1, 'ac4-probe', $2)`, [person, randomUUID()]],
      user_session: [
        `INSERT INTO user_session (id, user_id, token_hash, auth_method, created_at, last_seen_at, expires_at)
         VALUES ($1, $2, $3, 'login_code', now(), now(), now() + interval '1 day')`,
        [randomUUID(), person, randomUUID()],
      ],
      otp_challenge: [
        `INSERT INTO otp_challenge (id, purpose, email, user_id, code_hash, expires_at, created_at)
         VALUES ($1, 'email_verify', 'ac4-pending@example.com', $2, '', now() + interval '10 minutes', now())`,
        [randomUUID(), person],
      ],
      api_token: [
        `INSERT INTO api_token (id, user_id, workspace_id, name, token_hash, last4) VALUES ($1, $2, $3, '프로브', md5($4::text) || md5($4::text || '2'), 'ab12')`,
        [tokenRow, person, ws, `ac4-${tokenRow}`],
      ],
      workspace_invite: [
        `INSERT INTO workspace_invite (id, workspace_id, kind, email, role, created_by, created_at) VALUES ($1, $2, 'email', 'ac4-invite@example.com', 'member', $3, now())`,
        [randomUUID(), ws, person],
      ],
      billing_subscription: [`INSERT INTO billing_subscription (workspace_id, plan_id, status) SELECT $1, id, 'active' FROM plan WHERE code = 'free'`, [ws]],
    }
    for (const [sql, params] of Object.values(human)) await client.query(sql, params)
    ok(`사람은 사람 전용 표 ${Object.keys(human).length + 2}개(user · user_email 포함)에 쓴다`)

    // 토큰 — 지금 있는 행을 고치기 · 새 행 넣기 · 지우기가 모두 떨어진다
    await asToken()
    const owned = {
      credential: 'user_id',
      mfa_method: 'user_id',
      mfa_backup_code: 'user_id',
      user_email: 'user_id',
      user_session: 'user_id',
      otp_challenge: 'user_id',
      api_token: 'user_id',
      workspace_member: 'user_id',
      workspace_invite: 'created_by',
    }
    for (const [table, column] of Object.entries(owned)) {
      await rejectsBy(`AC-4 ① 토큰이 ${table} 를 고친다`, 'tg_human_only_actor', `UPDATE ${table} SET ${column} = ${column} WHERE ${column} = $1`, [person])
    }
    await rejectsBy('AC-4 ① 토큰이 billing_subscription 을 고친다', 'tg_human_only_actor', `UPDATE billing_subscription SET status = status WHERE workspace_id = $1`, [ws])
    await rejectsBy(
      'AC-4 ① 토큰이 별칭 주소를 넣는다',
      'tg_human_only_actor',
      `INSERT INTO user_email (id, user_id, email, verified_at, added_at) VALUES ($1, $2, 'ac4-token-alias@example.com', now(), now())`,
      [randomUUID(), person],
    )
    await rejectsBy(
      'AC-4 ① 토큰이 세션을 만든다',
      'tg_human_only_actor',
      `INSERT INTO user_session (id, user_id, token_hash, auth_method, created_at, last_seen_at, expires_at)
       VALUES ($1, $2, $3, 'login_code', now(), now(), now() + interval '1 day')`,
      [randomUUID(), person, randomUUID()],
    )
    await rejectsBy('AC-4 ① 토큰이 세션을 지운다', 'tg_human_only_actor', `DELETE FROM user_session WHERE user_id = $1`, [person])
    await rejectsBy('AC-4 ① 토큰이 자기 토큰을 지운다', 'tg_human_only_actor', `DELETE FROM api_token WHERE id = $1`, [tokenRow])
    await rejectsBy('AC-4 ① 토큰이 사람의 이름을 바꾼다', 'tg_human_only_actor', `UPDATE "user" SET name = '토큰' WHERE id = $1`, [person])
    await rejectsBy('AC-4 ① 토큰이 대표 주소를 바꾼다', 'tg_human_only_actor', `UPDATE "user" SET primary_email_id = primary_email_id WHERE id = $1`, [person])
    await rejectsBy('AC-4 ① 토큰이 사람을 만든다', 'tg_human_only_actor', `INSERT INTO "user" (id, name, created_at) VALUES ($1, '토큰의 사람', now())`, [randomUUID()])
    await rejectsBy('AC-4 ① 토큰이 요금제를 바꾼다', 'tg_human_only_actor', `UPDATE workspace SET plan_code = plan_code WHERE id = $1`, [ws])
    await rejectsBy('AC-4 ① 토큰이 워크스페이스를 지운다', 'tg_human_only_actor', `UPDATE workspace SET deleted_at = now(), deleted_by = $2 WHERE id = $1`, [ws, person])
    {
      // 사람 전용이 아닌 칸은 토큰도 쓴다 — 권한 세대(공유 · 그룹이 올린다) · 워크스페이스 이름
      await client.query(`UPDATE "user" SET perm_gen = perm_gen + 1 WHERE id = $1`, [person])
      await client.query(`UPDATE workspace SET name = 'AC-4 프로브 2' WHERE id = $1`, [ws])
      ok('AC-4 ① 토큰도 사람 전용이 아닌 칸(perm_gen · 워크스페이스 이름)은 쓴다')
    }

    // 사람으로 돌아오면 다시 쓴다 — 설정은 트랜잭션 범위의 값 하나다
    await asHuman()
    await client.query(`UPDATE user_session SET last_seen_at = now() WHERE user_id = $1`, [person])
    await client.query(`UPDATE workspace SET plan_code = plan_code WHERE id = $1`, [ws])
    ok('AC-4 ① 사람(빈 설정)은 같은 쓰기를 한다')

    // 열두 표에 트리거가 걸려 있고 켜져 있다(반사실 — 트리거를 끄면 위 거부가 사라진다)
    {
      const tables = ['credential', 'mfa_method', 'mfa_backup_code', 'user_email', 'user_session', 'otp_challenge', 'api_token', 'workspace_member',
        'workspace_invite', 'billing_subscription', 'workspace', 'user']
      const { rows } = await client.query(
        `SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE t.tgname = 'tg_human_only_actor' AND t.tgenabled = 'O'`,
      )
      const have = new Set(rows.map((r) => r.relname))
      const missing = tables.filter((t) => !have.has(t))
      if (missing.length === 0) ok(`tg_human_only_actor — 열두 표에 켜져 있다`)
      else fail(`tg_human_only_actor 가 없거나 꺼졌다: ${missing.join(', ')}`)
    }

    // ② 사람의 행만 — 봇의 세션 · 주소 · 비밀번호 · 사람을 봇으로
    const bot = randomUUID()
    await client.query(`INSERT INTO "user" (id, type, bot_integration_id, name, created_at) VALUES ($1, 'bot', $2, '봇', now())`, [bot, randomUUID()])
    ok('AC-4 ③ 봇 행(type=bot · 통합 id)은 들어간다')
    await rejectsBy(
      'AC-4 ② 봇의 세션',
      'tg_human_only_person',
      `INSERT INTO user_session (id, user_id, token_hash, auth_method, created_at, last_seen_at, expires_at)
       VALUES ($1, $2, $3, 'login_code', now(), now(), now() + interval '1 day')`,
      [randomUUID(), bot, randomUUID()],
    )
    await rejectsBy(
      'AC-4 ② 봇의 주소',
      'tg_human_only_person',
      `INSERT INTO user_email (id, user_id, email, verified_at, added_at) VALUES ($1, $2, 'ac4-bot@example.com', now(), now())`,
      [randomUUID(), bot],
    )
    await rejectsBy(
      'AC-4 ② 봇의 비밀번호',
      'tg_human_only_person',
      `INSERT INTO credential (id, user_id, kind, password_hash, created_at) VALUES ($1, $2, 'password', '$argon2id$v=19$bot', now())`,
      [randomUUID(), bot],
    )
    await rejectsBy('AC-4 ② 세션이 있는 사람을 봇으로', 'tg_human_only_person', `UPDATE "user" SET type = 'bot' WHERE id = $1`, [person])
    await mustReject('AC-4 ③ 사람에게 통합 id(ck_user_bot_integration)', `UPDATE "user" SET bot_integration_id = $2 WHERE id = $1`, [person, randomUUID()])

    // ④ "API 로" 의 표지 — 기본값 · 트리거가 행위자를 읽는다
    {
      const { rows: defaults } = await client.query(
        `SELECT table_name || '.' || column_name AS col, column_default FROM information_schema.columns
          WHERE table_schema = 'public' AND (table_name, column_name) IN
                (('block', 'created_via_api'), ('block', 'last_edited_via_api'), ('doc_update', 'via_api'), ('comment', 'via_api'),
                 ('activity_event', 'via_api'), ('audit_event', 'actor_token_id'))`,
      )
      const wrong = defaults.filter((d) => !/actor_(via_api|api_token_id)\(\)/.test(d.column_default ?? ''))
      if (defaults.length === 6 && wrong.length === 0) ok('AC-4 ④ 표지 칸 여섯의 기본값이 행위자를 읽는다')
      else fail(`AC-4 ④ 표지 칸의 기본값이 틀렸다: ${JSON.stringify(defaults)}`)
    }
    {
      const pageId = randomUUID()
      const append = `INSERT INTO doc_update (page_id, seq, payload, actor_id, origin, created_at) VALUES ($1, $2, '\\x00'::bytea, $3, 'api', now()) RETURNING via_api`
      await asToken()
      const viaToken = (await client.query(append, [pageId, 1, person])).rows[0].via_api
      const audit = (
        await client.query(
          `INSERT INTO audit_event (id, scope, event_type, actor_user_id) VALUES ($1, 'account', 'account.login', $2) RETURNING actor_token_id`,
          [randomUUID(), person],
        )
      ).rows[0].actor_token_id
      await asHuman()
      const viaSession = (await client.query(append, [pageId, 2, person])).rows[0].via_api
      if (viaToken === true && viaSession === false && audit === tokenRow) ok('AC-4 ④ 토큰의 update 는 via_api · 감사는 그 토큰 id · 세션은 거짓')
      else fail(`AC-4 ④ doc_update · audit_event 의 표지가 틀렸다: ${JSON.stringify({ viaToken, viaSession, audit })}`)
    }
    {
      const blockId = (await client.query(`SELECT id FROM block WHERE workspace_id = $1 LIMIT 1`, [wsId])).rows[0]?.id
      if (blockId === undefined) fail('AC-4 ④ 표지를 볼 블록이 없다')
      else {
        await asToken()
        const byToken = (await client.query(`UPDATE block SET last_edited_at = now() WHERE id = $1 RETURNING last_edited_via_api`, [blockId])).rows[0]
        await asHuman()
        const bySession = (await client.query(`UPDATE block SET last_edited_by = last_edited_by WHERE id = $1 RETURNING last_edited_via_api`, [blockId])).rows[0]
        const untouched = (await client.query(`UPDATE block SET version = version WHERE id = $1 RETURNING last_edited_via_api`, [blockId])).rows[0]
        if (byToken.last_edited_via_api === true && bySession.last_edited_via_api === false && untouched.last_edited_via_api === false) {
          ok('AC-4 ④ tg_block_edit_origin — 마지막 편집을 쓰는 UPDATE 마다 지금 행위자로 다시 적는다')
        } else fail(`AC-4 ④ block 의 마지막 편집 표지가 틀렸다: ${JSON.stringify({ byToken, bySession, untouched })}`)
      }
    }
    {
      // 코멘트 — 토큰이 단 글은 기본값으로 · 토큰이 고친 글은 트리거로 켜지고, 한 번 켜지면 사람이 다시 고쳐도 남는다
      const thread = (await client.query(`SELECT id FROM discussion WHERE workspace_id = $1 LIMIT 1`, [wsId])).rows[0]?.id
      if (thread === undefined) fail('AC-4 ④ 표지를 볼 스레드가 없다')
      else {
        const add = `INSERT INTO comment (id, discussion_id, created_by, rich_text, created_at) VALUES ($1, $2, $3, '[{"type":"text"}]'::jsonb, now()) RETURNING via_api`
        const edit = `UPDATE comment SET rich_text = rich_text, last_edited_at = now() WHERE id = $1 RETURNING via_api`
        const human = randomUUID()
        const fromApp = (await client.query(add, [human, thread, userId])).rows[0].via_api
        await asToken()
        const fromToken = (await client.query(add, [randomUUID(), thread, userId])).rows[0].via_api
        const editedByToken = (await client.query(edit, [human])).rows[0].via_api
        await asHuman()
        const editedAgain = (await client.query(edit, [human])).rows[0].via_api
        if (fromApp === false && fromToken === true && editedByToken === true && editedAgain === true) {
          ok('AC-4 ④ 코멘트 — 토큰이 단 · 고친 글은 via_api(tg_comment_edit_origin) · 한 번 켜지면 남는다')
        } else fail(`AC-4 ④ 코멘트의 표지가 틀렸다: ${JSON.stringify({ fromApp, fromToken, editedByToken, editedAgain })}`)
      }
    }
    {
      const addVersion = `INSERT INTO page_version (id, page_id, state_ref, state_vector, byte_size, editor_ids, api_editor_ids, reason, through_seq, created_at, expires_at)
                          VALUES ($1, $2, 'versions/x/y/ac4.yjs', '\\x00'::bytea, 1, $3::uuid[], $4::uuid[], 'idle', $5, now(), now() + interval '7 days')`
      const pageId = randomUUID()
      await client.query(addVersion, [randomUUID(), pageId, [person, bot], [person], 1])
      ok('AC-4 ④ API 로 고친 사람이 고친 사람의 부분집합인 버전')
      await mustReject('AC-4 ④ API 로 고친 사람이 고친 사람 밖(ck_page_version_api_editors)', addVersion, [randomUUID(), pageId, [person], [bot], 2])
    }
  }
}
