import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[AI-1] AI 1차 기반 (0146)')
  {
    // AI 1차 기반(0146 · AI-1 · §3.10 [보강 AI-1] ⑦) — 스위치(기본 끔) · 원장(기능 · 상태 · 몫 · 보충 · 끝) · 보충(> 0 · 까닭 · 만료) ·
    // 하루 카운터(≥ 0) · 쓴 사람 · 바꾼 사람은 그 워크스페이스의 사람 · 한도의 엔타이틀먼트 셋
    const AI_CONSTRAINTS = {
      workspace_ai_setting: ['fk_workspace_ai_setting_member'],
      ai_grant: ['ck_ai_grant_responses', 'ck_ai_grant_reason', 'ck_ai_grant_expires', 'uq_ai_grant_workspace'],
      ai_usage: [
        'ck_ai_usage_feature', 'ck_ai_usage_status', 'ck_ai_usage_quota', 'ck_ai_usage_grant', 'ck_ai_usage_model',
        'ck_ai_usage_input_tokens', 'ck_ai_usage_output_tokens', 'ck_ai_usage_finished', 'fk_ai_usage_grant', 'fk_ai_usage_member',
      ],
      ai_daily_usage: ['ck_ai_daily_usage_responses'],
    }
    for (const [table, names] of Object.entries(AI_CONSTRAINTS)) {
      for (const name of names) {
        const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = $2::regclass`, [name, table])).rowCount
        if (has === 1) ok(`${name} 이 있다`)
        else fail(`${name} 이 ${table} 에 없다`)
      }
    }
    const counted = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_ai_usage_counted'`)).rows[0]
    if (counted && /WHERE \(status <> 'failed'::text\)/.test(counted.indexdef)) ok('ix_ai_usage_counted — 실패를 뺀 부분 인덱스(몫마다 쓴 양)')
    else fail(`ix_ai_usage_counted 가 실패를 뺀 부분 인덱스가 아니다 — ${counted?.indexdef ?? '없다'}`)

    const aiEnt = (await client.query(
      `SELECT e.key, p.code, e.kind, e.value FROM plan_entitlement e JOIN plan p ON p.id = e.plan_id WHERE e.key LIKE 'ai.%' ORDER BY e.key, p.code`,
    )).rows
    const aiVal = (key, code) => aiEnt.find((r) => r.key === key && r.code === code)?.value
    if (aiEnt.length === 12 && aiEnt.every((r) => r.kind === 'limit')
      && [20, 20, 0, 0].every((v, i) => aiVal('ai.trial_responses', ['free', 'plus', 'business', 'enterprise'][i]) === v)
      && [0, 0, 1000, 3000].every((v, i) => aiVal('ai.monthly_responses', ['free', 'plus', 'business', 'enterprise'][i]) === v)
      && [0, 0, 100, 300].every((v, i) => aiVal('ai.window_responses', ['free', 'plus', 'business', 'enterprise'][i]) === v)) {
      ok('★ 엔타이틀먼트 ai.* — 체험 Free · Plus 20 · 월 Business 1,000 · Enterprise 3,000 · 창 100 · 300')
    } else fail(`엔타이틀먼트 ai.* 가 요금제와 맞지 않는다 — ${JSON.stringify(aiEnt)}`)

    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1, $2, 'owner', 'active') ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [wsId, userId],
    )
    const aiStranger = randomUUID()
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, 'AI 의 남', 'local', now())`, [aiStranger])

    // 스위치 — 기본 끔
    await client.query(`INSERT INTO workspace_ai_setting (workspace_id, changed_by) VALUES ($1, $2)`, [wsId, userId])
    const enabledDefault = (await client.query(`SELECT enabled FROM workspace_ai_setting WHERE workspace_id = $1`, [wsId])).rows[0]?.enabled
    if (enabledDefault === false) ok('★ workspace_ai_setting.enabled 기본값 false(기본 끔)')
    else fail(`workspace_ai_setting.enabled 기본값이 false 가 아니다 — ${enabledDefault}`)

    const rejectsBy = async (label, sql, params, ...names) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (names.includes(e.constraint)) ok(`${label} — ${e.constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${names.join(' | ')} 가 아니라 ${e.constraint ?? e.code} (${String(e.message).split('\n')[0]})`)
      }
    }
    await rejectsBy('★ 그 워크스페이스의 사람이 아닌 사람이 스위치를 바꿨다', `INSERT INTO workspace_ai_setting (workspace_id, changed_by) VALUES ($1, $2)`, [aiStranger, userId], 'fk_workspace_ai_setting_member')

    // 보충
    const insertGrant = `INSERT INTO ai_grant (id, workspace_id, responses, reason, granted_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6)`
    const grant = (over = {}) => {
      const g = { id: randomUUID(), ws: wsId, n: 5, reason: '운영자 보충', at: '2031-01-01T00:00:00Z', exp: null, ...over }
      return [g.id, g.ws, g.n, g.reason, g.at, g.exp]
    }
    const okGrant = randomUUID()
    const strangerGrant = randomUUID()
    await client.query(insertGrant, grant({ id: okGrant, exp: '2031-02-01T00:00:00Z' }))
    await client.query(insertGrant, grant({ n: 1000000, reason: '가'.repeat(200) }))
    await client.query(insertGrant, grant({ id: strangerGrant, ws: aiStranger }))
    ok('ai_grant 정상 삽입 (만료 · 100만 · 까닭 200자 · 만료 없음)')
    await rejectsBy('★ 보충 0회', insertGrant, grant({ n: 0 }), 'ck_ai_grant_responses')
    await rejectsBy('보충 음수', insertGrant, grant({ n: -3 }), 'ck_ai_grant_responses')
    await rejectsBy('보충 100만 초과', insertGrant, grant({ n: 1000001 }), 'ck_ai_grant_responses')
    await rejectsBy('★ 보충의 까닭이 비었다', insertGrant, grant({ reason: '' }), 'ck_ai_grant_reason')
    await rejectsBy('보충의 까닭 앞뒤 공백', insertGrant, grant({ reason: ' 보충 ' }), 'ck_ai_grant_reason')
    await rejectsBy('보충의 까닭 201자', insertGrant, grant({ reason: '가'.repeat(201) }), 'ck_ai_grant_reason')
    await rejectsBy('★ 준 시각보다 앞선 만료', insertGrant, grant({ exp: '2030-12-31T00:00:00Z' }), 'ck_ai_grant_expires')
    await rejectsBy('준 순간의 만료', insertGrant, grant({ exp: '2031-01-01T00:00:00Z' }), 'ck_ai_grant_expires')

    // 원장
    const insertUsage = `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, grant_id, model, input_tokens, output_tokens, page_id, created_at, finished_at)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`
    const usageRow = (over = {}) => {
      const u = { ws: wsId, user: userId, feature: 'ask', status: 'completed', quota: 'trial', grant: null, model: 'fake-model', inT: 1, outT: 2, page: null,
        created: '2031-01-01T00:00:00Z', finished: '2031-01-01T00:00:05Z', ...over }
      return [randomUUID(), u.ws, u.user, u.feature, u.status, u.quota, u.grant, u.model, u.inT, u.outT, u.page, u.created, u.finished]
    }
    for (const feature of ['ask', 'edit', 'translate', 'block', 'chat', 'autofill', 'build', 'research']) await client.query(insertUsage, usageRow({ feature }))
    await client.query(insertUsage, usageRow({ status: 'reserved', finished: null, inT: null, outT: null }))
    await client.query(insertUsage, usageRow({ status: 'stopped', quota: 'plan', finished: '2031-01-01T00:00:00Z' }))
    await client.query(insertUsage, usageRow({ status: 'failed', quota: 'grant', grant: okGrant }))
    ok('ai_usage 정상 삽입 (기능 여덟 — 자동 채우기 0164 · 만들기 0185 · 조사 0187 · 예약 · 같은 순간의 멈춤 · 보충의 실패)')
    await rejectsBy('★ 모르는 기능', insertUsage, usageRow({ feature: 'summarize' }), 'ck_ai_usage_feature')
    await rejectsBy('★ 모르는 상태', insertUsage, usageRow({ status: 'pending' }), 'ck_ai_usage_status')
    await rejectsBy('★ 모르는 몫(크레딧 과금)', insertUsage, usageRow({ quota: 'credit' }), 'ck_ai_usage_quota')
    await rejectsBy('★ 보충에서 셌는데 보충이 없다', insertUsage, usageRow({ quota: 'grant', grant: null }), 'ck_ai_usage_grant')
    await rejectsBy('체험에서 셌는데 보충을 가리킨다', insertUsage, usageRow({ quota: 'trial', grant: okGrant }), 'ck_ai_usage_grant')
    await rejectsBy('★ 모델이 비었다', insertUsage, usageRow({ model: '' }), 'ck_ai_usage_model')
    await rejectsBy('모델 201자', insertUsage, usageRow({ model: 'm'.repeat(201) }), 'ck_ai_usage_model')
    await rejectsBy('★ 입력 토큰 음수', insertUsage, usageRow({ inT: -1 }), 'ck_ai_usage_input_tokens')
    await rejectsBy('★ 출력 토큰 음수', insertUsage, usageRow({ outT: -1 }), 'ck_ai_usage_output_tokens')
    await rejectsBy('★ 예약인데 끝났다', insertUsage, usageRow({ status: 'reserved' }), 'ck_ai_usage_finished')
    await rejectsBy('★ 끝났는데 끝난 시각이 없다', insertUsage, usageRow({ status: 'completed', finished: null }), 'ck_ai_usage_finished')
    await rejectsBy('끝이 시작보다 앞선다', insertUsage, usageRow({ finished: '2030-12-31T23:59:59Z' }), 'ck_ai_usage_finished')
    await rejectsBy('★ 다른 워크스페이스의 보충을 썼다', insertUsage, usageRow({ quota: 'grant', grant: strangerGrant }), 'fk_ai_usage_grant')
    await rejectsBy('★ 그 워크스페이스의 사람이 아닌 사람이 썼다', insertUsage, usageRow({ ws: aiStranger }), 'fk_ai_usage_member')

    // 하루 카운터
    await rejectsBy('★ 하루 카운터 음수', `INSERT INTO ai_daily_usage (day, responses) VALUES ('2999-01-01', -1)`, [], 'ck_ai_daily_usage_responses')
    await client.query(`INSERT INTO ai_daily_usage (day, responses) VALUES ('2999-01-02', 0) ON CONFLICT (day) DO NOTHING`)
    await rejectsBy('하루 카운터를 0 밑으로 돌려준다', `UPDATE ai_daily_usage SET responses = responses - 1 WHERE day = '2999-01-02' AND responses = 0`, [], 'ck_ai_daily_usage_responses')

    // 본문 쓰기의 출처 `ai`(0147 · AI-4 번역본 · §3.10 [보강 AI-1] ⑥) — 받고, 모르는 출처는 여전히 거부한다
    const insertUpdate = `INSERT INTO doc_update (page_id, seq, payload, actor_id, origin, created_at) VALUES ($1, 1, '\\x00'::bytea, $2, $3, now())`
    await client.query(insertUpdate, [randomUUID(), userId, 'ai'])
    ok('★ doc_update.origin = ai 정상 삽입(AI 가 서버에서 쓴 본문 · 행위자는 부른 사람)')
    await rejectsBy('★ 모르는 본문 쓰기 출처', insertUpdate, [randomUUID(), userId, 'robot'], 'doc_update_origin_check')
    await rejectsBy('출처 대문자 AI', insertUpdate, [randomUUID(), userId, 'AI'], 'doc_update_origin_check')

    // AI 채팅 · 내 AI 지시(0148 · AI-6 · §3.10 [보강 AI-1] ⑪) — 그 사람의 대화(제목 · 범위 · 멤버십) · 메시지(역할 · 모양 · 상태 · 출처 ·
    // 토큰 · 원장의 응답 하나에 하나 · 대화를 지우면 함께) · 사람마다 지시 페이지 하나
    const CHAT_CONSTRAINTS = {
      ai_chat_session: ['ck_ai_chat_session_title', 'ck_ai_chat_session_scope', 'ck_ai_chat_session_updated', 'fk_ai_chat_session_member'],
      ai_chat_message: [
        'ck_ai_chat_message_role', 'ck_ai_chat_message_content', 'ck_ai_chat_message_sources', 'ck_ai_chat_message_status',
        'ck_ai_chat_message_input_tokens', 'ck_ai_chat_message_output_tokens', 'ck_ai_chat_message_shape', 'uq_ai_chat_message_usage',
      ],
      ai_user_setting: ['fk_ai_user_setting_member'],
    }
    for (const [table, names] of Object.entries(CHAT_CONSTRAINTS)) {
      for (const name of names) {
        const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = $2::regclass`, [name, table])).rowCount
        if (has === 1) ok(`${name} 이 있다`)
        else fail(`${name} 이 ${table} 에 없다`)
      }
    }
    const insertSession = `INSERT INTO ai_chat_session (id, workspace_id, user_id, title, scope, created_at, updated_at) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`
    const sessionRow = (over = {}) => {
      const s = { id: randomUUID(), ws: wsId, user: userId, title: '알파 마감은?', scope: { kind: 'workspace' }, created: '2031-01-01T00:00:00Z', updated: '2031-01-01T00:00:00Z', ...over }
      return [s.id, s.ws, s.user, s.title, JSON.stringify(s.scope), s.created, s.updated]
    }
    const chatSession = randomUUID()
    await client.query(insertSession, sessionRow({ id: chatSession }))
    await client.query(insertSession, sessionRow({ title: '가'.repeat(60), scope: { kind: 'page', pageId: randomUUID() }, updated: '2031-01-02T00:00:00Z' }))
    ok('ai_chat_session 정상 삽입 (워크스페이스 범위 · 페이지 범위 · 제목 60자)')
    await rejectsBy('★ 대화 제목이 비었다', insertSession, sessionRow({ title: '' }), 'ck_ai_chat_session_title')
    await rejectsBy('★ 대화 제목 61자', insertSession, sessionRow({ title: '가'.repeat(61) }), 'ck_ai_chat_session_title')
    await rejectsBy('대화 제목의 앞뒤 공백', insertSession, sessionRow({ title: ' 알파 ' }), 'ck_ai_chat_session_title')
    await rejectsBy('★ 모르는 범위', insertSession, sessionRow({ scope: { kind: 'database' } }), 'ck_ai_chat_session_scope')
    await rejectsBy('★ 페이지 범위에 페이지가 없다(NULL 이면 통과하는 구멍)', insertSession, sessionRow({ scope: { kind: 'page' } }), 'ck_ai_chat_session_scope')
    await rejectsBy('★ 범위의 종류가 null(NULL 이면 통과하는 구멍)', insertSession, sessionRow({ scope: { kind: null } }), 'ck_ai_chat_session_scope')
    await rejectsBy('범위가 빈 객체', insertSession, sessionRow({ scope: {} }), 'ck_ai_chat_session_scope')
    await rejectsBy('페이지 id 가 숫자', insertSession, sessionRow({ scope: { kind: 'page', pageId: 5 } }), 'ck_ai_chat_session_scope')
    await rejectsBy('페이지 범위의 id 가 uuid 가 아니다', insertSession, sessionRow({ scope: { kind: 'page', pageId: 'x' } }), 'ck_ai_chat_session_scope')
    await rejectsBy('워크스페이스 범위에 페이지가 붙었다', insertSession, sessionRow({ scope: { kind: 'workspace', pageId: randomUUID() } }), 'ck_ai_chat_session_scope')
    await rejectsBy('범위에 모르는 열쇠', insertSession, sessionRow({ scope: { kind: 'workspace', model: 'x' } }), 'ck_ai_chat_session_scope')
    await rejectsBy('범위가 배열', insertSession, sessionRow({ scope: ['workspace'] }), 'ck_ai_chat_session_scope')
    await rejectsBy('★ 만든 시각보다 앞선 고친 시각', insertSession, sessionRow({ updated: '2030-12-31T00:00:00Z' }), 'ck_ai_chat_session_updated')
    await rejectsBy('★ 그 워크스페이스의 사람이 아닌 사람의 대화', insertSession, sessionRow({ ws: aiStranger }), 'fk_ai_chat_session_member')

    const chatUsage = randomUUID()
    const chatUsage2 = randomUUID()
    for (const id of [chatUsage, chatUsage2]) {
      await client.query(
        `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
         VALUES ($1, $2, $3, 'chat', 'completed', 'trial', 'fake-model', '2031-01-01T00:00:00Z', '2031-01-01T00:00:01Z')`,
        [id, wsId, userId],
      )
    }
    const insertMessage = `INSERT INTO ai_chat_message (id, session_id, role, content, sources, status, input_tokens, output_tokens, usage_id)
                           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`
    const message = (over = {}) => {
      const m = { session: chatSession, role: 'user', content: '알파 마감은?', sources: [], status: null, inT: null, outT: null, usage: null, ...over }
      return [randomUUID(), m.session, m.role, m.content, JSON.stringify(m.sources), m.status, m.inT, m.outT, m.usage]
    }
    const answer = (over = {}) => message({ role: 'assistant', content: '12월 3일 [1]', sources: [{ n: 1, pageId: randomUUID(), title: '계획', cited: true }], status: 'completed', inT: 10, outT: 5, usage: chatUsage, ...over })
    await client.query(insertMessage, message())
    await client.query(insertMessage, answer())
    await client.query(insertMessage, message({ role: 'assistant', content: '', status: 'stopped', usage: chatUsage2, sources: Array.from({ length: 16 }, (_, n) => ({ n })) }))
    ok('ai_chat_message 정상 삽입 (질문 · 출처 · 토큰이 있는 답 · 빈 멈춘 답 · 출처 16 — 조사 0187)')
    await rejectsBy('★ 모르는 역할(system 을 저장)', insertMessage, message({ role: 'system' }), 'ck_ai_chat_message_role')
    await rejectsBy('★ 빈 질문', insertMessage, message({ content: '   ' }), 'ck_ai_chat_message_content')
    await rejectsBy('메시지 20,001자', insertMessage, answer({ content: 'x'.repeat(20001), usage: randomUUID() }), 'ck_ai_chat_message_content', 'ai_chat_message_usage_id_fkey')
    // CHECK 는 이름 차례로 검사된다 — 겨눈 것만 어기도록 원장의 응답은 비우지 않는다(없는 id 여도 FK 는 문장 끝에 — 그 전에 CHECK 이 막는다)
    await rejectsBy('★ 출처가 배열이 아니다', insertMessage, answer({ sources: { n: 1 }, usage: randomUUID() }), 'ck_ai_chat_message_sources')
    await rejectsBy('출처 17개(조사의 상한 16 — 0187)', insertMessage, answer({ sources: Array.from({ length: 17 }, (_, n) => ({ n })), usage: randomUUID() }), 'ck_ai_chat_message_sources')
    await rejectsBy('★ 모르는 답의 상태', insertMessage, answer({ status: 'pending', usage: randomUUID() }), 'ck_ai_chat_message_status')
    await rejectsBy('답의 입력 토큰 음수', insertMessage, answer({ inT: -1, usage: randomUUID() }), 'ck_ai_chat_message_input_tokens')
    await rejectsBy('답의 출력 토큰 음수', insertMessage, answer({ outT: -1, usage: randomUUID() }), 'ck_ai_chat_message_output_tokens')
    await rejectsBy('★ 상태가 있는 질문', insertMessage, message({ status: 'completed' }), 'ck_ai_chat_message_shape')
    await rejectsBy('★ 원장을 가리키는 질문', insertMessage, message({ usage: chatUsage2 }), 'ck_ai_chat_message_shape', 'uq_ai_chat_message_usage')
    await rejectsBy('출처가 있는 질문', insertMessage, message({ sources: [{ n: 1 }] }), 'ck_ai_chat_message_shape')
    await rejectsBy('★ 상태 없는 답', insertMessage, answer({ status: null, usage: null }), 'ck_ai_chat_message_shape')
    await rejectsBy('★ 원장의 응답이 없는 답', insertMessage, answer({ usage: null }), 'ck_ai_chat_message_shape')
    await rejectsBy('★ 원장의 응답 하나에 답 둘', insertMessage, answer(), 'uq_ai_chat_message_usage')
    // 대화를 지우면 메시지도 — 원장은 남는다
    await client.query('SAVEPOINT chat_cascade')
    await client.query(`DELETE FROM ai_chat_session WHERE id = $1`, [chatSession])
    const leftMessages = (await client.query(`SELECT count(*)::int AS n FROM ai_chat_message WHERE session_id = $1`, [chatSession])).rows[0].n
    const leftUsage = (await client.query(`SELECT count(*)::int AS n FROM ai_usage WHERE id = ANY($1::uuid[])`, [[chatUsage, chatUsage2]])).rows[0].n
    await client.query('ROLLBACK TO SAVEPOINT chat_cascade')
    if (leftMessages === 0 && leftUsage === 2) ok('★ 대화를 지우면 메시지가 함께 없어지고(CASCADE) 원장은 남는다')
    else fail(`대화를 지운 뒤 메시지 ${leftMessages} · 원장 ${leftUsage}`)

    // 내 AI 지시 — 사람마다 워크스페이스마다 한 줄
    const insertSetting = `INSERT INTO ai_user_setting (workspace_id, user_id, instructions_page_id) VALUES ($1, $2, NULL)`
    await client.query(insertSetting, [wsId, userId])
    ok('ai_user_setting 정상 삽입 (지시 페이지 없음)')
    await rejectsBy('★ 같은 사람의 설정 두 줄(지시는 한 번에 하나)', insertSetting, [wsId, userId], 'ai_user_setting_pkey')
    await rejectsBy('★ 그 워크스페이스의 사람이 아닌 사람의 설정', insertSetting, [aiStranger, userId], 'fk_ai_user_setting_member')
    await rejectsBy('없는 페이지를 가리킨다', `UPDATE ai_user_setting SET instructions_page_id = $3 WHERE workspace_id = $1 AND user_id = $2`, [wsId, userId, randomUUID()], 'ai_user_setting_instructions_page_id_fkey')

    // AI Q&A(0167 · QA-1 · §3.10 [보강 QA-0] ⑤ ⑥) — 팀스페이스 범위 · @ 페이지(≤ 3 · 질문에만 · NULL 없음) · 피드백(up | down · 시각과 함께 ·
    // 답에만)
    for (const name of ['ck_ai_chat_message_mentions', 'ck_ai_chat_message_feedback', 'ck_ai_chat_message_feedback_shape']) {
      const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = 'ai_chat_message'::regclass`, [name])).rowCount
      if (has === 1) ok(`${name} 이 있다(0167)`)
      else fail(`${name} 이 ai_chat_message 에 없다(0167)`)
    }
    await client.query(insertSession, sessionRow({ scope: { kind: 'teamspace', teamspaceId: randomUUID() }, updated: '2031-01-03T00:00:00Z' }))
    ok('★ 팀스페이스 범위의 대화 정상 삽입(0167)')
    await rejectsBy('★ 팀스페이스 범위에 팀스페이스가 없다(NULL 이면 통과하는 구멍 · 0167)', insertSession, sessionRow({ scope: { kind: 'teamspace' } }), 'ck_ai_chat_session_scope')
    await rejectsBy('팀스페이스 id 가 uuid 가 아니다(0167)', insertSession, sessionRow({ scope: { kind: 'teamspace', teamspaceId: 'x' } }), 'ck_ai_chat_session_scope')
    await rejectsBy('팀스페이스 id 가 숫자(0167)', insertSession, sessionRow({ scope: { kind: 'teamspace', teamspaceId: 7 } }), 'ck_ai_chat_session_scope')
    await rejectsBy('★ 팀스페이스 범위에 페이지가 붙었다(0167)', insertSession, sessionRow({ scope: { kind: 'teamspace', teamspaceId: randomUUID(), pageId: randomUUID() } }), 'ck_ai_chat_session_scope')
    await rejectsBy('페이지 범위에 팀스페이스가 붙었다(0167)', insertSession, sessionRow({ scope: { kind: 'page', pageId: randomUUID(), teamspaceId: randomUUID() } }), 'ck_ai_chat_session_scope')
    await rejectsBy('워크스페이스 범위에 팀스페이스가 붙었다(0167)', insertSession, sessionRow({ scope: { kind: 'workspace', teamspaceId: randomUUID() } }), 'ck_ai_chat_session_scope')

    // AI 채팅 출처 여러 개(0170 · QA-4 · §3.10 [QA-4]) — {kind:'sources', pageIds, teamspaceIds} 는 둘 이상 · 10개까지 · 소문자 uuid 글 · 배열마다
    // 겹침 없음 · 두 배열 모두 · 꼴마다 열쇠 집합(섞이지 않는다) · 객체가 아닌 범위도 던지지 않고 거부한다
    {
      const fn = (await client.query(`SELECT provolatile FROM pg_proc WHERE proname = 'ai_chat_scope_sources_valid'`)).rows[0]?.provolatile
      if (fn === 'i') ok('ai_chat_scope_sources_valid 가 IMMUTABLE 이다(0170)')
      else fail(`ai_chat_scope_sources_valid 가 없거나 IMMUTABLE 이 아니다(0170) — ${fn ?? '없음'}`)
      const ids = (n) => Array.from({ length: n }, () => randomUUID())
      const sources = (pageIds, teamspaceIds, extra = {}) => ({ scope: { kind: 'sources', pageIds, teamspaceIds, ...extra }, updated: '2031-01-04T00:00:00Z' })
      await client.query(insertSession, sessionRow(sources(ids(2), [])))
      await client.query(insertSession, sessionRow(sources(ids(1), ids(1))))
      await client.query(insertSession, sessionRow(sources([], ids(2))))
      await client.query(insertSession, sessionRow(sources(ids(6), ids(4))))
      ok('★ 출처 여러 개의 대화 정상 삽입 — 페이지 둘 · 페이지 + 팀스페이스 · 팀스페이스 둘 · 합 열(0170)')
      await rejectsBy('★ 출처 열한 개(0170)', insertSession, sessionRow(sources(ids(6), ids(5))), 'ck_ai_chat_session_scope')
      await rejectsBy('★ 출처 하나뿐(하나면 page · teamspace 꼴 — 한 뜻에 한 꼴 · 0170)', insertSession, sessionRow(sources(ids(1), [])), 'ck_ai_chat_session_scope')
      await rejectsBy('출처가 하나도 없다(0170)', insertSession, sessionRow(sources([], [])), 'ck_ai_chat_session_scope')
      const twice = randomUUID()
      await rejectsBy('★ 같은 페이지가 두 번(0170)', insertSession, sessionRow(sources([twice, twice], [])), 'ck_ai_chat_session_scope')
      await rejectsBy('같은 팀스페이스가 두 번(0170)', insertSession, sessionRow(sources(ids(1), [twice, twice])), 'ck_ai_chat_session_scope')
      await rejectsBy('★ 대문자 uuid(앱은 소문자로 적는다 · 0170)', insertSession, sessionRow(sources([randomUUID().toUpperCase(), randomUUID()], [])), 'ck_ai_chat_session_scope')
      await rejectsBy('uuid 가 아닌 원소(0170)', insertSession, sessionRow(sources(['x', randomUUID()], [])), 'ck_ai_chat_session_scope')
      await rejectsBy('숫자 원소(0170)', insertSession, sessionRow(sources([7, randomUUID()], [])), 'ck_ai_chat_session_scope')
      await rejectsBy('null 원소(0170)', insertSession, sessionRow(sources([null, randomUUID(), randomUUID()], [])), 'ck_ai_chat_session_scope')
      await rejectsBy('★ 팀스페이스 배열이 없다(NULL 이면 통과하는 구멍 · 0170)', insertSession, sessionRow({ scope: { kind: 'sources', pageIds: ids(2) } }), 'ck_ai_chat_session_scope')
      await rejectsBy('페이지 목록이 배열이 아니다(0170)', insertSession, sessionRow({ scope: { kind: 'sources', pageIds: randomUUID(), teamspaceIds: ids(2) } }), 'ck_ai_chat_session_scope')
      await rejectsBy('★ 출처 여러 개에 pageId 가 섞였다(0170)', insertSession, sessionRow(sources(ids(2), [], { pageId: randomUUID() })), 'ck_ai_chat_session_scope')
      await rejectsBy('출처 여러 개에 모르는 열쇠(0170)', insertSession, sessionRow(sources(ids(2), [], { note: 'x' })), 'ck_ai_chat_session_scope')
      await rejectsBy('★ 페이지 범위에 pageIds 가 붙었다(0170)', insertSession, sessionRow({ scope: { kind: 'page', pageId: randomUUID(), pageIds: ids(2) } }), 'ck_ai_chat_session_scope')
      await rejectsBy('워크스페이스 범위에 teamspaceIds 가 붙었다(0170)', insertSession, sessionRow({ scope: { kind: 'workspace', teamspaceIds: ids(2) } }), 'ck_ai_chat_session_scope')
      await rejectsBy('범위가 글(객체가 아니면 던지지 않고 거부 · 0170)', insertSession, sessionRow({ scope: 'sources' }), 'ck_ai_chat_session_scope')
    }

    const qaUsage = randomUUID()
    await client.query(
      `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
       VALUES ($1, $2, $3, 'chat', 'completed', 'trial', 'fake-model', '2031-01-01T00:00:00Z', '2031-01-01T00:00:01Z')`,
      [qaUsage, wsId, userId],
    )
    const insertAsked = `INSERT INTO ai_chat_message (id, session_id, role, content, mentions) VALUES ($1, $2, 'user', '이 셋을 견줘 줘', $3::uuid[])`
    await client.query(insertAsked, [randomUUID(), chatSession, [randomUUID(), randomUUID(), randomUUID()]])
    const qaAnswer = randomUUID()
    await client.query(
      `INSERT INTO ai_chat_message (id, session_id, role, content, status, usage_id, feedback, feedback_at) VALUES ($1, $2, 'assistant', '답 [1]', 'completed', $3, 'up', now())`,
      [qaAnswer, chatSession, qaUsage],
    )
    await client.query(`UPDATE ai_chat_message SET feedback = 'down', feedback_at = now() WHERE id = $1`, [qaAnswer])
    await client.query(`UPDATE ai_chat_message SET feedback = NULL, feedback_at = NULL WHERE id = $1`, [qaAnswer])
    ok('★ @ 페이지 셋의 질문 · 피드백 있는 답 · 바꾸기 · 지우기 정상(0167)')
    await rejectsBy('★ @ 페이지 넷(0167)', insertAsked, [randomUUID(), chatSession, [randomUUID(), randomUUID(), randomUUID(), randomUUID()]], 'ck_ai_chat_message_mentions')
    await rejectsBy('@ 페이지에 NULL(0167)', insertAsked, [randomUUID(), chatSession, [randomUUID(), null]], 'ck_ai_chat_message_mentions')
    await rejectsBy('★ @ 페이지가 답에 붙었다(0167)', `UPDATE ai_chat_message SET mentions = ARRAY[$2::uuid] WHERE id = $1`, [qaAnswer, randomUUID()], 'ck_ai_chat_message_mentions')
    await rejectsBy('★ 모르는 피드백(0167)', `UPDATE ai_chat_message SET feedback = 'meh', feedback_at = now() WHERE id = $1`, [qaAnswer], 'ck_ai_chat_message_feedback')
    await rejectsBy('★ 시각 없는 피드백(0167)', `UPDATE ai_chat_message SET feedback = 'up' WHERE id = $1`, [qaAnswer], 'ck_ai_chat_message_feedback_shape')
    await rejectsBy('피드백 없는 피드백 시각(0167)', `UPDATE ai_chat_message SET feedback_at = now() WHERE id = $1`, [qaAnswer], 'ck_ai_chat_message_feedback_shape')
    await rejectsBy('★ 질문에 피드백(답에만 · 0167)', `INSERT INTO ai_chat_message (id, session_id, role, content, feedback, feedback_at) VALUES ($1, $2, 'user', '질문', 'up', now())`,
      [randomUUID(), chatSession], 'ck_ai_chat_message_feedback_shape')

    // 스킬의 기록(0181 · SK-3 · §3.10 [보강 SK-3] ⑦) — 질문에만 붙는다(답에 붙으면 거부) · FK 는 없다(없는 페이지 id 도 들어간다)
    {
      const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ck_ai_chat_message_skill' AND conrelid = 'ai_chat_message'::regclass`)).rowCount
      if (has === 1) ok('ck_ai_chat_message_skill 이 있다(0181)')
      else fail('ck_ai_chat_message_skill 이 ai_chat_message 에 없다(0181)')
      await client.query(`INSERT INTO ai_chat_message (id, session_id, role, content, skill_id) VALUES ($1, $2, 'user', '스킬로 정리해 줘', $3)`, [randomUUID(), chatSession, randomUUID()])
      ok('★ 스킬을 고른 질문 정상(FK 없음 — 없는 페이지 id 도 기록 · 0181)')
      await rejectsBy('★ 스킬이 답에 붙었다(0181)', `UPDATE ai_chat_message SET skill_id = $2 WHERE id = $1`, [qaAnswer, randomUUID()], 'ck_ai_chat_message_skill')
    }

    // AI Q&A 빈 결과(0168 · QA-2 · §3.10 [보강 QA-0] [QA-2]) — 공급자를 부르지 않은 답: 상태 no_sources · 출처 · 토큰이 없고 알림 글이 있다
    {
      const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ck_ai_chat_message_no_sources' AND conrelid = 'ai_chat_message'::regclass`)).rowCount
      if (has === 1) ok('ck_ai_chat_message_no_sources 이 있다(0168)')
      else fail('ck_ai_chat_message_no_sources 이 ai_chat_message 에 없다(0168)')
    }
    const emptyUsage = randomUUID()
    await client.query(
      `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
       VALUES ($1, $2, $3, 'chat', 'failed', 'trial', 'fake-model', '2031-01-01T00:00:00Z', '2031-01-01T00:00:01Z')`,
      [emptyUsage, wsId, userId],
    )
    const emptyAnswer = (over = {}) => message({ role: 'assistant', content: '찾은 페이지가 없습니다. 다른 낱말로 다시 물어 보세요.', status: 'no_sources', usage: randomUUID(), ...over })
    await client.query(insertMessage, emptyAnswer({ usage: emptyUsage }))
    ok('★ 빈 결과의 답 정상 삽입(0168 — 출처 · 토큰 없음 · 알림 글 · 원장의 응답은 failed)')
    // 겨눈 CHECK 만 어기게 — 원장의 응답은 없는 id(FK 는 CHECK 뒤)
    await rejectsBy('★ 출처가 있는 빈 결과(0168)', insertMessage, emptyAnswer({ sources: [{ n: 1, pageId: randomUUID(), title: '계획', cited: false }] }), 'ck_ai_chat_message_no_sources')
    await rejectsBy('★ 입력 토큰이 있는 빈 결과 — 불렀다는 뜻(0168)', insertMessage, emptyAnswer({ inT: 10 }), 'ck_ai_chat_message_no_sources')
    await rejectsBy('출력 토큰이 있는 빈 결과(0168)', insertMessage, emptyAnswer({ outT: 3 }), 'ck_ai_chat_message_no_sources')
    await rejectsBy('★ 알림 글이 없는 빈 결과(0168)', insertMessage, emptyAnswer({ content: '  ' }), 'ck_ai_chat_message_no_sources')
    await rejectsBy('모르는 답의 상태는 여전히(0168)', insertMessage, answer({ status: 'empty', usage: randomUUID() }), 'ck_ai_chat_message_status')

    // AI 채팅 고정 · 검색(0169 · QA-3 · §3.10 [QA-3]) — 고정 시각은 만든 시각 뒤 · 한 사람 · 한 워크스페이스에 10개까지(제약 트리거 · 문장 끝에
    // 센다) · 고정 칸의 부분 인덱스 · 검색의 pg_bigm GIN 둘(식이 질의와 같은 lower(…))
    {
      const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ck_ai_chat_session_pinned' AND conrelid = 'ai_chat_session'::regclass`)).rowCount
      if (has === 1) ok('ck_ai_chat_session_pinned 이 있다(0169)')
      else fail('ck_ai_chat_session_pinned 이 ai_chat_session 에 없다(0169)')
      const trg = (await client.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'tg_ai_chat_session_pin_limit' AND tgrelid = 'ai_chat_session'::regclass`)).rowCount
      if (trg === 1) ok('tg_ai_chat_session_pin_limit 이 있다(0169)')
      else fail('tg_ai_chat_session_pin_limit 이 ai_chat_session 에 없다(0169)')
      const INDEXES = {
        ix_ai_chat_session_pinned: /\(workspace_id, user_id, pinned_at DESC\) WHERE \(pinned_at IS NOT NULL\)/,
        ix_ai_chat_session_title_bigm: /USING gin \(lower\(title\) gin_bigm_ops\)/,
        ix_ai_chat_message_content_bigm: /USING gin \(lower\(content\) gin_bigm_ops\)/,
      }
      for (const [name, shape] of Object.entries(INDEXES)) {
        const def = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [name])).rows[0]?.indexdef ?? ''
        if (shape.test(def)) ok(`${name} 이 있다(0169)`)
        else fail(`${name} 의 모양이 틀렸다(0169) — ${def || '없음'}`)
      }
    }
    const pinSql = `UPDATE ai_chat_session SET pinned_at = $2 WHERE id = $1`
    await client.query(pinSql, [chatSession, '2031-01-05T00:00:00Z'])
    await client.query(pinSql, [chatSession, null])
    ok('★ 대화 고정 · 풀기 정상(0169)')
    await rejectsBy('★ 만든 시각보다 앞선 고정 시각(0169)', pinSql, [chatSession, '2030-12-31T00:00:00Z'], 'ck_ai_chat_session_pinned')
    {
      // 이 사람의 고정을 비우고 열 개를 채운다 — 열한 번째(넣기 · 고치기 · 한 문장의 둘)는 트리거가 막는다
      await client.query(`UPDATE ai_chat_session SET pinned_at = NULL WHERE workspace_id = $1 AND user_id = $2`, [wsId, userId])
      const insertPinned = `INSERT INTO ai_chat_session (id, workspace_id, user_id, title, created_at, updated_at, pinned_at)
                            VALUES ($1, $2, $3, '고정', '2031-01-01T00:00:00Z', '2031-01-01T00:00:00Z', $4)`
      for (let i = 0; i < 10; i += 1) await client.query(insertPinned, [randomUUID(), wsId, userId, `2031-01-02T00:00:${String(i).padStart(2, '0')}Z`])
      const loose = [randomUUID(), randomUUID()]
      for (const id of loose) await client.query(insertPinned, [id, wsId, userId, null])
      ok('★ 고정 열 개 · 고정하지 않은 대화는 몇이든 정상(0169)')
      await rejectsBy('★ 열한 번째 고정을 넣는다(0169)', insertPinned, [randomUUID(), wsId, userId, '2031-01-03T00:00:00Z'], 'tg_ai_chat_session_pin_limit')
      await rejectsBy('★ 고정하지 않은 대화를 열한 번째로 고정한다(0169)', pinSql, [loose[0], '2031-01-03T00:00:00Z'], 'tg_ai_chat_session_pin_limit')
      await client.query(`UPDATE ai_chat_session SET pinned_at = NULL WHERE workspace_id = $1 AND user_id = $2 AND pinned_at = '2031-01-02T00:00:00Z'`, [wsId, userId])
      await rejectsBy('한 문장으로 둘을 고정해 열한 개(0169 — 문장 끝에 센다)', `UPDATE ai_chat_session SET pinned_at = '2031-01-03T00:00:00Z' WHERE id = ANY($1::uuid[])`, [loose],
        'tg_ai_chat_session_pin_limit')
    }

    // AI 채팅에 붙인 파일(0171 · FI-1 · §3.10 [보강 FI-0] ① ② ③) — 읽은 글만(형식 아홉 — pdf 는 0172 · 1 ~ 20 MiB · 이름 1 ~ 255 · 글 1 ~ 204,800 · 공백만 아님) ·
    // 초안이거나 질문에 묶였다(둘이 함께) · 대화는 같은 주인 · 메시지는 같은 대화(복합 FK) · 메시지 넷 · 대화 스물 · 초안 스물(제약 트리거) ·
    // 대화를 지우면 함께
    {
      const FILE_CONSTRAINTS = {
        ai_chat_attachment: [
          'ck_ai_chat_attachment_name', 'ck_ai_chat_attachment_format', 'ck_ai_chat_attachment_bytes', 'ck_ai_chat_attachment_content',
          'ck_ai_chat_attachment_bound', 'fk_ai_chat_attachment_member', 'fk_ai_chat_attachment_session', 'fk_ai_chat_attachment_message',
        ],
        ai_chat_session: ['uq_ai_chat_session_owner'],
        ai_chat_message: ['uq_ai_chat_message_session'],
      }
      for (const [table, names] of Object.entries(FILE_CONSTRAINTS)) {
        for (const name of names) {
          const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = $2::regclass`, [name, table])).rowCount
          if (has === 1) ok(`${name} 이 있다(0171)`)
          else fail(`${name} 이 ${table} 에 없다(0171)`)
        }
      }
      const trg = (await client.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'tg_ai_chat_attachment_limits' AND tgrelid = 'ai_chat_attachment'::regclass`)).rowCount
      if (trg === 1) ok('tg_ai_chat_attachment_limits 이 있다(0171)')
      else fail('tg_ai_chat_attachment_limits 이 ai_chat_attachment 에 없다(0171)')

      await client.query(`DELETE FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2`, [wsId, userId])
      const insertFile = `INSERT INTO ai_chat_attachment (id, workspace_id, user_id, session_id, message_id, name, format, bytes, content)
                          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`
      const file = (over = {}) => {
        const f = { ws: wsId, user: userId, session: null, message: null, name: '보고서.docx', format: 'docx', bytes: 2048, content: '3분기 매출은 12% 늘었다', ...over }
        return [randomUUID(), f.ws, f.user, f.session, f.message, f.name, f.format, f.bytes, f.content]
      }
      // 질문 둘 — 이 대화의 것 · 다른 대화의 것
      const askedHere = randomUUID()
      await client.query(insertMessage, [askedHere, chatSession, 'user', '이 파일 요약', '[]', null, null, null, null])
      const otherSession = randomUUID()
      await client.query(insertSession, sessionRow({ id: otherSession, updated: '2031-01-06T00:00:00Z' }))
      const askedThere = randomUUID()
      await client.query(insertMessage, [askedThere, otherSession, 'user', '다른 대화의 질문', '[]', null, null, null, null])

      await client.query(insertFile, file())
      await client.query(insertFile, file({ session: chatSession, message: askedHere, name: '가'.repeat(255), format: 'xlsx', bytes: 20971520, content: 'x'.repeat(204800) }))
      const chars = (await client.query(`SELECT chars FROM ai_chat_attachment WHERE message_id = $1`, [askedHere])).rows[0]?.chars
      if (chars === 204800) ok('★ 붙인 파일 정상 삽입 — 초안 · 질문에 묶인 것(이름 255 · 20 MiB · 글 204,800 · 글자 수는 생성 열)(0171)')
      else fail(`붙인 파일의 글자 수가 ${chars} — 204800 이어야 한다(생성 열 · 0171)`)
      // PDF(0172 · FI-2) — 형식 아홉째로 받는다 · 그림(FI-3 전) · 대소문자가 다른 형식은 여전히 거부
      await client.query('SAVEPOINT file_pdf')
      await client.query(insertFile, file({ name: '스캔 아님.pdf', format: 'pdf', content: '[페이지 1]\n3분기 매출은 12% 늘었다' }))
      await client.query('ROLLBACK TO SAVEPOINT file_pdf')
      ok('★ PDF 형식의 붙인 파일 정상 삽입(0172)')
      await rejectsBy('★ 모르는 형식 svg(그림은 래스터 넷만 · 0173)', insertFile, file({ format: 'svg' }), 'ck_ai_chat_attachment_format')
      await rejectsBy('대문자 형식 PDF(0172)', insertFile, file({ format: 'PDF' }), 'ck_ai_chat_attachment_format')

      // 그림(0173 · FI-3 · §3.10 [FI-3]) — 그림 형식은 바이트만(글 없음 · 잘림 없음) · 글 형식은 글만 · 바이트는 1 ~ 2.5 MiB · bytes 칸과 같다 ·
      // 머리가 그 형식의 것
      for (const name of ['ck_ai_chat_attachment_kind', 'ck_ai_chat_attachment_image']) {
        const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = 'ai_chat_attachment'::regclass`, [name])).rowCount
        if (has === 1) ok(`${name} 이 있다(0173)`)
        else fail(`${name} 이 ai_chat_attachment 에 없다(0173)`)
      }
      const insertImage = `INSERT INTO ai_chat_attachment (id, workspace_id, user_id, name, format, bytes, content, truncated, image)
                           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`
      const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      const HEADS = {
        png: PNG_HEAD,
        jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
        gif: Buffer.from('GIF89a', 'latin1'),
        webp: Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WEBPVP8 ', 'latin1')]),
      }
      const picture = (over = {}) => {
        const f = { name: '그림.png', format: 'png', content: null, truncated: false, image: Buffer.concat([PNG_HEAD, Buffer.alloc(24)]), ...over }
        return [randomUUID(), wsId, userId, f.name, f.format, f.bytes ?? f.image?.length ?? 1, f.content, f.truncated, f.image]
      }
      await client.query('SAVEPOINT file_image')
      for (const [format, head] of Object.entries(HEADS)) await client.query(insertImage, picture({ format, image: Buffer.concat([head, Buffer.alloc(16)]) }))
      await client.query(insertImage, picture({ image: Buffer.concat([PNG_HEAD, Buffer.alloc(2621440 - 8)]) }))
      const imageChars = (await client.query(`SELECT count(*)::int AS n FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2 AND image IS NOT NULL AND chars IS NULL`, [wsId, userId])).rows[0].n
      await client.query('ROLLBACK TO SAVEPOINT file_image')
      if (imageChars === 5) ok('★ 그림 넷(png · jpeg · gif · webp)과 2.5 MiB 꼭 맞는 그림 정상 삽입 — 바이트만 · 글자 수는 NULL(0173)')
      else fail(`그림 정상 삽입이 ${imageChars}개 — 5 여야 한다(0173)`)
      await rejectsBy('★ 그림 형식인데 바이트가 없고 글만 있다(0173)', insertImage, picture({ content: '그림 설명', image: null, bytes: 10 }), 'ck_ai_chat_attachment_kind')
      await rejectsBy('★ 그림 형식에 글과 바이트가 함께(0173)', insertImage, picture({ content: '그림 설명' }), 'ck_ai_chat_attachment_kind')
      await rejectsBy('그림이 잘렸다고 적힌다(그림에는 잘림이 없다 · 0173)', insertImage, picture({ truncated: true }), 'ck_ai_chat_attachment_kind')
      await rejectsBy('★ 글 형식(docx)에 그림 바이트를 둔다 — 원본 바이트는 그림만(FI-0 ① · 0173)', insertImage,
        picture({ name: '보고서.docx', format: 'docx', content: '3분기 매출', image: Buffer.from('PK\u0003\u0004', 'latin1') }), 'ck_ai_chat_attachment_kind', 'ck_ai_chat_attachment_image')
      await rejectsBy('★ 글 형식에 글이 없다(content NULL · 0173)', insertImage, picture({ name: '빈.txt', format: 'text', image: null, bytes: 10 }), 'ck_ai_chat_attachment_kind')
      await rejectsBy('★ 2.5 MiB 를 넘는 그림(0173)', insertImage, picture({ image: Buffer.concat([PNG_HEAD, Buffer.alloc(2621441 - 8)]) }), 'ck_ai_chat_attachment_image')
      await rejectsBy('★ 바이트 수 칸이 실제 바이트와 다르다(0173)', insertImage, picture({ bytes: 9999 }), 'ck_ai_chat_attachment_image')
      await rejectsBy('★ png 라는데 머리가 JPEG 다(0173)', insertImage, picture({ image: Buffer.concat([HEADS.jpeg, Buffer.alloc(16)]) }), 'ck_ai_chat_attachment_image')
      await rejectsBy('★ png 라는데 SVG 의 글이다(0173)', insertImage, picture({ image: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') }),
        'ck_ai_chat_attachment_image')
      await rejectsBy('webp 라는데 RIFF 다음이 WEBP 가 아니다(WAV · 0173)', insertImage,
        picture({ format: 'webp', image: Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WAVEfmt ', 'latin1')]) }), 'ck_ai_chat_attachment_image')
      await rejectsBy('★ 0바이트 파일(0171)', insertFile, file({ bytes: 0 }), 'ck_ai_chat_attachment_bytes')
      await rejectsBy('★ 20 MiB 를 넘는 파일(0171)', insertFile, file({ bytes: 20971521 }), 'ck_ai_chat_attachment_bytes')
      await rejectsBy('빈 이름(0171)', insertFile, file({ name: '' }), 'ck_ai_chat_attachment_name')
      await rejectsBy('이름 256자(0171)', insertFile, file({ name: '가'.repeat(256) }), 'ck_ai_chat_attachment_name')
      await rejectsBy('이름의 앞뒤 공백(0171)', insertFile, file({ name: ' a.txt ' }), 'ck_ai_chat_attachment_name')
      await rejectsBy('★ 이름에 줄바꿈(제어 문자 · 0171)', insertFile, file({ name: 'a\nb.txt' }), 'ck_ai_chat_attachment_name')
      await rejectsBy('★ 공백뿐인 글(조용히 빈 글로 가지 않는다 · 0171)', insertFile, file({ content: ' \n\t ' }), 'ck_ai_chat_attachment_content')
      await rejectsBy('★ 204,801자의 글(0171)', insertFile, file({ content: 'x'.repeat(204801) }), 'ck_ai_chat_attachment_content')
      await rejectsBy('★ 대화만 있고 질문이 없다(둘이 함께 · 0171)', insertFile, file({ session: chatSession }), 'ck_ai_chat_attachment_bound')
      await rejectsBy('질문만 있고 대화가 없다(0171)', insertFile, file({ message: askedHere }), 'ck_ai_chat_attachment_bound')
      await rejectsBy('★ 다른 대화의 질문에 묶는다(메시지는 같은 대화 · 0171)', insertFile, file({ session: chatSession, message: askedThere }), 'fk_ai_chat_attachment_message')
      await rejectsBy('★ 없는 대화에 묶는다(0171)', insertFile, file({ session: randomUUID(), message: askedHere }), 'fk_ai_chat_attachment_session', 'fk_ai_chat_attachment_message')
      await rejectsBy('★ 그 워크스페이스의 사람이 아닌 사람의 파일(0171)', insertFile, file({ ws: aiStranger }), 'fk_ai_chat_attachment_member')
      // 대화는 같은 주인 — 다른 워크스페이스의 키로 이 대화를 가리키면 거부(복합 FK — 주인이 다르면 그 셋의 대화가 없다)
      await rejectsBy('★ 남의 주인으로 이 대화에 묶는다(0171)', insertFile, file({ ws: aiStranger, session: chatSession, message: askedHere }),
        'fk_ai_chat_attachment_session', 'fk_ai_chat_attachment_member')

      // 개수 — 메시지 넷(이미 하나) · 대화 스물 · 초안 스물(이미 하나)
      for (let i = 0; i < 3; i += 1) await client.query(insertFile, file({ session: chatSession, message: askedHere }))
      ok('★ 한 질문에 파일 넷 정상(0171)')
      await rejectsBy('★ 한 질문에 다섯째 파일(0171)', insertFile, file({ session: chatSession, message: askedHere }), 'tg_ai_chat_attachment_limits')
      for (let m = 0; m < 4; m += 1) {
        const asked = randomUUID()
        await client.query(insertMessage, [asked, chatSession, 'user', `질문 ${m}`, '[]', null, null, null, null])
        for (let i = 0; i < 4; i += 1) await client.query(insertFile, file({ session: chatSession, message: asked }))
      }
      ok('★ 한 대화에 파일 스물 정상(0171)')
      const askedLast = randomUUID()
      await client.query(insertMessage, [askedLast, chatSession, 'user', '스물한째', '[]', null, null, null, null])
      await rejectsBy('★ 한 대화에 스물한째 파일(0171)', insertFile, file({ session: chatSession, message: askedLast }), 'tg_ai_chat_attachment_limits')
      for (let i = 0; i < 19; i += 1) await client.query(insertFile, file())
      ok('★ 초안 스물 정상(0171)')
      await rejectsBy('★ 스물한째 초안(0171)', insertFile, file(), 'tg_ai_chat_attachment_limits')
      const draftIds = (await client.query(`SELECT id FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2 AND session_id IS NULL LIMIT 5`, [wsId, userId])).rows.map((r) => r.id)
      await rejectsBy('한 문장으로 초안 다섯을 한 질문에 묶는다(문장 끝에 센다 · 0171)',
        `UPDATE ai_chat_attachment SET session_id = $2, message_id = $3 WHERE id = ANY($1::uuid[])`, [draftIds, otherSession, askedThere], 'tg_ai_chat_attachment_limits')

      // 대화를 지우면 파일도 — 초안은 남는다
      await client.query('SAVEPOINT file_cascade')
      await client.query(`DELETE FROM ai_chat_session WHERE id = $1`, [chatSession])
      const leftBound = (await client.query(`SELECT count(*)::int AS n FROM ai_chat_attachment WHERE session_id = $1`, [chatSession])).rows[0].n
      const leftDrafts = (await client.query(`SELECT count(*)::int AS n FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2 AND session_id IS NULL`, [wsId, userId])).rows[0].n
      await client.query('ROLLBACK TO SAVEPOINT file_cascade')
      if (leftBound === 0 && leftDrafts === 20) ok('★ 대화를 지우면 붙인 파일이 함께 없어지고(CASCADE) 초안은 남는다(0171)')
      else fail(`대화를 지운 뒤 묶인 파일 ${leftBound} · 초안 ${leftDrafts}`)
      await client.query(`DELETE FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2`, [wsId, userId])

      // 페이지의 파일 · 보관(0174 · FI-4 · §3.10 [FI-4]) — 출처 둘은 함께 · 출처 FK 둘(CASCADE) · 같은 페이지 파일은 한 사람의 초안 · 한 대화에
      // 한 번(부분 UNIQUE) · 그림은 바이트가 "있다" 또는 "비웠다" · 글 형식은 비운 표지가 없다 · 비우는 것은 보낸 줄 · 올린 뒤 · 일의 종류
      for (const name of ['ck_ai_chat_attachment_source', 'ck_ai_chat_attachment_purged', 'fk_ai_chat_attachment_source_page', 'fk_ai_chat_attachment_source_file']) {
        const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = 'ai_chat_attachment'::regclass`, [name])).rowCount
        if (has === 1) ok(`${name} 이 있다(0174)`)
        else fail(`${name} 이 ai_chat_attachment 에 없다(0174)`)
      }
      {
        const SOURCE_INDEXES = {
          ux_ai_chat_attachment_draft_source: /UNIQUE INDEX .* \(workspace_id, user_id, source_file_id\) WHERE \(\(session_id IS NULL\) AND \(source_file_id IS NOT NULL\)\)/,
          ux_ai_chat_attachment_chat_source: /UNIQUE INDEX .* \(session_id, source_file_id\) WHERE \(\(session_id IS NOT NULL\) AND \(source_file_id IS NOT NULL\)\)/,
          ix_ai_chat_attachment_draft_age: /\(created_at\) WHERE \(session_id IS NULL\)/,
          ix_ai_chat_attachment_image_age: /\(created_at\) WHERE \(\(image IS NOT NULL\) AND \(session_id IS NOT NULL\)\)/,
        }
        for (const [name, shape] of Object.entries(SOURCE_INDEXES)) {
          const def = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [name])).rows[0]?.indexdef ?? ''
          if (shape.test(def)) ok(`${name} 이 있다(0174)`)
          else fail(`${name} 의 모양이 틀렸다(0174) — ${def || '없음'}`)
        }
      }
      const srcPage = randomUUID()
      const srcFile = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, 'page', 'workspace', $2, 'f4', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [srcPage, wsId],
      )
      // 둘째 파일 — 없는 페이지 프로브가 UNIQUE(같은 파일의 초안)보다 FK 에 먼저 닿게 한다
      const srcFile2 = randomUUID()
      for (const f of [srcFile, srcFile2]) {
        await client.query(
          `INSERT INTO file (id, workspace_id, region_id, storage_key, mime, size_bytes, original_name, created_at)
           VALUES ($1, $2, (SELECT region_id FROM workspace WHERE id = $2), $3, 'text/plain', 16, '메모.txt', now())`,
          [f, wsId, `probe/${f}`],
        )
      }
      const insertSourced = `INSERT INTO ai_chat_attachment (id, workspace_id, user_id, session_id, message_id, name, format, bytes, content, source_page_id, source_file_id)
                             VALUES ($1, $2, $3, $4, $5, '메모.txt', 'text', 16, '망고 납품은 금요일', $6, $7)`
      const sourced = (over = {}) => {
        const s = { id: randomUUID(), session: null, message: null, page: srcPage, file: srcFile, ...over }
        return [s.id, wsId, userId, s.session, s.message, s.page, s.file]
      }
      const sourcedDraft = randomUUID()
      await client.query(insertSourced, sourced({ id: sourcedDraft }))
      await client.query(insertSourced, sourced({ session: chatSession, message: askedHere }))
      ok('★ 페이지의 파일 정상 삽입 — 같은 파일이 초안 하나 · 대화 하나(초안과 대화는 따로 센다)(0174)')
      await rejectsBy('★ 출처 페이지만 있고 파일이 없다(둘이 함께 · 0174)', insertSourced, sourced({ file: null }), 'ck_ai_chat_attachment_source')
      await rejectsBy('출처 파일만 있고 페이지가 없다(0174)', insertSourced, sourced({ page: null }), 'ck_ai_chat_attachment_source')
      await rejectsBy('★ 없는 페이지를 출처로(0174)', insertSourced, sourced({ page: randomUUID(), file: srcFile2 }), 'fk_ai_chat_attachment_source_page')
      await rejectsBy('없는 파일을 출처로(0174)', insertSourced, sourced({ file: randomUUID() }), 'fk_ai_chat_attachment_source_file')
      await rejectsBy('★ 같은 페이지 파일을 초안에 두 번(0174)', insertSourced, sourced(), 'ux_ai_chat_attachment_draft_source')
      await rejectsBy('★ 같은 페이지 파일을 한 대화에 두 번(0174)', insertSourced, sourced({ session: chatSession, message: askedHere }), 'ux_ai_chat_attachment_chat_source')
      await rejectsBy('★ 그 파일이 있는 대화에 같은 파일의 초안을 묶는다(0174)', `UPDATE ai_chat_attachment SET session_id = $2, message_id = $3 WHERE id = $1`,
        [sourcedDraft, chatSession, askedHere], 'ux_ai_chat_attachment_chat_source')

      // 그림 바이트의 보관 — 보낸 그림은 바이트를 비우고 표지를 적을 수 있다 · 둘 다 · 둘 다 없음 · 글 형식의 표지 · 초안의 표지 · 올리기 전의 표지는 거부
      const insertKept = `INSERT INTO ai_chat_attachment (id, workspace_id, user_id, session_id, message_id, name, format, bytes, content, truncated, image, image_purged_at, created_at)
                          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10, $11, '2031-01-01T00:00:00Z')`
      const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)])
      const kept = (over = {}) => {
        const k = { session: chatSession, message: askedHere, name: '포장.png', format: 'png', bytes: PNG_BYTES.length, content: null, image: null, purged: '2031-02-01T00:00:00Z', ...over }
        return [randomUUID(), wsId, userId, k.session, k.message, k.name, k.format, k.bytes, k.content, k.image, k.purged]
      }
      await client.query('SAVEPOINT file_purged')
      await client.query(insertKept, kept())
      await client.query(insertKept, kept({ image: PNG_BYTES, purged: null }))
      await client.query('ROLLBACK TO SAVEPOINT file_purged')
      ok('★ 보낸 그림 — 바이트를 비우고 표지를 적은 줄 · 바이트가 있는 줄 정상(0174)')
      await rejectsBy('★ 비웠다는데 바이트가 남았다(0174)', insertKept, kept({ image: PNG_BYTES }), 'ck_ai_chat_attachment_kind')
      await rejectsBy('★ 그림인데 바이트도 비운 표지도 없다(0174)', insertKept, kept({ purged: null }), 'ck_ai_chat_attachment_kind')
      await rejectsBy('★ 글 형식에 비운 표지(0174)', insertKept, kept({ name: '메모.txt', format: 'text', content: '글', bytes: 3 }), 'ck_ai_chat_attachment_kind')
      await rejectsBy('★ 초안의 그림 바이트를 비운다(초안은 지운다 · 0174)', insertKept, kept({ session: null, message: null }), 'ck_ai_chat_attachment_purged')
      await rejectsBy('올리기 전에 비웠다(0174)', insertKept, kept({ purged: '2030-12-31T00:00:00Z' }), 'ck_ai_chat_attachment_purged')

      // 출처가 영구히 지워지면 사본도 함께(CASCADE) — 페이지 행을 지운다
      await client.query('SAVEPOINT file_source_cascade')
      let sourceLeft = -1
      try {
        await client.query(`DELETE FROM block WHERE id = $1`, [srcPage])
        sourceLeft = (await client.query(`SELECT count(*)::int AS n FROM ai_chat_attachment WHERE source_page_id = $1`, [srcPage])).rows[0].n
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT file_source_cascade')
      }
      if (sourceLeft === 0) ok('★ 출처 페이지를 영구히 지우면 그 사본(초안 · 대화의 것)도 함께 없어진다(CASCADE · 0174)')
      else fail(`출처 페이지를 지운 뒤 사본 ${sourceLeft}개가 남았다(0174)`)

      // 정리 작업의 일 종류
      await client.query('SAVEPOINT file_gc_kind')
      await client.query(`INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key) VALUES ($1, 'ai_chat_file_gc', now(), '{}'::jsonb, $2)`, [randomUUID(), `probe-${randomUUID()}`])
      await client.query('ROLLBACK TO SAVEPOINT file_gc_kind')
      ok('★ 일의 종류에 ai_chat_file_gc 가 있다(0174)')

      // 파일 GC(0189 · GC-1) — 일의 종류 · 시계 칸의 CHECK · 트리거
      await client.query('SAVEPOINT file_gc_job')
      await client.query(`INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key) VALUES ($1, 'file_gc', now(), '{}'::jsonb, $2)`, [randomUUID(), `probe-${randomUUID()}`])
      await client.query('ROLLBACK TO SAVEPOINT file_gc_job')
      ok('★ 일의 종류에 file_gc 가 있다(0189)')
      const gcZero = randomUUID()
      const gcHeld = randomUUID()
      for (const [f, refs] of [[gcZero, 0], [gcHeld, 1]]) {
        await client.query(
          `INSERT INTO file (id, workspace_id, region_id, storage_key, mime, size_bytes, ref_count, created_at)
           VALUES ($1, $2, (SELECT region_id FROM workspace WHERE id = $2), $3, 'image/png', 3, $4, now())`,
          [f, wsId, `probe/${f}`, refs],
        )
      }
      const gcAt = async (id) => (await client.query(`SELECT unreferenced_at FROM file WHERE id = $1`, [id])).rows[0].unreferenced_at
      if ((await gcAt(gcZero)) !== null && (await gcAt(gcHeld)) === null) ok('★ 0 으로 넣으면 시계가 서고 0 보다 크면 NULL(트리거 · 0189)')
      else fail('file.unreferenced_at 트리거가 넣을 때 시계를 세우지 않았다(0189)')
      await rejectsBy('★ 참조가 0 인데 시계가 없다(0189)', `UPDATE file SET unreferenced_at = NULL WHERE id = $1`, [gcZero], 'ck_file_unreferenced_at')
      await rejectsBy('★ 참조가 있는데 시계가 있다(0189)', `UPDATE file SET unreferenced_at = now() WHERE id = $1`, [gcHeld], 'ck_file_unreferenced_at')
      await client.query(`UPDATE file SET ref_count = 1 WHERE id = $1`, [gcZero])
      const gcHeldNow = (await gcAt(gcZero)) === null
      await client.query(`UPDATE file SET ref_count = 0 WHERE id = $1`, [gcZero])
      if (gcHeldNow && (await gcAt(gcZero)) !== null) ok('★ 0 → 1 이면 NULL · 1 → 0 이면 다시 시계가 선다(트리거 · 0189)')
      else fail('file.unreferenced_at 트리거가 0 ↔ 1 에서 어긋났다(0189)')
      await client.query(`DELETE FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2`, [wsId, userId])
    }

    // AI 모델 고르기 · 사용량 분석(0149 · AI-7 · §3.10 [보강 AI-1] ⑫) — 더한 모델(≤ 20 · 겹침 · 빈 · 공백 · NULL · 2차원) · 기본은 더한 것
    // 안 · 대화의 모델(1~200 · 공백) · 활동 기록의 인덱스 둘
    const MODEL_CONSTRAINTS = {
      workspace_ai_setting: ['ck_workspace_ai_setting_allowed', 'ck_workspace_ai_setting_default'],
      ai_chat_session: ['ck_ai_chat_session_model'],
    }
    for (const [table, names] of Object.entries(MODEL_CONSTRAINTS)) {
      for (const name of names) {
        const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = $2::regclass`, [name, table])).rowCount
        if (has === 1) ok(`${name} 이 있다`)
        else fail(`${name} 이 ${table} 에 없다`)
      }
    }
    const modelDefaults = (await client.query(`SELECT allowed_models, default_model FROM workspace_ai_setting WHERE workspace_id = $1`, [wsId])).rows[0]
    if (Array.isArray(modelDefaults?.allowed_models) && modelDefaults.allowed_models.length === 0 && modelDefaults.default_model === null) {
      ok('★ workspace_ai_setting 기본 — 더한 모델 없음 · 기본 자동(NULL)')
    } else fail(`workspace_ai_setting 의 모델 기본값이 틀렸다 — ${JSON.stringify(modelDefaults)}`)
    const setModels = `UPDATE workspace_ai_setting SET allowed_models = $2::text[], default_model = $3 WHERE workspace_id = $1`
    await client.query(setModels, [wsId, ['fake-model-large', 'm'.repeat(200)], 'fake-model-large'])
    await client.query(setModels, [wsId, Array.from({ length: 20 }, (_, i) => `m${i}`), 'm19'])
    await client.query(setModels, [wsId, [], null])
    ok('workspace_ai_setting 모델 정상 (더한 둘 · 200자 · 20개 · 기본이 더한 것 · 비움)')
    await rejectsBy('★ 더한 모델 21개', setModels, [wsId, Array.from({ length: 21 }, (_, i) => `m${i}`), null], 'ck_workspace_ai_setting_allowed')
    await rejectsBy('★ 같은 모델을 두 번', setModels, [wsId, ['a', 'a'], null], 'ck_workspace_ai_setting_allowed')
    await rejectsBy('빈 모델 id', setModels, [wsId, [''], null], 'ck_workspace_ai_setting_allowed')
    await rejectsBy('모델 id 의 앞 공백', setModels, [wsId, [' a'], null], 'ck_workspace_ai_setting_allowed')
    await rejectsBy('모델 id 201자', setModels, [wsId, ['m'.repeat(201)], null], 'ck_workspace_ai_setting_allowed')
    await rejectsBy('★ NULL 원소', setModels, [wsId, ['a', null], null], 'ck_workspace_ai_setting_allowed')
    await rejectsBy('2차원 배열', `UPDATE workspace_ai_setting SET allowed_models = '{{a,b},{c,d}}'::text[] WHERE workspace_id = $1`, [wsId], 'ck_workspace_ai_setting_allowed')
    await rejectsBy('★ 기본이 더한 모델 밖', setModels, [wsId, ['a'], 'b'], 'ck_workspace_ai_setting_default')
    await rejectsBy('더한 것 없이 기본만', setModels, [wsId, [], 'a'], 'ck_workspace_ai_setting_default')

    // 자동 채우기 큐의 멈춤(AF-2 · 0165) — 멈춘 때와 한도는 함께 있거나 함께 없다 · 한도는 넷
    const setHold = `UPDATE workspace_ai_setting SET autofill_hold_until = $2, autofill_hold_limit = $3 WHERE workspace_id = $1`
    for (const limit of ['daily', 'window', 'month', 'trial']) await client.query(setHold, [wsId, new Date(), limit])
    await client.query(setHold, [wsId, null, null])
    ok('workspace_ai_setting 의 자동 채우기 멈춤 정상 (한도 넷 · 풀림)(0165)')
    await rejectsBy('★ 멈춘 때만 있고 한도가 없다(0165)', setHold, [wsId, new Date(), null], 'ck_workspace_ai_setting_autofill_hold')
    await rejectsBy('한도만 있고 멈춘 때가 없다(0165)', setHold, [wsId, null, 'daily'], 'ck_workspace_ai_setting_autofill_hold')
    await rejectsBy('★ 모르는 한도(0165)', setHold, [wsId, new Date(), 'weekly'], 'ck_workspace_ai_setting_autofill_hold')

    const insertSessionModel = `INSERT INTO ai_chat_session (id, workspace_id, user_id, title, model) VALUES ($1, $2, $3, '모델', $4)`
    await client.query(insertSessionModel, [randomUUID(), wsId, userId, 'fake-model-large'])
    await client.query(insertSessionModel, [randomUUID(), wsId, userId, null])
    await client.query(insertSessionModel, [randomUUID(), wsId, userId, 'm'.repeat(200)])
    ok('ai_chat_session.model 정상 (모델 · 자동 NULL · 200자)')
    await rejectsBy('★ 대화의 모델이 빈 글', insertSessionModel, [randomUUID(), wsId, userId, ''], 'ck_ai_chat_session_model')
    await rejectsBy('대화의 모델 앞뒤 공백', insertSessionModel, [randomUUID(), wsId, userId, ' m '], 'ck_ai_chat_session_model')
    await rejectsBy('대화의 모델 201자', insertSessionModel, [randomUUID(), wsId, userId, 'm'.repeat(201)], 'ck_ai_chat_session_model')

    for (const [index, cols] of [['ix_ai_usage_recent', 'workspace_id, created_at DESC, id DESC'], ['ix_ai_usage_user_recent', 'workspace_id, user_id, created_at DESC, id DESC']]) {
      const def = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [index])).rows[0]?.indexdef ?? ''
      if (def.includes(`(${cols})`)) ok(`${index} — 활동 기록(최근 것부터 · 키셋)`)
      else fail(`${index} 가 (${cols}) 가 아니다 — ${def || '없다'}`)
    }
  }
}
