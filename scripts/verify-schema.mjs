#!/usr/bin/env node
/**
 * 마이그레이션된 스키마가 정본과 일치하는지, 그리고 불변식이 실제로 막는지 확인한다.
 *
 *   npm run db:verify:schema
 *
 * "테이블이 생겼다"가 아니라 "제약이 실제로 거부하는가"를 본다.
 * CHECK 을 걸어놓고 동작을 확인하지 않으면 걸지 않은 것과 같다.
 */

import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import pg from 'pg'

function loadEnv(file = '.env') {
  if (!existsSync(file)) return {}
  const out = {}
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/i)
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  return out
}

const env = { ...loadEnv(), ...process.env }
const client = new pg.Client({
  connectionString: env.DATABASE_URL ?? 'postgresql://notion:notion_dev_only@localhost:5432/notion',
  connectionTimeoutMillis: 5000,
})

// 마이그레이션을 추가하면 여기도 함께 갱신한다. 빠뜨리면 그 테이블은
// 누가 지워도 검증이 통과한다 — 0004 의 level_capability 가 실제로 그랬다.
const EXPECTED_TABLES = [
  'auth_event', 'block', 'credential', 'doc_snapshot', 'doc_update',
  'group', 'group_member', 'level_capability',
  'mfa_backup_code', 'mfa_method', 'organization', 'otp_challenge',
  'page_version', 'region',
  'acl_entry', 'block_acl_meta', 'favorite', 'file', 'recent_visit', 'search_document',
  // W8-a DB 코어 (0013)
  'database', 'data_source', 'database_data_source', 'property', 'select_option',
  'page', 'page_property_value', 'relation_edge',
  // W8-b 뷰 (0015)
  'view', 'view_property', 'filter_operator',
  // 코멘트 1조각 (0018)
  'discussion', 'comment', 'reaction',
  // 코멘트 3조각 — 활동 · 구독 · 알림 (0020)
  'activity_event', 'subscription', 'notification',
  // 코멘트 5a조각 — 멘션의 역인덱스 (0021)
  'link_edge',
  // 보드 4a조각 — 뷰별 · 그룹별 수동 순서 (0022)
  'row_position',
  // 보드 4c-1조각 — status 의 세 범주 (0023)
  'status_group',
  // Teamspace · 게스트 · 그룹 7c-1조각 (0028)
  'teamspace', 'teamspace_member',
  // 접근 요청 7e-1조각 (0033)
  'access_request',
  // 잠금 7f-1조각 (0034)
  'node_lock',
  // 정책 7g-2조각 (0036)
  'security_policy',
  // 행의 레이아웃 8f-2조각 (0044)
  'page_layout', 'layout_tab', 'layout_module',
  // 설정 값 표 8h조각 (0045)
  'setting_value',
  // 요금제 · 엔타이틀먼트 · 결제 구독 8k-1조각 (0047)
  'plan', 'plan_entitlement', 'billing_subscription',
  // 개인 필터 · 정렬 2h-1조각 (0059)
  'view_user_override',
  // 수식 속성의 의존 그래프 2i-2조각 (0060)
  'property_dependency',
  // 수식 값의 캐시 2j-2조각 (0062)
  'derived_value',
  // 레이아웃의 직전 버전 3e-1조각 (0066)
  'page_layout_history',
  // 공용 스케줄러 4a-1조각 (0068)
  'scheduled_job',
  // 리마인더 4c-1조각 (0072)
  'reminder',
  // 사이트 주소 6c-1조각 (0093)
  'site_domain',
  // 폼 7a-1조각 (0094) · 7a-2a조각 (0095)
  'form_view', 'form_question', 'form_submission_meta',
  // 커스텀 이모지 7c-1조각 (0096)
  'custom_emoji',
  // 제안 메타 SG-2조각 (0140)
  'suggestion',
  // 공개 API 의 개인 토큰 API-1 (0145)
  'api_token',
  // 공개 API 의 파일 올리기 세션 API-7 (0150)
  'api_file_upload',
  // 공개 API 의 웹훅 구독 · 아웃박스 API-8 (0151)
  'api_webhook_subscription', 'api_webhook_event',
  // MCP 서버의 도구 호출 기록 MC-1 (0177)
  'mcp_tool_call',
  // 표의 변경 기록 RT-1 (0153)
  'data_source_change', 'data_source_change_floor',
  // 개인 뷰 상태 · 지운 속성의 조건을 뺀 알림 RT-3 (0154)
  'view_personal_change', 'view_filter_notice', 'view_filter_notice_seen',
  // AI 1차 기반 AI-1 (0146)
  'workspace_ai_setting', 'ai_usage', 'ai_grant', 'ai_daily_usage',
  // AI 채팅 · 내 AI 지시 AI-6 (0148)
  'ai_chat_session', 'ai_chat_message', 'ai_user_setting',
  // AI 로 데이터베이스 만들기의 제안 · 적용 기록 BA-1 (0185)
  'ai_build_run',
  // 관리 역할 AR-1 (0192)
  'admin_role',
  // AI 채팅에 붙인 파일 FI-1 (0171)
  'ai_chat_attachment',
  // 조회 분석 VA-1 (0161)
  'page_view', 'page_view_opt_out',
  // 편집 수 VA-3 (0162)
  'page_edit',
  // 검색 기록 VA-5 (0163)
  'search_query',
  'schema_migration', 'scim_token', 'session_policy', 'sso_config',
  'user', 'user_email', 'user_session',
  'workspace', 'workspace_invite', 'workspace_member',
]

/** 파티션은 부모 테이블 하나로 센다. doc_update_p00..p15 · activity_event_YYYY 를 매번 나열하지 않는다. */
const PARTITION_RE = /^(doc_update_p\d+|activity_event_(\d{4}|default))$/
const EXPECTED_TYPES = [
  'block_lifecycle', 'block_parent_type', 'moderation_state', 'origin_kind',
  'user_status', 'user_type',
  // W8-a (0013). 정본 §3.5 가 이 둘을 쓰면서 정의하지 않아 03 문서의 전수표에서 가져왔다.
  'property_type', 'option_color',
  // 보드 4c-1 (0023)
  'status_group_kind',
]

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

let failed = false
const fail = (m) => { failed = true; console.error(`  x ${m}`) }
const ok = (m) => console.log(`  o ${m}`)

/** 이 쿼리는 반드시 실패해야 한다. 성공하면 제약이 없는 것이다. */
/**
 * 불변식이 거부했다고 볼 오류 코드 — 무결성 위반(23xxx: CHECK · UNIQUE · FK · NOT NULL · 트리거의 23514) · ENUM 의 모르는 값(22P02) ·
 * 트리거의 RAISE(P0001 — R3). 그 밖(42703 없는 컬럼 · 42601 문법 · 42P01 없는 표 …)은 **프로브의 오타**라 거부로 세지 않는다 — 셌더라면
 * 불변식이 없어도 통과하는 검사가 된다. 10n-25 의 스키마 반사실이 지연 프로브에서 같은 약점(42704 를 거부로 셈)을 찾았다(HANDOFF §3.3-500).
 */
const REJECTION_CODE = /^(23[0-9A-Z]{3}|22P02|P0001)$/

async function mustReject(label, sql, params = []) {
  await client.query('SAVEPOINT probe')
  try {
    await client.query(sql, params)
    await client.query('ROLLBACK TO SAVEPOINT probe')
    fail(`${label} — 거부되어야 하는데 통과했다`)
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT probe')
    if (REJECTION_CODE.test(String(e.code))) ok(`${label} — 거부됨 (${e.code})`)
    else fail(`${label} — 불변식이 아닌 까닭으로 떨어졌다 (${e.code} ${String(e.message).split('\n')[0]})`)
  }
}

try {
  await client.connect()
} catch (e) {
  console.error(`\nPostgres 접속 실패: ${e.message.split('\n')[0]}`)
  console.error('\n컨테이너가 떠 있는지 확인하세요: npm run db:up\n')
  process.exit(1)
}

try {
  console.log('\n[1] 테이블')
  {
    const { rows } = await client.query(`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
    `)
    const got = new Set(rows.map((r) => r.tablename))
    const missing = EXPECTED_TABLES.filter((t) => !got.has(t))
    const extra = [...got].filter((t) => !EXPECTED_TABLES.includes(t) && !PARTITION_RE.test(t))
    if (missing.length) fail(`누락: ${missing.join(', ')}`)
    else ok(`${EXPECTED_TABLES.length}개 전부 존재`)
    if (extra.length) console.log(`  · 목록 밖: ${extra.join(', ')}`)

    // 파티션 수가 줄면 그 해시 구간의 본문이 저장되지 않는다 — 조용히 실패한다.
    const parts = [...got].filter((t) => /^doc_update_p\d+$/.test(t))
    if (parts.length === 16) ok('doc_update 해시 파티션 16개')
    else fail(`doc_update 파티션이 ${parts.length}개다 (16개여야 함)`)
  }

  console.log('\n[2] ENUM 타입')
  {
    const { rows } = await client.query(`
      SELECT typname FROM pg_type WHERE typtype = 'e' ORDER BY typname
    `)
    const got = new Set(rows.map((r) => r.typname))
    const missing = EXPECTED_TYPES.filter((t) => !got.has(t))
    if (missing.length) fail(`누락: ${missing.join(', ')}`)
    else ok(`${EXPECTED_TYPES.length}개 전부 존재`)
  }

  console.log('\n[3] 뷰')
  for (const view of ['workspace_seat_count', 'live_block']) {
    const { rows } = await client.query(
      `SELECT count(*)::int AS n FROM pg_views WHERE schemaname = 'public' AND viewname = $1`,
      [view],
    )
    if (rows[0].n === 1) ok(view)
    else fail(`${view} 없음`)
  }

  console.log('\n[4] 불변식이 실제로 막는가')
  await client.query('BEGIN')

  const orgId = randomUUID()
  const wsId = randomUUID()
  const userId = randomUUID()
  const emailId = randomUUID()

  // 정상 경로가 먼저 통과해야 한다. 안 되면 아래 거부 테스트는 의미가 없다.
  await client.query(
    `INSERT INTO organization (id, name, created_at) VALUES ($1,'테스트조직', now())`, [orgId],
  )
  await client.query(
    `INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1,'테스트',$2, now())`,
    [wsId, 'local'],
  )
  ok('workspace 생성 (region_id=local)')

  // user + user_email 을 같은 트랜잭션에서 — 순환 FK 가 DEFERRABLE 이어야 통과한다
  await client.query(
    `INSERT INTO "user" (id, name, primary_email_id, created_at) VALUES ($1,'홍길동',$2, now())`,
    [userId, emailId],
  )
  await client.query(
    `INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at)
     VALUES ($1,$2,'Test@Example.COM', now(), true, now())`,
    [emailId, userId],
  )
  ok('user + user_email 순환 FK — DEFERRABLE 로 같은 트랜잭션에서 삽입 성공')

  // citext: 대소문자 무시 조회
  {
    const { rows } = await client.query(
      `SELECT count(*)::int AS n FROM user_email WHERE email = 'test@example.com'`,
    )
    if (rows[0].n === 1) ok('citext — 대소문자 무시 조회 동작')
    else fail('citext 조회 실패')
  }

  await mustReject(
    'A2 미인증 이메일을 primary 로',
    `INSERT INTO user_email (id, user_id, email, is_primary, added_at)
     VALUES ($1,$2,'unverified@example.com', true, now())`,
    [randomUUID(), userId],
  )

  await mustReject(
    'A1 primary 이메일 2개',
    `INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at)
     VALUES ($1,$2,'second@example.com', now(), true, now())`,
    [randomUUID(), userId],
  )

  // 검증된 행으로 넣는다 — 미검증이면 아래 AC-0 ① 의 CHECK 이 먼저 막아 UNIQUE 를 보지 못한다
  await mustReject(
    '전역 이메일 중복',
    `INSERT INTO user_email (id, user_id, email, verified_at, added_at)
     VALUES ($1,$2,'TEST@example.com', now(), now())`,
    [randomUUID(), userId],
  )

  // [보강 AC-0] ① 미검증 주소는 user_email 에 들지 않는다 — 확인 대기는 otp_challenge(email_verify) 에만 (0157)
  await mustReject(
    'AC-0 ① 미검증 별칭 행',
    `INSERT INTO user_email (id, user_id, email, added_at)
     VALUES ($1,$2,'pending-alias@example.com', now())`,
    [randomUUID(), userId],
  )
  await mustReject(
    'AC-0 ① 계정 없는 이메일 확인 대기',
    `INSERT INTO otp_challenge (id, purpose, email, user_id, code_hash, expires_at, created_at)
     VALUES ($1,'email_verify','pending-alias@example.com', NULL, '', now(), now())`,
    [randomUUID()],
  )
  {
    await client.query(
      `INSERT INTO otp_challenge (id, purpose, email, user_id, code_hash, expires_at, created_at)
       VALUES ($1,'email_verify','pending-alias@example.com', $2, '', now() + interval '10 minutes', now())`,
      [randomUUID(), userId],
    )
    await client.query(
      `INSERT INTO user_email (id, user_id, email, verified_at, added_at) VALUES ($1,$2,'verified-alias@example.com', now(), now())`,
      [randomUUID(), userId],
    )
    ok('AC-0 ① 계정의 확인 대기 · 검증된 별칭(대표 아님)은 들어간다')
  }

  // [보강 AC-0] ⑥ 대표 주소는 자기 행만 — 복합 FK 는 지연이라 그 자리에서 검사하게 한 뒤 남의 행을 가리켜 본다(0157)
  {
    const otherUser = randomUUID()
    const otherEmail = randomUUID()
    await client.query(`INSERT INTO "user" (id, name, primary_email_id, created_at) VALUES ($1,'다른 사람',$2, now())`, [otherUser, otherEmail])
    await client.query(
      `INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at) VALUES ($1,$2,'other-ac0@example.com', now(), true, now())`,
      [otherEmail, otherUser],
    )
    await client.query('SAVEPOINT probe')
    try {
      await client.query('SET CONSTRAINTS user_primary_email_own_fk IMMEDIATE')
      await client.query(`UPDATE "user" SET primary_email_id = $2 WHERE id = $1`, [userId, otherEmail])
      await client.query('ROLLBACK TO SAVEPOINT probe')
      fail('AC-0 ⑥ 대표 주소가 남의 행 — 거부되어야 하는데 통과했다')
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT probe')
      // 그 제약 이름으로 떨어져야 거부다 — 제약이 없으면 `SET CONSTRAINTS` 의 42704 도 "떨어졌다"로 보인다(10n-25 와 같은 함정)
      if (e.code === '23503' && e.constraint === 'user_primary_email_own_fk') ok('AC-0 ⑥ 대표 주소가 남의 행 — 거부됨 (23503 user_primary_email_own_fk)')
      else fail(`AC-0 ⑥ 대표 주소가 남의 행 — 다른 까닭으로 떨어졌다 (${e.code} ${e.constraint ?? ''} ${String(e.message).split('\n')[0]})`)
    }
    await client.query('SET CONSTRAINTS user_primary_email_own_fk DEFERRED')
  }

  // [보강 AC-0] ⑭ [AC-3] 세션의 기기 표시는 해시만(판 8 UUID) · 아는 기기를 묻는 부분 색인 (0158)
  {
    const insertSession = `INSERT INTO user_session (id, user_id, token_hash, auth_method, device_id, created_at, last_seen_at, expires_at)
                           VALUES ($1, $2, $3, 'login_code', $4, now(), now(), now() + interval '1 day')`
    await mustReject('AC-3 기기 표시가 날 UUID(판 4 — 쿠키 원문을 그대로 넣었다)', insertSession, [randomUUID(), userId, randomUUID(), randomUUID()])
    await client.query(insertSession, [randomUUID(), userId, randomUUID(), '5f0c3b1e-2a4d-8e6f-9a1b-3c5d7e9f0a2b'])
    await client.query(insertSession, [randomUUID(), userId, randomUUID(), null])
    ok('AC-3 판 8 기기 표시 · 기기 표시 없는 세션은 들어간다')
    const device = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_user_session_device'`)).rows[0]?.indexdef ?? ''
    if (/\(user_id, device_id\)/.test(device) && /WHERE \(device_id IS NOT NULL\)/.test(device)) ok('ix_user_session_device — 기기 표시가 있는 행만의 (user_id, device_id) 색인')
    else fail(`ix_user_session_device 가 틀렸다 — ${device || '없다'}`)
  }

  // [보강 FX-23] 블록 · 페이지를 가리키는 외래 키에는 모두 색인이 있다 (0216) — 없으면 블록 하나를 지울 때마다 그 표를 처음부터 끝까지 읽는다
  {
    const bare = (
      await client.query(
        `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
           FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
          WHERE c.contype = 'f' AND c.conparentid = 0 AND c.confrelid IN ('block'::regclass, 'page'::regclass)
            AND NOT EXISTS (SELECT 1 FROM pg_index i
                             WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1]
                               AND (i.indpred IS NULL OR pg_get_expr(i.indpred, i.indrelid) = format('(%I IS NOT NULL)', a.attname)))
          ORDER BY 1, 2`,
      )
    ).rows
    if (bare.length === 0) ok('FX-23 블록 · 페이지를 가리키는 외래 키마다 색인이 있다')
    else fail(`FX-23 색인 없는 외래 키 — ${bare.map((r) => `${r.tbl}.${r.col}`).join(' · ')}`)
  }

  await mustReject(
    'U3 is_managed 인데 org 없음',
    `INSERT INTO "user" (id, name, is_managed, created_at) VALUES ($1,'관리자계정', true, now())`,
    [randomUUID()],
  )

  await mustReject(
    'workspace.trash_days 범위 밖(0)',
    `INSERT INTO workspace (id, name, region_id, trash_days, created_at)
     VALUES ($1,'나쁜값','local', 0, now())`,
    [randomUUID()],
  )

  await mustReject(
    '없는 region 참조',
    `INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1,'유령','mars', now())`,
    [randomUUID()],
  )

  await mustReject(
    'C-14 is_temporary 인데 expires_at 없음',
    `INSERT INTO workspace_member (workspace_id, user_id, role, is_temporary, status)
     VALUES ($1,$2,'member', true, 'active')`,
    [wsId, userId],
  )

  await mustReject(
    'C-14 is_temporary 인데 role<>member',
    `INSERT INTO workspace_member (workspace_id, user_id, role, is_temporary, expires_at, status)
     VALUES ($1,$2,'owner', true, now() + interval '1 day', 'active')`,
    [wsId, userId],
  )

  await mustReject(
    '초대 kind=email 인데 email 없음',
    `INSERT INTO workspace_invite (id, workspace_id, kind, role, created_by, created_at)
     VALUES ($1,$2,'email','member',$3, now())`,
    [randomUUID(), wsId, userId],
  )

  // ── file (0009 / 정본 §3.10) ───────────────────────────────────────
  const fileRow = (extra = {}) => {
    const row = {
      id: randomUUID(), workspace_id: wsId, region_id: 'local',
      storage_key: `probe/${randomUUID()}`, mime: 'image/png', size_bytes: 10,
      original_name: 'a.png', ref_count: 0, ...extra,
    }
    return [row.id, row.workspace_id, row.region_id, row.storage_key, row.mime,
            row.size_bytes, row.original_name, row.ref_count]
  }
  const insertFile = `INSERT INTO file (id, workspace_id, region_id, storage_key, mime,
                        size_bytes, original_name, ref_count, created_at)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())`

  await mustReject('FS1 ref_count 음수', insertFile, fileRow({ ref_count: -1 }))
  await mustReject('file size_bytes 음수', insertFile, fileRow({ size_bytes: -1 }))
  await mustReject('file storage_key 빈 문자열', insertFile, fileRow({ storage_key: '' }))
  await mustReject(
    'F-12-09 파일명 900바이트 초과 (글자 수가 아니라 바이트)',
    insertFile,
    // 한글은 글자당 3바이트다. 301자 = 903바이트 — 글자 수로 세면 통과해 버린다.
    fileRow({ original_name: '가'.repeat(301) }),
  )
  await mustReject('file 없는 region 참조', insertFile, fileRow({ region_id: 'nowhere-1' }))

  const dupKey = `probe/${randomUUID()}`
  await client.query(insertFile, fileRow({ storage_key: dupKey }))
  await mustReject('같은 storage_key 두 번 — 덮어썼다는 뜻이다', insertFile, fileRow({ storage_key: dupKey }))

  // ── ACL (W6-b) ──────────────────────────────────────────────────────
  //
  // 권한은 틀려도 조용하다 — 화면이 깨지지 않고, 그냥 보이면 안 될 것이 보인다.
  // 그래서 표현 가능한 규칙은 전부 CHECK 으로 올리고 여기서 거부를 확인한다.
  const aclRow = (extra = {}) => {
    const row = {
      id: randomUUID(), node_kind: 'block', node_id: randomUUID(),
      principal_type: 'workspace_everyone', principal_id: null,
      level: 'full_access', hidden_from_search: false, ...extra,
    }
    return [row.id, row.node_kind, row.node_id, row.principal_type, row.principal_id,
            row.level, row.hidden_from_search]
  }
  const insertAcl = `INSERT INTO acl_entry (id, node_kind, node_id, principal_type,
                       principal_id, level, hidden_from_search)
                     VALUES ($1,$2,$3,$4,$5,$6,$7)`

  await mustReject('A1: level=none 행은 존재하지 않는다', insertAcl, aclRow({ level: 'none' }))
  await mustReject(
    "주체가 'user' 인데 id 가 없다 — '아무 사용자나'가 되어 버린다",
    insertAcl,
    aclRow({ principal_type: 'user', principal_id: null }),
  )
  await mustReject(
    "주체가 'workspace_everyone' 인데 id 가 있다",
    insertAcl,
    aclRow({ principal_type: 'workspace_everyone', principal_id: randomUUID() }),
  )
  await mustReject(
    'hidden_from_search 는 workspace_everyone 에만 의미가 있다',
    insertAcl,
    aclRow({ principal_type: 'user', principal_id: randomUUID(), hidden_from_search: true }),
  )
  await mustReject('모르는 node_kind', insertAcl, aclRow({ node_kind: 'database' }))
  {
    const nodeId = randomUUID()
    await client.query(insertAcl, aclRow({ node_id: nodeId }))
    await mustReject(
      '같은 주체에게 두 번 부여 — 레벨 변경은 UPDATE 다',
      insertAcl,
      aclRow({ node_id: nodeId }),
    )
  }

  // P1: 절단된 노드는 머티리얼라이즈 시각이 있어야 한다. 플래그만 내리면
  //     "1명 제거"가 "전원 상실"이 된다.
  {
    const nodeId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'a0', '{}', $1,
               '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [nodeId, wsId],
    )
    await mustReject(
      'P1: 상속을 끊었는데 머티리얼라이즈 시각이 없다',
      `INSERT INTO block_acl_meta (node_id, inherits_from_parent, materialized_at)
       VALUES ($1, false, NULL)`,
      [nodeId],
    )
  }

  console.log('\n[5] 좌석 계산 (M2 / M3)')
  {
    // owner 1(활성) + guest 1(활성) + temporary 1(활성) + invited 1 => 좌석은 owner 1개만
    const u = async (name) => {
      const id = randomUUID()
      const eid = randomUUID()
      await client.query(
        `INSERT INTO "user" (id, name, primary_email_id, created_at) VALUES ($1,$2,$3, now())`,
        [id, name, eid],
      )
      await client.query(
        `INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at)
         VALUES ($1,$2,$3, now(), true, now())`,
        [eid, id, `${name}@example.com`],
      )
      return id
    }
    const owner = userId
    const guest = await u('guest1')
    const temp = await u('temp1')
    const invited = await u('invited1')

    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1,$2,'owner','active')`,
      [wsId, owner],
    )
    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1,$2,'guest','active')`,
      [wsId, guest],
    )
    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, is_temporary, expires_at, status)
       VALUES ($1,$2,'member', true, now() + interval '30 days', 'active')`,
      [wsId, temp],
    )
    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1,$2,'member','invited')`,
      [wsId, invited],
    )

    const { rows } = await client.query(
      'SELECT seats FROM workspace_seat_count WHERE workspace_id = $1', [wsId],
    )
    const seats = rows[0]?.seats ?? 0
    if (Number(seats) === 1) ok('멤버 4명(owner/guest/temp/invited) → 좌석 1 (guest·temp·invited 미소비)')
    else fail(`좌석 계산이 ${seats} — 1이어야 한다`)
  }

  console.log('\n[6] order_key 가 이진 순서로 비교되는가 (0008)')
  {
    // fractional-indexing 은 키를 `0-9 A-Z a-z` 의 이진 순서로 비교한다고 가정한다.
    // DB 기본 collation(ICU ko-KR)은 대소문자를 다르게 정렬하므로,
    // 그대로 두면 max(order_key) 가 진짜 마지막 형제를 놓치고 그 뒤에 만든 새 키가
    // 이미 존재하는 키가 되어 UNIQUE 에 걸린다. 실측 임계값은 형제 37개다.
    //
    // "COLLATE C 를 걸었다"가 아니라 "실제로 이진 순서로 나오는가"를 확인한다.
    const parentId = randomUUID()
    const sample = ['a0', 'a9', 'aA', 'aZ', 'aa', 'az', 'z0', 'Zz']
    for (const key of sample) {
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format,
                            created_at, last_edited_at)
         VALUES (gen_random_uuid(), $1, 'paragraph', 'block', $2, $3, '{}', $2,
                 '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [wsId, parentId, key],
      )
    }

    const { rows } = await client.query(
      'SELECT order_key FROM block WHERE parent_id = $1 ORDER BY order_key, id',
      [parentId],
    )
    const got = rows.map((r) => r.order_key).join(' ')
    // JS 의 문자열 비교는 UTF-16 코드 유닛 비교 = 이 문자 집합에서는 이진 순서다.
    const want = [...sample].sort().join(' ')
    if (got === want) ok(`ORDER BY order_key 가 이진 순서다 (${got})`)
    else fail(`ORDER BY order_key 가 이진 순서가 아니다\n      DB: ${got}\n      JS: ${want}`)

    const { rows: maxRows } = await client.query(
      'SELECT max(order_key) AS m FROM block WHERE parent_id = $1',
      [parentId],
    )
    const wantMax = [...sample].sort().at(-1)
    if (maxRows[0].m === wantMax) ok(`max(order_key) = ${wantMax}`)
    else fail(`max(order_key) 가 ${maxRows[0].m} — ${wantMax} 여야 한다. 새 형제 키가 기존 키와 충돌한다`)
  }

  console.log('\n[7] live_block 뷰가 실제로 걸러내는가')
  {
    // 정본 §3.4: "모든 일반 조회는 이 뷰만 본다. 개별 쿼리에서 lifecycle 조건을
    // 빼먹는 것이 1순위 버그다." 뷰가 있다는 것만으로는 부족하고 **걸러내는지**를 본다.
    const parentId = randomUUID()
    const ids = { live: randomUUID(), trashed: randomUUID(), purged: randomUUID() }

    const insert = (id, key) =>
      client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format,
                            created_at, last_edited_at)
         VALUES ($1, $2, 'page', 'block', $3, $4, '{}', $3, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, parentId, key],
      )

    await insert(ids.live, 'a0')
    await insert(ids.trashed, 'a1')
    await insert(ids.purged, 'a2')

    await client.query(
      `UPDATE block SET lifecycle='trashed', trashed_at=now(), trash_root_id=id,
                        purge_after = now() + interval '30 days'
        WHERE id = $1`,
      [ids.trashed],
    )
    await client.query(
      `UPDATE block SET lifecycle='purged', trashed_at=now(), trash_root_id=id, purged_at=now()
        WHERE id = $1`,
      [ids.purged],
    )

    const { rows } = await client.query(
      `SELECT id FROM live_block WHERE parent_id = $1 ORDER BY order_key`,
      [parentId],
    )
    const got = rows.map((r) => r.id)
    if (got.length === 1 && got[0] === ids.live) ok('live 만 보인다 (trashed · purged 제외)')
    else fail(`live_block 이 ${got.length}행을 돌려줬다 — trashed/purged 가 새고 있다`)

    // 같은 조건으로 block 을 직접 조회하면 3행이다. 뷰가 하는 일이 이것뿐이라는 확인.
    const { rows: all } = await client.query(`SELECT id FROM block WHERE parent_id = $1`, [parentId])
    if (all.length === 3) ok('block 직접 조회는 3행 — 뷰만이 필터를 건다')
    else fail(`block 직접 조회가 ${all.length}행이다 (3행이어야 한다)`)
  }

  console.log('\n[8] 검색 색인 (0012 / F-07-06)')
  {
    // 이 절이 확인하는 것은 "테이블이 생겼다"가 아니라 **트리거가 실제로 유지하는가**
    // 다. 색인의 권한 축(`perm_scope_id`)을 DB 가 따라가게 만든 것이 0012 의 핵심
    // 설계이고, 그게 동작하지 않으면 검색이 권한을 우회한다.
    const parentId = randomUUID()
    const pageId = randomUUID()
    const bodyId = randomUUID()

    const insertBlock = (id, type, parent, key, scope) =>
      client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format,
                            created_at, last_edited_at)
         VALUES ($1, $2, $3, 'block', $4, $5, '{}', $6, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, type, parent, key, scope],
      )

    await insertBlock(pageId, 'page', parentId, 'a0', pageId)

    // ① 트리거가 페이지 INSERT 에서 행을 만들었는가
    {
      const { rows } = await client.query(
        `SELECT perm_scope_id, in_trash, version, region_id, page_id, parent_id
           FROM search_document WHERE doc_id = $1`,
        [pageId],
      )
      if (rows.length !== 1) fail(`페이지를 만들었는데 색인 행이 ${rows.length}개다`)
      else if (rows[0].perm_scope_id !== pageId) fail('색인의 perm_scope_id 가 block 과 다르다')
      else if (rows[0].in_trash !== false) fail('새 페이지가 in_trash = true 로 색인됐다')
      else if (rows[0].page_id !== pageId) fail('page_id 가 doc_id 와 다르다')
      else if (rows[0].parent_id !== parentId) fail('블록 부모가 parent_id 에 안 들어갔다')
      else ok('페이지 INSERT → 색인 행 1건 (perm_scope_id · parent_id 동기)')
    }

    // ② 본문 블록은 색인 행을 만들지 않는다 (Phase 0 은 페이지 단위)
    await insertBlock(bodyId, 'paragraph', pageId, 'a0', pageId)
    {
      const { rows } = await client.query(`SELECT 1 FROM search_document WHERE doc_id = $1`, [bodyId])
      if (rows.length === 0) ok('본문 블록은 색인 행을 만들지 않는다')
      else fail('본문 블록에 색인 행이 생겼다 — 트리거의 WHEN 조건이 새고 있다')
    }

    // ③ 앱이 텍스트를 쓰고, 그 뒤 메타 변경이 텍스트를 덮지 않는가
    //    F-07-06: "본문 재색인 없이 메타만 partial update 하는 경로가 필요"
    await client.query(
      `UPDATE search_document SET title_text = '제목', body_text = '본문 내용', lang = 'ko'
        WHERE doc_id = $1`,
      [pageId],
    )
    const newScope = randomUUID()
    await insertBlock(newScope, 'page', parentId, 'a5', newScope)
    await client.query(`UPDATE block SET perm_scope_id = $2 WHERE id = $1`, [pageId, newScope])
    {
      const { rows } = await client.query(
        `SELECT title_text, body_text, perm_scope_id FROM search_document WHERE doc_id = $1`,
        [pageId],
      )
      if (rows[0].perm_scope_id !== newScope) fail('perm_scope_id 변경이 색인에 반영되지 않았다')
      else if (rows[0].title_text !== '제목' || rows[0].body_text !== '본문 내용') {
        fail('메타 갱신이 텍스트를 덮었다 — ON CONFLICT 가 텍스트 컬럼을 건드리고 있다')
      } else ok('메타만 갱신되고 title_text · body_text 는 보존된다')
    }

    // ④ tsvector GENERATED 가 제목에 weight A 를 주는가
    {
      const { rows } = await client.query(
        `SELECT tsv::text AS v FROM search_document WHERE doc_id = $1`,
        [pageId],
      )
      if (/'제목':1A/.test(rows[0].v)) ok("tsvector 가 제목에 weight A 를 준다")
      else fail(`tsvector 의 가중치가 기대와 다르다: ${rows[0].v}`)
    }

    // ⑤ 긴 본문이 색인을 깨뜨리지 않는가 — `left()` 가드가 없으면 여기서 죽는다.
    //
    //    tsvector 에는 1MB 한도가 있고 우리 본문 한도는 1MB 다(F-12-16). 자르지
    //    않으면 `string is too long for tsvector` 가 나고, GENERATED 컬럼이라
    //    그 예외가 **저장을 통째로 거부한다** — 색인 때문에 글을 잃는다.
    //
    //    ⚠ 본문은 **전부 서로 다른 토큰**이어야 한다. 같은 글자를 반복한 문자열은
    //      (공백이 없으면) 거대한 토큰 하나가 되어 Postgres 가 lexeme 을 잘라버리고,
    //      tsvector 가 작아져 한도에 닿지 않는다. 반사실로 확인했다 — 반복 문자열을
    //      쓰면 `left()` 를 빼도 이 검사가 통과해 버려 검사가 무의미해진다.
    {
      const toks = []
      for (let i = 0; i < 200_000; i += 1) {
        toks.push(
          String.fromCodePoint(0xac00 + (i % 11172)) +
            String.fromCodePoint(0xac00 + (Math.floor(i / 11172) % 11172)) +
            String.fromCodePoint(0xac00 + (Math.floor(i / 124813584) % 11172)),
        )
      }
      const huge = toks.join(' ') // 고유 토큰 20만개 / 80만 자. 자르지 않으면 한도의 3배가 넘는다
      try {
        await client.query(`UPDATE search_document SET body_text = $2 WHERE doc_id = $1`, [pageId, huge])
        ok('고유 토큰 20만개(80만 자) 본문 색인 성공 — left() 가 tsvector 1MB 한도를 막는다')
      } catch (e) {
        fail(`긴 본문이 색인을 깨뜨린다: ${e.message}`)
      }
      await client.query(`UPDATE search_document SET body_text = '본문 내용' WHERE doc_id = $1`, [pageId])
    }

    // ⑥ 휴지통 전이가 in_trash 로 따라가는가
    await client.query(
      `UPDATE block SET lifecycle='trashed', trashed_at=now(), trash_root_id=id,
                        purge_after = now() + interval '30 days' WHERE id = $1`,
      [pageId],
    )
    {
      const { rows } = await client.query(`SELECT in_trash FROM search_document WHERE doc_id = $1`, [pageId])
      if (rows[0]?.in_trash === true) ok('trashed → in_trash = true')
      else fail('휴지통으로 보냈는데 색인이 in_trash = false 다 — 지운 페이지가 검색된다')
    }

    // ⑦ 영구 삭제는 색인에서 **사라져야** 한다 (유령 결과 금지).
    //    `purged` 는 행이 남는 상태라 FK CASCADE 가 돌지 않는다 — 트리거가 지운다.
    await client.query(
      `UPDATE block SET lifecycle='purged', purged_at=now() WHERE id = $1`,
      [pageId],
    )
    {
      const { rows } = await client.query(`SELECT 1 FROM search_document WHERE doc_id = $1`, [pageId])
      if (rows.length === 0) ok('purged → 색인 행 삭제 (유령 결과 금지)')
      else fail('영구 삭제된 페이지가 색인에 남아 있다')
    }

    // ⑧ 물리 삭제는 CASCADE 로 사라지는가
    await client.query(`DELETE FROM block WHERE id = $1`, [newScope])
    {
      const { rows } = await client.query(`SELECT 1 FROM search_document WHERE doc_id = $1`, [newScope])
      if (rows.length === 0) ok('block 물리 삭제 → 색인 행 CASCADE 삭제')
      else fail('삭제된 블록의 색인 행이 남아 있다')
    }

    // ⑨ 노드 단위 색인의 불변식이 실제로 거부하는가(0108 — 페이지 · 데이터베이스 노드만 · 그 전은 페이지만)
    const anyPage = randomUUID()
    await insertBlock(anyPage, 'page', parentId, 'a9', anyPage)
    await mustReject(
      'ck_search_node_scoped: 페이지 · 데이터베이스가 아닌 색인 행',
      `UPDATE search_document SET type = 'paragraph' WHERE doc_id = $1`,
      [anyPage],
    )
    await mustReject(
      'ck_search_node_scoped: page_id <> doc_id',
      `UPDATE search_document SET page_id = $2 WHERE doc_id = $1`,
      [anyPage, parentId],
    )
  }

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

  console.log('\n[10] 협업 서버 신호 트리거 (0016 / CRDT 5c · F-05-19)')
  {
    // 권한 판정이 읽는 표에서 트리거 하나가 빠지면 그 쓰기로 회수된 연결이 계속 본문을 받는다 — 틀려도 조용하다.
    // 여기서는 있고 켜져 있는지만 본다. NOTIFY 는 커밋해야 오므로 롤백하는 이 스크립트로는 보이지 않는다 — 실제 쓰기로 신호가
    // 오는지는 src/lib/collab/change-feed.db.test.ts ① 이 본다.
    const expected = [
      ['doc_update', 'tg_collab_doc_update'],
      ['block', 'tg_collab_access_block'],
      ['acl_entry', 'tg_collab_access_acl_entry'],
      ['block_acl_meta', 'tg_collab_access_block_acl_meta'],
      ['workspace_member', 'tg_collab_access_workspace_member'],
      ['sso_config', 'tg_collab_access_sso_config'],
      ['user_session', 'tg_collab_access_user_session'],
      ['user_session', 'tg_collab_access_user_session_delete'],
      // 7a조각 — 그룹 멤버십이 판정의 입력이 됐다(0027 ③)
      ['group_member', 'tg_collab_access_group_member'],
      ['group_member', 'tg_collab_access_group_member_update'],
      ['group', 'tg_collab_access_group'],
      // 7c-1조각 — teamspace 멤버십 · 보관이 판정의 입력이 됐다(0028 ③)
      ['teamspace_member', 'tg_collab_access_teamspace_member'],
      ['teamspace_member', 'tg_collab_access_teamspace_member_update'],
      ['teamspace', 'tg_collab_access_teamspace'],
      // 7f-1조각 — 잠금이 협업 접속 판정의 입력이 됐다(0034)
      ['node_lock', 'tg_collab_access_node_lock'],
      // UP-3(0195) — 활동이 남으면 열린 업데이트 패널에 알린다(파티션 표 부모의 행 트리거)
      ['activity_event', 'tg_collab_activity_event'],
    ]
    const { rows } = await client.query(
      `SELECT c.relname AS tbl, t.tgname AS name, t.tgenabled AS enabled
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE t.tgname LIKE 'tg_collab_%' AND t.tgparentid = 0`,
    )
    const got = new Map(rows.map((r) => [`${r.tbl}.${r.name}`, r.enabled]))
    const missing = expected.filter(([tbl, name]) => got.get(`${tbl}.${name}`) !== 'O')
    if (missing.length === 0) ok(`신호 트리거 ${expected.length}개가 있고 켜져 있다`)
    else fail(`신호 트리거가 없거나 꺼져 있다: ${missing.map(([tbl, name]) => `${tbl}.${name}`).join(', ')}`)

    // 7c-3조각(0029) — 최상위 페이지는 부모만 바뀌고 경로 · 스코프가 그대로일 수 있다(teamspace 사이 이동). 트리거가 그 두 열을
    // 보는지 정의에서 본다. 실제로 신호가 오는지는 src/lib/block/move-teamspace.db.test.ts 가 본다.
    const block = await client.query(
      `SELECT pg_get_triggerdef(t.oid) AS def FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relname = 'block' AND t.tgname = 'tg_collab_access_block'`,
    )
    const def = block.rows[0]?.def ?? ''
    const watches = (col) =>
      new RegExp(`UPDATE OF [^\\n]*\\b${col}\\b[^\\n]* ON `, 'i').test(def) &&
      new RegExp(`old\\.${col} IS DISTINCT FROM new\\.${col}`, 'i').test(def)
    if (watches('parent_type') && watches('parent_id')) {
      ok('block 의 신호가 부모 이동(parent_type · parent_id)도 본다 (0029)')
    } else {
      fail(`block 의 신호가 부모 이동을 보지 않는다 — ${def}`)
    }
  }

  console.log('\n[11] 코멘트 (0018 · 0019 / §3.9 · F-05-08 · F-05-07)')
  {
    // 정상 경로가 먼저 통과해야 한다. 페이지 블록 하나를 세우고 그 위에 스레드를 연다.
    const pageId = randomUUID()
    const discussionId = randomUUID()
    const commentId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'c0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId],
    )
    await client.query(
      `INSERT INTO discussion (id, workspace_id, page_id, parent_block_id, created_by, created_at)
       VALUES ($1, $2, $3, $3, $4, now())`,
      [discussionId, wsId, pageId, userId],
    )
    await client.query(
      `INSERT INTO comment (id, discussion_id, created_by, rich_text, created_at)
       VALUES ($1, $2, $3, '[{"type":"text"}]'::jsonb, now())`,
      [commentId, discussionId, userId],
    )
    ok('스레드 + 코멘트 생성 (page_id = parent_block_id 인 페이지 스레드)')

    // 불변식 D1 — '해결됨'은 세 컬럼이 함께 움직인다.
    await mustReject(
      'D1: 누가 언제 해결했는지 없는 해결',
      `UPDATE discussion SET resolved = true WHERE id = $1`,
      [discussionId],
    )
    await mustReject(
      'D1: 해결하지 않았는데 해결자가 있다',
      `UPDATE discussion SET resolved_by = $2, resolved_at = now() WHERE id = $1`,
      [discussionId, userId],
    )

    // 불변식 D2 — 살아 있는 코멘트는 비어 있지 않다.
    await mustReject(
      'D2: 빈 코멘트',
      `INSERT INTO comment (id, discussion_id, created_by, rich_text, created_at)
       VALUES ($1, $2, $3, '[]'::jsonb, now())`,
      [randomUUID(), discussionId, userId],
    )
    await mustReject(
      'D2: rich_text 가 배열이 아니다',
      `INSERT INTO comment (id, discussion_id, created_by, rich_text, created_at)
       VALUES ($1, $2, $3, '{"text":"안녕"}'::jsonb, now())`,
      [randomUUID(), discussionId, userId],
    )

    // 불변식 D3 — 지운 코멘트는 내용을 남기지 않는다. 읽기에서 거르는 것만으로는 부족하다(0018 머리말).
    await mustReject(
      'D3: 지웠는데 내용이 남았다',
      `UPDATE comment SET deleted_at = now() WHERE id = $1`,
      [commentId],
    )

    // 반응은 PK 가 곧 2P-Set 이다(정본 §3.9).
    await client.query(
      `INSERT INTO reaction (target_kind, target_id, user_id, emoji, created_at) VALUES ('comment', $1, $2, '@', now())`,
      [commentId, userId],
    )
    await mustReject(
      '같은 (대상, 사람, 이모지)를 두 번',
      `INSERT INTO reaction (target_kind, target_id, user_id, emoji, created_at) VALUES ('comment', $1, $2, '@', now())`,
      [commentId, userId],
    )
    await mustReject(
      '반응 대상은 comment · discussion 둘뿐이다',
      `INSERT INTO reaction (target_kind, target_id, user_id, emoji, created_at) VALUES ('block', $1, $2, '@', now())`,
      [commentId, userId],
    )

    // 범위 앵커의 모양 (0019 / F-05-07). 값의 내용은 SQL 로 볼 수 없다 — 모양만 못박는다.
    {
      const anchored = randomUUID()
      const blockId = randomUUID()
      const shape = JSON.stringify({ kind: 'text_range', start: 'AQI=', end: 'AQM=', quoted_text: '인용' })
      await client.query(
        `INSERT INTO discussion (id, workspace_id, page_id, parent_block_id, anchor, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, now())`,
        [anchored, wsId, pageId, blockId, shape, userId],
      )
      ok('본문 블록에 단 범위 앵커 (parent_block_id 는 투영되지 않은 블록이어도 된다)')

      await mustReject(
        'D4: 페이지 스레드에 범위 앵커',
        `INSERT INTO discussion (id, workspace_id, page_id, parent_block_id, anchor, created_by, created_at)
         VALUES ($1, $2, $3, $3, $4::jsonb, $5, now())`,
        [randomUUID(), wsId, pageId, shape, userId],
      )
      await mustReject(
        'D5: quoted_text 없는 앵커',
        `INSERT INTO discussion (id, workspace_id, page_id, parent_block_id, anchor, created_by, created_at)
         VALUES ($1, $2, $3, $4, '{"kind":"text_range","start":"AQI=","end":"AQM="}'::jsonb, $5, now())`,
        [randomUUID(), wsId, pageId, randomUUID(), userId],
      )
      await mustReject(
        'D5: 모르는 앵커 종류',
        `INSERT INTO discussion (id, workspace_id, page_id, parent_block_id, anchor, created_by, created_at)
         VALUES ($1, $2, $3, $4, '{"kind":"block","quoted_text":"x","start":"a","end":"b"}'::jsonb, $5, now())`,
        [randomUUID(), wsId, pageId, randomUUID(), userId],
      )
    }

    // 부정 요구사항 — parent_block_id 에 FK 가 **없어야** 한다(0018 머리말).
    // 걸리는 순간 ① 방금 친 문단(아직 투영 전)에 코멘트를 달 수 없고 ② 남이 그 문단을 지우면 스레드가 조용히 사라지거나
    // 본문 저장이 막힌다. 05 F-05-07 은 "스레드는 생존"이라고 정했다.
    {
      const { rows } = await client.query(
        `SELECT conname FROM pg_constraint
          WHERE contype = 'f' AND conrelid = 'discussion'::regclass
            AND 'parent_block_id' = ANY (
                  SELECT a.attname FROM unnest(conkey) k JOIN pg_attribute a
                    ON a.attrelid = conrelid AND a.attnum = k)`,
      )
      if (rows.length === 0) ok('discussion.parent_block_id 에 FK 가 없다 — 본문 블록 행은 Y.Doc 의 투영이다')
      else fail(`discussion.parent_block_id 에 FK 가 생겼다: ${rows.map((r) => r.conname).join(', ')}`)
    }
  }

  console.log('\n[12] 활동 · 구독 · 알림 (0020 / §3.8 · F-11-07 · F-11-08)')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'n0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId],
    )
    const eventId = randomUUID()
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, block_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, $5, 'comment.created', '{"discussion_id":"x"}'::jsonb, now())`,
      [eventId, wsId, pageId, randomUUID(), userId],
    )
    ok('활동 이벤트 생성 (block_id 는 투영되지 않은 블록이어도 된다 — FK 없음)')

    // 파티션이 하나라도 빠지면 그 구간의 쓰기가 통째로 실패한다. DEFAULT 는 해가 바뀌어도 받는 마지막 방어다.
    {
      const { rows } = await client.query(
        `SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
          WHERE i.inhparent = 'activity_event'::regclass ORDER BY c.relname`,
      )
      const names = rows.map((r) => r.relname)
      const expected = ['activity_event_2026', 'activity_event_2027', 'activity_event_default']
      if (expected.every((n) => names.includes(n))) ok(`activity_event 파티션 ${names.length}개 (DEFAULT 포함)`)
      else fail(`activity_event 파티션이 부족하다: ${names.join(', ')}`)
    }

    await mustReject(
      '모르는 이벤트 종류',
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'comment.exploded', '{}'::jsonb, now())`,
      [randomUUID(), wsId, pageId, userId],
    )

    // 구독 — page_kind 가 level CHECK 의 판별자다(정본 §3.8).
    await client.query(
      `INSERT INTO subscription (id, user_id, page_id, page_kind, level, source, created_at)
       VALUES ($1, $2, $3, 'page', 'all_comments', 'auto_created', now())`,
      [randomUUID(), userId, pageId],
    )
    ok('구독 생성 (page · all_comments · auto_created)')
    await mustReject(
      '같은 사람이 같은 페이지를 두 번 구독',
      `INSERT INTO subscription (id, user_id, page_id, page_kind, level, source, created_at)
       VALUES ($1, $2, $3, 'page', 'none', 'explicit', now())`,
      [randomUUID(), userId, pageId],
    )
    await mustReject(
      'page 인데 db_item 의 레벨',
      `INSERT INTO subscription (id, user_id, page_id, page_kind, level, source, created_at)
       VALUES ($1, $2, $3, 'page', 'all_updates', 'explicit', now())`,
      [randomUUID(), randomUUID(), pageId],
    )

    // 알림 — N3: payload 를 복제하지 않고 event_ids[] 로 가리킨다.
    const notifyOne = randomUUID()
    await client.query(
      `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
       VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'comment', 'discussion:x', now())`,
      [notifyOne, userId, wsId, pageId, eventId],
    )
    ok('알림 생성 (event_ids[] 로 이벤트를 가리킨다)')
    await mustReject(
      '가리키는 이벤트가 없는 알림',
      `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
       VALUES ($1, $2, $3, $4, '{}'::uuid[], 'comment', 'discussion:x', now())`,
      [randomUUID(), userId, wsId, pageId],
    )
    await mustReject(
      '모르는 알림 종류',
      `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
       VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'carrier_pigeon', 'discussion:x', now())`,
      [randomUUID(), userId, wsId, pageId, eventId],
    )

    // 불변식 N2 — **없어야 하는 제약**이다. 같은 group_key 로 안 읽은 알림 둘이 들어가야 한다.
    try {
      await client.query(
        `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
         VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'comment_reply', 'discussion:x', now())`,
        [randomUUID(), userId, wsId, pageId, eventId],
      )
      ok('N2: 같은 group_key 로 안 읽은 알림 둘 — 저장은 개별, 병합은 조회 시점이다')
    } catch (e) {
      fail(`N2: UNIQUE(group_key) WHERE read_at IS NULL 제약이 생겼다 (${e.code})`)
    }
  }

  console.log('\n[13] 멘션 역인덱스 (0021 / §3.9 link_edge · F-07-09 · F-05-09)')
  {
    const sourcePage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'l0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [sourcePage, wsId],
    )
    const blockId = randomUUID()
    await client.query(
      `INSERT INTO link_edge (source_page_id, source_block_id, target_kind, target_id, created_at)
       VALUES ($1, $2, 'user', $3, now())`,
      [sourcePage, blockId, userId],
    )
    await client.query(
      `INSERT INTO link_edge (source_page_id, source_block_id, target_kind, target_id, created_at)
       VALUES ($1, $2, 'page', $3, now())`,
      [sourcePage, blockId, randomUUID()],
    )
    ok('사람 · 페이지 멘션 edge 생성 (source_block_id 는 투영되지 않은 블록, target 은 없는 페이지여도 된다 — FK 없음)')

    await mustReject(
      '같은 (블록, 대상)을 두 번',
      `INSERT INTO link_edge (source_page_id, source_block_id, target_kind, target_id, created_at)
       VALUES ($1, $2, 'user', $3, now())`,
      [sourcePage, blockId, userId],
    )
    await client.query(
      `INSERT INTO link_edge (source_page_id, source_block_id, target_kind, target_id, created_at)
       VALUES ($1, $2, 'group', $3, now())`,
      [sourcePage, randomUUID(), randomUUID()],
    )
    ok("대상 종류 'group' 은 받는다 (GM-1 · 0194)")
    await mustReject(
      '대상 종류는 page · user · group 셋뿐이다',
      `INSERT INTO link_edge (source_page_id, source_block_id, target_kind, target_id, created_at)
       VALUES ($1, $2, 'database', $3, now())`,
      [sourcePage, randomUUID(), randomUUID()],
    )
    await mustReject(
      "모르는 대상 종류('team')",
      `INSERT INTO link_edge (source_page_id, source_block_id, target_kind, target_id, created_at)
       VALUES ($1, $2, 'team', $3, now())`,
      [sourcePage, randomUUID(), randomUUID()],
    )
    await mustReject(
      '없는 페이지에서 나가는 edge (source_page_id FK)',
      `INSERT INTO link_edge (source_page_id, source_block_id, target_kind, target_id, created_at)
       VALUES ($1, $2, 'user', $3, now())`,
      [randomUUID(), randomUUID(), userId],
    )

    // 부정 요구사항 — source_block_id · target_id 에 FK 가 **없어야** 한다(0021 머리말 · §3.3-125 와 같은 이유).
    {
      const { rows } = await client.query(
        `SELECT conname, (SELECT array_agg(a.attname ORDER BY a.attnum) FROM unnest(conkey) k JOIN pg_attribute a
                    ON a.attrelid = conrelid AND a.attnum = k) AS cols
           FROM pg_constraint WHERE contype = 'f' AND conrelid = 'link_edge'::regclass`,
      )
      const fkCols = rows.flatMap((r) => r.cols)
      if (!fkCols.includes('source_block_id') && !fkCols.includes('target_id')) {
        ok('link_edge 의 FK 는 source_page_id 뿐이다 — 본문 블록 · 다형 대상에는 걸지 않는다')
      } else {
        fail(`link_edge 에 걸면 안 되는 FK 가 있다: ${rows.map((r) => `${r.conname}(${r.cols})`).join(', ')}`)
      }
    }
  }

  console.log('\n[14] 그룹 (0027 / §3.3 G2 · 이름 · F-06-03 · 7a조각)')
  {
    // 그룹은 판정의 입력이다(P(U)). 게스트가 살아 있는 그룹 행을 가지면 판정은 무시하지만(principalsOf), 넣는 쪽은 DB 가 막는다.
    const person = async (name, role) => {
      const id = randomUUID()
      const eid = randomUUID()
      await client.query(`INSERT INTO "user" (id, name, primary_email_id, created_at) VALUES ($1,$2,$3, now())`, [id, name, eid])
      await client.query(
        `INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at) VALUES ($1,$2,$3, now(), true, now())`,
        [eid, id, `${name}@example.com`],
      )
      if (role) {
        await client.query(`INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1,$2,$3,'active')`, [
          wsId,
          id,
          role,
        ])
      }
      return id
    }
    const memberId = await person('group_member1', 'member')
    const restrictedId = await person('group_restricted1', 'restricted_member')
    const guestId = await person('group_guest1', 'guest')
    const outsiderId = await person('group_outsider1', null)
    const groupId = randomUUID()
    await client.query(`INSERT INTO "group" (id, workspace_id, name) VALUES ($1,$2,'Design')`, [groupId, wsId])
    await client.query(`INSERT INTO group_member (group_id, user_id) VALUES ($1,$2), ($1,$3)`, [groupId, memberId, restrictedId])
    ok('멤버 · restricted_member 를 그룹에 넣기 (G3)')

    const addMember = `INSERT INTO group_member (group_id, user_id) VALUES ($1,$2)`
    await mustReject('G2: 게스트를 그룹에', addMember, [groupId, guestId])
    await mustReject('G2: 이 워크스페이스 멤버가 아닌 사람을 그룹에', addMember, [groupId, outsiderId])

    // 빠진 행은 누구의 것이든 남을 수 있다(M1 의 복원 창) — 되살리는 쪽을 막는다.
    await client.query(`INSERT INTO group_member (group_id, user_id, removed_at) VALUES ($1,$2, now())`, [groupId, guestId])
    ok('빠진 게스트 행(removed_at)은 남을 수 있다 — M1')
    await mustReject(
      'G2: 빠진 게스트 행을 UPDATE 로 되살리기',
      `UPDATE group_member SET removed_at = NULL WHERE group_id = $1 AND user_id = $2`,
      [groupId, guestId],
    )

    const addGroup = `INSERT INTO "group" (id, workspace_id, name) VALUES ($1,$2,$3)`
    await mustReject('이름: 대소문자만 다른 살아 있는 그룹', addGroup, [randomUUID(), wsId, 'DESIGN'])
    await client.query(`UPDATE "group" SET deleted_at = now() WHERE id = $1`, [groupId])
    await client.query('SAVEPOINT reuse')
    try {
      await client.query(addGroup, [randomUUID(), wsId, 'design'])
      ok('이름: 지운 그룹의 이름은 다시 쓸 수 있다 (부분 UNIQUE — §3.1-2n)')
    } catch (e) {
      fail(`지운 그룹이 이름을 붙잡았다 (${e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT reuse')
  }

  console.log('\n[15] teamspace (0028 / §3.3 · §3.4 parent_type · F-06-04 · 7c-1조각)')
  {
    // teamspace 는 트리 노드다(C-9). 멤버는 이 워크스페이스의 게스트 아닌 사람 · 살아 있는 그룹이고, 그 아래 블록은 같은
    // 워크스페이스의 teamspace 를 가리키는 페이지 · 데이터베이스다. 둘 다 다형 참조라 FK 대신 트리거가 막는다.
    const teamspaceId = randomUUID()
    const addTeamspace = `INSERT INTO teamspace (id, workspace_id, name, visibility) VALUES ($1, $2, $3, $4)`
    await client.query(addTeamspace, [teamspaceId, wsId, '제품팀', 'closed'])
    ok('teamspace 생성')
    await mustReject('보이는 범위는 open · closed · private 셋뿐이다', addTeamspace, [randomUUID(), wsId, '팀', 'secret'])

    const person = async (name, role) => {
      const id = randomUUID()
      const eid = randomUUID()
      await client.query(`INSERT INTO "user" (id, name, primary_email_id, created_at) VALUES ($1,$2,$3, now())`, [id, name, eid])
      await client.query(
        `INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at) VALUES ($1,$2,$3, now(), true, now())`,
        [eid, id, `${name}@example.com`],
      )
      if (role) {
        await client.query(`INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1,$2,$3,'active')`, [wsId, id, role])
      }
      return id
    }
    const memberId = await person('ts_member1', 'member')
    const guestId = await person('ts_guest1', 'guest')
    const outsiderId = await person('ts_outsider1', null)
    const addMember = `INSERT INTO teamspace_member (teamspace_id, principal_type, principal_id, role) VALUES ($1, $2, $3, 'member')`
    await client.query(addMember, [teamspaceId, 'user', memberId])
    ok('멤버를 teamspace 에 넣기')
    await mustReject('게스트를 teamspace 에', addMember, [teamspaceId, 'user', guestId])
    await mustReject('이 워크스페이스 멤버가 아닌 사람을 teamspace 에', addMember, [teamspaceId, 'user', outsiderId])
    await mustReject('없는 그룹을 teamspace 에', addMember, [teamspaceId, 'group', randomUUID()])
    await mustReject('역할은 owner · member 둘뿐이다',
      `INSERT INTO teamspace_member (teamspace_id, principal_type, principal_id, role) VALUES ($1, 'user', $2, 'admin')`,
      [teamspaceId, memberId])

    const addBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, 'teamspace', $4, $5, '{}', $4, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(addBlock, [randomUUID(), wsId, 'page', teamspaceId, 't0'])
    ok('teamspace 의 최상위 페이지 (parent_type=teamspace)')
    await mustReject('teamspace 바로 아래에 문단', addBlock, [randomUUID(), wsId, 'paragraph', teamspaceId, 't1'])
    await mustReject('없는 teamspace 를 부모로', addBlock, [randomUUID(), wsId, 'page', randomUUID(), 't2'])
    {
      const otherWs = randomUUID()
      const otherTeamspace = randomUUID()
      await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1,'다른 곳','local', now())`, [otherWs])
      await client.query(addTeamspace, [otherTeamspace, otherWs, '남의 팀', 'open'])
      await mustReject('다른 워크스페이스의 teamspace 를 부모로', addBlock, [randomUUID(), wsId, 'page', otherTeamspace, 't3'])
    }
  }

  console.log('\n[16] 기본 teamspace 는 보관하지 않는다 (0030 / §3.3 [보강] is_default ⑥ · F-06-04 · 7c-11조각)')
  {
    // 보관된 teamspace 로의 자동 추가는 헛돌고, 되살리는 순간 보관 중에 들어온 사람들에게 한꺼번에 열린다. 두 방향 다 막는다.
    const id = randomUUID()
    await client.query(`INSERT INTO teamspace (id, workspace_id, name, visibility, is_default) VALUES ($1, $2, '전사', 'open', true)`, [
      id,
      wsId,
    ])
    ok('기본 teamspace 생성')
    await mustReject('기본 teamspace 를 보관', `UPDATE teamspace SET archived_at = now() WHERE id = $1`, [id])
    await client.query(`UPDATE teamspace SET is_default = false, archived_at = now() WHERE id = $1`, [id])
    ok('기본을 끄면 보관된다')
    await mustReject('보관된 teamspace 를 기본으로', `UPDATE teamspace SET is_default = true WHERE id = $1`, [id])
  }

  console.log('\n[17] teamspace 노드의 부여는 page 매트릭스의 네 레벨만 (0031 / §3.3 [보강] 멤버 기본 레벨 ① · 7c-12조각)')
  {
    // 판정은 teamspace 노드의 행을 page 매트릭스로 읽는다 — database 전용 레벨(edit_content · create)은 그 아래 페이지에서 뜻이 없다.
    const id = randomUUID()
    await client.query(`INSERT INTO teamspace (id, workspace_id, name, visibility) VALUES ($1, $2, '레벨', 'closed')`, [id, wsId])
    const grant = `INSERT INTO acl_entry (id, node_kind, node_id, principal_type, principal_id, level)
                   VALUES ($1, 'teamspace', $2, 'teamspace', $2, $3)`
    await client.query(grant, [randomUUID(), id, 'comment'])
    ok('멤버 레벨 comment')
    await mustReject('teamspace 노드에 edit_content', `UPDATE acl_entry SET level = 'edit_content' WHERE node_kind = 'teamspace' AND node_id = $1`, [id])
    await mustReject('teamspace 노드에 create', `UPDATE acl_entry SET level = 'create' WHERE node_kind = 'teamspace' AND node_id = $1`, [id])
  }

  console.log('\n[18] teamspace 아이콘의 모양 (0032 / §3.3 [보강] teamspace.icon ② · 7c-14조각)')
  {
    // "이모지 한 글자"는 명령이 보고, DB 는 표현할 수 있는 부분(비지 않음 · 16 코드포인트 이하 · 공백 없음)만 막는다.
    const id = randomUUID()
    await client.query(`INSERT INTO teamspace (id, workspace_id, name, visibility, icon) VALUES ($1, $2, '아이콘', 'closed', $3)`, [
      id,
      wsId,
      '👨‍👩‍👧‍👦',
    ])
    ok('ZWJ 가족 이모지(코드포인트 7개)')
    const setIcon = `UPDATE teamspace SET icon = $2 WHERE id = $1`
    await mustReject('빈 아이콘', setIcon, [id, ''])
    await mustReject('공백이 든 아이콘', setIcon, [id, '🚀 '])
    await mustReject('16 코드포인트를 넘는 아이콘', setIcon, [id, 'x'.repeat(17)])
  }

  console.log('\n[19] 접근 요청 (0033 / §3.3 access_request · [보강] 접근 요청의 길 · §3.8 [보강] 접근 요청의 알림 · 7e-1조각)')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'r0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId],
    )
    const add = `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, requested_level, status, decided_by, decided_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`
    const first = randomUUID()
    await client.query(add, [first, wsId, 'page_access', pageId, userId, null, 'pending', null, null])
    ok('대기 중인 페이지 접근 요청')
    await mustReject('같은 (페이지, 사람, 종류)의 두 번째 대기 요청', add, [randomUUID(), wsId, 'page_access', pageId, userId, null, 'pending', null, null])
    await client.query(`UPDATE access_request SET status = 'ignored', decided_by = $2, decided_at = now() WHERE id = $1`, [first, userId])
    await client.query(add, [randomUUID(), wsId, 'page_access', pageId, userId, null, 'pending', null, null])
    ok('무시된 요청 뒤의 새 대기 요청 (부분 UNIQUE 는 pending 만 센다)')
    await mustReject('페이지가 없는 페이지 접근 요청', add, [randomUUID(), wsId, 'page_access', null, userId, null, 'pending', null, null])
    await mustReject('요청한 사람이 없는 편집 권한 요청', add, [randomUUID(), wsId, 'edit_access', pageId, null, 'edit', 'pending', null, null])
    await mustReject('결정 시각이 있는 대기 요청', add, [randomUUID(), wsId, 'edit_access', pageId, userId, 'edit', 'pending', null, new Date()])
    await mustReject('결정한 사람이 있는 대기 요청', add, [randomUUID(), wsId, 'edit_access', pageId, userId, 'edit', 'pending', userId, null])
    await mustReject('결정 시각이 없는 허락', add, [randomUUID(), wsId, 'edit_access', pageId, userId, 'edit', 'approved', userId, null])
    await mustReject('모르는 요청 종류', add, [randomUUID(), wsId, 'bribe', pageId, userId, null, 'pending', null, null])
    await mustReject('모르는 요청 레벨', add, [randomUUID(), wsId, 'edit_access', pageId, userId, 'owner', 'pending', null, null])

    const eventId = randomUUID()
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'access.requested', '{}'::jsonb, now())`,
      [eventId, wsId, pageId, userId],
    )
    await client.query(
      `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
       VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'access_requested', 'access_request:x', now())`,
      [randomUUID(), userId, wsId, pageId, eventId],
    )
    ok('접근 요청의 이벤트 · 알림 종류 (access.requested · access_requested)')

    // 페이지가 물리적으로 지워지면 요청도 간다 — 06 F-06-15 *"삭제 시 요청 자동 취소"*.
    await client.query(`DELETE FROM block WHERE id = $1`, [pageId])
    const { rows } = await client.query(`SELECT count(*)::int AS n FROM access_request WHERE node_id = $1`, [pageId])
    if (rows[0].n === 0) ok('페이지를 지우면 그 페이지의 요청도 간다 (ON DELETE CASCADE)')
    else fail(`페이지를 지웠는데 요청 ${rows[0].n}건이 남았다`)
  }

  console.log('\n[20] 잠금 (0034 / §3.3 node_lock · [보강] 잠금이 막는 것 ⑦ · X-9 · 7f-1조각)')
  {
    const addBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, 'workspace', $2, $4, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`
    const pageId = randomUUID()
    await client.query(addBlock, [pageId, wsId, 'page', `lock-${pageId}`])
    const lock = `INSERT INTO node_lock (node_id, kind, locked_by) VALUES ($1, $2, $3)`
    await mustReject('페이지에 데이터베이스 잠금', lock, [pageId, 'database', userId])
    await mustReject('모르는 잠금 종류', lock, [pageId, 'everything', userId])
    await client.query(lock, [pageId, 'page', userId])
    ok('페이지 잠금 (행이 곧 잠금이다)')
    await mustReject('같은 노드를 두 번 잠금', lock, [pageId, 'page', userId])
    await mustReject('잠금을 데이터베이스로 바꿈', `UPDATE node_lock SET kind = 'database' WHERE node_id = $1`, [pageId])
    await mustReject('모르는 잠금 범위', `UPDATE node_lock SET scope = 'everything' WHERE node_id = $1`, [pageId])

    await client.query(`DELETE FROM block WHERE id = $1`, [pageId])
    const { rows } = await client.query(`SELECT count(*)::int AS n FROM node_lock WHERE node_id = $1`, [pageId])
    if (rows[0].n === 0) ok('블록을 지우면 잠금도 간다 (ON DELETE CASCADE)')
    else fail('블록을 지웠는데 잠금이 남았다')
  }

  console.log('\n[21] 게스트의 대기 초대 (0035 / §3.2 workspace_invite · §3.3 [보강] 게스트 ⑨ · 7g-1조각)')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId, `invite-${pageId}`],
    )
    const invite = `INSERT INTO workspace_invite (id, workspace_id, kind, email, token_hash, role, created_by, created_at, page_id, page_level)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8, $9)`
    const email = `guest-${pageId}@example.com`
    const first = randomUUID()
    await client.query(invite, [first, wsId, 'email', email, randomUUID(), 'guest', userId, pageId, 'view'])
    ok('게스트 대기 초대(페이지 · 레벨)')
    await mustReject('같은 (페이지, 이메일)의 두 번째 대기 게스트 초대', invite, [randomUUID(), wsId, 'email', email, randomUUID(), 'guest', userId, pageId, 'comment'])
    await mustReject('페이지가 없는 게스트 초대', invite, [randomUUID(), wsId, 'email', `a-${email}`, randomUUID(), 'guest', userId, null, null])
    await mustReject('페이지가 있는 멤버 초대', invite, [randomUUID(), wsId, 'email', `b-${email}`, randomUUID(), 'member', userId, pageId, 'view'])
    await mustReject('게스트에게 전체 권한', invite, [randomUUID(), wsId, 'email', `c-${email}`, randomUUID(), 'guest', userId, pageId, 'full_access'])
    await mustReject('링크로 하는 게스트 초대', invite, [randomUUID(), wsId, 'link', null, randomUUID(), 'guest', userId, pageId, 'view'])
    await mustReject('모르는 초대 역할', invite, [randomUUID(), wsId, 'email', `d-${email}`, randomUUID(), 'emperor', userId, null, null])
    await client.query(`UPDATE workspace_invite SET accepted_at = now(), accepted_by_user_id = $2 WHERE id = $1`, [first, userId])
    await client.query(invite, [randomUUID(), wsId, 'email', email, randomUUID(), 'guest', userId, pageId, 'edit'])
    ok('받아들인 초대 뒤의 새 대기 게스트 초대 (부분 UNIQUE 는 열린 것만 센다)')

    await client.query(`DELETE FROM block WHERE id = $1`, [pageId])
    const { rows } = await client.query(`SELECT count(*)::int AS n FROM workspace_invite WHERE page_id = $1`, [pageId])
    if (rows[0].n === 0) ok('페이지를 지우면 그 페이지의 게스트 초대도 간다 (ON DELETE CASCADE)')
    else fail(`페이지를 지웠는데 게스트 초대 ${rows[0].n}건이 남았다`)
  }

  console.log('\n[22] 정책 · 접근 요청으로 들어온 게스트 (0036 / §3.2 security_policy · workspace_member.join_method · 7g-2조각)')
  {
    const policyWs = randomUUID()
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, '정책', 'local', now())`, [policyWs])
    await client.query(`INSERT INTO security_policy (workspace_id) VALUES ($1)`, [policyWs])
    const { rows } = await client.query(
      `SELECT allow_nonmember_page_access_request AS nonmember, allow_member_invite_guests AS invite_guests,
              require_mfa_for_guests AS mfa, who_can_add_restricted_members AS restricted
         FROM security_policy WHERE workspace_id = $1`,
      [policyWs],
    )
    const d = rows[0]
    if (d?.nonmember === true && d.invite_guests === true && d.mfa === false && d.restricted === 'owners') {
      ok('칸을 적지 않은 행은 정본의 기본값 (밖의 요청 받음 · 게스트 MFA 요구 안 함)')
    } else fail(`정책의 기본값이 정본과 다르다: ${JSON.stringify(d)}`)
    await mustReject('한 워크스페이스에 정책 행 둘', `INSERT INTO security_policy (workspace_id) VALUES ($1)`, [policyWs])
    await mustReject('없는 워크스페이스의 정책', `INSERT INTO security_policy (workspace_id) VALUES ($1)`, [randomUUID()])
    await mustReject(
      '밖의 요청 정책이 NULL',
      `UPDATE security_policy SET allow_nonmember_page_access_request = NULL WHERE workspace_id = $1`,
      [policyWs],
    )

    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status, join_method) VALUES ($1, $2, 'guest', 'active', 'access_request')`,
      [policyWs, userId],
    )
    ok('접근 요청을 허락받아 들어온 게스트 (join_method=access_request)')
    await mustReject(
      '모르는 들어온 길',
      `UPDATE workspace_member SET join_method = 'backdoor' WHERE workspace_id = $1 AND user_id = $2`,
      [policyWs, userId],
    )
  }

  console.log('\n[23] 페이지 아이콘의 모양 (0037 / §3.4 [보강] 페이지 아이콘 ② · 8c-1조각)')
  {
    // "grapheme 하나 · 이모지"는 명령이 보고(`block/page-icon.ts`), DB 는 표현할 수 있는 부분만 막는다 — 페이지 행만 · 객체 ·
    // type=emoji · 비지 않은 16 코드포인트 이하의 공백 없는 글 · 다른 키 없음.
    const addBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7::uuid[], $8, '{}'::jsonb, $9::jsonb, now(), now())`
    const pageId = randomUUID()
    await client.query(addBlock, [pageId, wsId, 'page', 'workspace', wsId, `icon-${pageId}`, [], pageId, JSON.stringify({ page_icon: { type: 'emoji', emoji: '👨‍👩‍👧‍👦' } })])
    ok('페이지에 ZWJ 가족 이모지 아이콘(코드포인트 7개)')
    const setFormat = `UPDATE block SET format = $2::jsonb WHERE id = $1`
    await client.query(setFormat, [pageId, JSON.stringify({ page_icon: { type: 'emoji', emoji: '1️⃣' }, block_color: 'red' })])
    ok('키캡 아이콘 · 다른 format 키와 함께')
    await mustReject('문자열 아이콘(노션 내부 모양)', setFormat, [pageId, JSON.stringify({ page_icon: '🌱' })])
    await mustReject('null 아이콘(지우기는 키를 뺀다)', setFormat, [pageId, JSON.stringify({ page_icon: null })])
    // 이미지(file · external)는 0039 가 넓혔다 — [25]. 노션의 내장 아이콘 세트(`custom_emoji`)는 받지 않는다(§3.2-66).
    await mustReject('모르는 아이콘 종류', setFormat, [pageId, JSON.stringify({ page_icon: { type: 'custom_emoji', id: 'x' } })])
    await mustReject('글자가 아닌 이모지', setFormat, [pageId, JSON.stringify({ page_icon: { type: 'emoji', emoji: 7 } })])
    await mustReject('빈 이모지', setFormat, [pageId, JSON.stringify({ page_icon: { type: 'emoji', emoji: '' } })])
    await mustReject('공백이 든 이모지', setFormat, [pageId, JSON.stringify({ page_icon: { type: 'emoji', emoji: '🚀 ' } })])
    await mustReject('16 코드포인트를 넘는 이모지', setFormat, [pageId, JSON.stringify({ page_icon: { type: 'emoji', emoji: 'x'.repeat(17) } })])
    await mustReject('다른 키가 붙은 아이콘', setFormat, [pageId, JSON.stringify({ page_icon: { type: 'emoji', emoji: '🌱', url: 'https://example.com' } })])
    await mustReject('본문 블록(문단)의 아이콘', addBlock, [
      randomUUID(), wsId, 'paragraph', 'block', pageId, 'a0', [pageId], pageId, JSON.stringify({ page_icon: { type: 'emoji', emoji: '🌱' } }),
    ])
  }

  console.log('\n[24] 데이터베이스 아이콘의 모양 (0038 / §3.5 [보강] 데이터베이스 아이콘 ② · 8c-3b조각)')
  {
    // 자리는 `database.icon` 이다(블록의 `format.page_icon` 은 페이지 행만 — [23]). 모양은 페이지 아이콘과 같고, 없으면 SQL NULL.
    const dbId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, `dbicon-${dbId}`],
    )
    await client.query(
      `INSERT INTO database (id, icon, created_at, updated_at) VALUES ($1, $2::jsonb, now(), now())`,
      [dbId, JSON.stringify({ type: 'emoji', emoji: '👨‍👩‍👧‍👦' })],
    )
    ok('데이터베이스에 ZWJ 가족 이모지 아이콘(코드포인트 7개)')
    const setIcon = `UPDATE database SET icon = $2::jsonb WHERE id = $1`
    await client.query(setIcon, [dbId, null])
    ok('아이콘 없음은 SQL NULL')
    await client.query(setIcon, [dbId, JSON.stringify({ type: 'emoji', emoji: '1️⃣' })])
    ok('키캡 아이콘')
    await mustReject('JSON null 아이콘(없음은 SQL NULL 하나다)', setIcon, [dbId, 'null'])
    await mustReject('문자열 아이콘', setIcon, [dbId, JSON.stringify('📚')])
    await mustReject('모르는 아이콘 종류', setIcon, [dbId, JSON.stringify({ type: 'icon', icon: { name: 'x' } })])
    await mustReject('글자가 아닌 이모지', setIcon, [dbId, JSON.stringify({ type: 'emoji', emoji: 7 })])
    await mustReject('빈 이모지', setIcon, [dbId, JSON.stringify({ type: 'emoji', emoji: '' })])
    await mustReject('공백이 든 이모지', setIcon, [dbId, JSON.stringify({ type: 'emoji', emoji: '📚 ' })])
    await mustReject('16 코드포인트를 넘는 이모지', setIcon, [dbId, JSON.stringify({ type: 'emoji', emoji: 'x'.repeat(17) })])
    await mustReject('다른 키가 붙은 아이콘', setIcon, [dbId, JSON.stringify({ type: 'emoji', emoji: '📚', url: 'https://example.com' })])
    await mustReject('데이터베이스 블록의 format.page_icon(자리는 database.icon)', `UPDATE block SET format = $2::jsonb WHERE id = $1`, [
      dbId, JSON.stringify({ page_icon: { type: 'emoji', emoji: '📚' } }),
    ])
  }

  console.log('\n[25] 이미지 아이콘의 모양 (0039 / §3.4 [보강] 페이지 아이콘 ② · §3.5 [보강] 데이터베이스 아이콘 ② · 8c-4조각)')
  {
    // 두 자리가 같은 판정 함수(`icon_shape_ok`)를 지난다 — emoji | file(file_id) | external(url). 파일이 이 워크스페이스의
    // 이미지인지는 명령이 본다(jsonb 안의 id 에 FK 를 걸 수 없다).
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId, `imgicon-${pageId}`],
    )
    const dbId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, `imgicon-db-${dbId}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    const fileIcon = { type: 'file', file_id: randomUUID() }
    const externalIcon = { type: 'external', url: 'https://example.com/icon.png?size=64' }
    const setPage = `UPDATE block SET format = $2::jsonb WHERE id = $1`
    const setDb = `UPDATE database SET icon = $2::jsonb WHERE id = $1`
    await client.query(setPage, [pageId, JSON.stringify({ page_icon: fileIcon })])
    ok('페이지에 올린 파일 아이콘')
    await client.query(setPage, [pageId, JSON.stringify({ page_icon: externalIcon, block_color: 'red' })])
    ok('페이지에 외부 이미지 아이콘 · 다른 format 키와 함께')
    await client.query(setDb, [dbId, JSON.stringify(fileIcon)])
    await client.query(setDb, [dbId, JSON.stringify(externalIcon)])
    ok('데이터베이스에 올린 파일 · 외부 이미지 아이콘')
    await client.query(setPage, [pageId, JSON.stringify({ page_icon: { type: 'emoji', emoji: '🌱' } })])
    ok('이모지는 그대로 받는다')

    const both = [
      ['file_id 가 uuid 가 아니다', { type: 'file', file_id: 'not-a-uuid' }],
      ['file_id 가 대문자 uuid(명령은 소문자로 쓴다)', { type: 'file', file_id: randomUUID().toUpperCase() }],
      ['file_id 가 글이 아니다', { type: 'file', file_id: 7 }],
      ['파일 아이콘에 다른 키', { ...fileIcon, url: 'https://example.com/a.png' }],
      ['javascript: 주소', { type: 'external', url: 'javascript:alert(1)' }],
      ['상대 주소', { type: 'external', url: '/api/workspaces/x/files/y/content' }],
      ['공백이 든 주소', { type: 'external', url: 'https://example.com/a b.png' }],
      ['2048자를 넘는 주소', { type: 'external', url: `https://example.com/${'a'.repeat(2048)}` }],
      ['외부 아이콘에 다른 키', { ...externalIcon, file_id: fileIcon.file_id }],
      ['노션 API 의 중첩 모양({external:{url}})', { type: 'external', external: { url: 'https://example.com/a.png' } }],
    ]
    for (const [label, icon] of both) {
      await mustReject(`페이지 — ${label}`, setPage, [pageId, JSON.stringify({ page_icon: icon })])
      await mustReject(`데이터베이스 — ${label}`, setDb, [dbId, JSON.stringify(icon)])
    }
    await mustReject('배열 아이콘(객체가 아니면 오류가 아니라 거부)', setDb, [dbId, JSON.stringify([fileIcon])])
  }

  console.log('\n[26] 버전이 담은 로그 위치 (0040 / §3.7 [보강] 버전 기록 ① · 8d-1조각)')
  {
    // 한 위치에 버전은 하나 · 위치는 1 이상 · 이유값은 정본의 다섯(0007).
    const pageId = randomUUID()
    const addVersion = `INSERT INTO page_version (id, page_id, state_ref, state_vector, byte_size, editor_ids, reason, through_seq, created_at, expires_at)
                        VALUES ($1, $2, $3, '\\x00'::bytea, 1, '{}', $4, $5, now(), now() + interval '7 days')`
    await client.query(addVersion, [randomUUID(), pageId, 'versions/x/y/a.yjs', 'idle', 3])
    ok('버전 하나(through_seq 3)')
    await client.query(addVersion, [randomUUID(), pageId, 'versions/x/y/b.yjs', 'interval', 5])
    ok('같은 페이지의 다른 위치')
    await mustReject('같은 페이지 · 같은 위치의 두 번째 버전', addVersion, [randomUUID(), pageId, 'versions/x/y/c.yjs', 'manual', 3])
    await mustReject('위치 0', addVersion, [randomUUID(), randomUUID(), 'versions/x/y/d.yjs', 'idle', 0])
    await mustReject('위치가 없다(NULL)', addVersion, [randomUUID(), randomUUID(), 'versions/x/y/e.yjs', 'idle', null])
    await mustReject('정본에 없는 이유값', addVersion, [randomUUID(), randomUUID(), 'versions/x/y/f.yjs', 'autosave', 1])
  }

  console.log('\n[27] 복원으로 만든 버전 (0041 / §3.7 [보강] 복원 ② · 8d-3조각)')
  {
    // 이유값에 restore 가 있다 · restored_from 은 restore 버전에만.
    const pageId = randomUUID()
    const addVersion = `INSERT INTO page_version (id, page_id, state_ref, state_vector, byte_size, editor_ids, reason, restored_from, through_seq, created_at, expires_at)
                        VALUES ($1, $2, 'versions/x/y/z.yjs', '\\x00'::bytea, 1, '{}', $3, $4, $5, now(), now() + interval '7 days')`
    const target = randomUUID()
    await client.query(addVersion, [target, pageId, 'idle', null, 1])
    ok('쉼 버전 — 출처 없음')
    await client.query(addVersion, [randomUUID(), pageId, 'pre_restore', null, 2])
    ok('되돌리기 전 버전 — 출처 없음')
    await client.query(addVersion, [randomUUID(), pageId, 'restore', target, 3])
    ok('복원 버전 — 출처가 있다')
    await mustReject('출처 없는 복원 버전', addVersion, [randomUUID(), pageId, 'restore', null, 4])
    await mustReject('출처가 있는 쉼 버전', addVersion, [randomUUID(), pageId, 'idle', target, 5])
    await mustReject('출처가 있는 되돌리기 전 버전', addVersion, [randomUUID(), pageId, 'pre_restore', target, 6])
    await mustReject('없는 버전을 출처로', addVersion, [randomUUID(), pageId, 'restore', randomUUID(), 7])
  }

  console.log('\n[28] 데이터베이스 하나에 data source 여럿 (0042 / §3.5 DS1 · DS3 · [보강] 다중 data source · 8e-1조각)')
  {
    // 데이터베이스 둘 — A 는 소스 둘, B 는 소스 하나. 뷰는 붙은 소스만 · DB 뷰는 데이터베이스가 있어야 · 소유 부착 행은 있어야 하고 지울 수 없다.
    const root = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'q0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [root, wsId],
    )
    const database = async (key) => {
      const id = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, 'database', 'block', $3, $4, $5, $3, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, root, key, [root]],
      )
      await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [id])
      return id
    }
    const source = async (databaseId, key) => {
      const id = randomUUID()
      await client.query(
        `INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '소스', now(), now())`,
        [id, databaseId],
      )
      await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, $3)`, [
        databaseId,
        id,
        key,
      ])
      return id
    }
    const dbA = await database('a0')
    const dbB = await database('a1')
    const a1 = await source(dbA, 'a0')
    const a2 = await source(dbA, 'a1')
    const b1 = await source(dbB, 'a0')
    const checks = ['tg_data_source_owner_attachment', 'tg_data_source_owner_detach']
    const immediate = async () => {
      for (const name of checks) await client.query(`SET CONSTRAINTS ${name} IMMEDIATE`)
    }
    const deferred = async () => {
      for (const name of checks) await client.query(`SET CONSTRAINTS ${name} DEFERRED`)
    }
    try {
      await immediate()
      ok('소스 둘을 가진 데이터베이스 — 소유 부착 행과 함께 넣으면 통과한다')
    } catch (e) {
      fail(`정상 경로가 DS1 에 걸렸다 (${e.code})`)
    }
    await deferred()

    const addView = `INSERT INTO view (id, owner_kind, database_id, data_source_id, type, order_idx, configuration, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, 'table', 'a0', '{}'::jsonb, now(), now())`
    await client.query(addView, [randomUUID(), 'database_view', dbA, a2])
    ok('뷰가 자기 데이터베이스의 둘째 소스를 본다')
    await mustReject('★ 뷰가 다른 데이터베이스의 소스를 본다', addView, [randomUUID(), 'database_view', dbA, b1])
    await mustReject('★ 이미 있는 뷰를 다른 데이터베이스의 소스로 옮긴다', `UPDATE view SET data_source_id = $2 WHERE database_id = $1`, [dbA, b1])
    await mustReject('DB 뷰인데 데이터베이스가 없다', addView, [randomUUID(), 'database_view', null, a1])

    // DS1 · DS3 — 지연 제약. 그 자리에서 돌려 본다.
    const mustRejectDeferred = async (label, statements) => {
      await client.query('SAVEPOINT probe')
      try {
        for (const [sql, params] of statements) await client.query(sql, params)
        await immediate()
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        // 이 묶음의 제약 이름으로 떨어져야 거부다 — 트리거가 없으면 `SET CONSTRAINTS` 의 42704 도 "거부됨" 으로 보인다(10n-25)
        if (checks.includes(e.constraint)) ok(`${label} — 거부됨 (${e.code})`)
        else fail(`${label} — 다른 까닭으로 떨어졌다 (${e.code} ${String(e.message).split('\n')[0]})`)
      }
      await deferred()
    }
    await mustRejectDeferred('★ DS1: 소유 부착 행 없이 data source 를 만든다', [
      [`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '맨몸', now(), now())`, [randomUUID(), dbA]],
    ])
    await mustRejectDeferred('★ DS1: 남의 데이터베이스에만 붙인 data source', [
      [`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ('00000000-0000-4000-8000-0000000000a1', $1, '엇갈림', now(), now())`, [dbA]],
      [`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, '00000000-0000-4000-8000-0000000000a1', 'z0')`, [dbB]],
    ])
    await mustRejectDeferred('★ DS3: 소유 부착 행을 지운다(소스는 남는다)', [
      [`DELETE FROM database_data_source WHERE database_id = $1 AND data_source_id = $2`, [dbA, a2]],
    ])
    await mustRejectDeferred('★ DS3: 소유 부착 행을 다른 데이터베이스로 바꾼다(뷰가 없는 소스 — FK 가 아니라 이 검사가 막는다)', [
      [`UPDATE database_data_source SET database_id = $2 WHERE data_source_id = $1`, [a1, dbB]],
    ])
    await mustRejectDeferred('★ DS1: 주인을 바꾸고 새 주인에 붙이지 않는다', [
      [`UPDATE data_source SET owner_database_id = $2 WHERE id = $1`, [a2, dbB]],
    ])

    // 정당한 삭제는 지나간다 — data source 를 지우면 CASCADE 가 부착 행을 지우지만 커밋 때 그 소스가 없다(0013 이 BEFORE 트리거로 막지 못한 것).
    await client.query('SAVEPOINT drop')
    try {
      await client.query(`DELETE FROM data_source WHERE id = $1`, [a2])
      await immediate()
      const { rows } = await client.query(`SELECT count(*)::int AS n FROM view WHERE data_source_id = $1`, [a2])
      if (rows[0].n === 0) ok('data source 를 지우면 부착 행 · 그 위의 뷰가 CASCADE 되고 DS3 에 걸리지 않는다')
      else fail(`data source 를 지웠는데 뷰가 ${rows[0].n}개 남았다`)
    } catch (e) {
      fail(`data source 삭제가 DS3 에 걸렸다 (${e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT drop')
    await deferred()
    await client.query('SAVEPOINT dropdb')
    try {
      await client.query(`DELETE FROM block WHERE id = $1`, [dbA])
      await immediate()
      ok('데이터베이스를 지우면 소스 · 부착 행이 함께 CASCADE 되고 DS1 · DS3 에 걸리지 않는다')
    } catch (e) {
      fail(`데이터베이스 삭제가 DS1 · DS3 에 걸렸다 (${e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT dropdb')
    await deferred()
  }

  console.log('\n[29] data source 휴지통 (0043 / §3.5 [보강] 다중 data source ⑩ · DSL1 · 8e-3a조각)')
  {
    // 데이터베이스 하나 · 소스 둘(살아 있는 A · 휴지통으로 보낼 B) · B 에 행 하나. 수명주기 CHECK 과 DSL1(살아 있지 않은 소스에 살아 있는 행 없음).
    const root = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'r0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [root, wsId],
    )
    const dbId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'r1', $4, $3, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, root, [root]],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    const source = async (key) => {
      const id = randomUUID()
      await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '소스', now(), now())`, [id, dbId])
      await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, $3)`, [dbId, id, key])
      return id
    }
    const a = await source('a0')
    const b = await source('a1')
    const row = async (ds, key, lifecycle = 'live') => {
      const id = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id,
                            properties, format, created_at, last_edited_at, lifecycle, trashed_at, trash_root_id)
         VALUES ($1, $2, 'page', 'data_source', $3, $4, $5, $6, '{}'::jsonb, '{}'::jsonb, now(), now(), $7::block_lifecycle,
                 CASE WHEN $7 = 'live' THEN NULL ELSE now() END, CASE WHEN $7 = 'live' THEN NULL ELSE $3::uuid END)`,
        [id, wsId, ds, key, [root, dbId], root, lifecycle],
      )
      await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [id, ds])
      return id
    }
    const rowA = await row(a, 'p0')
    const rowB = await row(b, 'p0')

    const trashSource = `UPDATE data_source SET lifecycle = 'trashed', trashed_at = now(), purge_after = now() + interval '30 days' WHERE id = $1`
    const trashRows = `UPDATE block SET lifecycle = 'trashed', trashed_at = now(), trash_root_id = $1 WHERE parent_id = $1 AND lifecycle = 'live'`
    const checks = ['tg_data_source_rows_follow', 'tg_data_source_rows_follow_source', 'tg_data_source_owner_attachment', 'tg_data_source_owner_detach']
    const immediate = async () => {
      for (const name of checks) await client.query(`SET CONSTRAINTS ${name} IMMEDIATE`)
    }
    const deferred = async () => {
      for (const name of checks) await client.query(`SET CONSTRAINTS ${name} DEFERRED`)
    }
    const mustRejectDeferred = async (label, statements) => {
      await client.query('SAVEPOINT probe')
      try {
        for (const [sql, params] of statements) await client.query(sql, params)
        await immediate()
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        // 이 묶음의 제약 이름으로 떨어져야 거부다 — 트리거가 없으면 `SET CONSTRAINTS` 의 42704 도 "거부됨" 으로 보인다(10n-25)
        if (checks.includes(e.constraint)) ok(`${label} — 거부됨 (${e.code})`)
        else fail(`${label} — 다른 까닭으로 떨어졌다 (${e.code} ${String(e.message).split('\n')[0]})`)
      }
      await deferred()
    }

    // 수명주기 CHECK — 블록의 ck_lifecycle_ts 와 같은 모양
    await mustReject('휴지통인데 trashed_at 이 없다', `UPDATE data_source SET lifecycle = 'trashed', purge_after = now() WHERE id = $1`, [a])
    await mustReject('휴지통인데 만료 시각이 없다', `UPDATE data_source SET lifecycle = 'trashed', trashed_at = now() WHERE id = $1`, [a])
    await mustReject('살아 있는데 만료 시각이 있다', `UPDATE data_source SET purge_after = now() WHERE id = $1`, [a])
    await mustReject('영구 삭제인데 purged_at 이 없다', `UPDATE data_source SET lifecycle = 'purged', trashed_at = now() WHERE id = $1`, [a])

    // DSL1. 앞에서 넣은 행의 지연 검사를 여기서 털어낸다 — 남겨 두면 아래 프로브에서 그 행 쪽 검사가 함께 터져, 소스 쪽 검사가
    // 막는지 가를 수 없다(반사실이 그것을 보였다).
    await immediate()
    await deferred()
    await mustRejectDeferred('★ DSL1: 살아 있는 행을 남기고 소스만 휴지통으로', [[trashSource, [b]]])
    await client.query('SAVEPOINT together')
    try {
      await client.query(trashSource, [b])
      await client.query(trashRows, [b])
      await immediate()
      ok('소스와 행을 한 트랜잭션에서 함께 휴지통으로 — 통과한다')
    } catch (e) {
      fail(`정상 경로(함께 휴지통)가 DSL1 에 걸렸다 (${e.code})`)
    }
    await deferred()
    await mustRejectDeferred('★ DSL1: 휴지통 소스의 행 하나만 되살린다', [
      [`UPDATE block SET lifecycle = 'live', trashed_at = NULL, trash_root_id = NULL WHERE id = $1`, [rowB]],
    ])
    await client.query('SAVEPOINT newrow')
    try {
      await row(b, 'p1')
      await immediate()
      fail('★ DSL1: 휴지통 소스에 살아 있는 행을 만든다 — 거부되어야 하는데 통과했다')
    } catch (e) {
      // 이 묶음의 제약 이름으로 떨어져야 거부다(10n-26 — 다른 오류도 "거부됨" 으로 셌다)
      if (checks.includes(e.constraint)) ok(`★ DSL1: 휴지통 소스에 살아 있는 행을 만든다 — 거부됨 (${e.code})`)
      else fail(`★ DSL1: 휴지통 소스에 살아 있는 행을 만든다 — 다른 까닭으로 떨어졌다 (${e.code} ${String(e.message).split('\n')[0]})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT newrow')
    await deferred()
    await mustRejectDeferred('★ DSL1: 살아 있는 행을 휴지통 소스로 옮긴다', [
      [`UPDATE block SET parent_id = $2, order_key = 'p9' WHERE id = $1`, [rowA, b]],
    ])
    await client.query('SAVEPOINT back')
    try {
      await client.query(`UPDATE data_source SET lifecycle = 'live', trashed_at = NULL, purge_after = NULL WHERE id = $1`, [b])
      await client.query(`UPDATE block SET lifecycle = 'live', trashed_at = NULL, trash_root_id = NULL WHERE trash_root_id = $1`, [b])
      await immediate()
      ok('소스와 그 묶음을 함께 되살리면 통과한다')
    } catch (e) {
      fail(`정상 경로(함께 되살리기)가 DSL1 에 걸렸다 (${e.code})`)
    }
    await deferred()
    await client.query('ROLLBACK TO SAVEPOINT together')
  }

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

  console.log('\n[31] 설정 값 표 (0045 / §3.1 [보강] 설정 값 표 · 테마 ① · SV1 ~ SV4 · 8h조각)')
  {
    const put = `INSERT INTO setting_value (scope, user_id, workspace_id, key, value) VALUES ($1, $2, $3, $4, $5::jsonb)`
    await client.query(put, ['account', userId, null, 'account.theme', '"dark"'])
    await client.query(put, ['workspace', null, wsId, 'workspace.sample', 'true'])
    ok('계정의 값 · 워크스페이스의 값 — 정상 경로가 통과한다')

    const mustRejectBy = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
      }
    }
    await mustRejectBy('모르는 범위', 'ck_setting_value_scope', ['device', null, null, 'device.contrast', '"high"'])
    await mustRejectBy('★ SV1: 계정의 값인데 주인이 없다', 'ck_setting_value_account_owner', ['account', null, null, 'account.theme', '"dark"'])
    await mustRejectBy('★ SV1: 계정의 값에 워크스페이스가 붙었다', 'ck_setting_value_workspace_owner', ['account', userId, wsId, 'account.other', '"x"'])
    await mustRejectBy('★ SV1: 워크스페이스의 값에 사람이 붙었다', 'ck_setting_value_account_owner', ['workspace', userId, wsId, 'workspace.other', '1'])
    await mustRejectBy('★ SV2: 키가 범위로 시작하지 않는다', 'ck_setting_value_key', ['account', userId, null, 'workspace.theme', '"dark"'])
    await mustRejectBy('SV2: 범위만 있고 이름이 없는 키', 'ck_setting_value_key', ['account', userId, null, 'account.', '"dark"'])
    await mustRejectBy('★ SV3: 값이 스칼라가 아니다', 'ck_setting_value_scalar', ['account', userId, null, 'account.other', '{"a":1}'])
    await mustRejectBy('★ SV4: 같은 사람의 같은 키가 둘', 'ux_setting_value_account', ['account', userId, null, 'account.theme', '"light"'])
    await mustRejectBy('★ SV4: 같은 워크스페이스의 같은 키가 둘', 'ux_setting_value_workspace', ['workspace', null, wsId, 'workspace.sample', 'false'])
    await mustRejectBy('없는 사람의 값', 'setting_value_user_id_fkey', ['account', randomUUID(), null, 'account.theme', '"dark"'])
  }

  console.log('\n[32] 비밀번호 자격증명 (0046 / §3.2 credential · A5 · [보강] 비밀번호 ② · 8i-1a조각)')
  {
    const HASH = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g'
    const put = `INSERT INTO credential (id, user_id, kind, password_hash, provider, provider_sub, created_at) VALUES ($1, $2, $3, $4, $5, $6, now())`
    await client.query(put, [randomUUID(), userId, 'password', HASH, null, null])
    ok('비밀번호 줄 하나(argon2id) — 정상 경로가 통과한다')

    const mustRejectBy = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
      }
    }
    const other = randomUUID()
    await client.query(`INSERT INTO "user" (id, name, created_at) VALUES ($1, '비밀번호 둘째', now())`, [other])
    await mustRejectBy('★ A5: 같은 사람의 둘째 비밀번호', 'ux_credential_one_password', [randomUUID(), userId, 'password', HASH, null, null])
    await mustRejectBy('★ 해시 없는 비밀번호 줄', 'ck_credential_password_hash', [randomUUID(), userId, 'password', null, null, null])
    await mustRejectBy('비밀번호가 아닌 줄에 해시', 'ck_credential_password_hash', [randomUUID(), userId, 'oauth', HASH, 'google', `sub-${randomUUID()}`])
    await mustRejectBy('★ argon2id 가 아닌 해시(평문)', 'ck_credential_password_argon2id', [randomUUID(), other, 'password', 'hunter2hunter2', null, null])
  }

  console.log('\n[33] 요금제 · 엔타이틀먼트 · 결제 구독 (0047 / §3.10 plan · plan_entitlement · billing_subscription · PE2 · [보강] 엔타이틀먼트 · 8k-1조각)')
  {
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
    const planId = async (code) => (await client.query(`SELECT id FROM plan WHERE code = $1`, [code])).rows[0].id
    const free = await planId('free')
    const plus = await planId('plus')
    const putEntitlement = `INSERT INTO plan_entitlement (plan_id, key, kind, value) VALUES ($1, $2, $3, $4::jsonb)`
    await client.query(putEntitlement, [free, 'probe.flag', 'boolean', 'true'])
    await client.query(putEntitlement, [free, 'probe.count', 'limit', 'null'])
    await client.query(putEntitlement, [free, 'probe.days', 'duration', '7'])
    await client.query(putEntitlement, [free, 'probe.credit', 'credit', '{"monthly": 1000}'])
    ok('엔타이틀먼트 넷(참거짓 · 무제한 한도 · 일수 · 크레딧) — 정상 경로가 통과한다')
    await rejectBy('★ 참거짓 키에 숫자', 'ck_plan_entitlement_value', putEntitlement, [free, 'probe.flag_b', 'boolean', '1'])
    await rejectBy('★ 한도가 음수', 'ck_plan_entitlement_value', putEntitlement, [free, 'probe.count_b', 'limit', '-1'])
    await rejectBy('한도가 정수가 아님', 'ck_plan_entitlement_value', putEntitlement, [free, 'probe.count_c', 'limit', '1.5'])
    await rejectBy('일수가 문자열', 'ck_plan_entitlement_value', putEntitlement, [free, 'probe.days_b', 'duration', '"7"'])
    await rejectBy('크레딧이 객체가 아님', 'ck_plan_entitlement_value', putEntitlement, [free, 'probe.credit_b', 'credit', '5'])
    await rejectBy('키에 점이 없음', 'ck_plan_entitlement_key', putEntitlement, [free, 'probe', 'boolean', 'true'])
    await rejectBy('키에 대문자', 'ck_plan_entitlement_key', putEntitlement, [free, 'Probe.flag', 'boolean', 'true'])

    await rejectBy('★ 없는 요금제를 가리키는 워크스페이스', 'fk_workspace_plan_code', `UPDATE workspace SET plan_code = 'gold' WHERE id = $1`, [wsId])

    const putSubscription = `INSERT INTO billing_subscription (workspace_id, plan_id, status, canceled_at, current_period_start, current_period_end)
                             VALUES ($1, $2, $3, $4, $5, $6)`
    await client.query(putSubscription, [wsId, plus, 'active', null, null, null])
    await client.query(putSubscription, [wsId, plus, 'canceled', new Date(), null, null])
    ok('살아 있는 구독 하나 + 취소된 구독(이력) — 정상 경로가 통과한다')
    await rejectBy('★ 살아 있는 구독이 둘', 'ux_billing_subscription_live', putSubscription, [wsId, plus, 'grace', null, null, null])
    await rejectBy('취소했는데 취소 시각이 없음', 'ck_billing_subscription_canceled', putSubscription, [wsId, plus, 'canceled', null, null, null])
    await rejectBy('살아 있는데 취소 시각이 있음', 'ck_billing_subscription_canceled', putSubscription, [wsId, plus, 'active', new Date(), null, null])
    await rejectBy('기간이 거꾸로', 'ck_billing_subscription_period', putSubscription,
      [wsId, plus, 'canceled', new Date(), new Date('2026-02-01'), new Date('2026-01-01')])
  }

  console.log('\n[34] 고유 ID (0050 / §3.5 [보강] 고유 ID · U1 · U2 · ⑦ · 2a-1조각)')
  {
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
    const root = randomUUID()
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const putBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(putBlock, [root, wsId, 'page', 'workspace', wsId, 'u0', [], root])
    await client.query(putBlock, [dbBlock, wsId, 'database', 'block', root, 'u0', [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, 'ID 표', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    const putProp = `INSERT INTO property (id, data_source_id, name, type, order_idx, deleted_at, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $5, $6, now(), now())`
    const uid = (n) => `u${String(n).padStart(20, '0')}`
    await client.query(putProp, [uid(1), ds, '이름', 'title', 'a0', null])
    await client.query(putProp, [uid(2), ds, 'ID', 'unique_id', 'a1', null])
    await client.query(putProp, [uid(3), ds, '옛 ID', 'unique_id', 'a2', new Date()])
    ok('살아 있는 ID 프로퍼티 하나 + 지운 ID 프로퍼티 — 정상 경로가 통과한다')
    await rejectBy('★ U1: 살아 있는 ID 프로퍼티가 둘', 'ux_property_unique_id_one', putProp, [uid(4), ds, 'ID 둘째', 'unique_id', 'a3', null])

    const setPrefix = `UPDATE data_source SET unique_id_prefix = $2 WHERE id = $1`
    await client.query(setPrefix, [ds, 'TASK'])
    await client.query(setPrefix, [ds, 'A1B2C3D'])
    await client.query(setPrefix, [ds, null])
    ok('접두사 — 대문자 영숫자 4자 · 7자 · 없음이 통과한다')
    await rejectBy('★ ⑦: 접두사에 소문자', 'ck_data_source_unique_id_prefix', setPrefix, [ds, 'task'])
    await rejectBy('⑦: 접두사가 한 글자', 'ck_data_source_unique_id_prefix', setPrefix, [ds, 'T'])
    await rejectBy('⑦: 접두사가 여덟 글자', 'ck_data_source_unique_id_prefix', setPrefix, [ds, 'ABCDEFGH'])
    await rejectBy('⑦: 접두사에 하이픈', 'ck_data_source_unique_id_prefix', setPrefix, [ds, 'TA-SK'])

    const putRow = async (key, isTemplate, seq) => {
      const id = randomUUID()
      await client.query(putBlock, [id, wsId, 'page', 'data_source', ds, key, [root, dbBlock], root])
      await client.query(`INSERT INTO page (id, data_source_id, is_template, unique_seq) VALUES ($1, $2, $3, $4)`, [id, ds, isTemplate, seq])
      return id
    }
    await putRow('r0', false, 1)
    const template = await putRow('r1', true, null)
    ok('번호가 있는 행 · 번호가 없는 템플릿 — 정상 경로가 통과한다')
    await rejectBy('★ U2: 템플릿이 번호를 가진다', 'ck_page_template_no_unique_seq', `UPDATE page SET unique_seq = 7 WHERE id = $1`, [template])
    await rejectBy('같은 표에서 같은 번호(0013 — 동시 발급의 마지막 방어)', 'ux_page_unique_seq', `UPDATE page SET unique_seq = 1 WHERE id = $1`, [await putRow('r2', false, 2)])
  }

  console.log('\n[35] 하위 항목 (0051 / §3.5 [보강] 하위 항목 · SI1 · SI2 · SI3 · 2b-1조각)')
  {
    const rejectBy = async (label, constraint, statements, deferred = null) => {
      await client.query('SAVEPOINT probe')
      try {
        for (const [sql, params] of statements) await client.query(sql, params)
        if (deferred !== null) await client.query(`SET CONSTRAINTS ${deferred} IMMEDIATE`)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
      }
    }
    const root = randomUUID()
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const putBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(putBlock, [root, wsId, 'page', 'workspace', wsId, 'zsub0', [], root])
    await client.query(putBlock, [dbBlock, wsId, 'database', 'block', root, 'zsub0', [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '하위 항목 표', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    const sid = (n) => `s${String(n).padStart(20, '0')}`
    const putProp = `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $5::jsonb, $6, now(), now())`
    const parent = sid(2)
    const children = sid(3)
    await client.query(putProp, [sid(1), ds, '이름', 'title', '{}', 'a0'])
    await client.query(putProp, [parent, ds, '상위 항목', 'relation', JSON.stringify({ target_data_source_id: ds, synced_property_id: children, limit: 'one', sub_items: 'parent' }), 'a1'])
    await client.query(putProp, [children, ds, '하위 항목', 'relation', JSON.stringify({ target_data_source_id: ds, synced_property_id: parent, sub_items: 'children' }), 'a2'])
    ok('상위 항목 · 하위 항목 짝 — 정상 경로가 통과한다')

    await rejectBy('★ 표시가 relation 이 아닌 프로퍼티에', 'ck_property_sub_items',
      [[putProp, [sid(4), ds, '숫자', 'number', JSON.stringify({ sub_items: 'parent' }), 'a3']]])
    await rejectBy('★ 표시가 다른 표를 가리키는 relation 에', 'ck_property_sub_items',
      [[putProp, [sid(4), ds, '다른 표', 'relation', JSON.stringify({ target_data_source_id: randomUUID(), sub_items: 'parent' }), 'a3']]])
    await rejectBy('표시의 값이 둘 중 하나가 아니다', 'ck_property_sub_items',
      [[putProp, [sid(4), ds, '이상한', 'relation', JSON.stringify({ target_data_source_id: ds, sub_items: 'sibling' }), 'a3']]])
    await rejectBy('★ SI1: 살아 있는 상위 항목이 둘', 'ux_property_sub_items',
      [[putProp, [sid(4), ds, '상위 항목 둘째', 'relation', JSON.stringify({ target_data_source_id: ds, limit: 'one', sub_items: 'parent' }), 'a3']]])

    const row = async (key) => {
      const id = randomUUID()
      await client.query(putBlock, [id, wsId, 'page', 'data_source', ds, key, [root, dbBlock], root])
      await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [id, ds])
      return id
    }
    const [a, b, c] = [await row('r0'), await row('r1'), await row('r2')]
    const edge = `INSERT INTO relation_edge (property_id, from_page_id, to_page_id, order_idx, role) VALUES ($1, $2, $3, 'a0', $4)`
    const pair = (child, par) => [[edge, [parent, child, par, null]], [edge, [children, par, child, 'sub_item']]]
    for (const [sql, params] of pair(a, b)) await client.query(sql, params)
    const roles = (await client.query(`SELECT property_id, role FROM relation_edge WHERE (from_page_id = $1 AND to_page_id = $2) OR (from_page_id = $2 AND to_page_id = $1)`, [a, b])).rows
    const roleOf = (pid) => roles.find((r) => r.property_id === pid)?.role ?? null
    if (roleOf(parent) === 'sub_item' && roleOf(children) === null) ok('★ role 은 DB 가 매긴다 — 자식 → 부모 엣지만 sub_item · 거울상에 쓴 값은 덮인다')
    else fail(`role 을 DB 가 매기지 않았다: ${JSON.stringify(roles)}`)

    await rejectBy('★ SI2: 부모가 둘', 'ux_relation_edge_one_parent', [[edge, [parent, a, c, null]]])
    await rejectBy('★ SI3: 자기 자신이 부모', 'tg_relation_edge_no_cycle', [[edge, [parent, c, c, null]]], 'tg_relation_edge_no_cycle')
    await rejectBy('★ SI3: 자기 자손이 부모(a 의 부모는 b · b 의 부모로 a)', 'tg_relation_edge_no_cycle', pair(b, a), 'tg_relation_edge_no_cycle')
    for (const [sql, params] of pair(c, a)) await client.query(sql, params)
    try {
      await client.query('SET CONSTRAINTS tg_relation_edge_no_cycle IMMEDIATE')
      ok('SI3: c → a → b 사슬은 통과한다')
    } catch (e) {
      fail(`SI3: 순환이 아닌 사슬이 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('SET CONSTRAINTS tg_relation_edge_no_cycle DEFERRED')
  }

  console.log('\n[36] 종속 관계 (0052 / §3.5 [보강] 종속 관계 · DP1 · DP2 · 2b-3조각)')
  {
    const rejectBy = async (label, constraint, statements, deferred = null) => {
      await client.query('SAVEPOINT probe')
      try {
        for (const [sql, params] of statements) await client.query(sql, params)
        if (deferred !== null) await client.query(`SET CONSTRAINTS ${deferred} IMMEDIATE`)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
      }
    }
    const root = randomUUID()
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const putBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(putBlock, [root, wsId, 'page', 'workspace', wsId, 'zdep0', [], root])
    await client.query(putBlock, [dbBlock, wsId, 'database', 'block', root, 'zdep0', [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '종속 관계 표', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    const did = (n) => `d${String(n).padStart(20, '0')}`
    const putProp = `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $5::jsonb, $6, now(), now())`
    const blockedBy = did(2)
    const blocking = did(3)
    await client.query(putProp, [did(1), ds, '이름', 'title', '{}', 'a0'])
    await client.query(putProp, [blockedBy, ds, '선행 작업', 'relation', JSON.stringify({ target_data_source_id: ds, synced_property_id: blocking, dependencies: 'blocked_by' }), 'a1'])
    await client.query(putProp, [blocking, ds, '후행 작업', 'relation', JSON.stringify({ target_data_source_id: ds, synced_property_id: blockedBy, dependencies: 'blocking' }), 'a2'])
    ok('선행 작업 · 후행 작업 짝 — 정상 경로가 통과한다')

    await rejectBy('★ 표시가 다른 표를 가리키는 relation 에', 'ck_property_dependencies',
      [[putProp, [did(4), ds, '다른 표', 'relation', JSON.stringify({ target_data_source_id: randomUUID(), dependencies: 'blocked_by' }), 'a3']]])
    await rejectBy('★ 하위 항목과 종속 관계를 한 프로퍼티가 함께', 'ck_property_dependencies',
      [[putProp, [did(4), ds, '둘 다', 'relation', JSON.stringify({ target_data_source_id: ds, sub_items: 'parent', dependencies: 'blocked_by' }), 'a3']]])
    await rejectBy('표시의 값이 둘 중 하나가 아니다', 'ck_property_dependencies',
      [[putProp, [did(4), ds, '이상한', 'relation', JSON.stringify({ target_data_source_id: ds, dependencies: 'sideways' }), 'a3']]])
    await rejectBy('★ DP1: 살아 있는 선행 작업이 둘', 'ux_property_dependencies',
      [[putProp, [did(4), ds, '선행 작업 둘째', 'relation', JSON.stringify({ target_data_source_id: ds, dependencies: 'blocked_by' }), 'a3']]])

    const row = async (key) => {
      const id = randomUUID()
      await client.query(putBlock, [id, wsId, 'page', 'data_source', ds, key, [root, dbBlock], root])
      await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [id, ds])
      return id
    }
    const [a, b, c, d] = [await row('r0'), await row('r1'), await row('r2'), await row('r3')]
    const edge = `INSERT INTO relation_edge (property_id, from_page_id, to_page_id, order_idx, role) VALUES ($1, $2, $3, 'a0', $4)`
    // (막히는 행, 막는 행) — 선행 작업 엣지와 그 거울상.
    const blocks = (blocked, blocker) => [[edge, [blockedBy, blocked, blocker, null]], [edge, [blocking, blocker, blocked, 'dependency']]]
    for (const [sql, params] of [...blocks(a, b), ...blocks(a, c), ...blocks(b, d), ...blocks(c, d)]) await client.query(sql, params)
    const roles = (await client.query(`SELECT property_id, role FROM relation_edge WHERE from_page_id = $1 OR to_page_id = $1`, [a])).rows
    if (roles.every((r) => (r.property_id === blockedBy ? r.role === 'dependency' : r.role === null))) ok('★ role 은 DB 가 매긴다 — 선행 작업 엣지만 dependency · 거울상에 쓴 값은 덮인다')
    else fail(`role 을 DB 가 매기지 않았다: ${JSON.stringify(roles)}`)
    try {
      await client.query('SET CONSTRAINTS tg_relation_edge_no_dependency_cycle IMMEDIATE')
      ok('DP2: 다이아몬드(a ← b, c ← d)는 순환이 아니다 — 통과한다')
    } catch (e) {
      fail(`DP2: 순환이 아닌 그래프가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('SET CONSTRAINTS tg_relation_edge_no_dependency_cycle DEFERRED')
    await rejectBy('★ DP2: 자기 자신이 막는다', 'tg_relation_edge_no_dependency_cycle', blocks(b, b), 'tg_relation_edge_no_dependency_cycle')
    await rejectBy('★ DP2: 사슬 끝이 처음을 막는다(d 가 a 에게 막힘)', 'tg_relation_edge_no_dependency_cycle', blocks(d, a), 'tg_relation_edge_no_dependency_cycle')
  }

  console.log('\n[37] 셀 봉투의 타입 (0053 / §3.5 [보강] 프로퍼티 타입 바꾸기 ⑥ · CV1 · 2c-1조각)')
  {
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
    const root = randomUUID()
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const putBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(putBlock, [root, wsId, 'page', 'workspace', wsId, 'zconv0', [], root])
    await client.query(putBlock, [dbBlock, wsId, 'database', 'block', root, 'zconv0', [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '봉투 표', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    const cid = (n) => `c${String(n).padStart(20, '0')}`
    const putProp = `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, now(), now())`
    await client.query(putProp, [cid(1), ds, '이름', 'title', 'a0'])
    await client.query(putProp, [cid(2), ds, '수량', 'number', 'a1'])
    const rowId = randomUUID()
    await client.query(putBlock, [rowId, wsId, 'page', 'data_source', ds, 'r0', [root, dbBlock], root])
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowId, ds])
    const putCell = `INSERT INTO page_property_value (page_id, property_id, value, num_value, updated_at) VALUES ($1, $2, $3::jsonb, $4, now())`
    await client.query(putCell, [rowId, cid(2), JSON.stringify({ type: 'number', number: 5 }), 5])
    ok('숫자 프로퍼티에 숫자 봉투 — 정상 경로가 통과한다')
    await rejectBy('★ CV1: 숫자 프로퍼티에 글 봉투', 'tg_ppv_value_type',
      `UPDATE page_property_value SET value = $3::jsonb WHERE page_id = $1 AND property_id = $2`,
      [rowId, cid(2), JSON.stringify({ type: 'rich_text', rich_text: [] })])
    await rejectBy('CV1: 봉투에 타입이 없다', 'tg_ppv_value_type',
      `UPDATE page_property_value SET value = $3::jsonb WHERE page_id = $1 AND property_id = $2`,
      [rowId, cid(2), JSON.stringify({ number: 5 })])
    await client.query(`UPDATE property SET type = 'rich_text' WHERE id = $1`, [cid(2)])
    await rejectBy('★ CV1: 프로퍼티의 타입이 바뀐 뒤 옛 타입으로 다시 쓴다(변환과 엇갈린 쓰기)', 'tg_ppv_value_type',
      `UPDATE page_property_value SET value = $3::jsonb WHERE page_id = $1 AND property_id = $2`,
      [rowId, cid(2), JSON.stringify({ type: 'number', number: 6 })])
  }

  console.log('\n[38] 열 집계의 함수 이름 (0054 / §3.6 [보강] 열 집계 ① · 2d-1조각)')
  {
    const root = randomUUID()
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const viewId = randomUUID()
    const putBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(putBlock, [root, wsId, 'page', 'workspace', wsId, 'zcalc0', [], root])
    await client.query(putBlock, [dbBlock, wsId, 'database', 'block', root, 'zcalc0', [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '집계 표', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    const kid = (n) => `k${String(n).padStart(20, '0')}`
    await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at) VALUES ($1, $2, '이름', 'title', 'a0', now(), now())`, [kid(1), ds])
    await client.query(
      `INSERT INTO view (id, database_id, data_source_id, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, $2, $3, 'table', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbBlock, ds],
    )
    const putColumn = `INSERT INTO view_property (view_id, property_id, order_idx, calculation) VALUES ($1, $2, 'a0', $3)`
    await client.query('SAVEPOINT probe')
    try {
      await client.query(putColumn, [viewId, kid(1), 'count_all'])
      await client.query(`UPDATE view_property SET calculation = NULL WHERE view_id = $1`, [viewId])
      ok('함수 이름 · 비움 — 정상 경로가 통과한다')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    try {
      await client.query(`UPDATE view_property SET calculation = 'sum_of_squares' WHERE view_id = $1`, [viewId])
      fail('★ 목록 밖의 함수 이름 — 거부되어야 하는데 통과했다')
    } catch (e) {
      if (e.constraint === 'ck_view_property_calculation') ok(`★ 목록 밖의 함수 이름 — ck_view_property_calculation 가 거부함 (${e.code})`)
      else fail(`목록 밖의 함수 이름 — ck_view_property_calculation 가 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
  }

  console.log('\n[39] 그룹 머리의 계산 (0055 / §3.6 [보강] 열 집계 ⑤ · 2d-3조각)')
  {
    const root = randomUUID()
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const viewId = randomUUID()
    const putBlock = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                                         ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(putBlock, [root, wsId, 'page', 'workspace', wsId, 'zgcalc0', [], root])
    await client.query(putBlock, [dbBlock, wsId, 'database', 'block', root, 'zgcalc0', [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '그룹 집계 표', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    await client.query(
      `INSERT INTO view (id, database_id, data_source_id, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, $2, $3, 'board', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbBlock, ds],
    )
    const setGroup = `UPDATE view SET group_by = $2::jsonb WHERE id = $1`
    const group = (calculation) => JSON.stringify({ property_id: 'g'.repeat(21), calculation })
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
      await client.query(setGroup, [viewId, JSON.stringify({ property_id: 'g'.repeat(21) })])
      await client.query(setGroup, [viewId, group({ property_id: 'n'.repeat(21), function: 'sum' })])
      ok('계산 없음 · 함수 이름 — 정상 경로가 통과한다')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await rejectBy('★ 목록 밖의 함수 이름', 'ck_view_group_by_calculation', setGroup, [viewId, group({ property_id: 'n'.repeat(21), function: 'sum_of_squares' })])
    await rejectBy('★ 속성이 없다', 'ck_view_group_by_calculation', setGroup, [viewId, group({ function: 'sum' })])
    await rejectBy('계산이 객체가 아니다', 'ck_view_group_by_calculation', setGroup, [viewId, group('sum')])
    await rejectBy('함수 이름이 글이 아니다', 'ck_view_group_by_calculation', setGroup, [viewId, group({ property_id: 'n'.repeat(21), function: 1 })])
    // 0054 의 제약을 같은 이름으로 다시 걸었다 — 목록 함수(`is_calculation_name`)를 보는지
    const kid = 'q'.repeat(21)
    await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at) VALUES ($1, $2, '이름', 'title', 'a0', now(), now())`, [kid, ds])
    await rejectBy('★ 열 집계의 목록 밖 함수 이름 — 다시 건 제약', 'ck_view_property_calculation',
      `INSERT INTO view_property (view_id, property_id, order_idx, calculation) VALUES ($1, $2, 'a0', 'sum_of_squares')`, [viewId, kid])
    // 0206 (CG-1) — 상태의 그룹마다 세기 · 비율 이름이 목록에 들었다(모르는 이름은 위에서 여전히 거부된다)
    for (const fn of ['count_per_group', 'percent_per_group']) {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(`INSERT INTO view_property (view_id, property_id, order_idx, calculation) VALUES ($1, $2, 'a0', $3)`, [viewId, kid, fn])
        await client.query(setGroup, [viewId, group({ property_id: 'n'.repeat(21), function: fn })])
        ok(`★ ${fn} — 열 집계 · 그룹 머리 계산의 목록에 든다`)
      } catch (e) {
        fail(`${fn} 이 거부됐다 (${e.constraint ?? e.code})`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
  }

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

  console.log('\n[45] 제목 아래 고정 속성 (0064 / §3.6 M3 · [보강] 고정 속성 · 3a-1조각)')
  {
    // 데이터베이스 하나 · 소스 하나 · 속성 17개 · 레이아웃 한 벌(머리 · content 탭 · heading · 그룹).
    const root = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'z45', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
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
    const ds = randomUUID()
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '소스', now(), now())`, [ds, dbId])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbId, ds])
    const props = []
    for (let i = 0; i < 17; i += 1) {
      const id = randomUUID().replaceAll('-', '').slice(0, 21)
      await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx) VALUES ($1, $2, $3, 'number', $4)`, [id, ds, `속성${i}`, `a${String(i).padStart(2, '0')}`])
      props.push(id)
    }
    const tab = randomUUID()
    const heading = randomUUID()
    const group = randomUUID()
    await client.query(`INSERT INTO page_layout (data_source_id) VALUES ($1)`, [ds])
    await client.query(`INSERT INTO layout_tab (id, data_source_id, kind, order_idx) VALUES ($1, $2, 'content', 'a0')`, [tab, ds])
    await client.query(`INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, order_idx) VALUES ($1, $2, $3, 'heading', 'heading', 'a0')`, [heading, ds, tab])
    await client.query(`INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, order_idx) VALUES ($1, $2, $3, 'property_group', 'main', 'a0')`, [group, ds, tab])
    const mod = `INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, parent_module_id, property_id, visible, order_idx)
                 VALUES ($1, $2, $3, 'property', $4, $5, $6, $7, $8)`

    // 15개를 고정한다 — 한 문장에(문장 끝에 센다)
    await client.query(
      `INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, parent_module_id, property_id, visible, order_idx)
       SELECT gen_random_uuid(), $1, $2, 'property', 'heading', $3, p, true, 'b' || lpad(i::text, 2, '0')
         FROM unnest($4::text[]) WITH ORDINALITY AS x(p, i)`,
      [ds, tab, heading, props.slice(0, 15)],
    )
    // 숨김(그룹 아래 · 순서 없음)은 고정과 따로다
    await client.query(mod, [randomUUID(), ds, tab, 'main', group, props[16], false, null])
    ok('15개 고정(한 문장) · 숨김 하나 — 정상 경로가 통과한다')

    const rejectBy = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejectBy('★ M3: 16번째 고정', 'tg_layout_module_pin_limit', mod, [randomUUID(), ds, tab, 'heading', heading, props[15], true, 'b99'])
    await rejectBy('★ M3: 숨김 행을 heading 으로 옮겨 16번째', 'tg_layout_module_pin_limit',
      `UPDATE layout_module SET area = 'heading', visible = true, order_idx = 'b99', parent_module_id = $2 WHERE data_source_id = $1 AND property_id = $3`,
      [ds, heading, props[16]])
    await client.query(`DELETE FROM layout_module WHERE data_source_id = $1 AND property_id = $2`, [ds, props[14]])
    await rejectBy('★ 숨긴 고정', 'ck_layout_module_pinned', mod, [randomUUID(), ds, tab, 'heading', heading, props[15], false, 'b99'])
    await rejectBy('★ 순서 없는 고정', 'ck_layout_module_pinned', mod, [randomUUID(), ds, tab, 'heading', heading, props[15], true, null])

    // 속성을 지우면(soft delete) 고정이 풀린다 · 숨김은 남는다
    const pinnedOf = async (p) => (await client.query(`SELECT count(*)::int AS n FROM layout_module WHERE property_id = $1`, [p])).rows[0].n
    await client.query(`UPDATE property SET deleted_at = now() WHERE id = ANY($1::text[])`, [[props[0], props[16]]])
    const [pinnedGone, hiddenKept] = [await pinnedOf(props[0]), await pinnedOf(props[16])]
    if (pinnedGone === 0 && hiddenKept === 1) ok('★ 속성을 지우면 고정 행이 지워진다 — 숨김 행은 남는다(되살리면 숨김이 돌아온다)')
    else fail(`지운 속성의 고정 ${pinnedGone}행 · 숨김 ${hiddenKept}행 — 1 · 0 이 아니라 0 · 1 이어야 한다`)
  }

  console.log('\n[46] 페이지 설정 (0044 의 page_layout CHECK / §3.6 [보강] 페이지 설정 · 3b-1조각)')
  {
    // 0044 가 건 CHECK 넷은 3b-1 이 칸을 쓰기 시작하기 전까지 거부를 확인한 적이 없다 — 여기서 본다.
    const root = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'z46', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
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
    const ds = randomUUID()
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '소스', now(), now())`, [ds, dbId])
    await client.query(
      `INSERT INTO page_layout (data_source_id, backlinks_mode, inline_comment_mode, show_discussions, show_property_icons, full_width)
       VALUES ($1, 'off', 'minimal', false, false, true)`,
      [ds],
    )
    ok('페이지 설정 다섯 칸을 모두 바꾼 머리 — 정상 경로가 통과한다')

    const rejectBy = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    const set = (column) => `UPDATE page_layout SET ${column} = $2 WHERE data_source_id = $1`
    await rejectBy('★ 모르는 백링크 표시', 'ck_page_layout_backlinks', set('backlinks_mode'), [ds, 'sometimes'])
    await rejectBy('★ 모르는 인라인 코멘트 표시', 'ck_page_layout_inline_comment', set('inline_comment_mode'), [ds, 'loud'])
    await rejectBy('모르는 구조', 'ck_page_layout_structure', set('structure'), [ds, 'grid'])
    await rejectBy('버전 0 — 머리가 있으면 1 부터', 'ck_page_layout_version', set('version'), [ds, 0])
  }

  console.log('\n[47] 본문 모듈 · 상세 패널 (0065 / §3.6 M4 · [보강] 본문 모듈 · 상세 패널 · 3c-1조각)')
  {
    // 데이터베이스 하나 · 소스 하나 · 숫자 속성 셋 · 관계형 하나 · 레이아웃 한 벌.
    const root = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'z47', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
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
    const ds = randomUUID()
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '소스', now(), now())`, [ds, dbId])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbId, ds])
    const pid = () => randomUUID().replaceAll('-', '').slice(0, 21)
    const [main1, panel1, spare, rel] = [pid(), pid(), pid(), pid()]
    for (const [id, key] of [[main1, 'a1'], [panel1, 'a2'], [spare, 'a3']]) {
      await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx) VALUES ($1, $2, $3, 'number', $4)`, [id, ds, `칸${key}`, key])
    }
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
       VALUES ($1, $2, '관계', 'relation', $3::jsonb, 'a4', now(), now())`,
      [rel, ds, JSON.stringify({ target_data_source_id: ds })],
    )
    const tab = randomUUID()
    const heading = randomUUID()
    const group = randomUUID()
    await client.query(`INSERT INTO page_layout (data_source_id) VALUES ($1)`, [ds])
    await client.query(`INSERT INTO layout_tab (id, data_source_id, kind, order_idx) VALUES ($1, $2, 'content', 'a0')`, [tab, ds])
    await client.query(`INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, order_idx) VALUES ($1, $2, $3, 'heading', 'heading', 'a0')`, [heading, ds, tab])
    await client.query(`INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, order_idx) VALUES ($1, $2, $3, 'property_group', 'main', 'b0')`, [group, ds, tab])
    const mod = `INSERT INTO layout_module (id, data_source_id, tab_id, kind, area, parent_module_id, property_id, visible, order_idx)
                 VALUES ($1, $2, $3, 'property', $4, $5, $6, $7, $8)`
    await client.query(mod, [randomUUID(), ds, tab, 'main', null, main1, true, 'b1'])
    await client.query(mod, [randomUUID(), ds, tab, 'panel', null, panel1, true, 'c0'])
    ok('본문 모듈 · 패널 모듈(부모 없음 · 보임 · 순서) — 정상 경로가 통과한다')

    const rejectBy = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejectBy('★ 순서 없는 본문 모듈', 'ck_layout_module_place', mod, [randomUUID(), ds, tab, 'main', null, spare, true, null])
    await rejectBy('★ 숨긴 본문 모듈(부모 없음)', 'ck_layout_module_place', mod, [randomUUID(), ds, tab, 'main', null, spare, false, 'b2'])
    await rejectBy('★ 그룹 아래의 보이는 행', 'ck_layout_module_place', mod, [randomUUID(), ds, tab, 'main', group, spare, true, null])
    await rejectBy('★ M4: 관계형을 패널에', 'tg_layout_module_panel_type', mod, [randomUUID(), ds, tab, 'panel', null, rel, true, 'c1'])
    // 관계형은 본문 모듈로는 된다 — 그것을 패널로 옮기는 UPDATE 가 막힌다(한 문장의 CTE 로 넣고 옮기면 UPDATE 가 넣은 행을 못 본다)
    const relModule = randomUUID()
    await client.query(mod, [relModule, ds, tab, 'main', null, rel, true, 'b3'])
    await rejectBy('★ M4: 관계형의 본문 모듈을 패널로 옮긴다', 'tg_layout_module_panel_type',
      `UPDATE layout_module SET area = 'panel' WHERE id = $1`, [relModule])

    // 패널에 있던 속성이 관계형이 되면 패널에서 내린다
    await client.query(`UPDATE property SET type = 'relation', config = $2::jsonb WHERE id = $1`, [panel1, JSON.stringify({ target_data_source_id: ds })])
    const left = (await client.query(`SELECT count(*)::int AS n FROM layout_module WHERE property_id = $1`, [panel1])).rows[0].n
    const mainKept = (await client.query(`SELECT count(*)::int AS n FROM layout_module WHERE property_id = $1`, [main1])).rows[0].n
    if (left === 0 && mainKept === 1) ok('★ 패널의 속성이 관계형이 되면 패널에서 내린다(속성 묶음으로) — 다른 모듈은 그대로')
    else fail(`관계형이 된 패널 모듈 ${left}행 · 본문 모듈 ${mainKept}행 — 0 · 1 이어야 한다`)
  }

  console.log('\n[48] 레이아웃의 직전 버전 (0066 / §3.6 [보강] 레이아웃의 직전 버전 · 3e-1조각)')
  {
    const root = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'z48', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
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
    const ds = randomUUID()
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '소스', now(), now())`, [ds, dbId])
    const put = `INSERT INTO page_layout_history (data_source_id, after_version, snapshot) VALUES ($1, $2, $3::jsonb)`
    await client.query(put, [ds, 1, JSON.stringify({ order: [], hidden: [] })])
    ok('직전 버전 한 행 — 정상 경로가 통과한다')

    const rejectBy = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejectBy('★ 한 단계뿐 — 소스의 둘째 기록', 'page_layout_history_pkey', put, [ds, 2, '{}'])
    await rejectBy('★ 버전 0', 'ck_page_layout_history_version', `UPDATE page_layout_history SET after_version = 0 WHERE data_source_id = $1`, [ds])
    await rejectBy('★ 스냅샷이 객체가 아니다', 'ck_page_layout_history_snapshot', `UPDATE page_layout_history SET snapshot = '[]'::jsonb WHERE data_source_id = $1`, [ds])

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM data_source WHERE id = $1`, [ds])
    const left = (await client.query(`SELECT count(*)::int AS n FROM page_layout_history WHERE data_source_id = $1`, [ds])).rows[0].n
    await client.query('ROLLBACK TO SAVEPOINT cascade')
    if (left === 0) ok('소스를 영구히 지우면 직전 버전도 CASCADE 된다')
    else fail(`소스를 지웠는데 직전 버전이 ${left}행 남았다`)
  }

  console.log('\n[49] 공용 스케줄러 (0068 / §3.10 [보강] 공용 스케줄러 · 4a-1조각)')
  {
    // 검증 트랜잭션 안에서만 넣는다(롤백된다) — 키는 이 프로브만의 것
    const put = `INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key, locked_until, dead_at) VALUES ($1, $2, now(), $3::jsonb, $4, $5, $6)`
    const key = `probe-${randomUUID()}`
    await client.query(put, [randomUUID(), 'version_gc', '{}', key, null, null])
    ok('일 하나(키 있음) — 정상 경로가 통과한다')

    const rejectBy = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejectBy('★ 살아 있는 일은 키마다 하나', 'ux_scheduled_job_dedupe', put, [randomUUID(), 'version_gc', '{}', key, null, null])
    await rejectBy('★ 모르는 일', 'ck_scheduled_job_kind', put, [randomUUID(), 'mystery', '{}', null, null, null])
    await rejectBy('일의 내용이 객체가 아니다', 'ck_scheduled_job_payload', put, [randomUUID(), 'version_gc', '[]', null, null, null])
    await rejectBy('★ 죽은 일이 임대를 쥔다', 'ck_scheduled_job_dead', put, [randomUUID(), 'version_gc', '{}', null, new Date(), new Date()])
    await rejectBy('시도 횟수가 음수', 'ck_scheduled_job_attempts', `UPDATE scheduled_job SET attempts = -1 WHERE dedupe_key = $1`, [key])

    // 죽은 일은 키를 막지 않는다(부분 UNIQUE)
    await client.query('SAVEPOINT dead')
    await client.query(`UPDATE scheduled_job SET dead_at = now() WHERE dedupe_key = $1`, [key])
    let revived = false
    try {
      await client.query(put, [randomUUID(), 'version_gc', '{}', key, null, null])
      revived = true
    } catch {
      revived = false
    }
    await client.query('ROLLBACK TO SAVEPOINT dead')
    if (revived) ok('죽은 일은 키를 막지 않는다 — 같은 키로 새 일을 넣는다')
    else fail('죽은 일이 키를 막았다')
  }

  console.log('\n[50] 휴지통 자동 비우기 (0069 / §3.4 [보강] 휴지통 자동 비우기 · 4b-1조각)')
  {
    const put = `INSERT INTO scheduled_job (id, kind, run_at, dedupe_key) VALUES ($1, $2, now(), $3)`
    await client.query('SAVEPOINT probe')
    try {
      await client.query(put, [randomUUID(), 'trash_purge', `probe-${randomUUID()}`])
      ok('★ 일의 종류에 trash_purge 가 있다 — 두 번째 소비자를 넣을 수 있다')
    } catch (e) {
      fail(`trash_purge 를 넣지 못했다 (${e.constraint ?? e.code} — ${e.message})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    try {
      await client.query(put, [randomUUID(), 'trash_purge_x', null])
      await client.query('ROLLBACK TO SAVEPOINT probe')
      fail('모르는 일이 통과했다 — CHECK 를 넓히다 목록을 잃었다')
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT probe')
      if (e.constraint === 'ck_scheduled_job_kind') ok(`모르는 일은 여전히 거부된다 — ck_scheduled_job_kind (${e.code})`)
      else fail(`모르는 일이 ck_scheduled_job_kind 가 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
    }
    const index = await client.query(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'ix_data_source_purge_due'`,
    )
    if (/WHERE \(lifecycle = 'trashed'/.test(index.rows[0]?.indexdef ?? '')) ok('만료가 된 소스 휴지통의 부분 색인 — 휴지통에 있는 것만')
    else fail(`ix_data_source_purge_due 가 없거나 모양이 다르다: ${index.rows[0]?.indexdef ?? '없음'}`)
  }

  console.log('\n[51] 물리 삭제 (0070 / §3.4 [보강] 물리 삭제 · 4b-2조각)')
  {
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`INSERT INTO scheduled_job (id, kind, run_at, dedupe_key) VALUES ($1, 'trash_hard_delete', now(), $2)`, [
        randomUUID(),
        `probe-${randomUUID()}`,
      ])
      ok('★ 일의 종류에 trash_hard_delete 가 있다 — 세 번째 소비자를 넣을 수 있다')
    } catch (e) {
      fail(`trash_hard_delete 를 넣지 못했다 (${e.constraint ?? e.code} — ${e.message})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    const kinds = await client.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_scheduled_job_kind'`,
    )
    const def = kinds.rows[0]?.def ?? ''
    if (['version_gc', 'trash_purge', 'trash_hard_delete'].every((k) => def.includes(`'${k}'`))) ok('앞의 두 소비자도 그대로 받는다')
    else fail(`CHECK 를 넓히다 앞의 종류를 잃었다: ${def}`)
    const indexes = await client.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
      [['ix_data_source_hard_del_due', 'ix_block_trash_root']],
    )
    const defOf = (name) => indexes.rows.find((r) => r.indexname === name)?.indexdef ?? ''
    if (/\(purged_at\) WHERE \(lifecycle = 'purged'/.test(defOf('ix_data_source_hard_del_due'))) ok('지울 때가 된 소스의 부분 색인 — purged 인 것만')
    else fail(`ix_data_source_hard_del_due 가 없거나 모양이 다르다: ${defOf('ix_data_source_hard_del_due') || '없음'}`)
    if (/\(trash_root_id\) WHERE \(trash_root_id IS NOT NULL\)/.test(defOf('ix_block_trash_root'))) ok('묶음을 루트로 찾는 부분 색인 — 휴지통 · purged 인 것만')
    else fail(`ix_block_trash_root 가 없거나 모양이 다르다: ${defOf('ix_block_trash_root') || '없음'}`)
  }

  console.log('\n[52] 리마인더 (0072 / §3.8 [보강] 리마인더 · 4c-1조각)')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId, randomUUID()],
    )
    const put = `INSERT INTO reminder (id, workspace_id, block_id, page_id, property_id, target_at, timezone, lead_minutes, fire_at, recipient_ids, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, 'Asia/Seoul', $7, $8, $9::uuid[], $10)`
    const at = new Date('2030-01-01T00:00:00Z')
    const minus = (minutes) => new Date(at.getTime() - minutes * 60_000)
    await client.query(put, [randomUUID(), wsId, pageId, pageId, null, at, 30, minus(30), [userId], userId])
    ok('리마인더 하나(30분 전) — 정상 경로가 통과한다')

    const rejectBy = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejectBy('★ 울릴 시각이 식과 다르다(리드 30 인데 그 시각)', 'ck_reminder_fire_at', [randomUUID(), wsId, pageId, pageId, null, at, 30, at, [userId], userId])
    await rejectBy('리드가 일주일을 넘는다', 'ck_reminder_lead', [randomUUID(), wsId, pageId, pageId, null, at, 10081, minus(10081), [userId], userId])
    await rejectBy('★ 받는 사람이 없다', 'ck_reminder_recipients', [randomUUID(), wsId, pageId, pageId, null, at, 0, at, [], userId])
    // CHECK 은 FK 보다 먼저 본다 — 없는 속성 id 로도 이 거부를 볼 수 있다
    await rejectBy('★ 날짜 속성의 리마인더인데 블록이 그 행이 아니다', 'ck_reminder_property_block', [randomUUID(), wsId, userId, pageId, 'nope', at, 0, at, [userId], userId])
  }

  console.log('\n[53] 리마인더 울리기 (0073 / §3.8 [보강] 리마인더 ⑧ · 4c-2조각)')
  {
    const kinds = await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_scheduled_job_kind'`)
    const kindDef = kinds.rows[0]?.def ?? ''
    if (['version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire'].every((k) => kindDef.includes(`'${k}'`))) {
      ok('★ 일의 종류에 reminder_fire 가 있다 · 앞의 셋도 그대로')
    } else fail(`일의 종류가 어긋났다: ${kindDef}`)
    const types = await client.query(
      `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c WHERE c.conname = 'activity_event_type_check' AND c.conrelid = 'activity_event'::regclass`,
    )
    const typeDef = types.rows[0]?.def ?? ''
    if (typeDef.includes("'reminder.fired'") && typeDef.includes("'access.granted'")) ok('활동 종류에 reminder.fired 가 있다 · 앞의 것도 그대로')
    else fail(`활동 종류가 어긋났다: ${typeDef}`)
  }

  console.log('\n[54] 알림 · 활동 데이터 수명 (0074 / §3.8 [보강] 알림 · 활동 데이터 수명 · 4d-1조각)')
  {
    const kinds = await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_scheduled_job_kind'`)
    const kindDef = kinds.rows[0]?.def ?? ''
    if (['version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention'].every((k) => kindDef.includes(`'${k}'`))) {
      ok('★ 일의 종류에 data_retention 이 있다 · 앞의 넷도 그대로')
    } else fail(`일의 종류가 어긋났다: ${kindDef}`)
    const index = await client.query(`SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'ix_notification_processed'`)
    const indexDef = index.rows[0]?.indexdef ?? ''
    if (/GREATEST\(read_at, archived_at\)/.test(indexDef) && /WHERE \(\(read_at IS NOT NULL\) OR \(archived_at IS NOT NULL\)\)/.test(indexDef)) {
      ok('처리한 알림의 색인 — 늦은 쪽의 시각 · 읽었거나 보관한 것만')
    } else fail(`ix_notification_processed 가 없거나 모양이 다르다: ${indexDef || '없음'}`)
    // 함수는 검증 트랜잭션 안에서 부른다 — 만든 파티션은 롤백된다
    await client.query('SAVEPOINT partition')
    try {
      const made = await client.query(`SELECT ensure_activity_partition(2199) AS a, ensure_activity_partition(2199) AS b`)
      const { a, b } = made.rows[0] ?? {}
      if (a === 'created' && b === 'exists') ok("★ 파티션 함수 — 없으면 만들고('created') 있으면 그대로('exists')")
      else fail(`파티션 함수의 답이 다르다: ${a} · ${b}`)
      // DEFAULT 에 그 해의 행이 이미 있으면 붙일 수 없다 — 만들지 않고 'blocked'
      const blockPage = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                            created_at, last_edited_at)
         VALUES ($1, $2, 'page', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [blockPage, wsId, randomUUID()],
      )
      await client.query(
        `INSERT INTO activity_event (id, workspace_id, page_id, type, payload, created_at)
         VALUES ($1, $2, $3, 'page.created', '{}'::jsonb, '2198-06-01T00:00:00Z')`,
        [randomUUID(), wsId, blockPage],
      )
      const blocked = (await client.query(`SELECT ensure_activity_partition(2198) AS s`)).rows[0]?.s
      if (blocked === 'blocked') ok("★ DEFAULT 에 그 해의 행이 있으면 만들지 않는다('blocked' — 그 해는 DEFAULT 에 남는다)")
      else fail(`DEFAULT 에 행이 있는데 ${blocked} 를 답했다`)
    } catch (e) {
      fail(`파티션 함수가 실패했다: ${e.message}`)
    }
    await client.query('ROLLBACK TO SAVEPOINT partition')
  }

  console.log('\n[55] 페이지 웹훅 (0075 / §3.8 [보강] 페이지 웹훅 · 4e-1조각)')
  {
    const hookPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [hookPage, wsId, randomUUID()],
    )
    const put = `INSERT INTO page_webhook (id, workspace_id, page_id, url_sealed, url_hint, created_by, paused_at, pause_reason)
                 VALUES ($1, $2, $3, '\\x01'::bytea, 'hooks.example.com/…abcd', $4, $5, $6)`
    await client.query(put, [randomUUID(), wsId, hookPage, userId, null, null])
    await client.query(put, [randomUUID(), wsId, hookPage, userId, new Date(), 'failures'])
    ok('웹훅 둘(켜짐 · 실패로 멈춤) — 정상 경로가 통과한다')

    const rejectBy = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejectBy('★ 멈춘 시각만 있고 까닭이 없다', 'ck_page_webhook_pause_pair', [randomUUID(), wsId, hookPage, userId, new Date(), null])
    await rejectBy('★ 까닭만 있고 멈춘 시각이 없다', 'ck_page_webhook_pause_pair', [randomUUID(), wsId, hookPage, userId, null, 'manual'])
    await rejectBy('모르는 까닭', 'ck_page_webhook_pause_reason', [randomUUID(), wsId, hookPage, userId, new Date(), 'tired'])

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM block WHERE id = $1`, [hookPage])
    const left = (await client.query(`SELECT count(*)::int AS n FROM page_webhook WHERE page_id = $1`, [hookPage])).rows[0].n
    if (left === 0) ok('★ 페이지 행이 지워지면 웹훅도 함께 지워진다(CASCADE)')
    else fail(`페이지를 지웠는데 웹훅 ${left}개가 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }

  console.log('\n[56] 웹훅 보내기 (0076 / §3.8 [보강] 페이지 웹훅 — 보내기 · 4e-2조각)')
  {
    const kinds = await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_scheduled_job_kind'`)
    const kindDef = kinds.rows[0]?.def ?? ''
    if (['version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver'].every((k) => kindDef.includes(`'${k}'`))) {
      ok('★ 일의 종류에 webhook_deliver 가 있다 · 앞의 다섯도 그대로')
    } else fail(`일의 종류가 어긋났다: ${kindDef}`)

    const hookPage = randomUUID()
    const hookId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [hookPage, wsId, randomUUID()],
    )
    await client.query(
      `INSERT INTO page_webhook (id, workspace_id, page_id, url_sealed, url_hint, created_by) VALUES ($1, $2, $3, '\\x01'::bytea, 'h', $4)`,
      [hookId, wsId, hookPage, userId],
    )
    const put = `INSERT INTO webhook_delivery (id, webhook_id, event_ids, window_end, status, next_attempt_at, finished_at)
                 VALUES ($1, $2, $3::uuid[], now(), $4, $5, $6)`
    const ev = [randomUUID()]
    await client.query(put, [randomUUID(), hookId, ev, 'collecting', null, null])
    await client.query(put, [randomUUID(), hookId, ev, 'pending', new Date(), null])
    await client.query(put, [randomUUID(), hookId, ev, 'sent', null, new Date()])
    ok('묶음 셋(모으는 중 · 보낼 차례 · 보냄) — 정상 경로가 통과한다')

    const rejectBy = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejectBy('★ 웹훅마다 모으는 묶음은 하나', 'ux_webhook_delivery_collecting', [randomUUID(), hookId, ev, 'collecting', null, null])
    await rejectBy('★ 보낼 차례인데 보낼 시각이 없다', 'ck_webhook_delivery_pending', [randomUUID(), hookId, ev, 'pending', null, null])
    await rejectBy('보낸 것에 보낼 시각이 남아 있다', 'ck_webhook_delivery_pending', [randomUUID(), hookId, ev, 'sent', new Date(), new Date()])
    await rejectBy('★ 끝났는데 끝난 시각이 없다', 'ck_webhook_delivery_finished', [randomUUID(), hookId, ev, 'failed', null, null])
    await rejectBy('모으는 중인데 끝난 시각이 있다', 'ck_webhook_delivery_finished', [randomUUID(), hookId, ev, 'collecting', null, new Date()])
    await rejectBy('★ 이벤트가 하나도 없다', 'ck_webhook_delivery_events', [randomUUID(), hookId, [], 'dropped', null, new Date()])
    await rejectBy('모르는 상태', 'ck_webhook_delivery_status', [randomUUID(), hookId, ev, 'retrying', null, null])
  }

  console.log('\n[57] 자동화 엔진 · 버튼 속성 (0078 / §3.10 [보강] 자동화 엔진 · 버튼 속성 · 5a-1조각)')
  {
    // 표 하나와 속성 둘(숫자 · 버튼) — data source 는 앞의 프로브가 쓰지 않은 새 것
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '자동화', 1)`, [dsId, dbBlock])
    const buttonProp = `btn${randomUUID().replaceAll('-', '').slice(0, 18)}`
    const numberProp = `num${randomUUID().replaceAll('-', '').slice(0, 18)}`
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at)
       VALUES ($1, $3, '버튼', 'button', 'a0', now(), now()), ($2, $3, '숫자', 'number', 'a1', now(), now())`,
      [buttonProp, numberProp, dsId],
    )
    const rowPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'a0', ARRAY[$4::uuid], $4, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rowPage, wsId, dsId, dbBlock],
    )
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowPage, dsId])

    const tryReject = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await tryReject('★ 버튼 프로퍼티에는 셀이 없다', 'tg_ppv_type_guard',
      `INSERT INTO page_property_value (page_id, property_id, value) VALUES ($1, $2, '{}'::jsonb)`, [rowPage, buttonProp])

    const putAutomation = `INSERT INTO automation (id, workspace_id, kind, host_property_id, host_data_source_id, host_page_id, created_by, name)
                           VALUES ($1, $2, $3, $4, $5, $6, $7, '프로브')` // 이름은 0079 의 DB automation 이름 CHECK 를 비켜 간다(이 프로브는 주인 칸을 본다)
    const automationId = randomUUID()
    await client.query(putAutomation, [automationId, wsId, 'button_property', buttonProp, null, null, userId])
    ok('버튼 속성의 automation — 정상 경로가 통과한다')
    await tryReject('★ 버튼 속성마다 automation 하나', 'ux_automation_button_property', putAutomation,
      [randomUUID(), wsId, 'button_property', buttonProp, null, null, userId])
    await tryReject('★ 주인 칸이 둘', 'ck_automation_host', putAutomation, [randomUUID(), wsId, 'button_property', buttonProp, dsId, null, userId])
    await tryReject('★ 종류와 주인 칸이 맞지 않는다(DB automation 인데 속성)', 'ck_automation_host', putAutomation,
      [randomUUID(), wsId, 'db_automation', buttonProp, null, null, userId])
    await tryReject('주인이 없다', 'ck_automation_host', putAutomation, [randomUUID(), wsId, 'button_block', null, null, null, userId])
    // 저장한 사람의 시간대(0118 · A-1) — 모양만 막는다
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`UPDATE automation SET time_zone = 'Asia/Seoul' WHERE id = $1`, [automationId])
      await client.query(`UPDATE automation SET time_zone = 'Etc/GMT+9' WHERE id = $1`, [automationId])
      ok('시간대 이름(Asia/Seoul · Etc/GMT+9) — 정상 경로가 통과한다(0118)')
    } catch (e) {
      fail(`정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await tryReject('★ 시간대에 따옴표 · 공백(0118)', 'ck_automation_time_zone', `UPDATE automation SET time_zone = $2 WHERE id = $1`, [automationId, "Asia/Seoul'; --"])
    await tryReject('시간대가 빈 글(0118)', 'ck_automation_time_zone', `UPDATE automation SET time_zone = $2 WHERE id = $1`, [automationId, ''])

    const putAction = `INSERT INTO automation_action (id, automation_id, order_idx, type, config) VALUES ($1, $2, $3, $4, $5::jsonb)`
    await client.query(putAction, [randomUUID(), automationId, '0000', 'edit_property', '{"v":1,"cells":[]}'])
    await tryReject('★ 모르는 액션', 'ck_automation_action_type', putAction, [randomUUID(), automationId, '0001', 'drop_table', '{}'])
    await tryReject('순서가 네 자리 숫자가 아니다', 'ck_automation_action_order', putAction, [randomUUID(), automationId, 'a0', 'edit_property', '{}'])
    await tryReject('같은 순서 둘', 'ux_automation_action_order', putAction, [randomUUID(), automationId, '0000', 'edit_property', '{}'])
    await tryReject('설정이 객체가 아니다', 'ck_automation_action_config', putAction, [randomUUID(), automationId, '0002', 'edit_property', '[]'])

    const putRun = `INSERT INTO automation_run (id, automation_id, workspace_id, origin, status, idempotency_key, finished_at)
                    VALUES ($1, $2, $3, 'user', $4, $5, $6)`
    await client.query(putRun, [randomUUID(), automationId, wsId, 'success', 'button:k1', new Date()])
    await tryReject('★ 같은 멱등 키 둘', 'ux_automation_run_idempotency', putRun, [randomUUID(), automationId, wsId, 'success', 'button:k1', new Date()])
    await tryReject('★ 끝났는데 끝난 시각이 없다', 'ck_automation_run_finished', putRun, [randomUUID(), automationId, wsId, 'partial', 'button:k2', null])
    await tryReject('도는 중인데 끝난 시각이 있다', 'ck_automation_run_finished', putRun, [randomUUID(), automationId, wsId, 'running', 'button:k3', new Date()])

    // AI 자동 채우기의 실행 기록(AF-1 · 0164) — 'ai_autofill' 이면 속성 · 셈이 있고 automation 은 없다 · 다른 실행엔 셈 칸이 없다 · 셈의 합 ≤ 전체
    const putAutofill = `INSERT INTO automation_run (id, automation_id, workspace_id, run_kind, origin, status, property_id, rows_total, rows_filled, rows_skipped, rows_failed, finished_at)
                         VALUES ($1, $2, $3, $4, 'user', $5, $6, $7, $8, $9, $10, $11)`
    const autofillRun = (over = {}) => {
      const r = { automation: null, kind: 'ai_autofill', status: 'partial', property: buttonProp, total: 5, filled: 2, skipped: 1, failed: 1, finished: new Date(), ...over }
      return [randomUUID(), r.automation, wsId, r.kind, r.status, r.property, r.total, r.filled, r.skipped, r.failed, r.finished]
    }
    await client.query('SAVEPOINT probe')
    try {
      await client.query(putAutofill, autofillRun())
      await client.query(putAutofill, autofillRun({ status: 'running', finished: null, filled: 0, skipped: 0, failed: 0 }))
      await client.query(putAutofill, autofillRun({ total: 0, filled: 0, skipped: 0, failed: 0, status: 'success' }))
      ok('자동 채우기 실행 기록 — 부분 · 도는 중 · 빈 표가 통과한다(0164)')
    } catch (e) {
      fail(`자동 채우기 실행 기록의 정상 경로가 거부됐다 (${e.constraint ?? e.code})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await tryReject('★ 자동 채우기 실행인데 속성이 없다(0164)', 'ck_automation_run_autofill', putAutofill, autofillRun({ property: null }))
    await tryReject('자동 채우기 실행인데 셈이 비었다(0164)', 'ck_automation_run_autofill', putAutofill, autofillRun({ total: null, filled: null, skipped: null, failed: null }))
    await tryReject('자동 채우기 실행이 automation 을 가리킨다(0164 — AF-2 도 넓히지 않는다: 닻을 지우면 기록이 함께 지워지므로)', 'ck_automation_run_autofill', putAutofill, autofillRun({ automation: automationId }))
    await tryReject('★ 자동화 실행에 속성 · 셈 칸이 새었다(0164)', 'ck_automation_run_autofill', putAutofill, autofillRun({ automation: automationId, kind: 'automation' }))
    await tryReject('★ 셈의 합이 전체를 넘는다(0164)', 'ck_automation_run_counts', putAutofill, autofillRun({ total: 3, filled: 2, skipped: 1, failed: 1 }))
    await tryReject('셈이 음수(0164)', 'ck_automation_run_counts', putAutofill, autofillRun({ filled: -1 }))

    // AI 자동 채우기의 자동 트리거(AF-2 · 0165) — 닻은 속성이 주인 · 속성마다 하나 · 꺼진 까닭 no_access · 공용 워커의 새 일
    const autofillAnchor = randomUUID()
    await client.query(putAutomation, [autofillAnchor, wsId, 'ai_autofill', buttonProp, null, null, userId])
    await client.query(`UPDATE automation SET enabled = false, disabled_reason = 'no_access' WHERE id = $1`, [autofillAnchor])
    ok('자동 채우기의 닻 — 속성이 주인 · 꺼진 까닭 no_access 가 통과한다(0165)')
    await tryReject('★ 자동 채우기의 닻은 속성마다 하나(0165)', 'ux_automation_ai_autofill', putAutomation, [randomUUID(), wsId, 'ai_autofill', buttonProp, null, null, userId])
    await tryReject('★ 자동 채우기의 닻이 데이터 소스에 붙었다(0165)', 'ck_automation_host', putAutomation, [randomUUID(), wsId, 'ai_autofill', null, dsId, null, userId])
    await tryReject('자동 채우기의 닻에 주인 칸이 둘(0165)', 'ck_automation_host', putAutomation, [randomUUID(), wsId, 'ai_autofill', buttonProp, null, rowPage, userId])
    await tryReject('모르는 꺼진 까닭(0165)', 'ck_automation_disabled_reason_value', `UPDATE automation SET disabled_reason = 'gone' WHERE id = $1`, [autofillAnchor])
    await tryReject('★ 켜져 있는데 꺼진 까닭이 있다(no_access · 0165)', 'ck_automation_disabled_reason', `UPDATE automation SET enabled = true WHERE id = $1`, [autofillAnchor])
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`INSERT INTO scheduled_job (id, kind, run_at, dedupe_key) VALUES ($1, 'ai_autofill_dispatch', now(), $2)`, [randomUUID(), `probe-${randomUUID()}`])
      ok('★ 일의 종류에 ai_autofill_dispatch 가 있다(0165)')
    } catch (e) {
      fail(`ai_autofill_dispatch 를 넣지 못했다 (${e.constraint ?? e.code} — ${e.message})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')

    // AI 자동 채우기 에이전트(AF-4 · 0166) — 일시정지는 자동 채우기의 닻만 · 예약의 일은 키와 속성 id 가 꼭 있다
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`UPDATE automation SET enabled = false, disabled_reason = 'paused' WHERE id = $1`, [autofillAnchor])
      await client.query(
        `INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key) VALUES ($1, 'ai_autofill_schedule', now(), $2::jsonb, $3)`,
        [randomUUID(), JSON.stringify({ propertyId: buttonProp }), `ai_autofill_schedule:probe-${randomUUID()}`],
      )
      ok('★ 자동 채우기의 닻을 멈춘다(paused) · 예약의 일(키 · 속성 id)이 통과한다(0166)')
    } catch (e) {
      fail(`일시정지 · 예약의 일을 넣지 못했다 (${e.constraint ?? e.code} — ${e.message})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await tryReject('★ 켜져 있는데 멈춘 까닭이 있다(paused · 0166)', 'ck_automation_disabled_reason', `UPDATE automation SET enabled = true, disabled_reason = 'paused' WHERE id = $1`, [autofillAnchor])
    await tryReject('★ 버튼 속성의 automation 을 일시정지(paused)로 껐다 — 자동 채우기의 닻만(0166)', 'ck_automation_paused_kind',
      `UPDATE automation SET enabled = false, disabled_reason = 'paused' WHERE id = $1`, [automationId])
    await tryReject('★ 예약의 일에 키가 없다 — 같은 에이전트가 두 번 돌 수 있다(0166)', 'ck_scheduled_job_autofill_schedule',
      `INSERT INTO scheduled_job (id, kind, run_at, payload) VALUES ($1, 'ai_autofill_schedule', now(), $2::jsonb)`, [randomUUID(), JSON.stringify({ propertyId: buttonProp })])
    await tryReject('예약의 일에 속성 id 가 없다(0166)', 'ck_scheduled_job_autofill_schedule',
      `INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key) VALUES ($1, 'ai_autofill_schedule', now(), '{}'::jsonb, $2)`, [randomUUID(), `ai_autofill_schedule:probe-${randomUUID()}`])

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM property WHERE id = $1`, [buttonProp])
    const left = (await client.query(`SELECT count(*)::int AS n FROM automation_run r JOIN automation a ON a.id = r.automation_id WHERE a.id = $1`, [automationId])).rows[0].n
    const gone = (await client.query(`SELECT count(*)::int AS n FROM automation WHERE id = $1`, [automationId])).rows[0].n
    if (gone === 0 && left === 0) ok('★ 주인(속성) 행이 지워지면 automation · 액션 · 실행 기록이 함께 지워진다(CASCADE)')
    else fail(`속성을 지웠는데 automation ${gone} · 기록 ${left} 이 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }

  console.log('\n[58] DB automation — 트리거 · 꺼진 까닭 (0079 / §3.10 [보강] DB automation · 5b-1조각)')
  {
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '트리거', 1)`, [dsId, dbBlock])
    const prop = `num${randomUUID().replaceAll('-', '').slice(0, 18)}`
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at) VALUES ($1, $2, '수량', 'number', 'a0', now(), now())`,
      [prop, dsId],
    )
    const tryReject = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    const putAutomation = `INSERT INTO automation (id, workspace_id, kind, host_data_source_id, name, enabled, disabled_reason, created_by)
                           VALUES ($1, $2, 'db_automation', $3, $4, $5, $6, $7)`
    const automationId = randomUUID()
    await client.query(putAutomation, [automationId, wsId, dsId, '완료 처리', true, null, userId])
    await client.query(putAutomation, [randomUUID(), wsId, dsId, '떠난 사람의 것', false, 'creator_left', userId])
    ok('DB automation 둘(켜짐 · 만든 사람이 떠나 꺼짐) — 정상 경로가 통과한다')
    await tryReject('★ DB automation 에 이름이 없다', 'ck_automation_db_name', putAutomation, [randomUUID(), wsId, dsId, null, true, null, userId])
    await tryReject('이름이 100자를 넘는다', 'ck_automation_db_name', putAutomation, [randomUUID(), wsId, dsId, 'x'.repeat(101), true, null, userId])
    await tryReject('★ 꺼진 까닭이 있는데 켜져 있다', 'ck_automation_disabled_reason', putAutomation, [randomUUID(), wsId, dsId, '이상한', true, 'failures', userId])
    await tryReject('모르는 까닭', 'ck_automation_disabled_reason_value', putAutomation, [randomUUID(), wsId, dsId, '모름', false, 'tired', userId])

    const putTrigger = `INSERT INTO automation_trigger (id, automation_id, type, property_id, condition, schedule) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`
    await client.query(putTrigger, [randomUUID(), automationId, 'page_added', null, null, null])
    await client.query(putTrigger, [randomUUID(), automationId, 'property_edited', prop, '{"property_id":"x","operator":"is_empty"}', null])
    ok('트리거 둘(행 추가 · 속성 편집과 조건) — 정상 경로가 통과한다')
    await tryReject('★ 속성 편집인데 속성이 없다', 'ck_automation_trigger_property', putTrigger, [randomUUID(), automationId, 'property_edited', null, null, null])
    await tryReject('행 추가인데 속성이 있다', 'ck_automation_trigger_property', putTrigger, [randomUUID(), automationId, 'page_added', prop, null, null])
    await tryReject('★ 행 추가에 조건이 있다', 'ck_automation_trigger_condition', putTrigger, [randomUUID(), automationId, 'page_added', null, '{}', null])
    await tryReject('일정 트리거에 일정이 없다', 'ck_automation_trigger_schedule', putTrigger, [randomUUID(), automationId, 'schedule', null, null, null])
    await tryReject('모르는 트리거', 'ck_automation_trigger_type', putTrigger, [randomUUID(), automationId, 'row_deleted', null, null, null])

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM property WHERE id = $1`, [prop])
    const left = (await client.query(`SELECT count(*)::int AS n FROM automation_trigger WHERE automation_id = $1`, [automationId])).rows[0].n
    if (left === 1) ok('★ 속성이 물리 삭제되면 그 속성의 트리거만 함께 지워진다(CASCADE)')
    else fail(`속성을 지웠는데 트리거가 ${left}개 남았다(1개여야 한다)`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }

  console.log('\n[59] DB automation — 받기 · 실행 (0080 / §3.10 [보강] DB automation — 받기 · 실행 · 5b-2조각)')
  {
    const kinds = await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_scheduled_job_kind'`)
    const kindDef = kinds.rows[0]?.def ?? ''
    if (
      ['version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch'].every((k) =>
        kindDef.includes(`'${k}'`),
      )
    ) {
      ok('★ 일의 종류에 automation_dispatch 가 있다 · 앞의 여섯도 그대로')
    } else fail(`일의 종류가 어긋났다: ${kindDef}`)

    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '받기', 1)`, [dsId, dbBlock])
    const automationId = randomUUID()
    await client.query(
      `INSERT INTO automation (id, workspace_id, kind, host_data_source_id, name, enabled, created_by)
       VALUES ($1, $2, 'db_automation', $3, '받기', true, $4)`,
      [automationId, wsId, dsId, userId],
    )
    // 행 자리 — FK 는 block 만 본다
    const rowA = dbBlock
    const rowB = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'block', $3, 'a1', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rowB, wsId, randomUUID()],
    )
    const put = `INSERT INTO automation_event (id, automation_id, page_id, before, window_end, status, locked_until)
                 VALUES ($1, $2, $3, $4::jsonb, now(), $5, $6)`
    await client.query(put, [randomUUID(), automationId, rowA, '{}', 'collecting', null])
    await client.query(put, [randomUUID(), automationId, rowA, '{"p":null}', 'dispatching', new Date()])
    await client.query(put, [randomUUID(), automationId, rowB, '{}', 'collecting', null])
    ok('묶음 셋(모으는 중 · 같은 행의 잡힌 것 · 다른 행) — 정상 경로가 통과한다')
    const rejectBy = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejectBy('★ automation · 행마다 모으는 묶음은 하나', 'ux_automation_event_collecting', [randomUUID(), automationId, rowA, '{}', 'collecting', null])
    await rejectBy('★ 잡혔는데 임대가 없다', 'ck_automation_event_lease', [randomUUID(), automationId, rowB, '{}', 'dispatching', null])
    await rejectBy('모으는 중인데 임대가 있다', 'ck_automation_event_lease', [randomUUID(), automationId, rowB, '{}', 'collecting', new Date()])
    await rejectBy('창 전 값이 객체가 아니다', 'ck_automation_event_before', [randomUUID(), automationId, rowB, '[]', 'dispatching', new Date()])
    await rejectBy('모르는 상태', 'ck_automation_event_status', [randomUUID(), automationId, rowB, '{}', 'done', null])
    // 다시 미룬 횟수(AF-2 · 0165) — 기본 0 · 음수는 거부
    const attemptsDefault = (await client.query(`SELECT min(attempts) AS lo, max(attempts) AS hi FROM automation_event WHERE automation_id = $1`, [automationId])).rows[0]
    if (attemptsDefault.lo === 0 && attemptsDefault.hi === 0) ok('★ automation_event.attempts 기본값 0(0165)')
    else fail(`automation_event.attempts 의 기본값이 0 이 아니다 — ${JSON.stringify(attemptsDefault)}`)
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`UPDATE automation_event SET attempts = -1 WHERE automation_id = $1`, [automationId])
      await client.query('ROLLBACK TO SAVEPOINT probe')
      fail('★ 다시 미룬 횟수가 음수 — 거부되어야 하는데 통과했다(0165)')
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT probe')
      if (e.constraint === 'ck_automation_event_attempts') ok(`★ 다시 미룬 횟수가 음수 — ck_automation_event_attempts 가 거부함 (${e.code})`)
      else fail(`다시 미룬 횟수가 음수 — ck_automation_event_attempts 가 아니라 ${e.constraint ?? e.code} 에 걸렸다`)
    }

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM automation WHERE id = $1`, [automationId])
    const left = (await client.query(`SELECT count(*)::int AS n FROM automation_event WHERE automation_id = $1`, [automationId])).rows[0].n
    if (left === 0) ok('★ automation 을 지우면 그 묶음도 함께 지워진다(CASCADE)')
    else fail(`automation 을 지웠는데 묶음 ${left}개가 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }

  console.log('\n[60] send_webhook — 배달 (0081 / §3.10 [보강] 자동화 엔진 ⑫ · 5c-1조각)')
  {
    const plans = await client.query(
      `SELECT p.code, e.kind, e.value FROM plan p JOIN plan_entitlement e ON e.plan_id = p.id AND e.key = 'automation.webhook' ORDER BY p.code`,
    )
    const byPlan = Object.fromEntries(plans.rows.map((r) => [r.code, r.kind === 'boolean' ? r.value : `(${r.kind})`]))
    if (plans.rows.length === 4 && byPlan.free === false && byPlan.plus === true && byPlan.business === true && byPlan.enterprise === true) {
      ok('★ 엔타이틀먼트 automation.webhook — Free 만 false · 네 요금제 모두 줄이 있다')
    } else fail(`automation.webhook 줄이 어긋났다: ${JSON.stringify(byPlan)}`)

    // 배달의 FK 만 본다 — DB automation 하나를 세운다
    const automationId = randomUUID()
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '배달', 1)`, [dsId, dbBlock])
    await client.query(
      `INSERT INTO automation (id, workspace_id, kind, host_data_source_id, name, enabled, created_by) VALUES ($1, $2, 'db_automation', $3, '배달', true, $4)`,
      [automationId, wsId, dsId, userId],
    )
    const runId = randomUUID()
    await client.query(
      `INSERT INTO automation_run (id, automation_id, workspace_id, origin, depth, status, steps) VALUES ($1, $2, $3, 'user', 0, 'running', '[]'::jsonb)`,
      [runId, automationId, wsId],
    )
    const put = `INSERT INTO automation_delivery (id, run_id, automation_id, workspace_id, url_sealed, url_hint, headers, payload, status, next_attempt_at, finished_at)
                 VALUES ($1, $2, $3, $4, '\\x01'::bytea, 'hooks.example.com', $5::jsonb, $6::jsonb, $7, $8, $9)`
    const now = new Date()
    await client.query(put, [randomUUID(), runId, automationId, wsId, '[]', '{}', 'pending', now, null])
    await client.query(put, [randomUUID(), runId, automationId, wsId, '[{"name":"x","valueSealed":"AA=="}]', '{"run_id":"r"}', 'sent', null, now])
    ok('배달 둘(보낼 차례 · 보냄) — 정상 경로가 통과한다')
    const rejectBy = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejectBy('★ 보낼 차례인데 보낼 시각이 없다', 'ck_automation_delivery_pending', [randomUUID(), runId, automationId, wsId, '[]', '{}', 'pending', null, null])
    await rejectBy('보낸 것에 보낼 시각이 남아 있다', 'ck_automation_delivery_pending', [randomUUID(), runId, automationId, wsId, '[]', '{}', 'sent', now, now])
    await rejectBy('★ 끝났는데 끝난 시각이 없다', 'ck_automation_delivery_finished', [randomUUID(), runId, automationId, wsId, '[]', '{}', 'failed', null, null])
    await rejectBy('헤더가 배열이 아니다', 'ck_automation_delivery_headers', [randomUUID(), runId, automationId, wsId, '{}', '{}', 'dropped', null, now])
    await rejectBy('몸이 객체가 아니다', 'ck_automation_delivery_payload', [randomUUID(), runId, automationId, wsId, '[]', '[]', 'dropped', null, now])
    await rejectBy('모르는 상태', 'ck_automation_delivery_status', [randomUUID(), runId, automationId, wsId, '[]', '{}', 'retrying', null, null])

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM automation_run WHERE id = $1`, [runId])
    const left = (await client.query(`SELECT count(*)::int AS n FROM automation_delivery WHERE run_id = $1`, [runId])).rows[0].n
    if (left === 0) ok('★ 실행 기록을 지우면(보관 상한 · 되돌린 실행) 그 배달도 함께 지워진다(CASCADE)')
    else fail(`실행 기록을 지웠는데 배달 ${left}개가 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }

  console.log('\n[61] send_webhook — 보내기 (0082 / §3.10 [보강] 자동화 엔진 ⑬ · 5c-2조각)')
  {
    const kinds = await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_scheduled_job_kind'`)
    const kindDef = kinds.rows[0]?.def ?? ''
    if (
      ['version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch', 'automation_webhook'].every(
        (k) => kindDef.includes(`'${k}'`),
      )
    ) {
      ok('★ 일의 종류에 automation_webhook 이 있다 · 앞의 일곱도 그대로')
    } else fail(`일의 종류가 어긋났다: ${kindDef}`)

    const reasons = await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_automation_disabled_reason_value'`)
    const reasonDef = reasons.rows[0]?.def ?? ''
    if (['creator_left', 'trigger_broken', 'failures', 'webhook_failed'].every((r) => reasonDef.includes(`'${r}'`))) {
      ok('★ 꺼진 까닭에 webhook_failed 가 있다 · 앞의 셋도 그대로')
    } else fail(`꺼진 까닭이 어긋났다: ${reasonDef}`)

    const idx = await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_automation_delivery_finished'`)
    if ((idx.rows[0]?.indexdef ?? '').includes('WHERE (finished_at IS NOT NULL)')) ok('끝난 배달을 지우는 색인(부분)')
    else fail(`ix_automation_delivery_finished 가 어긋났다: ${idx.rows[0]?.indexdef}`)
  }

  console.log('\n[62] 버튼 블록 (0083 / §3.10 [보강] 자동화 엔진 ⑰ · 5e-1조각)')
  {
    const pageBlock = randomUUID()
    const buttonBlock = randomUUID()
    for (const [id, type, parent] of [[pageBlock, 'page', randomUUID()], [buttonBlock, 'button', pageBlock]]) {
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                            created_at, last_edited_at)
         VALUES ($1, $2, $3, 'block', $4, 'a0', '{}', $5, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, type, parent, pageBlock],
      )
    }
    const put = `INSERT INTO automation (id, workspace_id, kind, host_page_id, created_by) VALUES ($1, $2, 'button_block', $3, $4)`
    await client.query(put, [randomUUID(), wsId, buttonBlock, userId])
    ok('버튼 블록의 automation — 정상 경로가 통과한다')
    await client.query('SAVEPOINT probe')
    try {
      await client.query(put, [randomUUID(), wsId, buttonBlock, userId])
      await client.query('ROLLBACK TO SAVEPOINT probe')
      fail('★ 같은 블록의 두 번째 automation — 거부되어야 하는데 통과했다')
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT probe')
      if (e.constraint === 'ux_automation_button_block') ok(`★ 블록마다 automation 하나 — ux_automation_button_block 가 거부함 (${e.code})`)
      else fail(`ux_automation_button_block 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
    }
    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM block WHERE id = $1`, [buttonBlock])
    const left = (await client.query(`SELECT count(*)::int AS n FROM automation WHERE host_page_id = $1`, [buttonBlock])).rows[0].n
    if (left === 0) ok('★ 블록이 지워지면 그 automation 도 함께 지워진다(CASCADE)')
    else fail(`블록을 지웠는데 automation ${left}개가 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }

  console.log('\n[63] 웹 게시 — 공개 링크 (0084 / §3.3 끝 [정정] 웹 게시 · 6a-1조각)')
  {
    const pageBlock = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageBlock, wsId, randomUUID()],
    )
    const token = 'abcdefghijklmnopqrstuv'
    await client.query(`INSERT INTO public_link (node_id, enabled, token, created_by) VALUES ($1, true, $2, $3)`, [pageBlock, token, userId])
    const row = (await client.query(`SELECT robots_directive, ai_crawler, level FROM public_link WHERE node_id = $1`, [pageBlock])).rows[0]
    if (row.robots_directive === 'noindex' && row.ai_crawler === 'deny' && row.level === 'view') {
      ok('★ 기본값 — noindex · AI 크롤러 deny · view (마스터 §9.4)')
    } else fail(`공개 링크의 기본값이 어긋났다: ${JSON.stringify(row)}`)

    const rejects = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejects('★ 토큰 없이 켠 공개 링크', `UPDATE public_link SET token = NULL WHERE node_id = $1`, [pageBlock], 'ck_public_link_enabled_token')
    await rejects('모양이 틀린 토큰', `UPDATE public_link SET token = 'short' WHERE node_id = $1`, [pageBlock], 'ck_public_link_token')
    await rejects('색인 지시의 값', `UPDATE public_link SET robots_directive = 'all' WHERE node_id = $1`, [pageBlock], 'ck_public_link_robots')
    await rejects(
      "★ acl_entry 의 'public' 주체",
      `INSERT INTO acl_entry (id, node_kind, node_id, principal_type, principal_id, level) VALUES ($1, 'block', $2, 'public', NULL, 'view')`,
      [randomUUID(), pageBlock],
      'ck_acl_no_public',
    )

    await client.query(`UPDATE public_link SET enabled = false, token = NULL WHERE node_id = $1`, [pageBlock])
    ok('꺼진 공개 링크는 토큰이 없어도 된다')

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM block WHERE id = $1`, [pageBlock])
    const left = (await client.query(`SELECT count(*)::int AS n FROM public_link WHERE node_id = $1`, [pageBlock])).rows[0].n
    if (left === 0) ok('★ 블록이 지워지면 공개 링크도 함께 지워진다(CASCADE)')
    else fail(`블록을 지웠는데 공개 링크 ${left}개가 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }

  console.log('\n[64] 공개 페이지 신고 — 케이스 · 신고 (0085 / §3.3 끝 [보강] 공개 페이지 신고 · 6b-1a조각)')
  {
    const target = randomUUID()
    const caseId = randomUUID()
    const openCase = `INSERT INTO moderation_case (id, target_type, target_id, workspace_id, state, report_count, first_reported_at, last_reported_at)
                      VALUES ($1, 'page', $2, $3, 'open', 1, now(), now())`
    await client.query(openCase, [caseId, target, wsId])
    ok('열린 케이스 — 정상 경로가 통과한다')
    const report = `INSERT INTO abuse_report (id, case_id, target_type, target_id, reason, detail, content_snapshot)
                    VALUES ($1, $2, 'page', $3, $4, $5, $6::jsonb)`
    await client.query(report, [randomUUID(), caseId, target, 'other', '', '{"title":"t"}'])
    ok('신고 한 줄 — 정상 경로가 통과한다')

    const rejects = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejects('★ 같은 대상의 두 번째 열린 케이스', openCase, [randomUUID(), target, wsId], 'ux_moderation_case_open')
    await rejects('닫는 시각 없이 닫힌 케이스', `UPDATE moderation_case SET state = 'dismissed' WHERE id = $1`, [caseId], 'ck_moderation_case_closed')
    await rejects('열린 채 닫는 시각', `UPDATE moderation_case SET closed_at = now() WHERE id = $1`, [caseId], 'ck_moderation_case_closed')
    await rejects('사유의 값', report, [randomUUID(), caseId, target, 'spam', '', '{}'], 'ck_abuse_report_reason')
    await rejects('상세 2001자', report, [randomUUID(), caseId, target, 'other', 'x'.repeat(2001), '{}'], 'ck_abuse_report_detail')
    await rejects('스냅샷이 객체가 아니다', report, [randomUUID(), caseId, target, 'other', '', '[]'], 'ck_abuse_report_snapshot')

    await client.query(`UPDATE moderation_case SET state = 'dismissed', closed_at = now() WHERE id = $1`, [caseId])
    await client.query(openCase, [randomUUID(), target, wsId])
    ok('★ 닫힌 케이스 뒤에는 같은 대상의 새 케이스가 열린다(부분 UNIQUE)')
  }

  console.log('\n[65] 모더레이션 조치 — 쌓기만 한다 (0086 / §3.3 끝 [보강] 모더레이션 조치 · 6b-2조각)')
  {
    const actionId = randomUUID()
    const put = `INSERT INTO moderation_action (id, target_type, target_id, workspace_id, action, reason_code, note, actor)
                 VALUES ($1, 'page', $2, $3, $4, $5, $6, $7)`
    await client.query(put, [actionId, randomUUID(), wsId, 'take_down', 'phishing', '', '운영자'])
    ok('테이크다운 한 줄 — 정상 경로가 통과한다')

    const rejects = async (label, sql, params, expect) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        const got = e.constraint ?? e.code
        if (got === expect) ok(`${label} — ${expect} 가 거부함 (${e.code})`)
        else fail(`${label} — ${expect} 가 아니라 ${got} 에 걸렸다 (${e.message})`)
      }
    }
    await rejects('★ 조치를 고친다', `UPDATE moderation_action SET note = '고침' WHERE id = $1`, [actionId], '23001')
    await rejects('★ 조치를 지운다', `DELETE FROM moderation_action WHERE id = $1`, [actionId], '23001')
    await rejects('까닭 없는 테이크다운', put, [randomUUID(), randomUUID(), wsId, 'take_down', null, '', '운영자'], 'ck_moderation_action_reason_needed')
    await rejects('까닭이 붙은 기각', put, [randomUUID(), randomUUID(), wsId, 'dismiss', 'spam', '', '운영자'], 'ck_moderation_action_reason_needed')
    await rejects('빈 이름', put, [randomUUID(), randomUUID(), wsId, 'reinstate', null, '', '   '], 'ck_moderation_action_actor')
    await rejects('모르는 조치', put, [randomUUID(), randomUUID(), wsId, 'delete', null, '', '운영자'], 'ck_moderation_action_action')
  }

  console.log('\n[66] 감사 로그 — 쌓기만 · 365일 (0087 / §3.8 끝 [보강] 감사 로그 · 6d-1조각)')
  {
    const put = `INSERT INTO audit_event (id, scope, workspace_id, event_type, setting_key, occurred_at) VALUES ($1, $2, $3, $4, $5, $6)`
    const recent = randomUUID()
    const old = randomUUID()
    await client.query(put, [recent, 'workspace', wsId, 'workspace.exported', null, new Date()])
    await client.query(put, [old, 'workspace', wsId, 'workspace.exported', null, new Date(Date.now() - 400 * 86_400_000)])
    ok('감사 한 줄 — 정상 경로가 통과한다(지난 시각으로 넣는 것도)')

    const rejects = async (label, sql, params, expect) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        const got = e.constraint ?? e.code
        if (got === expect) ok(`${label} — ${expect} 가 거부함 (${e.code})`)
        else fail(`${label} — ${expect} 가 아니라 ${got} 에 걸렸다 (${e.message})`)
      }
    }
    await rejects('★ 감사 행을 고친다', `UPDATE audit_event SET metadata = '{"x":1}' WHERE id = $1`, [recent], '23001')
    await rejects('★ 최근 감사 행을 지운다', `DELETE FROM audit_event WHERE id = $1`, [recent], '23001')
    await rejects('계정 범위에 워크스페이스', put, [randomUUID(), 'account', wsId, 'account.login', null, new Date()], 'ck_audit_event_account_scope')
    await rejects('워크스페이스 범위에 워크스페이스 없음', put, [randomUUID(), 'workspace', null, 'workspace.exported', null, new Date()], 'ck_audit_event_account_scope')
    await rejects('설정 변경인데 키가 없다', put, [randomUUID(), 'workspace', wsId, 'workspace.setting_changed', null, new Date()], 'ck_audit_event_setting')
    await rejects('설정 변경이 아닌데 키가 있다', put, [randomUUID(), 'workspace', wsId, 'workspace.exported', 'workspace.name', new Date()], 'ck_audit_event_setting')
    await rejects('모르는 종류', put, [randomUUID(), 'workspace', wsId, 'page.viewed', null, new Date()], 'ck_audit_event_type')
    // CS-1(0184) — 관리자 콘텐츠 검색의 이벤트 둘은 들어가고 · 이름이 비슷한 모르는 종류는 여전히 거부된다
    await client.query(put, [randomUUID(), 'workspace', wsId, 'admin.content_searched', null, new Date()])
    await client.query(put, [randomUUID(), 'workspace', wsId, 'admin.content_exported', null, new Date()])
    ok('CS-1 ① 관리자 콘텐츠 검색의 감사 이벤트 둘(admin.content_searched · admin.content_exported)이 들어간다')
    await rejects('CS-1 ① 모르는 admin 이벤트', put, [randomUUID(), 'workspace', wsId, 'admin.content_deleted', null, new Date()], 'ck_audit_event_type')
    {
      const { rows: cs } = await client.query(
        `SELECT p.code, e.kind, e.value FROM plan_entitlement e JOIN plan p ON p.id = e.plan_id WHERE e.key = 'admin.content_search' ORDER BY p.code`,
      )
      if (JSON.stringify(cs.map((r) => [r.code, r.kind, r.value])) === JSON.stringify([['business', 'boolean', false], ['enterprise', 'boolean', true], ['free', 'boolean', false], ['plus', 'boolean', false]])) {
        ok('CS-1 ② 엔타이틀먼트 admin.content_search — Enterprise 만 true')
      } else fail(`CS-1 ② 엔타이틀먼트 admin.content_search 가 요금제와 맞지 않는다 — ${JSON.stringify(cs)}`)
    }

    const gone = await client.query(`DELETE FROM audit_event WHERE id = $1 RETURNING id`, [old])
    if (gone.rowCount === 1) ok('★ 365일이 지난 행은 지운다(보관 기간)')
    else fail('365일이 지난 행을 지우지 못했다')
  }

  console.log('\n[67] 행 단위 접근 규칙 (0089 / §3.3 끝 [보강] 행 단위 접근 규칙 · 6f-2a조각)')
  {
    const dbBlock = randomUUID()
    const ds = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      // 순서 키는 무작위 — 워크스페이스 최상위의 다른 프로브 블록과 겹치지 않게(ux_block_sibling_order)
      [dbBlock, wsId, `z${randomUUID().replace(/-/g, '')}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '규칙', now(), now())`, [
      ds,
      dbBlock,
    ])
    const put = `INSERT INTO page_access_rule (id, data_source_id, source_kind, source_property_id, level) VALUES ($1, $2, $3, $4, $5)`
    await client.query(put, [randomUUID(), ds, 'created_by', null, 'edit'])
    ok('만든 사람 규칙 — 정상 경로가 통과한다')

    const rejects = async (label, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejects('★ 같은 원천의 두 번째 규칙(레벨만 바꾼다)', [randomUUID(), ds, 'created_by', null, 'view'], 'ux_page_access_rule_source')
    await rejects('데이터베이스 전용 레벨(대상은 행 — 페이지다)', [randomUUID(), ds, 'created_by', null, 'edit_content'], 'ck_page_access_rule_level')
    await rejects('모르는 원천', [randomUUID(), ds, 'assignee', null, 'edit'], 'ck_page_access_rule_source')
    await rejects('만든 사람인데 속성이 있다', [randomUUID(), ds, 'created_by', 'p00000000000000000001', 'edit'], 'ck_page_access_rule_property')
    await rejects('사람 속성인데 속성이 없다', [randomUUID(), ds, 'person_property', null, 'edit'], 'ck_page_access_rule_property')
  }

  console.log('\n[68] 사이트 주소 — 워크스페이스의 주소 · 페이지의 슬러그 (0093 / §3.3 끝 [보강] 사이트 주소 · 6c-1조각)')
  {
    // 다른 워크스페이스 하나 — 주소가 모두에게 하나인지 · 슬러그가 워크스페이스마다인지
    const otherWs = randomUUID()
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, '사이트 프로브', (SELECT id FROM region LIMIT 1), now())`, [otherWs])
    const put = `INSERT INTO site_domain (id, workspace_id, name) VALUES ($1, $2, $3)`
    await client.query(put, [randomUUID(), wsId, 'probe-site'])
    ok('워크스페이스 주소 — 정상 경로가 통과한다')

    const rejects = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejects('★ 다른 워크스페이스가 같은 주소', put, [randomUUID(), otherWs, 'probe-site'], 'ux_site_domain_name')
    await rejects('★ 한 워크스페이스에 하위 주소 둘', put, [randomUUID(), wsId, 'probe-site-two'], 'ux_site_domain_workspace')
    for (const [label, name] of [['대문자', 'Probe'], ['두 글자', 'ab'], ['하이픈으로 끝난다', 'probe-'], ['밑줄', 'probe_site']]) {
      await rejects(`주소의 모양 — ${label}`, put, [randomUUID(), otherWs, name], 'ck_site_domain_name')
    }
    await rejects('모르는 종류(커스텀은 F-13-09)', `INSERT INTO site_domain (id, workspace_id, kind, name) VALUES ($1, $2, 'custom', 'probe-custom')`, [randomUUID(), otherWs], 'ck_site_domain_kind')

    // 슬러그 — 넣을 때 워크스페이스는 블록에서(주는 값은 무시)
    const page = async (ws) => {
      const id = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                            created_at, last_edited_at)
         VALUES ($1, $2, 'page', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, ws, randomUUID()],
      )
      return id
    }
    const [p1, p2, p3] = [await page(wsId), await page(wsId), await page(otherWs)]
    await client.query(`INSERT INTO public_link (node_id, workspace_id, slug) VALUES ($1, $2, 'about')`, [p1, otherWs])
    const stored = (await client.query(`SELECT workspace_id FROM public_link WHERE node_id = $1`, [p1])).rows[0].workspace_id
    if (stored === wsId) ok('★ 공개 링크의 워크스페이스는 블록의 것 — 준 값을 무시한다(트리거)')
    else fail(`공개 링크의 워크스페이스가 ${stored} 다(블록은 ${wsId})`)
    await client.query(`INSERT INTO public_link (node_id, slug) VALUES ($1, 'about')`, [p3])
    ok('다른 워크스페이스는 같은 슬러그를 쓴다')
    await rejects('★ 한 워크스페이스에 같은 슬러그', `INSERT INTO public_link (node_id, slug) VALUES ($1, 'about')`, [p2], 'ux_public_link_slug')
    for (const [label, slug] of [['대문자', 'About'], ['공백', 'about us'], ['하이픈으로 시작', '-about'], ['61자', 'a'.repeat(61)]]) {
      await rejects(`슬러그의 모양 — ${label}`, `UPDATE public_link SET slug = $2 WHERE node_id = $1`, [p1, slug], 'ck_public_link_slug')
    }
  }

  console.log('\n[69] 폼 — 폼 뷰의 설정 · 질문 (0094 / §3.6 끝 [보강] 폼 · 7a-1조각)')
  {
    const dbBlock = randomUUID()
    const ds = randomUUID()
    const viewId = randomUUID()
    const prop = 'f' + randomUUID().replace(/-/g, '').slice(0, 20)
    const prop2 = 'g' + randomUUID().replace(/-/g, '').slice(0, 20)
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, `z${randomUUID().replace(/-/g, '')}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '폼', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    for (const [p, order] of [[prop, 'a0'], [prop2, 'a1']]) {
      await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx) VALUES ($1, $2, $3, 'rich_text', $4)`, [p, ds, `질문 ${order}`, order])
    }
    await client.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, 'database_view', $2, $3, '폼', 'form', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbBlock, ds],
    )
    await client.query(`INSERT INTO form_view (view_id) VALUES ($1)`, [viewId])
    await client.query(`INSERT INTO form_question (view_id, property_id, order_key) VALUES ($1, $2, 'a0')`, [viewId, prop])
    ok('폼 · 질문 — 정상 경로가 통과한다')

    const rejects = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    const update = (set) => `UPDATE form_view SET ${set} WHERE view_id = $1`
    // 0099 가 이름을 바꿨다(공개만이 아니라 닫지 않았으면 토큰이 있다) · 'workspace' 는 이제 아는 값이다(7b-1)
    await rejects('★ 토큰 없이 공개', update(`access = 'public', token = NULL`), [viewId], 'ck_form_view_open_token')
    await rejects('모르는 공개 범위', update(`access = 'everyone'`), [viewId], 'ck_form_view_access')
    await rejects('모양이 틀린 토큰', update(`token = 'short'`), [viewId], 'ck_form_view_token')
    await rejects('빈 제목', update(`title = ''`), [viewId], 'ck_form_view_title')
    await rejects('41자 제출 문구', update(`submit_label = repeat('x', 41)`), [viewId], 'ck_form_view_submit')
    await rejects('★ 같은 속성을 두 번 묻는다', `INSERT INTO form_question (view_id, property_id, order_key) VALUES ($1, $2, 'b0')`, [viewId, prop], 'form_question_pkey')
    await rejects('같은 순서 키', `INSERT INTO form_question (view_id, property_id, order_key) VALUES ($1, $2, 'a0')`, [viewId, prop2], 'ux_form_question_order')
    await rejects('빈 질문 제목', `INSERT INTO form_question (view_id, property_id, order_key, label) VALUES ($1, $2, 'b0', '')`, [viewId, prop2], 'ck_form_question_label')

    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM view WHERE id = $1`, [viewId])
    const left = (await client.query(`SELECT (SELECT count(*) FROM form_view WHERE view_id = $1) + (SELECT count(*) FROM form_question WHERE view_id = $1) AS n`, [viewId])).rows[0].n
    if (Number(left) === 0) ok('★ 뷰를 지우면 설정 · 질문도 지워진다(CASCADE)')
    else fail(`뷰를 지웠는데 폼 행 ${left}개가 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')

    // 공개 제출의 메타 사이드카(0095 · [보강] 폼 ⑥) — 응답 행마다 한 줄 · 지문은 HMAC 64자 · 폼을 지우면 폼만 비운다
    const responseRow = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'a0', ARRAY[$4::uuid], $4, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [responseRow, wsId, ds, dbBlock],
    )
    await client.query(`INSERT INTO page (id, data_source_id, is_template) VALUES ($1, $2, false)`, [responseRow, ds])
    const meta = `INSERT INTO form_submission_meta (page_id, view_id, submitter_hash, dwell_ms) VALUES ($1, $2, $3, $4)`
    await rejects('지문의 모양(64자 16진수가 아니다)', meta, [responseRow, viewId, 'not-a-hash', 3000], 'ck_form_submission_hash')
    await rejects('음수 작성 시간', meta, [responseRow, viewId, 'a'.repeat(64), -1], 'ck_form_submission_dwell')
    await client.query(meta, [responseRow, viewId, 'a'.repeat(64), 3000])
    await client.query('SAVEPOINT meta')
    await client.query(`DELETE FROM view WHERE id = $1`, [viewId])
    const kept = (await client.query(`SELECT view_id FROM form_submission_meta WHERE page_id = $1`, [responseRow])).rows
    if (kept.length === 1 && kept[0].view_id === null) ok('★ 폼(뷰)을 지워도 응답의 메타는 남고 폼만 비운다(SET NULL)')
    else fail(`폼을 지운 뒤 메타가 ${JSON.stringify(kept)} 다`)
    await client.query('ROLLBACK TO SAVEPOINT meta')
  }

  console.log('\n[70] 커스텀 이모지 (0096 / §3.4 [보강] 커스텀 이모지 · 7c-1조각)')
  {
    const fileId = randomUUID()
    await client.query(
      `INSERT INTO file (id, workspace_id, region_id, storage_key, mime, size_bytes, created_at)
       VALUES ($1, $2, (SELECT region_id FROM workspace WHERE id = $2), $3, 'image/png', 16, now())`,
      [fileId, wsId, `probe/${fileId}`],
    )
    const put = `INSERT INTO custom_emoji (id, workspace_id, name, file_id) VALUES ($1, $2, $3, $4)`
    const first = randomUUID()
    await client.query(put, [first, wsId, 'party', fileId])
    ok('이모지 — 정상 경로가 통과한다')
    const rejects = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await rejects('★ 살아 있는 것끼리 같은 이름', put, [randomUUID(), wsId, 'party', fileId], 'ux_custom_emoji_name')
    for (const [label, name] of [['대문자', 'Party'], ['공백', 'my party'], ['콜론', ':party:'], ['41자', 'x'.repeat(41)], ['빈 이름', '']]) {
      await rejects(`이름의 모양 — ${label}`, put, [randomUUID(), wsId, name, fileId], 'ck_custom_emoji_name')
    }
    await client.query(`UPDATE custom_emoji SET deleted_at = now() WHERE id = $1`, [first])
    await client.query(put, [randomUUID(), wsId, 'party', fileId])
    ok('★ 지운 이모지의 이름은 다시 쓴다(부분 UNIQUE)')
  }

  console.log('\n[71] 커스텀 이모지 아이콘의 모양 (0097 / §3.4 [보강] 커스텀 이모지 ⑤ · 7c-2a조각)')
  {
    // 두 자리(페이지 행의 `format.page_icon` · `database.icon`)가 같은 판정 함수를 지난다 — 넷째 종류 `custom_emoji`({id}).
    // 이모지가 살아 있는지는 명령이 본다(jsonb 안의 id 에 FK 를 걸 수 없다 · 지운 뒤에도 달린 아이콘은 남는다).
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId, `emojiicon-${pageId}`],
    )
    const dbId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, `emojiicon-db-${dbId}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    const setPage = `UPDATE block SET format = $2::jsonb WHERE id = $1`
    const setDb = `UPDATE database SET icon = $2::jsonb WHERE id = $1`
    const icon = { type: 'custom_emoji', custom_emoji: { id: randomUUID() } }
    await client.query(setPage, [pageId, JSON.stringify({ page_icon: icon })])
    await client.query(setDb, [dbId, JSON.stringify(icon)])
    ok('★ 페이지 · 데이터베이스에 커스텀 이모지 아이콘 — 정상 경로가 통과한다(없는 이모지 id 도 — 살아 있는지는 명령의 몫)')

    // 오류(연산자 · 형)가 아니라 그 CHECK 의 거부(23514)여야 한다 — 함수가 터지면 쓰기는 막혀도 "모양이 틀렸다" 가 아니다
    const rejects = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    const id = icon.custom_emoji.id
    const bad = [
      ['안쪽에 이름(이름은 싣지 않는다 — 바뀐다)', { type: 'custom_emoji', custom_emoji: { id, name: 'party' } }],
      ['안쪽에 주소(파생값이다)', { type: 'custom_emoji', custom_emoji: { id, url: 'https://example.com/a.png' } }],
      ['바깥에 다른 키', { ...icon, emoji: '🎉' }],
      ['안쪽이 글이다', { type: 'custom_emoji', custom_emoji: id }],
      ['안쪽이 배열이다', { type: 'custom_emoji', custom_emoji: [id] }],
      ['안쪽이 없다(바깥에 id)', { type: 'custom_emoji', id }],
      ['id 가 uuid 가 아니다', { type: 'custom_emoji', custom_emoji: { id: 'party' } }],
      ['id 가 대문자 uuid(명령은 소문자로 쓴다)', { type: 'custom_emoji', custom_emoji: { id: id.toUpperCase() } }],
      ['id 가 글이 아니다', { type: 'custom_emoji', custom_emoji: { id: 7 } }],
    ]
    for (const [label, value] of bad) {
      await rejects(`페이지 — ${label}`, setPage, [pageId, JSON.stringify({ page_icon: value })], 'block_page_icon_shape')
      await rejects(`데이터베이스 — ${label}`, setDb, [dbId, JSON.stringify(value)], 'database_icon_shape')
    }
  }

  console.log('\n[72] 커스텀 이모지 반응의 키 (0098 / §3.4 [보강] 커스텀 이모지 ⑩ · 7c-3d-2조각)')
  {
    // 반응의 키는 1~16자이거나 `custom_emoji:` + 소문자 uuid — 그 이모지가 살아 있는지는 명령이 본다(키 안의 id 에 FK 를 걸 수 없다).
    const userId = (await client.query(`SELECT id FROM "user" LIMIT 1`)).rows[0]?.id
    const put = `INSERT INTO reaction (target_kind, target_id, user_id, emoji) VALUES ('comment', $1, $2, $3)`
    await client.query(put, [randomUUID(), userId, '👍'])
    await client.query(put, [randomUUID(), userId, `custom_emoji:${randomUUID()}`])
    ok('★ 반응 — 유니코드 이모지 · 커스텀 이모지 키가 통과한다')
    const rejects = async (label, emoji) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, [randomUUID(), userId, emoji])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'ck_reaction_emoji') ok(`${label} — ck_reaction_emoji 가 거부함`)
        else fail(`${label} — ck_reaction_emoji 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    await rejects('대문자 uuid 키(명령은 소문자로 쓴다)', `custom_emoji:${randomUUID().toUpperCase()}`)
    await rejects('uuid 가 아닌 커스텀 키', 'custom_emoji:party-parrot')
    await rejects('17자 글', 'x'.repeat(17))
    await rejects('빈 글', '')
  }

  console.log('\n[73] 워크스페이스 멤버만의 폼 (0099 / §3.6 끝 [보강] 폼 ⑨ · 7b-1조각)')
  {
    // access 는 셋(closed · public · workspace) · 닫지 않았으면 토큰이 있다(주소는 공개와 같은 /f/{토큰} 하나).
    const dbId = randomUUID()
    const dsId = randomUUID()
    const viewId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, `z${randomUUID().replace(/-/g, '')}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '폼', now(), now())`, [dsId, dbId])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbId, dsId])
    await client.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, 'database_view', $2, $3, '폼', 'form', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbId, dsId],
    )
    const token = 'W'.repeat(22)
    await client.query(`INSERT INTO form_view (view_id, access, token) VALUES ($1, 'workspace', $2)`, [viewId, token])
    ok('★ 워크스페이스 멤버만의 폼 — 토큰과 함께 통과한다')
    const rejects = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    await rejects('★ 워크스페이스 멤버만인데 토큰이 없다', `UPDATE form_view SET token = NULL WHERE view_id = $1`, [viewId], 'ck_form_view_open_token')
    await rejects('모르는 접근', `UPDATE form_view SET access = 'everyone' WHERE view_id = $1`, [viewId], 'ck_form_view_access')
    await client.query(`UPDATE form_view SET access = 'closed', token = NULL WHERE view_id = $1`, [viewId])
    ok('닫힌 폼은 토큰이 없어도 된다')
  }

  console.log('\n[74] 폼의 응답 상한 (0100 / §3.6 끝 [보강] 폼 ⑩ · 7b-2조각)')
  {
    // 상한은 1~100,000 · 마감 시각은 시각이면 무엇이든(지난 시각도 — 닫힘은 판정이다).
    const dbId = randomUUID()
    const dsId = randomUUID()
    const viewId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, `z${randomUUID().replace(/-/g, '')}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '폼', now(), now())`, [dsId, dbId])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbId, dsId])
    await client.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, 'database_view', $2, $3, '폼', 'form', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbId, dsId],
    )
    await client.query(`INSERT INTO form_view (view_id, max_responses, closes_at) VALUES ($1, 100000, now() - interval '1 day')`, [viewId])
    ok('★ 상한 100,000 · 지난 마감 시각 — 통과한다')
    for (const [label, value] of [['0', 0], ['100,001', 100001], ['음수', -1]]) {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(`UPDATE form_view SET max_responses = $2 WHERE view_id = $1`, [viewId, value])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`상한 ${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'ck_form_view_max_responses') ok(`상한 ${label} — ck_form_view_max_responses 가 거부함`)
        else fail(`상한 ${label} — ck_form_view_max_responses 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
  }

  console.log('\n[75] 폼의 한 사람당 한 번 (0101 / §3.6 끝 [보강] 폼 ⑪ · 7b-3조각)')
  {
    // 칸은 참 · 거짓 둘뿐이고 기본은 꺼짐이다(기존 폼은 바뀌는 것이 없다). 이미 냈는지는 칸이 아니라 판정이다.
    const dbId = randomUUID()
    const dsId = randomUUID()
    const viewId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, `z${randomUUID().replace(/-/g, '')}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '폼', now(), now())`, [dsId, dbId])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbId, dsId])
    await client.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, 'database_view', $2, $3, '폼', 'form', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbId, dsId],
    )
    const made = await client.query(`INSERT INTO form_view (view_id) VALUES ($1) RETURNING one_per_respondent`, [viewId])
    if (made.rows[0].one_per_respondent === false) ok('★ 칸을 주지 않으면 꺼진 채 — 기존 폼은 바뀌는 것이 없다')
    else fail(`기본값이 false 가 아니다 — ${JSON.stringify(made.rows[0])}`)
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`UPDATE form_view SET one_per_respondent = NULL WHERE view_id = $1`, [viewId])
      await client.query('ROLLBACK TO SAVEPOINT probe')
      fail('비운 칸 — 거부되어야 하는데 통과했다')
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT probe')
      if (e.code === '23502' && e.column === 'one_per_respondent') ok('비운 칸 — NOT NULL 이 거부함')
      else fail(`비운 칸 — one_per_respondent 의 23502 가 아니라 ${e.column ?? '-'} ${e.code} (${e.message})`)
    }
  }

  console.log('\n[76] 폼의 응답자 권한 (0102 / §3.6 끝 [보강] 폼 ⑫ · 7b-4조각)')
  {
    // 페이지 레벨 가운데 전체 권한을 뺀 셋 · 비면 주지 않는다(none 레벨은 없다 · 데이터베이스 전용 레벨은 행이 받지 않는다).
    const dbId = randomUUID()
    const dsId = randomUUID()
    const viewId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, `z${randomUUID().replace(/-/g, '')}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '폼', now(), now())`, [dsId, dbId])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbId, dsId])
    await client.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, 'database_view', $2, $3, '폼', 'form', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbId, dsId],
    )
    const made = await client.query(`INSERT INTO form_view (view_id) VALUES ($1) RETURNING respondent_access`, [viewId])
    if (made.rows[0].respondent_access === null) ok('★ 칸을 주지 않으면 비어 있다 — 주지 않는다')
    else fail(`기본값이 NULL 이 아니다 — ${JSON.stringify(made.rows[0])}`)
    for (const level of ['view', 'comment', 'edit']) {
      await client.query(`UPDATE form_view SET respondent_access = $2 WHERE view_id = $1`, [viewId, level])
    }
    ok('읽기 · 댓글 · 편집 — 통과한다')
    for (const level of ['full_access', 'edit_content', 'create', 'none']) {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(`UPDATE form_view SET respondent_access = $2 WHERE view_id = $1`, [viewId, level])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${level} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'ck_form_view_respondent_access') ok(`${level} — ck_form_view_respondent_access 가 거부함`)
        else fail(`${level} — ck_form_view_respondent_access 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
  }

  console.log('\n[77] 워크스페이스 게시 차단 (0103 / §3.3 끝 [보강] 모더레이션 조치 ⑥ · 6b-3a조각)')
  {
    // 잠금은 워크스페이스 행에(비면 없다) · 게시 차단 조치는 워크스페이스에만 · 페이지 조치는 페이지에만 · 막는 데는 까닭이 있다.
    const blank = await client.query(`SELECT publishing_blocked_at FROM workspace WHERE id = $1`, [wsId])
    if (blank.rows[0]?.publishing_blocked_at === null) ok('★ 잠금은 비어 있다 — 기존 워크스페이스는 바뀌는 것이 없다')
    else fail(`잠금이 비어 있지 않다 — ${JSON.stringify(blank.rows[0])}`)
    const put = `INSERT INTO moderation_action (id, target_type, target_id, workspace_id, action, reason_code, note, actor)
                 VALUES ($1, $2, $3, $4, $5, $6, '', '운영자')`
    await client.query(put, [randomUUID(), 'workspace', wsId, wsId, 'block_publishing', 'spam'])
    await client.query(put, [randomUUID(), 'workspace', wsId, wsId, 'unblock_publishing', null])
    ok('★ 막기(까닭과 함께) · 풀기 — 워크스페이스 대상으로 통과한다')
    const rejects = async (label, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    await rejects('★ 까닭 없는 게시 차단', [randomUUID(), 'workspace', wsId, wsId, 'block_publishing', null], 'ck_moderation_action_reason_needed')
    await rejects('까닭 붙은 풀기', [randomUUID(), 'workspace', wsId, wsId, 'unblock_publishing', 'spam'], 'ck_moderation_action_reason_needed')
    await rejects('★ 페이지에 게시 차단', [randomUUID(), 'page', randomUUID(), wsId, 'block_publishing', 'spam'], 'ck_moderation_action_target_action')
    await rejects('워크스페이스를 테이크다운', [randomUUID(), 'workspace', wsId, wsId, 'take_down', 'spam'], 'ck_moderation_action_target_action')
    await rejects('모르는 대상', [randomUUID(), 'teamspace', randomUUID(), wsId, 'dismiss', null], 'ck_moderation_action_target')
  }

  console.log('\n[78] 폼의 조건부 보이기 (0104 / §3.6 끝 [보강] 폼 ⑬ · 7b-5a조각)')
  {
    // 세 칸은 함께 비거나 함께 선다 · 자기 자신은 근거가 아니다 · 옵션은 같다 · 같지 않다 에만 있다.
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
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '조건 폼', now(), now())`, [ds, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, ds])
    await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx) VALUES ($1, $2, '분류', 'select', 'a0')`, [source, ds])
    await client.query(`INSERT INTO property (id, data_source_id, name, type, order_idx) VALUES ($1, $2, '메모', 'rich_text', 'a1')`, [target, ds])
    await client.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, configuration, created_at, updated_at)
       VALUES ($1, 'database_view', $2, $3, '폼', 'form', 'a0', '{}'::jsonb, now(), now())`,
      [viewId, dbBlock, ds],
    )
    await client.query(`INSERT INTO form_view (view_id) VALUES ($1)`, [viewId])
    await client.query(`INSERT INTO form_question (view_id, property_id, order_key) VALUES ($1, $2, 'a0')`, [viewId, source])
    await client.query(
      `INSERT INTO form_question (view_id, property_id, order_key, show_if_property_id, show_if_operator, show_if_option_id)
       VALUES ($1, $2, 'a1', $3, 'equals', $4)`,
      [viewId, target, source, randomUUID()],
    )
    await client.query(
      `UPDATE form_question SET show_if_operator = 'is_empty', show_if_option_id = NULL WHERE view_id = $1 AND property_id = $2`,
      [viewId, target],
    )
    ok('★ 조건 없음 · 같다(옵션과 함께) · 비었다(옵션 없이) — 통과한다')
    const rejects = async (label, set, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(`UPDATE form_question SET ${set} WHERE view_id = $1 AND property_id = $2`, [viewId, target])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    await rejects('★ 근거만 있고 연산자가 없다', `show_if_operator = NULL`, 'ck_form_question_show_if')
    await rejects('연산자만 있고 근거가 없다', `show_if_property_id = NULL`, 'ck_form_question_show_if')
    await rejects('★ 자기 자신이 근거', `show_if_property_id = property_id`, 'ck_form_question_show_if')
    await rejects('같다인데 옵션이 없다', `show_if_operator = 'equals'`, 'ck_form_question_show_if')
    await rejects('비었다인데 옵션이 있다', `show_if_option_id = gen_random_uuid()`, 'ck_form_question_show_if')
    await rejects('모르는 연산자', `show_if_operator = 'contains'`, 'ck_form_question_show_if_operator')
  }

  console.log('\n[79] 성능 계측의 측정값 (0106 / §3.10 끝 [보강] 성능 계측 · 10e-1a조각)')
  {
    // 측정값은 사람 · 워크스페이스 · 페이지를 가리키지 않는다 — 경로는 틀만(조각 20자 · 소문자 · 자리표시). 지표 · 값 · 표본 비율은 범위 안.
    await client.query(`INSERT INTO perf_event (metric_key, value, route, sample_rate) VALUES ('LCP', 1200, '/w/[id]/[id]', 0.2)`)
    await client.query(`INSERT INTO perf_event (metric_key, value, route, sample_rate, completed) VALUES ('editor_ready', 0, '/', 1, false)`)
    ok('★ 틀 경로 · 루트 · 끝나지 않은 측정 — 통과한다')
    const rejects = async (label, values, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(`INSERT INTO perf_event (metric_key, value, route, sample_rate, navigation) VALUES ${values}`)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    await rejects('★ 경로에 uuid 그대로', `('LCP', 1, '/w/${randomUUID()}', 1, NULL)`, 'ck_perf_event_route')
    await rejects('★ 경로에 제목(한글)', `('LCP', 1, '/s/회의록', 1, NULL)`, 'ck_perf_event_route')
    await rejects('경로에 공개 토큰(대문자)', `('LCP', 1, '/p/AbCdEfGhIjKlMnOpQrStUv', 1, NULL)`, 'ck_perf_event_route')
    await rejects('경로에 쿼리', `('LCP', 1, '/w/[id]?q=x', 1, NULL)`, 'ck_perf_event_route')
    await rejects('모르는 지표', `('FID', 1, '/', 1, NULL)`, 'ck_perf_event_metric')
    await rejects('음수 값', `('LCP', -1, '/', 1, NULL)`, 'ck_perf_event_value')
    await rejects('★ 표본 비율 0', `('LCP', 1, '/', 0, NULL)`, 'ck_perf_event_sample_rate')
    await rejects('모르는 이동', `('LCP', 1, '/', 1, 'teleport')`, 'ck_perf_event_navigation')
  }

  console.log('\n[80] 북마크의 메타 캐시 (0122 / §3.4 [보강 F-4] · F-4a조각)')
  {
    // 전역 캐시 — 열쇠는 sha256(64 hex) · 상태 셋 · 메타는 ok 일 때만 · 길이 · 그림은 http(s) · 만료는 가져온 뒤.
    const hash = 'a'.repeat(64)
    await client.query(
      `INSERT INTO link_preview (url_hash, url, status, title, description, image_url, site_name, expires_at)
       VALUES ($1, 'https://example.com/', 'ok', '제목', '설명', 'https://example.com/c.png', '예시', now() + interval '7 days')`,
      [hash],
    )
    await client.query(`INSERT INTO link_preview (url_hash, url, status, expires_at) VALUES ($1, 'http://plain.example/', 'skipped', now() + interval '30 days')`, ['b'.repeat(64)])
    ok('★ 가져온 메타 · 건너뛴 빈 줄 — 통과한다')
    const rejects = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    const insert = (cols, values) => `INSERT INTO link_preview (url_hash, url, status, expires_at${cols}) VALUES ('${'c'.repeat(64)}', 'https://x.example/', ${values})`
    await rejects('열쇠가 sha256 이 아니다', `INSERT INTO link_preview (url_hash, url, status, expires_at) VALUES ('nothex', 'https://x.example/', 'ok', now() + interval '1 day')`, [], 'ck_link_preview_hash')
    await rejects('모르는 상태', insert('', `'pending', now() + interval '1 day'`), [], 'ck_link_preview_status')
    await rejects('★ 실패인데 메타가 있다', insert(', title', `'failed', now() + interval '1 day', '제목'`), [], 'ck_link_preview_meta_only_ok')
    await rejects('제목이 300자를 넘는다', `UPDATE link_preview SET title = repeat('가', 301) WHERE url_hash = $1`, [hash], 'ck_link_preview_title')
    await rejects('★ 그림 주소가 http(s) 가 아니다', `UPDATE link_preview SET image_url = 'javascript:alert(1)' WHERE url_hash = $1`, [hash], 'ck_link_preview_image')
    await rejects('만료가 가져온 때보다 앞이다', `UPDATE link_preview SET expires_at = fetched_at - interval '1 second' WHERE url_hash = $1`, [hash], 'ck_link_preview_expiry')
  }

  console.log('\n[81] 페이지 커버의 모양 (0123 / §3.4 [보강 PC-1] · PC-1조각)')
  {
    // 페이지 행의 format.page_cover — gallery(id) | file(file_id) | external(url). 지금 표에 있는 내장 커버인지 · 파일이 이 워크스페이스의
    // 이미지인지는 명령이 본다.
    const pageId = randomUUID()
    const paraId = randomUUID()
    for (const [id, type, key] of [[pageId, 'page', 'cover'], [paraId, 'paragraph', 'cover-para']]) {
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, $3, 'workspace', $2, $4, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, type, `${key}-${id}`],
      )
    }
    const set = `UPDATE block SET format = $2::jsonb WHERE id = $1`
    await client.query(set, [pageId, JSON.stringify({ page_cover: { type: 'gallery', gallery: 'gradient_1' }, page_icon: { type: 'emoji', emoji: '🌱' } })])
    await client.query(set, [pageId, JSON.stringify({ page_cover: { type: 'external', url: 'https://example.com/cover.png' } })])
    await client.query(set, [pageId, JSON.stringify({ page_cover: { type: 'file', file_id: randomUUID() } })])
    ok('★ 내장 커버(아이콘과 함께) · 외부 이미지 · 올린 파일 — 페이지 행에서 통과한다')
    const rejects = async (label, id, cover) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(set, [id, JSON.stringify({ page_cover: cover })])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'block_page_cover_shape') ok(`${label} — block_page_cover_shape 가 거부함`)
        else fail(`${label} — block_page_cover_shape 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    await rejects('★ 페이지가 아닌 블록의 커버', paraId, { type: 'gallery', gallery: 'gradient_1' })
    await rejects('내장 커버 id 에 대문자 · 공백', pageId, { type: 'gallery', gallery: 'Gradient 1' })
    await rejects('내장 커버 id 가 41자', pageId, { type: 'gallery', gallery: 'a'.repeat(41) })
    await rejects('내장 커버에 다른 키', pageId, { type: 'gallery', gallery: 'gradient_1', url: 'https://example.com/a.png' })
    await rejects('★ javascript: 주소', pageId, { type: 'external', url: 'javascript:alert(1)' })
    await rejects('2048자를 넘는 주소', pageId, { type: 'external', url: `https://example.com/${'a'.repeat(2048)}` })
    await rejects('file_id 가 uuid 가 아니다', pageId, { type: 'file', file_id: 'nope' })
    await rejects('모르는 종류(emoji)', pageId, { type: 'emoji', emoji: '🌱' })
    await rejects('객체가 아니다', pageId, 'gradient_1')
  }

  console.log('\n[82] 페이지 커버의 위치 (0124 / §3.4 [보강 PC-3] · PC-3조각)')
  {
    // format.page_cover_position — 페이지 행 · 커버가 있을 때만 · 0~1 의 수. 그림 커버인지는 명령이 본다.
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId, `cover-pos-${pageId}`],
    )
    const set = `UPDATE block SET format = $2::jsonb WHERE id = $1`
    const cover = { type: 'external', url: 'https://example.com/tall.png' }
    for (const position of [0, 0.25, 1]) await client.query(set, [pageId, JSON.stringify({ page_cover: cover, page_cover_position: position })])
    ok('★ 커버와 함께 0 · 0.25 · 1 — 통과한다')
    const rejects = async (label, format) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(set, [pageId, JSON.stringify(format)])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'block_page_cover_position') ok(`${label} — block_page_cover_position 가 거부함`)
        else fail(`${label} — block_page_cover_position 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    await rejects('★ 커버 없이 위치만', { page_cover_position: 0.3 })
    await rejects('1 을 넘는다', { page_cover: cover, page_cover_position: 1.5 })
    await rejects('음수', { page_cover: cover, page_cover_position: -0.1 })
    await rejects('★ 수가 아니다(글) — 오류가 아니라 거부', { page_cover: cover, page_cover_position: '0.5' })
  }

  console.log('\n[83] 갤러리 카드의 페이지 커버 (0125 / §3.6 [보강] 갤러리 ④ · §3.4 [보강 PC-5] · PC-5조각)')
  {
    // 0057 의 CHECK 을 다시 세웠다 — 미리보기의 셋째 값 'page_cover'. 모르는 값은 여전히 거부.
    const viewRow = (await client.query(`SELECT id FROM view WHERE configuration ? 'gallery' LIMIT 1`)).rows[0]
      ?? (await client.query(`SELECT id FROM view LIMIT 1`)).rows[0]
    if (!viewRow) {
      ok('뷰가 없다 — 건너뛴다(CHECK 은 마이그레이션이 세웠다)')
    } else {
      const set = `UPDATE view SET configuration = jsonb_set(coalesce(configuration, '{}'::jsonb), '{gallery}', $2::jsonb, true) WHERE id = $1`
      await client.query(set, [viewRow.id, JSON.stringify({ cover: 'page_cover', cover_size: 'medium', cover_aspect: 'cover' })])
      ok('★ 미리보기 page_cover — 통과한다')
      await client.query('SAVEPOINT probe')
      try {
        await client.query(set, [viewRow.id, JSON.stringify({ cover: 'cover_image', cover_size: 'medium', cover_aspect: 'cover' })])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail('모르는 미리보기(cover_image) — 거부되어야 하는데 통과했다')
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'ck_view_gallery_layout') ok('모르는 미리보기(cover_image) — ck_view_gallery_layout 가 거부함')
        else fail(`모르는 미리보기 — ck_view_gallery_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }

      // GF-1(0196) — 미리보기의 넷째 값 'property' + `cover_property_id`(nanoid 21자 · 그때만 · 그때는 반드시)
      const prop = 'a'.repeat(21)
      const base = { cover_size: 'medium', cover_aspect: 'cover' }
      await client.query(set, [viewRow.id, JSON.stringify({ ...base, cover: 'property', cover_property_id: prop })])
      ok("★ 미리보기 property + 속성 id(21자) — 통과한다")
      const rejectGf = async (label, gallery) => {
        await client.query('SAVEPOINT probe')
        try {
          await client.query(set, [viewRow.id, JSON.stringify(gallery)])
          await client.query('ROLLBACK TO SAVEPOINT probe')
          fail(`${label} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT probe')
          if (e.code === '23514' && e.constraint === 'ck_view_gallery_layout') ok(`${label} — ck_view_gallery_layout 가 거부함`)
          else fail(`${label} — ck_view_gallery_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
        }
      }
      await rejectGf("★ 'property' 인데 속성 id 가 없다", { ...base, cover: 'property' })
      await rejectGf("★ 속성 id 가 있는데 cover 가 property 가 아니다", { ...base, cover: 'page_cover', cover_property_id: prop })
      await rejectGf('★ 속성 id 가 21자 base62 가 아니다(uuid 글자)', { ...base, cover: 'property', cover_property_id: '123e4567-e89b-42d3-a456-426614174000' })
      await rejectGf('속성 id 가 글이 아니다', { ...base, cover: 'property', cover_property_id: 7 })
      await rejectGf('모르는 키', { ...base, cover: 'none', extra: true })
    }
  }

  console.log('\n[84] 페이지의 모습 (0126 / §3.4 [보강 PL-1] · PL-1조각)')
  {
    // format.page_font · page_small_text · page_full_width — 페이지 행만 · 서체는 serif · mono · 토글은 true 하나(기본값이면 키가 없다).
    const pageId = randomUUID()
    const paraId = randomUUID()
    for (const [id, type, key] of [[pageId, 'page', 'look'], [paraId, 'paragraph', 'look-para']]) {
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, $3, 'workspace', $2, $4, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, type, `${key}-${id}`],
      )
    }
    const set = `UPDATE block SET format = $2::jsonb WHERE id = $1`
    await client.query(set, [pageId, JSON.stringify({ page_font: 'serif', page_small_text: true, page_full_width: true, page_icon: { type: 'emoji', emoji: '🌱' } })])
    await client.query(set, [pageId, JSON.stringify({ page_font: 'mono' })])
    ok('★ 서체 serif · mono · 두 토글 true — 페이지 행에서 통과한다')
    const rejects = async (label, id, format) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(set, [id, JSON.stringify(format)])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'block_page_appearance') ok(`${label} — block_page_appearance 가 거부함`)
        else fail(`${label} — block_page_appearance 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
    await rejects('★ 페이지가 아닌 블록의 모습', paraId, { page_font: 'serif' })
    await rejects('모르는 서체', pageId, { page_font: 'comic' })
    await rejects('기본 서체를 적었다(키가 없어야 한다)', pageId, { page_font: 'default' })
    await rejects('★ 끈 토글을 적었다(false — 키를 지워야 한다)', pageId, { page_small_text: false })
    await rejects('토글이 글이다', pageId, { page_full_width: 'true' })
    // TOC-1(0219) — 떠 있는 목차 가리기: 페이지 행만 · true 하나
    await client.query(set, [pageId, JSON.stringify({ page_hide_toc: true })])
    ok('★ 목차 가리기 true — 페이지 행에서 통과한다(0219)')
    await rejects('★ 페이지가 아닌 블록의 목차 가리기', paraId, { page_hide_toc: true })
    await rejects('목차 가리기를 false 로 적었다(키를 지워야 한다)', pageId, { page_hide_toc: false })
    await rejects('목차 가리기가 글이다', pageId, { page_hide_toc: 'true' })
  }

  console.log('\n[85] 차트 뷰의 레이아웃 (0127 / §3.6 [보강 CH-1] ③ · CH-1조각)')
  {
    // configuration.chart = { kind, data_labels, cumulative } — 정확히 이 세 키 · kind 네 값 · 둘은 boolean.
    const viewRow = (await client.query(`SELECT id FROM view LIMIT 1`)).rows[0]
    const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ck_view_chart_layout'`)).rowCount
    if (has === 1) ok('ck_view_chart_layout 이 있다')
    else fail('ck_view_chart_layout 이 없다')
    if (!viewRow) {
      ok('뷰가 없다 — 건너뛴다(CHECK 은 마이그레이션이 세웠다)')
    } else {
      const set = `UPDATE view SET configuration = jsonb_set(coalesce(configuration, '{}'::jsonb), '{chart}', $2::jsonb, true) WHERE id = $1`
      const chart = (over) => JSON.stringify({ kind: 'column', data_labels: false, cumulative: false, ...over })
      await client.query(set, [viewRow.id, chart({ kind: 'donut', data_labels: true, cumulative: true })])
      ok('★ 세 키 모두 올바른 값 — 통과한다')
      const rejects = async (label, json) => {
        await client.query('SAVEPOINT probe')
        try {
          await client.query(set, [viewRow.id, json])
          await client.query('ROLLBACK TO SAVEPOINT probe')
          fail(`${label} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT probe')
          if (e.code === '23514' && e.constraint === 'ck_view_chart_layout') ok(`${label} — ck_view_chart_layout 가 거부함`)
          else fail(`${label} — ck_view_chart_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
        }
      }
      await rejects('★ 모르는 종류(pie)', chart({ kind: 'pie' }))
      await rejects('★ 모르는 키(stack)', chart({ stack: true }))
      await rejects('★ data_labels 가 boolean 이 아니다', chart({ data_labels: 'yes' }))
      await rejects('★ cumulative 가 빠졌다(NULL 이면 통과하는 구멍)', JSON.stringify({ kind: 'bar', data_labels: true }))
      await rejects('차트 키가 객체가 아니다', JSON.stringify('column'))
      // 0197 — 꾸밈 다섯 키(선택 · 있으면 모양이 맞아야 한다)
      await client.query(set, [viewRow.id, JSON.stringify({ kind: 'column', data_labels: false, cumulative: false })])
      ok('★ 꾸밈 키가 없는 옛 모양(세 키) — 그대로 통과한다')
      await client.query(set, [
        viewRow.id,
        chart({ color: 'red', x_axis_name: '달', y_axis_name: null, legend: false, grid_lines: false }),
      ])
      ok('★ 꾸밈 다섯 키가 올바른 값 — 통과한다')
      await client.query(set, [viewRow.id, chart({ x_axis_name: 'a'.repeat(60) })])
      ok('★ 축 이름 60자 — 통과한다')
      await rejects('★ 모르는 색(magenta)', chart({ color: 'magenta' }))
      await rejects('★ default 색(회색과 구분되지 않아 뺐다)', chart({ color: 'default' }))
      await rejects('★ 색이 글이 아니다', chart({ color: 1 }))
      await rejects('★ 축 이름이 61자', chart({ x_axis_name: 'a'.repeat(61) }))
      await rejects('★ 축 이름이 빈 글(null 로 저장해야 한다)', chart({ y_axis_name: '' }))
      await rejects('★ 축 이름 앞뒤에 공백', chart({ x_axis_name: ' 달 ' }))
      await rejects('★ 축 이름이 숫자', chart({ x_axis_name: 3 }))
      await rejects('★ legend 가 boolean 이 아니다', chart({ legend: 'yes' }))
      await rejects('★ grid_lines 가 null', chart({ grid_lines: null }))
      await rejects('★ 모르는 키(axis)는 새 키가 늘어도 거부', chart({ axis: 'x' }))
    }
  }

  console.log('\n[86] 타임라인 뷰의 레이아웃 (0128 / §3.6 [보강 TL-1] ② · TL-1조각)')
  {
    // configuration.timeline = { date_property_id, zoom, show_table } — 정확히 이 세 키 · zoom 다섯 값 · date_property_id 는 글자 · show_table 은 boolean.
    const viewRow = (await client.query(`SELECT id FROM view LIMIT 1`)).rows[0]
    const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ck_view_timeline_layout'`)).rowCount
    if (has === 1) ok('ck_view_timeline_layout 이 있다')
    else fail('ck_view_timeline_layout 이 없다')
    if (!viewRow) {
      ok('뷰가 없다 — 건너뛴다(CHECK 은 마이그레이션이 세웠다)')
    } else {
      const set = `UPDATE view SET configuration = jsonb_set(coalesce(configuration, '{}'::jsonb), '{timeline}', $2::jsonb, true) WHERE id = $1`
      const timeline = (over) => JSON.stringify({ date_property_id: 'p1', zoom: 'week', show_table: true, ...over })
      await client.query(set, [viewRow.id, timeline({ zoom: 'quarter', show_table: false })])
      ok('★ 세 키 모두 올바른 값 — 통과한다')
      const rejects = async (label, json) => {
        await client.query('SAVEPOINT probe')
        try {
          await client.query(set, [viewRow.id, json])
          await client.query('ROLLBACK TO SAVEPOINT probe')
          fail(`${label} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT probe')
          if (e.code === '23514' && e.constraint === 'ck_view_timeline_layout') ok(`${label} — ck_view_timeline_layout 가 거부함`)
          else fail(`${label} — ck_view_timeline_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
        }
      }
      await rejects('★ 모르는 줌(hour)', timeline({ zoom: 'hour' }))
      await rejects('★ 모르는 키(tint)', timeline({ tint: 'x' }))
      await rejects('★ show_table 이 빠졌다(NULL 이면 통과하는 구멍)', JSON.stringify({ date_property_id: 'p1', zoom: 'week' }))
      await rejects('★ date_property_id 가 글자가 아니다', timeline({ date_property_id: 7 }))
      await rejects('타임라인 키가 객체가 아니다', JSON.stringify('week'))
    }
  }

  console.log('\n[87] 워크스페이스 삭제 — 지운 사람 · 감사 두 종류 (0129 / §3.1 [보강 AD-1] ② ⑤ · AD-1조각)')
  {
    // deleted_by 는 deleted_at 과 함께일 때만 선다 · 감사 종류에 workspace.deleted · workspace.restored 가 들어왔다.
    const set = `UPDATE workspace SET deleted_at = $2, deleted_by = $3 WHERE id = $1`
    await client.query('SAVEPOINT probe')
    await client.query(set, [wsId, new Date(), userId])
    ok('★ 지운 시각과 지운 사람을 함께 — 통과한다')
    await client.query(set, [wsId, new Date(), null])
    ok('지운 시각만(사람이 아닌 길 · W3 의 연쇄) — 통과한다')
    await client.query('ROLLBACK TO SAVEPOINT probe')
    try {
      await client.query(set, [wsId, null, userId])
      await client.query('ROLLBACK TO SAVEPOINT probe')
      fail('★ 지우지 않은 워크스페이스에 지운 사람 — 거부되어야 하는데 통과했다')
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT probe')
      if (e.code === '23514' && e.constraint === 'ck_workspace_deleted_by') ok('★ 지우지 않은 워크스페이스에 지운 사람 — ck_workspace_deleted_by 가 거부함')
      else fail(`★ 지우지 않은 워크스페이스에 지운 사람 — ck_workspace_deleted_by 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
    }
    for (const type of ['workspace.deleted', 'workspace.restored']) {
      await client.query(
        `INSERT INTO audit_event (id, scope, workspace_id, event_type, actor_user_id, target_type, target_id, occurred_at)
         VALUES ($1, 'workspace', $2::uuid, $3, NULL, 'workspace', $2::text, now())`,
        [randomUUID(), wsId, type],
      )
      ok(`감사 종류 ${type} — 통과한다`)
    }
    const trigger = (await client.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'tg_collab_access_workspace_deleted'`)).rowCount
    if (trigger === 1) ok('tg_collab_access_workspace_deleted 가 있다(지우면 협업 연결을 다시 판정)')
    else fail('tg_collab_access_workspace_deleted 가 없다')
  }

  console.log('\n[88] 알림 보내기 액션 — 알림 종류 · 활동 이벤트 · 액션 종류 (0130 / §3.10 [보강 AN-1] ① ③ · AN-1조각)')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'r88', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId],
    )
    const eventId = randomUUID()
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'automation.notified', '{}'::jsonb, now())`,
      [eventId, wsId, pageId, userId],
    )
    ok('활동 이벤트 종류 automation.notified — 통과한다')
    const put = `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
                 VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], $6, 'automation:x', now())`
    await client.query(put, [randomUUID(), userId, wsId, pageId, eventId, 'automation'])
    ok('★ 알림 종류 automation — 통과한다')
    await mustReject('★ 모르는 알림 종류(0130 뒤에도)', put, [randomUUID(), userId, wsId, pageId, eventId, 'carrier_pigeon'])
    await mustReject('모르는 활동 이벤트 종류(0130 뒤에도)', `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'automation.exploded', '{}'::jsonb, now())`, [randomUUID(), wsId, pageId, userId])
    const typeDef = (await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_automation_action_type'`)).rows[0]?.def ?? ''
    if (typeDef.includes("'send_notification'")) ok('액션 종류에 send_notification 이 있다(ck_automation_action_type)')
    else fail(`액션 종류에 send_notification 이 없다 — ${typeDef}`)
  }

  console.log('\n[89] 차트 종류 — 값 하나(number) (0131 / §3.6 [보강 CH-4] ① · CH-4조각)')
  {
    const viewRow = (await client.query(`SELECT id FROM view LIMIT 1`)).rows[0]
    if (!viewRow) {
      ok('뷰가 없다 — 건너뛴다(CHECK 은 마이그레이션이 세웠다)')
    } else {
      const set = `UPDATE view SET configuration = jsonb_set(coalesce(configuration, '{}'::jsonb), '{chart}', $2::jsonb, true) WHERE id = $1`
      const chart = (over) => JSON.stringify({ kind: 'column', data_labels: false, cumulative: false, ...over })
      await client.query(set, [viewRow.id, chart({ kind: 'number' })])
      ok("★ kind 'number' — 통과한다")
      await client.query('SAVEPOINT probe')
      try {
        await client.query(set, [viewRow.id, chart({ kind: 'gauge' })])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail('★ 모르는 종류(gauge, 0131 뒤에도) — 거부되어야 하는데 통과했다')
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'ck_view_chart_layout') ok('★ 모르는 종류(gauge, 0131 뒤에도) — ck_view_chart_layout 가 거부함')
        else fail(`★ 모르는 종류 — ck_view_chart_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }
  }

  console.log('\n[90]타임라인 막대 색 — color_by (0132 / §3.6 [보강 TL-7] ① · TL-7조각)')
  {
    const viewRow = (await client.query(`SELECT id FROM view LIMIT 1`)).rows[0]
    if (!viewRow) {
      ok('뷰가 없다 — 건너뛴다(CHECK 은 마이그레이션이 세웠다)')
    } else {
      const set = `UPDATE view SET configuration = jsonb_set(coalesce(configuration, '{}'::jsonb), '{timeline}', $2::jsonb, true) WHERE id = $1`
      const timeline = (over) => JSON.stringify({ date_property_id: 'p1', zoom: 'week', show_table: true, ...over })
      await client.query(set, [viewRow.id, timeline({ color_by: 'p2' })])
      ok('★ color_by 글자 — 통과한다')
      await client.query(set, [viewRow.id, timeline({})])
      ok('★ 세 키만(color_by 없음) — 여전히 통과한다')
      const rejects = async (label, json) => {
        await client.query('SAVEPOINT probe')
        try {
          await client.query(set, [viewRow.id, json])
          await client.query('ROLLBACK TO SAVEPOINT probe')
          fail(`${label} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT probe')
          if (e.code === '23514' && e.constraint === 'ck_view_timeline_layout') ok(`${label} — ck_view_timeline_layout 가 거부함`)
          else fail(`${label} — ck_view_timeline_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
        }
      }
      await rejects('★ color_by 가 숫자', timeline({ color_by: 5 }))
      await rejects('★ 모르는 키(tint, 0132 뒤에도)', timeline({ tint: 'x' }))
    }
  }

  console.log('\n[91] 검증 속성 — 칸 모양 · 표마다 하나 · 설정 · 플랜 열쇠 (0133 / §3.5 [보강 VF-1] ① ② ③ · VF-1조각)')
  {
    // 표 하나와 검증 속성 · 소유자 속성 — data source 는 앞의 프로브가 쓰지 않은 새 것
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '검증', 1)`, [dsId, dbBlock])
    const ownerProp = `own${randomUUID().replaceAll('-', '').slice(0, 18)}`
    const verifyProp = `ver${randomUUID().replaceAll('-', '').slice(0, 18)}`
    const putProp = `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $5::jsonb, $6, now(), now())`
    await client.query(putProp, [ownerProp, dsId, '소유자', 'people', '{}', 'a0'])
    await client.query(putProp, [verifyProp, dsId, '검증', 'verification', JSON.stringify({ owner_property_id: ownerProp }), 'a1'])
    ok('검증 속성(소유자 설정 포함) — 정상 경로가 통과한다')

    const rowPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'a0', ARRAY[$4::uuid], $4, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rowPage, wsId, dsId, dbBlock],
    )
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowPage, dsId])

    const tryReject = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await tryReject('★ 같은 표에 두 번째 검증 속성', 'ux_property_verification_one', putProp,
      [`ver${randomUUID().replaceAll('-', '').slice(0, 18)}`, dsId, '검증 2', 'verification', JSON.stringify({ owner_property_id: ownerProp }), 'a2'])
    await tryReject('★ 소유자 설정이 없는 검증 속성', 'ck_property_verification_config', `UPDATE property SET config = '{}'::jsonb WHERE id = $1`, [verifyProp])
    await tryReject('★ 설정에 모르는 키', 'ck_property_verification_config', `UPDATE property SET config = $2::jsonb WHERE id = $1`,
      [verifyProp, JSON.stringify({ owner_property_id: ownerProp, tint: 'x' })])
    await client.query('SAVEPOINT probe')
    await client.query(`UPDATE property SET deleted_at = now() WHERE id = $1`, [verifyProp])
    await client.query(putProp, [`ver${randomUUID().replaceAll('-', '').slice(0, 18)}`, dsId, '검증 3', 'verification', JSON.stringify({ owner_property_id: ownerProp }), 'a3'])
    ok('지운 검증 속성은 세지 않는다 — 다시 더할 수 있다')
    await client.query('ROLLBACK TO SAVEPOINT probe')

    const good = { type: 'verification', state: 'verified', verified_by: userId, verified_at: '2026-11-01T00:00:00Z', expires_at: null }
    const putCell = `INSERT INTO page_property_value (page_id, property_id, value) VALUES ($1, $2, $3::jsonb)
                     ON CONFLICT (page_id, property_id) DO UPDATE SET value = EXCLUDED.value`
    await client.query(putCell, [rowPage, verifyProp, JSON.stringify(good)])
    ok('★ 검증 칸(무기한) — 정상 경로가 통과한다')
    await client.query(putCell, [rowPage, verifyProp, JSON.stringify({ ...good, expires_at: '2026-12-01T09:00:00+09:00' })])
    ok('★ 검증 칸(만료 있음 · 시간대 오프셋) — 정상 경로가 통과한다')
    const noWho = { type: good.type, state: good.state, verified_at: good.verified_at, expires_at: good.expires_at }
    const cases = [
      ['★ verified_by 가 없다', noWho],
      ['★ verified_by 가 uuid 가 아니다', { ...good, verified_by: 'someone' }],
      ['★ 모르는 상태', { ...good, state: 'expired' }],
      ['★ 만료가 검증 시각보다 앞', { ...good, expires_at: '2026-10-01T00:00:00Z' }],
      ['★ 만료가 검증 시각과 같다', { ...good, expires_at: good.verified_at }],
      ['모르는 키(expired 는 저장하지 않는다)', { ...good, expired: false }],
      ['시각이 읽히지 않는다', { ...good, verified_at: '2026-13-45T00:00:00Z' }],
      ['expires_at 키가 없다', { type: good.type, state: good.state, verified_by: good.verified_by, verified_at: good.verified_at }],
    ]
    for (const [label, value] of cases) await tryReject(`검증 칸 — ${label}`, 'tg_ppv_verification_shape', putCell, [rowPage, verifyProp, JSON.stringify(value)])

    const ent = (await client.query(
      `SELECT p.code, e.value FROM plan_entitlement e JOIN plan p ON p.id = e.plan_id WHERE e.key = 'database.verification' ORDER BY p.code`,
    )).rows
    const byPlan = Object.fromEntries(ent.map((r) => [r.code, r.value]))
    if (byPlan.free === false && byPlan.plus === false && byPlan.business === true && byPlan.enterprise === true) ok('★ 엔타이틀먼트 database.verification — Business · Enterprise 만 true')
    else fail(`엔타이틀먼트 database.verification 이 요금제와 맞지 않는다 — ${JSON.stringify(byPlan)}`)
  }


  console.log('\n[92] 검증 만료 알림 — 일의 종류 · 알림 종류 · 활동 이벤트 (0134 / §3.5 [보강 VF-1] ⑤ · VF-3조각)')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'r92', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId],
    )
    const eventId = randomUUID()
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'verification.expired', '{}'::jsonb, now())`,
      [eventId, wsId, pageId, userId],
    )
    ok('★ 활동 이벤트 종류 verification.expired — 통과한다')
    const put = `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
                 VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], $6, 'verification:x', now())`
    await client.query(put, [randomUUID(), userId, wsId, pageId, eventId, 'verification_expired'])
    ok('★ 알림 종류 verification_expired — 통과한다')
    // 0176 — 반복 멈춤 알림 · 활동
    const repeatEventId = randomUUID()
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'template_repeat.paused', '{}'::jsonb, now())`,
      [repeatEventId, wsId, pageId, userId],
    )
    ok('★ 활동 이벤트 종류 template_repeat.paused — 통과한다(0176)')
    await client.query(put, [randomUUID(), userId, wsId, pageId, repeatEventId, 'template_repeat_paused'])
    ok('★ 알림 종류 template_repeat_paused — 통과한다(0176)')
    // 0200 — 운영 조치 알림 · 활동(행위자 없음)
    const moderationEventId = randomUUID()
    const putModerationEvent = `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, NULL, $4, '{}'::jsonb, now())`
    await client.query(putModerationEvent, [moderationEventId, wsId, pageId, 'moderation.taken_down'])
    await client.query(putModerationEvent, [randomUUID(), wsId, pageId, 'moderation.reinstated'])
    ok('★ 활동 이벤트 moderation.taken_down · moderation.reinstated — 행위자 없이 통과한다(0200)')
    await mustReject('★ 모르는 moderation 활동 이벤트(0200 뒤에도)', putModerationEvent, [randomUUID(), wsId, pageId, 'moderation.deleted'])
    await client.query(put, [randomUUID(), userId, wsId, pageId, moderationEventId, 'page_taken_down'])
    await client.query(put, [randomUUID(), userId, wsId, pageId, moderationEventId, 'page_reinstated'])
    ok('★ 알림 종류 page_taken_down · page_reinstated — 통과한다(0200)')
    await mustReject('★ 모르는 알림 종류(0200 뒤에도)', put, [randomUUID(), userId, wsId, pageId, moderationEventId, 'page_deleted'])
    await mustReject('★ 모르는 알림 종류(0134 뒤에도)', put, [randomUUID(), userId, wsId, pageId, eventId, 'carrier_pigeon'])
    await mustReject('모르는 활동 이벤트 종류(0134 뒤에도)', `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'verification.exploded', '{}'::jsonb, now())`, [randomUUID(), wsId, pageId, userId])
    const putJob = `INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key) VALUES ($1, $2, now(), '{}'::jsonb, $3)`
    await client.query(putJob, [randomUUID(), 'verification_expire', `probe-${randomUUID()}`])
    ok('★ 일의 종류 verification_expire — 통과한다')
    await mustReject('★ 모르는 일의 종류(0134 뒤에도)', putJob, [randomUUID(), 'verification_explode', null])
    const kindDef = (await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_scheduled_job_kind'`)).rows[0]?.def ?? ''
    if (['version_gc', 'reminder_fire', 'automation_webhook', 'verification_expire'].every((k) => kindDef.includes(`'${k}'`))) ok('앞의 일의 종류도 그대로 있다')
    else fail(`일의 종류가 어긋났다: ${kindDef}`)
  }

  console.log('\n[93]검증 필터 연산자 — 카탈로그 (0135 / §3.5 [보강 VF-1] ⑥ · VF-2b조각)')
  {
    const { rows } = await client.query(`SELECT operator, arity FROM filter_operator WHERE property_type = 'verification' ORDER BY order_idx`)
    if (rows.map((r) => `${r.operator}:${r.arity}`).join(',') === 'is:1,is_not:1') ok('★ 검증 연산자 — 같음 · 같지 않음 둘(값 하나씩)')
    else fail(`검증 연산자가 어긋났다: ${JSON.stringify(rows)}`)
    await mustReject(
      '★ 검증 연산자를 두 번(0135 뒤에도)',
      `INSERT INTO filter_operator (property_type, operator, arity, label_ko, order_idx) VALUES ('verification', 'is', 1, '중복', 9)`,
    )
  }

  console.log('\n[94] 다중 선택 속성 — 칸 모양 · 옵션 소속 · 중복 · 상한 · 필터 연산자 (0136 / §3.5 [보강 PT-1] ① ③ · PT-1조각)')
  {
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '다중', 1)`, [dsId, dbBlock])
    const tagProp = `tag${randomUUID().replaceAll('-', '').slice(0, 18)}`
    const otherProp = `oth${randomUUID().replaceAll('-', '').slice(0, 18)}`
    const putProp = `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
                     VALUES ($1, $2, $3, 'multi_select', '{}'::jsonb, $4, now(), now())`
    await client.query(putProp, [tagProp, dsId, '태그', 'a0'])
    await client.query(putProp, [otherProp, dsId, '다른 태그', 'a1'])
    const optA = randomUUID()
    const optB = randomUUID()
    const optOther = randomUUID()
    const putOpt = `INSERT INTO select_option (id, property_id, name, color, order_idx) VALUES ($1, $2, $3, 'default', $4)`
    await client.query(putOpt, [optA, tagProp, 'A', 'a0'])
    await client.query(putOpt, [optB, tagProp, 'B', 'a1'])
    await client.query(putOpt, [optOther, otherProp, 'X', 'a0'])
    const rowPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'a0', ARRAY[$4::uuid], $4, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rowPage, wsId, dsId, dbBlock],
    )
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowPage, dsId])

    const put = `INSERT INTO page_property_value (page_id, property_id, value) VALUES ($1, $2, $3::jsonb)
                 ON CONFLICT (page_id, property_id) DO UPDATE SET value = EXCLUDED.value`
    const cell = (ids) => JSON.stringify({ type: 'multi_select', multi_select: ids.map((id) => ({ id })) })
    await client.query(put, [rowPage, tagProp, cell([optB, optA])])
    ok('다중 선택 칸(고른 차례 B, A) — 정상 경로가 통과한다')
    await client.query(put, [rowPage, tagProp, cell([])])
    ok('빈 배열 — 통과한다')

    const tryReject = async (label, value, property = tagProp) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, [rowPage, property, value])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === 'tg_ppv_multi_select_shape') ok(`${label} — tg_ppv_multi_select_shape 가 거부함 (${e.code})`)
        else fail(`${label} — tg_ppv_multi_select_shape 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await tryReject('★ 배열이 아닌 값', JSON.stringify({ type: 'multi_select', multi_select: { id: optA } }))
    await tryReject('★ 원소가 {id} 가 아니다(이름 글자)', JSON.stringify({ type: 'multi_select', multi_select: ['A'] }))
    await tryReject('★ 원소에 모르는 키', JSON.stringify({ type: 'multi_select', multi_select: [{ id: optA, name: 'A' }] }))
    await tryReject('★ 봉투에 모르는 키', JSON.stringify({ type: 'multi_select', multi_select: [], extra: 1 }))
    await tryReject('★ 같은 옵션 두 번', cell([optA, optA]))
    await tryReject('★ 이 속성의 옵션이 아닌 id(다른 속성의 옵션)', cell([optA, optOther]))
    await tryReject('★ 없는 옵션 id', cell([randomUUID()]))
    await tryReject('★ uuid 가 아닌 id', JSON.stringify({ type: 'multi_select', multi_select: [{ id: 'abc' }] }))
    // 101개 — 상한. 옵션은 100개만 만들 수 없으니 같은 속성에 101개를 만든다
    const many = []
    for (let i = 0; i < 101; i++) {
      const id = randomUUID()
      many.push(id)
      await client.query(putOpt, [id, tagProp, `옵션${i}`, `m${String(i).padStart(3, '0')}`])
    }
    await client.query(put, [rowPage, tagProp, cell(many.slice(0, 100))])
    ok('★ 옵션 100개 — 통과한다')
    await tryReject('★ 옵션 101개 — 상한', cell(many))

    const { rows } = await client.query(`SELECT operator, arity FROM filter_operator WHERE property_type = 'multi_select' ORDER BY order_idx`)
    if (rows.map((r) => `${r.operator}:${r.arity}`).join(',') === 'contains:1,does_not_contain:1,is_empty:0,is_not_empty:0') ok('★ 다중 선택 연산자 — 포함 · 포함하지 않음 · 비어 있음 · 비어 있지 않음')
    else fail(`다중 선택 연산자가 어긋났다: ${JSON.stringify(rows)}`)
  }

  console.log('\n[95] URL · 이메일 · 전화 속성 — 칸 모양 · 빈 글 · 길이 상한 · 필터 연산자 (0137 / §3.5 [보강 PT-1] ⑥ · PT-2조각)')
  {
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '연락', 1)`, [dsId, dbBlock])
    const props = {}
    for (const [i, type] of ['url', 'email', 'phone_number'].entries()) {
      props[type] = `${type.slice(0, 3)}${randomUUID().replaceAll('-', '').slice(0, 18)}`
      await client.query(
        `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
         VALUES ($1, $2, $3, $4::property_type, '{}'::jsonb, $5, now(), now())`,
        [props[type], dsId, type, type, `a${i}`],
      )
    }
    const rowPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'a0', ARRAY[$4::uuid], $4, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rowPage, wsId, dsId, dbBlock],
    )
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowPage, dsId])

    const put = `INSERT INTO page_property_value (page_id, property_id, value) VALUES ($1, $2, $3::jsonb)
                 ON CONFLICT (page_id, property_id) DO UPDATE SET value = EXCLUDED.value`
    const cell = (type, text) => JSON.stringify({ type, [type]: text })
    await client.query(put, [rowPage, props.url, cell('url', 'javascript:alert(1)')])
    ok('URL 칸 — javascript: 글도 저장된다(적는 것은 너그럽게 · 거르는 것은 그릴 때)')
    await client.query(put, [rowPage, props.email, cell('email', '공백 있는 글')])
    ok('이메일 칸 — 모양이 느슨한 글도 저장된다')
    await client.query(put, [rowPage, props.phone_number, cell('phone_number', '+82 10-1234-5678')])
    ok('전화 칸 — 정상 경로가 통과한다')
    await client.query(put, [rowPage, props.url, cell('url', 'h'.repeat(2048))])
    await client.query(put, [rowPage, props.email, cell('email', 'e'.repeat(254))])
    await client.query(put, [rowPage, props.phone_number, cell('phone_number', '1'.repeat(64))])
    ok('★ 상한 길이(2048 · 254 · 64자) — 통과한다')

    const tryReject = async (label, type, value) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, [rowPage, props[type], value])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === 'tg_ppv_contact_shape') ok(`${label} — tg_ppv_contact_shape 가 거부함 (${e.code})`)
        else fail(`${label} — tg_ppv_contact_shape 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await tryReject('★ 글이 아닌 값(숫자)', 'url', JSON.stringify({ type: 'url', url: 5 }))
    await tryReject('★ 글이 아닌 값(배열)', 'email', JSON.stringify({ type: 'email', email: ['a@b.c'] }))
    await tryReject('★ 빈 글 — 빈 값은 칸이 없다', 'url', cell('url', ''))
    await tryReject('★ 빈 글(이메일)', 'email', cell('email', ''))
    await tryReject('★ 봉투에 모르는 키', 'phone_number', JSON.stringify({ type: 'phone_number', phone_number: '1', extra: 1 }))
    await tryReject('★ 봉투의 type 이 속성과 다르다', 'url', cell('email', 'a@b.c'))
    await tryReject('★ 키 이름이 다르다', 'phone_number', JSON.stringify({ type: 'phone_number', text: '1' }))
    await tryReject('★ URL 2049자 — 상한', 'url', cell('url', 'h'.repeat(2049)))
    await tryReject('★ 이메일 255자 — 상한', 'email', cell('email', 'e'.repeat(255)))
    await tryReject('★ 전화 65자 — 상한', 'phone_number', cell('phone_number', '1'.repeat(65)))

    for (const type of ['url', 'email', 'phone_number']) {
      const { rows } = await client.query(`SELECT operator, arity FROM filter_operator WHERE property_type = $1::property_type ORDER BY order_idx`, [type])
      if (rows.map((r) => `${r.operator}:${r.arity}`).join(',') === 'contains:1,does_not_contain:1,equals:1,does_not_equal:1,starts_with:1,ends_with:1,is_empty:0,is_not_empty:0') ok(`★ ${type} 연산자 — 글과 같은 여덟 개`)
      else fail(`${type} 연산자가 어긋났다: ${JSON.stringify(rows)}`)
    }
  }

  console.log('\n[96] 만든 · 고친 시각과 사람 속성 — 연산자 카탈로그 · 칸 거부 (0138 · 0025 / §3.5 [보강 PT-1] ⑦ · PT-3조각)')
  {
    // 시각은 날짜의 연산자 열넷(상대 날짜 포함) · 사람은 사람의 연산자 넷 — 칸이 없다(불변식 C1)
    const operatorsOf = async (type) =>
      (await client.query(`SELECT operator, arity FROM filter_operator WHERE property_type = $1::property_type ORDER BY order_idx`, [type])).rows
        .map((r) => `${r.operator}:${r.arity}`)
        .join(',')
    const dateOperators = await operatorsOf('date')
    for (const type of ['created_time', 'last_edited_time']) {
      const got = await operatorsOf(type)
      if (got === dateOperators && got.includes('past_week:0') && got.includes('next_year:0')) ok(`★ ${type} 연산자 — 날짜와 같은 열넷(상대 날짜 포함)`)
      else fail(`${type} 연산자가 날짜와 어긋났다: ${got}`)
    }
    for (const type of ['created_by', 'last_edited_by']) {
      const got = await operatorsOf(type)
      if (got === 'contains:1,does_not_contain:1,is_empty:0,is_not_empty:0') ok(`★ ${type} 연산자 — 사람과 같은 넷`)
      else fail(`${type} 연산자가 어긋났다: ${got}`)
    }
    await mustReject(
      '★ 만든 사람 연산자를 두 번(0138 뒤에도)',
      `INSERT INTO filter_operator (property_type, operator, arity, label_ko, order_idx) VALUES ('created_by', 'contains', 1, '중복', 9)`,
    )
  }

  console.log('\n[97] 파일과 미디어 속성 — 칸 모양 · 같은 워크스페이스의 파일 · 중복 · 상한 · 참조 장부 · 연산자 (0139 / §3.5 [보강 PT-1] ⑧ · PT-4조각)')
  {
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '파일', 1)`, [dsId, dbBlock])
    const fileProp = `fil${randomUUID().replaceAll('-', '').slice(0, 18)}`
    const textProp = `txt${randomUUID().replaceAll('-', '').slice(0, 18)}`
    const putProp = `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
                     VALUES ($1, $2, $3, $4::property_type, '{}'::jsonb, $5, now(), now())`
    await client.query(putProp, [fileProp, dsId, '첨부', 'files', 'a0'])
    await client.query(putProp, [textProp, dsId, '메모', 'rich_text', 'a1'])
    const rowPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'a0', ARRAY[$4::uuid], $4, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rowPage, wsId, dsId, dbBlock],
    )
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowPage, dsId])

    // 파일 — 이 워크스페이스의 둘 · 다른 워크스페이스의 하나
    const putFile = `INSERT INTO file (id, workspace_id, region_id, storage_key, mime, size_bytes, original_name, ref_count, created_at)
                     VALUES ($1, $2, 'local', $3, 'text/plain', 10, 'a.txt', 0, now())`
    const fileA = randomUUID()
    const fileB = randomUUID()
    const fileForeign = randomUUID()
    const otherWs = randomUUID()
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, '남의 워크스페이스', 'local', now())`, [otherWs])
    await client.query(putFile, [fileA, wsId, `probe/${fileA}`])
    await client.query(putFile, [fileB, wsId, `probe/${fileB}`])
    await client.query(putFile, [fileForeign, otherWs, `probe/${fileForeign}`])
    const refs = async (id) => (await client.query(`SELECT ref_count FROM file WHERE id = $1`, [id])).rows[0].ref_count

    const put = `INSERT INTO page_property_value (page_id, property_id, value) VALUES ($1, $2, $3::jsonb)
                 ON CONFLICT (page_id, property_id) DO UPDATE SET value = EXCLUDED.value`
    const cell = (...refs_) => JSON.stringify({ type: 'files', files: refs_.map(([id, name]) => ({ id, name })) })
    await client.query(put, [rowPage, fileProp, cell([fileB, 'b.txt'], [fileA, 'a.txt'])])
    ok('파일 칸(넣은 차례 B, A) — 정상 경로가 통과한다')
    if ((await refs(fileA)) === 1 && (await refs(fileB)) === 1) ok('★ 참조 장부 — 넣으면 두 파일이 +1')
    else fail(`참조 수가 어긋났다: A=${await refs(fileA)} B=${await refs(fileB)}`)
    await client.query(put, [rowPage, fileProp, cell([fileA, '이름만 바꿈'])])
    if ((await refs(fileA)) === 1 && (await refs(fileB)) === 0) ok('★ 참조 장부 — 하나를 빼면 그 파일만 −1 · 남긴 파일은 그대로')
    else fail(`참조 수가 어긋났다: A=${await refs(fileA)} B=${await refs(fileB)}`)
    await client.query(`DELETE FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rowPage, fileProp])
    if ((await refs(fileA)) === 0) ok('★ 참조 장부 — 칸이 사라지면 −1')
    else fail(`칸을 지웠는데 참조 수가 ${await refs(fileA)}`)
    await client.query(put, [rowPage, fileProp, cell()])
    ok('빈 배열 — 통과한다')

    const tryReject = async (label, value, property = fileProp) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, [rowPage, property, value])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === 'tg_ppv_files_shape') ok(`${label} — tg_ppv_files_shape 가 거부함 (${e.code})`)
        else fail(`${label} — tg_ppv_files_shape 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await tryReject('★ 다른 워크스페이스의 파일', cell([fileForeign, 'x.txt']))
    await tryReject('★ 없는 파일 id', cell([randomUUID(), 'x.txt']))
    await tryReject('★ 같은 파일 두 번', cell([fileA, 'x'], [fileA, 'y']))
    await tryReject('★ 배열이 아닌 값', JSON.stringify({ type: 'files', files: { id: fileA } }))
    await tryReject('★ 원소에 모르는 키', JSON.stringify({ type: 'files', files: [{ id: fileA, name: 'x', size: 1 }] }))
    await tryReject('★ 이름이 비었다', cell([fileA, '']))
    await tryReject('★ 이름 256자', cell([fileA, 'n'.repeat(256)]))
    await tryReject('★ 봉투에 모르는 키', JSON.stringify({ type: 'files', files: [], extra: 1 }))
    await tryReject('★ 다른 타입의 칸에 파일 값', cell([fileA, 'x']), textProp)
    const many = []
    for (let i = 0; i < 21; i++) {
      const id = randomUUID()
      many.push([id, `f${i}`])
      await client.query(putFile, [id, wsId, `probe/${id}`])
    }
    await client.query(put, [rowPage, fileProp, cell(...many.slice(0, 20))])
    ok('★ 파일 20개 — 통과한다')
    await tryReject('★ 파일 21개 — 상한', cell(...many))

    const { rows } = await client.query(`SELECT operator, arity FROM filter_operator WHERE property_type = 'files' ORDER BY order_idx`)
    if (rows.map((r) => `${r.operator}:${r.arity}`).join(',') === 'is_empty:0,is_not_empty:0') ok('★ 파일 연산자 — 비어 있음 · 비어 있지 않음')
    else fail(`파일 연산자가 어긋났다: ${JSON.stringify(rows)}`)
  }

  console.log('\n[98] 제안 메타 — 종류 · 상태 · 정한 사람은 수락 · 거절만 · 미리보기 80자 · 페이지와 함께 지워진다 (0140 / §3.7 U-2 · [보강 SG-1] ④ · SG-2조각)')
  {
    const sgWs = randomUUID()
    const sgPage = randomUUID()
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, '제안 검증', 'local', now())`, [sgWs])
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [sgPage, sgWs],
    )
    const put = `INSERT INTO suggestion (id, page_id, author_id, kind, preview, state, resolved_by, resolved_at, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`
    await client.query(put, [randomUUID(), sgPage, userId, 'insert', '넣자는 글', 'open', null, null])
    await client.query(put, [randomUUID(), sgPage, userId, 'delete', 'x'.repeat(80), 'stale', null, null])
    await client.query(put, [randomUUID(), sgPage, userId, 'format', null, 'accepted', userId, new Date()])
    ok('open · stale(정한 사람 없음) · accepted(정한 사람 · 시각) · 미리보기 80자 — 정상 경로가 통과한다')
    await mustReject('★ 모르는 종류(move — 구조 제안은 S10 밖)', put, [randomUUID(), sgPage, userId, 'move', null, 'open', null, null])
    await mustReject('★ 모르는 상태(pending)', put, [randomUUID(), sgPage, userId, 'insert', null, 'pending', null, null])
    await mustReject('★ open 인데 정한 사람이 있다', put, [randomUUID(), sgPage, userId, 'insert', null, 'open', userId, new Date()])
    await mustReject('★ stale 인데 정한 시각이 있다', put, [randomUUID(), sgPage, userId, 'insert', null, 'stale', null, new Date()])
    await mustReject('★ rejected 인데 정한 사람이 없다', put, [randomUUID(), sgPage, userId, 'insert', null, 'rejected', null, new Date()])
    await mustReject('★ accepted 인데 정한 시각이 없다', put, [randomUUID(), sgPage, userId, 'insert', null, 'accepted', userId, null])
    await mustReject('★ 미리보기 81자', put, [randomUUID(), sgPage, userId, 'insert', 'x'.repeat(81), 'open', null, null])
    await mustReject('★ 없는 페이지', put, [randomUUID(), randomUUID(), userId, 'insert', null, 'open', null, null])
    await mustReject('★ 없는 사람', put, [randomUUID(), sgPage, randomUUID(), 'insert', null, 'open', null, null])
    await client.query(`DELETE FROM block WHERE id = $1`, [sgPage])
    const left = (await client.query(`SELECT count(*)::int AS n FROM suggestion WHERE page_id = $1`, [sgPage])).rows[0].n
    if (left === 0) ok('★ 페이지 행을 물리 삭제하면 그 제안 메타도 지워진다(CASCADE)')
    else fail(`페이지를 지웠는데 제안 메타가 ${left}개 남았다`)
  }

  console.log('\n[99] 장소 속성 — 칸 모양 · 이름 · 주소 · 좌표 범위 · 필터 연산자 (0141 / §3.5 [보강 MP-1] ① ④ · MP-1조각)')
  {
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '장소', 1)`, [dsId, dbBlock])
    const placeProp = `plc${randomUUID().replaceAll('-', '').slice(0, 18)}`
    const textProp = `txt${randomUUID().replaceAll('-', '').slice(0, 18)}`
    for (const [i, [id, type]] of [[placeProp, 'place'], [textProp, 'rich_text']].entries()) {
      await client.query(
        `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
         VALUES ($1, $2, $3, $4::property_type, '{}'::jsonb, $5, now(), now())`,
        [id, dsId, type, type, `a${i}`],
      )
    }
    const rowPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'data_source', $3, 'a0', ARRAY[$4::uuid], $4, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [rowPage, wsId, dsId, dbBlock],
    )
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowPage, dsId])

    const put = `INSERT INTO page_property_value (page_id, property_id, value) VALUES ($1, $2, $3::jsonb)
                 ON CONFLICT (page_id, property_id) DO UPDATE SET value = EXCLUDED.value`
    const place = (over = {}) => ({ name: '서울시청', address: '서울 중구 세종대로 110', lat: 37.5665, lng: 126.978, ...over })
    const cell = (p) => JSON.stringify({ type: 'place', place: p })
    await client.query(put, [rowPage, placeProp, cell(place())])
    ok('장소 칸 — 정상 경로가 통과한다')
    await client.query(put, [rowPage, placeProp, cell(place({ address: '' }))])
    ok('장소 칸 — 주소가 빈 글이어도 통과한다')
    await client.query(put, [rowPage, placeProp, cell(place({ name: 'n'.repeat(255), address: 'a'.repeat(500), lat: -90, lng: 180 }))])
    ok('★ 상한(이름 255 · 주소 500 · 좌표 끝값) — 통과한다')

    const tryReject = async (label, value, propertyId = placeProp) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, [rowPage, propertyId, value])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === 'tg_ppv_place_shape') ok(`${label} — tg_ppv_place_shape 가 거부함 (${e.code})`)
        else fail(`${label} — tg_ppv_place_shape 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    const { name: _n, ...noName } = place()
    await tryReject('★ 이름이 없다', cell(noName))
    await tryReject('★ 이름이 비었다', cell(place({ name: '' })))
    await tryReject('★ 이름 256자', cell(place({ name: 'n'.repeat(256) })))
    await tryReject('★ 주소 501자', cell(place({ address: 'a'.repeat(501) })))
    await tryReject('★ 주소가 글이 아니다', cell(place({ address: null })))
    await tryReject('★ lat 91', cell(place({ lat: 91 })))
    await tryReject('★ lat -90.5', cell(place({ lat: -90.5 })))
    await tryReject('★ lng 180.1', cell(place({ lng: 180.1 })))
    await tryReject('★ lat 이 수가 아니다(글)', cell(place({ lat: '37.5' })))
    await tryReject('★ place 에 모르는 키', cell(place({ extra: 1 })))
    await tryReject('★ 봉투에 모르는 키', JSON.stringify({ type: 'place', place: place(), extra: 1 }))
    await tryReject('★ place 가 객체가 아니다', JSON.stringify({ type: 'place', place: '서울' }))
    await tryReject('★ 봉투의 type 이 다르다', JSON.stringify({ type: 'rich_text', place: place() }))
    await tryReject('★ 다른 타입의 칸에 장소 값', cell(place()), textProp)

    const { rows } = await client.query(`SELECT operator, arity FROM filter_operator WHERE property_type = 'place' ORDER BY order_idx`)
    if (rows.map((r) => `${r.operator}:${r.arity}`).join(',') === 'contains:1,does_not_contain:1,equals:1,does_not_equal:1,starts_with:1,ends_with:1,is_empty:0,is_not_empty:0') ok('★ 장소 연산자 — 글과 같은 여덟 개')
    else fail(`장소 연산자가 어긋났다: ${JSON.stringify(rows)}`)
  }

  console.log('\n[100] 지도 뷰의 레이아웃 (0142 / §3.5 [보강 MP-1] ⑥ · MP-2조각)')
  {
    // configuration.map = { map_by, height } — 정확히 이 두 키 · map_by 는 글 또는 null(키는 있어야 한다) · height 는 240~960 정수.
    const viewRow = (await client.query(`SELECT id FROM view LIMIT 1`)).rows[0]
    const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ck_view_map_layout'`)).rowCount
    if (has === 1) ok('ck_view_map_layout 이 있다')
    else fail('ck_view_map_layout 이 없다')
    if (!viewRow) {
      ok('뷰가 없다 — 건너뛴다(CHECK 은 마이그레이션이 세웠다)')
    } else {
      const set = `UPDATE view SET configuration = jsonb_set(coalesce(configuration, '{}'::jsonb), '{map}', $2::jsonb, true) WHERE id = $1`
      const map = (over) => JSON.stringify({ map_by: null, height: 480, ...over })
      for (const [label, json] of [
        ['map_by null · 480', map({})],
        ['map_by 글 · 240(경계)', map({ map_by: 'p1', height: 240 })],
        ['height 960(경계)', map({ height: 960 })],
      ]) {
        await client.query('SAVEPOINT okprobe')
        try {
          await client.query(set, [viewRow.id, json])
          ok(`★ ${label} — 통과한다`)
        } catch (e) {
          fail(`${label} — 통과해야 하는데 거부됐다 (${e.message})`)
        }
        await client.query('ROLLBACK TO SAVEPOINT okprobe')
      }
      const rejects = async (label, json) => {
        await client.query('SAVEPOINT probe')
        try {
          await client.query(set, [viewRow.id, json])
          await client.query('ROLLBACK TO SAVEPOINT probe')
          fail(`${label} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT probe')
          if (e.code === '23514' && e.constraint === 'ck_view_map_layout') ok(`${label} — ck_view_map_layout 가 거부함`)
          else fail(`${label} — ck_view_map_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
        }
      }
      await rejects('★ height 239', map({ height: 239 }))
      await rejects('★ height 961', map({ height: 961 }))
      await rejects('★ height 소수(480.5)', map({ height: 480.5 }))
      await rejects('★ height 가 글', map({ height: '480' }))
      await rejects('★ height 가 빠졌다(NULL 이면 통과하는 구멍)', JSON.stringify({ map_by: null }))
      await rejects('★ map_by 가 빠졌다', JSON.stringify({ height: 480 }))
      await rejects('★ map_by 가 수', map({ map_by: 3 }))
      await rejects('★ 모르는 키(zoom)', map({ zoom: 3 }))
      await rejects('지도 키가 객체가 아니다', JSON.stringify('480'))
    }
  }

  {
    // 대시보드(0143 · DB-1) — 위젯 ⇔ 부모 · 위젯 타입 · 위젯의 소스 · 대시보드는 탭 뷰 · 배치는 대시보드에만 · 배치의 모양 · 트리거 둘
    for (const name of ['ck_view_widget_parent', 'ck_view_widget_type', 'ck_view_widget_source', 'ck_view_dashboard_owner', 'ck_view_dashboard_layout_owner', 'ck_view_dashboard_layout']) {
      const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1`, [name])).rowCount
      if (has === 1) ok(`${name} 이 있다`)
      else fail(`${name} 이 없다`)
    }
    for (const name of ['trg_view_widget_parent', 'trg_view_dashboard_parent']) {
      const has = (await client.query(`SELECT 1 FROM pg_trigger WHERE tgname = $1 AND NOT tgisinternal`, [name])).rowCount
      if (has === 1) ok(`${name} 트리거가 있다`)
      else fail(`${name} 트리거가 없다`)
    }
    const base = (await client.query(`SELECT id, database_id, data_source_id FROM view WHERE owner_kind = 'database_view' AND type <> 'dashboard' LIMIT 1`)).rows[0]
    if (!base) {
      ok('뷰가 없다 — 건너뛴다(제약은 마이그레이션이 세웠다)')
    } else {
      const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
      const dashboardId = randomUUID()
      await client.query(
        `INSERT INTO view (id, owner_kind, database_id, data_source_id, type, order_idx, dashboard_layout, configuration, created_at, updated_at)
         VALUES ($1, 'database_view', $2, $3, 'dashboard', 'zz0', '{"rows":[]}'::jsonb, '{}'::jsonb, now(), now())`,
        [dashboardId, base.database_id, base.data_source_id],
      )
      ok('대시보드 뷰 생성 (type=dashboard · 빈 배치)')
      const widgetSql = `INSERT INTO view (id, owner_kind, database_id, data_source_id, type, order_idx, dashboard_view_id, configuration, created_at, updated_at)
                         VALUES ($1, $2, $3, $4, $5, 'a0', $6, '{}'::jsonb, now(), now())`
      const widgetId = randomUUID()
      await client.query(widgetSql, [widgetId, 'dashboard_widget', base.database_id, base.data_source_id, 'table', dashboardId])
      ok('위젯 생성 (같은 데이터베이스의 대시보드 밑)')

      // 거부가 **그 제약으로** 떨어져야 한다 — 다른 까닭으로 떨어지면 프로브가 빈 것이다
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
      const w = (kind, type, parent, ds = base.data_source_id) => [randomUUID(), kind, base.database_id, ds, type, parent]
      await rejectsBy('★ 위젯인데 부모 대시보드가 없다', widgetSql, w('dashboard_widget', 'table', null), 'trg_view_widget_parent', 'ck_view_widget_parent')
      await rejectsBy('★ 탭 뷰인데 부모 대시보드가 있다', widgetSql, w('database_view', 'table', dashboardId), 'ck_view_widget_parent')
      await rejectsBy('★ 위젯 타입 form', widgetSql, w('dashboard_widget', 'form', dashboardId), 'ck_view_widget_type')
      await rejectsBy('★ 위젯 타입 dashboard (중첩 금지)', widgetSql, w('dashboard_widget', 'dashboard', dashboardId), 'ck_view_widget_type', 'ck_view_dashboard_owner')
      await rejectsBy('★ 위젯인데 소스가 없다', widgetSql, w('dashboard_widget', 'table', dashboardId, null), 'ck_view_widget_source')
      await rejectsBy('★ 부모가 대시보드가 아니라 표 뷰', widgetSql, w('dashboard_widget', 'table', base.id), 'trg_view_widget_parent')
      await rejectsBy('★ 부모가 없는 id', widgetSql, w('dashboard_widget', 'table', randomUUID()), 'trg_view_widget_parent')
      await rejectsBy(
        '★ 레이아웃 탭이 dashboard 타입',
        `INSERT INTO view (id, owner_kind, database_id, data_source_id, type, order_idx, configuration, created_at, updated_at)
         VALUES ($1, 'layout_tab', $2, $3, 'dashboard', 'a0', '{}'::jsonb, now(), now())`,
        [randomUUID(), base.database_id, base.data_source_id],
        'ck_view_dashboard_owner',
      )
      // 부모가 다른 데이터베이스의 대시보드 — 다른 데이터베이스가 있을 때만
      const foreign = (await client.query(`SELECT id, database_id FROM view WHERE owner_kind = 'database_view' AND database_id <> $1 LIMIT 1`, [base.database_id])).rows[0]
      if (foreign) {
        const foreignDash = randomUUID()
        await client.query(
          `INSERT INTO view (id, owner_kind, database_id, data_source_id, type, order_idx, dashboard_layout, configuration, created_at, updated_at)
           SELECT $1, 'database_view', database_id, data_source_id, 'dashboard', 'zz1', '{"rows":[]}'::jsonb, '{}'::jsonb, now(), now() FROM view WHERE id = $2`,
          [foreignDash, foreign.id],
        )
        await rejectsBy('★ 부모가 다른 데이터베이스의 대시보드', widgetSql, w('dashboard_widget', 'table', foreignDash), 'trg_view_widget_parent')
      } else {
        ok('다른 데이터베이스가 없다 — "다른 데이터베이스의 부모" 프로브는 건너뛴다')
      }

      // 배치 — 대시보드에만 · 모양
      const setLayout = `UPDATE view SET dashboard_layout = $2::jsonb WHERE id = $1`
      const cell = (n) => ({ view_id: U(n) })
      for (const [label, layout] of [
        ['빈 줄 없음', { rows: [] }],
        ['3줄 × 4칸(12개 · 경계)', { rows: [1, 2, 3].map((r) => ({ height: ['small', 'medium', 'large'][r - 1], cells: [1, 2, 3, 4].map((c) => cell(r * 10 + c)) })) }],
      ]) {
        await client.query('SAVEPOINT okprobe')
        try {
          await client.query(setLayout, [dashboardId, JSON.stringify(layout)])
          ok(`★ 배치 ${label} — 통과한다`)
        } catch (e) {
          fail(`배치 ${label} — 통과해야 하는데 거부됐다 (${e.message})`)
        }
        await client.query('ROLLBACK TO SAVEPOINT okprobe')
      }
      await rejectsBy('★ 표 뷰에 배치', setLayout, [base.id, JSON.stringify({ rows: [] })], 'ck_view_dashboard_layout_owner')
      await rejectsBy('★ 위젯에 배치', setLayout, [widgetId, JSON.stringify({ rows: [] })], 'ck_view_dashboard_layout_owner')
      const bad = async (label, layout) => rejectsBy(`★ 배치 ${label}`, setLayout, [dashboardId, JSON.stringify(layout)], 'ck_view_dashboard_layout')
      await bad('줄 4개', { rows: [1, 2, 3, 4].map((n) => ({ height: 'small', cells: [cell(n)] })) })
      await bad('한 줄에 칸 5개', { rows: [{ height: 'small', cells: [1, 2, 3, 4, 5].map(cell) }] })
      await bad('칸이 없는 줄', { rows: [{ height: 'small', cells: [] }] })
      await bad('height 가 모르는 값', { rows: [{ height: 'huge', cells: [cell(1)] }] })
      await bad('height 가 빠졌다(NULL 이면 통과하는 구멍)', { rows: [{ cells: [cell(1)] }] })
      await bad('rows 가 빠졌다', {})
      await bad('rows 가 배열이 아니다', { rows: 'x' })
      await bad('같은 위젯이 두 번', { rows: [{ height: 'small', cells: [cell(1)] }, { height: 'small', cells: [cell(1)] }] })
      await bad('view_id 가 uuid 가 아니다', { rows: [{ height: 'small', cells: [{ view_id: 'abc' }] }] })
      await bad('view_id 가 빠졌다', { rows: [{ height: 'small', cells: [{}] }] })
      await bad('칸의 모르는 키', { rows: [{ height: 'small', cells: [{ view_id: U(1), w: 2 }] }] })
      await bad('줄의 모르는 키', { rows: [{ height: 'small', cells: [cell(1)], gap: 1 }] })
      await bad('최상위의 모르는 키', { rows: [], extra: 1 })
      await bad('배열 자체', [])

      // 위젯이 달린 대시보드는 타입 · 데이터베이스 · 종류를 못 바꾼다
      await rejectsBy('★ 위젯이 달린 대시보드의 타입 바꾸기', `UPDATE view SET type = 'table', dashboard_layout = NULL WHERE id = $1`, [dashboardId], 'trg_view_dashboard_parent')
      // 대시보드를 지우면 위젯도(0015 의 CASCADE)
      await client.query(`DELETE FROM view WHERE id = $1`, [dashboardId])
      const left = (await client.query(`SELECT 1 FROM view WHERE id = $1`, [widgetId])).rowCount
      if (left === 0) ok('★ 대시보드를 지우면 위젯 뷰도 지워진다 (CASCADE)')
      else fail('대시보드를 지웠는데 위젯 뷰가 남았다')
    }
  }

  {
    // 오프라인 자동 내려받기(0144 · OF-5 · §3.7 [보강 OF-1] ⑥) — 엔타이틀먼트 하나 · Free 만 false · 모든 요금제가 같은 종류로 갖는다
    const ent = (await client.query(
      `SELECT p.code, e.kind, e.value FROM plan_entitlement e JOIN plan p ON p.id = e.plan_id WHERE e.key = 'offline.auto_download' ORDER BY p.code`,
    )).rows
    const byPlan = Object.fromEntries(ent.map((r) => [r.code, r.value]))
    if (ent.length === 4 && ent.every((r) => r.kind === 'boolean') && byPlan.free === false && byPlan.plus === true && byPlan.business === true && byPlan.enterprise === true) {
      ok('★ 엔타이틀먼트 offline.auto_download — Plus · Business · Enterprise 만 true')
    } else fail(`엔타이틀먼트 offline.auto_download 가 요금제와 맞지 않는다 — ${JSON.stringify(ent)}`)
  }

  {
    // 공개 API 의 개인 토큰(0145 · API-1 · §3.1 [보강 API-1] ①) — 이름 1~100자 · 해시는 sha256 hex · 끝 4자 · 시각의 차례 · 해시 유일 ·
    // 멤버십 행을 가리킨다 · 살아 있는 토큰의 부분 인덱스
    for (const name of ['ck_api_token_name', 'ck_api_token_hash', 'ck_api_token_last4', 'ck_api_token_expires', 'ck_api_token_revoked', 'ck_api_token_last_used', 'uq_api_token_hash', 'fk_api_token_member']) {
      const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = 'api_token'::regclass`, [name])).rowCount
      if (has === 1) ok(`${name} 이 있다`)
      else fail(`${name} 이 없다`)
    }
    const live = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_api_token_live'`)).rows[0]
    if (live && /WHERE \(revoked_at IS NULL\)/.test(live.indexdef)) ok('ix_api_token_live — 살아 있는 토큰만의 부분 인덱스')
    else fail(`ix_api_token_live 가 부분 인덱스가 아니다 — ${live?.indexdef ?? '없다'}`)

    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1, $2, 'member', 'active') ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [wsId, userId],
    )
    const hex = (n) => n.toString(16).padStart(64, '0')
    const insertToken = `INSERT INTO api_token (id, user_id, workspace_id, name, token_hash, last4, created_at, last_used_at, expires_at, revoked_at)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`
    const tok = (over = {}) => {
      const t = { ws: wsId, user: userId, name: '배포 스크립트', hash: hex(Math.floor(Math.random() * 1e15)), last4: 'Ab9z', created: '2026-11-16T00:00:00Z', used: null, expires: null, revoked: null, ...over }
      return [randomUUID(), t.user, t.ws, t.name, t.hash, t.last4, t.created, t.used, t.expires, t.revoked]
    }
    const okHash = hex(0xa11)
    await client.query(insertToken, tok({ hash: okHash, used: '2026-11-16T00:01:00Z', expires: '2027-11-16T00:00:00Z' }))
    await client.query(insertToken, tok({ name: '가'.repeat(100), expires: null, revoked: '2026-11-16T00:00:00Z' }))
    ok('api_token 정상 삽입 (이름 100자 · 만료 없음 · 같은 순간의 폐기)')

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
    await rejectsBy('★ 토큰 이름이 비었다', insertToken, tok({ name: '' }), 'ck_api_token_name')
    await rejectsBy('★ 토큰 이름 101자', insertToken, tok({ name: '가'.repeat(101) }), 'ck_api_token_name')
    await rejectsBy('토큰 이름의 앞뒤 공백', insertToken, tok({ name: ' 스크립트 ' }), 'ck_api_token_name')
    await rejectsBy('★ 해시가 sha256 hex 가 아니다(평문을 넣는 실수)', insertToken, tok({ hash: `ntn_${'a'.repeat(46)}` }), 'ck_api_token_hash')
    await rejectsBy('해시가 대문자 hex', insertToken, tok({ hash: hex(7).toUpperCase().replace(/^0/, 'A') }), 'ck_api_token_hash')
    await rejectsBy('해시가 63자', insertToken, tok({ hash: hex(7).slice(1) }), 'ck_api_token_hash')
    await rejectsBy('★ 끝 4자가 넷이 아니다', insertToken, tok({ last4: 'ab9' }), 'ck_api_token_last4')
    await rejectsBy('끝 4자에 base62 밖의 글자', insertToken, tok({ last4: 'ab-9' }), 'ck_api_token_last4')
    await rejectsBy('★ 만든 시각보다 앞선 만료', insertToken, tok({ expires: '2026-11-15T00:00:00Z' }), 'ck_api_token_expires')
    await rejectsBy('만든 순간의 만료', insertToken, tok({ expires: '2026-11-16T00:00:00Z' }), 'ck_api_token_expires')
    await rejectsBy('★ 만든 시각보다 앞선 폐기', insertToken, tok({ revoked: '2026-11-15T23:59:59Z' }), 'ck_api_token_revoked')
    await rejectsBy('★ 만든 시각보다 앞선 마지막 사용', insertToken, tok({ used: '2026-11-15T23:59:59Z' }), 'ck_api_token_last_used')
    await rejectsBy('★ 같은 해시 두 번', insertToken, tok({ hash: okHash }), 'uq_api_token_hash')
    // 그 워크스페이스의 멤버십 행이 없는 사람 — 사람 · 워크스페이스는 있다(복합 FK 만이 막는다)
    const strangerWs = randomUUID()
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, '토큰의 남', 'local', now())`, [strangerWs])
    await rejectsBy('★ 멤버였던 적 없는 워크스페이스의 토큰', insertToken, tok({ ws: strangerWs }), 'fk_api_token_member')

    // 능력(0178 · MC-4 · §3.1 [보강 API-1] ⑮) — 기본은 전부 · 알려진 값만 · 비지 않음 · 이메일은 사용자 읽기를 전제 · 겹침 · NULL 원소
    const defaulted = (await client.query(`SELECT capabilities FROM api_token WHERE token_hash = $1`, [okHash])).rows[0]
    const ALL7 = ['read_content', 'update_content', 'insert_content', 'read_comments', 'insert_comments', 'read_users', 'read_user_emails']
    if (defaulted && JSON.stringify(defaulted.capabilities) === JSON.stringify(ALL7)) ok('★ 능력을 안 적은 토큰은 전부(기존 토큰의 동작 그대로)')
    else fail(`능력의 기본이 전부가 아니다 — ${JSON.stringify(defaulted)}`)
    const insertCaps = `INSERT INTO api_token (id, user_id, workspace_id, name, token_hash, last4, created_at, capabilities)
                        VALUES ($1, $2, $3, '능력 프로브', $4, 'Ab9z', '2026-11-16T00:00:00Z', $5::text[])`
    const caps = (list) => [randomUUID(), userId, wsId, hex(Math.floor(Math.random() * 1e15)), list]
    await client.query(insertCaps, caps(['read_content', 'read_comments', 'read_users']))
    await client.query(insertCaps, caps(['read_users', 'read_user_emails']))
    ok('능력 정상 삽입 (읽기 전용 · 사용자 + 이메일)')
    await rejectsBy('★ 모르는 능력', insertCaps, caps(['read_content', 'delete_everything']), 'ck_api_token_capabilities_known')
    await rejectsBy('★ 빈 능력(아무것도 못 하는 토큰)', insertCaps, caps([]), 'ck_api_token_capabilities_nonempty')
    await rejectsBy('★ 이메일만(사용자 읽기 없이)', insertCaps, caps(['read_content', 'read_user_emails']), 'ck_api_token_capabilities_emails')
    await rejectsBy('능력에 NULL 원소', insertCaps, caps(['read_content', null]), 'ck_api_token_capabilities_known')
  }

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

  {
    // AI 로 데이터베이스 만들기 — 제안 · 적용 기록(0185 · BA-1 · §3.10 [보강 BA-1]) — 상태 셋 · applied ⇔ applied_at · 데이터베이스는 적용한 기록만 · 프롬프트 1 ~ 2000자 ·
    // spec 은 객체 · dropped 는 배열 · 워크스페이스 · 사용자를 따라간다. ai_usage.feature 에 `build`(위 기능 여섯 + build)
    const BUILD_CONSTRAINTS = ['ck_ai_build_run_prompt', 'ck_ai_build_run_spec', 'ck_ai_build_run_dropped', 'ck_ai_build_run_status', 'ck_ai_build_run_applied', 'ck_ai_build_run_database', 'ck_ai_build_run_kind', 'ck_ai_build_run_target', 'ck_ai_build_run_extend_result']
    for (const name of BUILD_CONSTRAINTS) {
      const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = 'ai_build_run'::regclass`, [name])).rowCount
      if (has === 1) ok(`${name} 이 있다`)
      else fail(`${name} 이 ai_build_run 에 없다`)
    }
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
    const insertRun = `INSERT INTO ai_build_run (id, workspace_id, user_id, prompt, spec, dropped, status, database_id, applied_at)
                       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)`
    const runRow = (over = {}) => {
      const r = { prompt: '프로젝트 관리', spec: '{"name":"x"}', dropped: '[]', status: 'proposed', database: null, applied: null, ...over }
      return [randomUUID(), wsId, userId, r.prompt, r.spec, r.dropped, r.status, r.database, r.applied]
    }
    await client.query(insertRun, runRow())
    await client.query(insertRun, runRow({ status: 'applied', applied: '2031-01-01T00:00:00Z' }))
    await client.query(insertRun, runRow({ status: 'discarded' }))
    await client.query(insertRun, runRow({ prompt: '가'.repeat(2000) }))
    ok('ai_build_run 정상 삽입 (제안 · 적용(데이터베이스가 지워져 NULL) · 버림 · 프롬프트 2000자)')
    await rejectsBy('★ 모르는 상태', insertRun, runRow({ status: 'pending' }), 'ck_ai_build_run_status')
    await rejectsBy('★ 적용했는데 적용 시각이 없다', insertRun, runRow({ status: 'applied' }), 'ck_ai_build_run_applied')
    await rejectsBy('★ 제안인데 적용 시각이 있다', insertRun, runRow({ applied: '2031-01-01T00:00:00Z' }), 'ck_ai_build_run_applied')
    await rejectsBy('★ 버렸는데 적용 시각이 있다', insertRun, runRow({ status: 'discarded', applied: '2031-01-01T00:00:00Z' }), 'ck_ai_build_run_applied')
    await rejectsBy('★ 적용하지 않은 기록이 데이터베이스를 가리킨다', insertRun, runRow({ database: randomUUID() }), 'ck_ai_build_run_database')
    await rejectsBy('★ 프롬프트가 비었다', insertRun, runRow({ prompt: '' }), 'ck_ai_build_run_prompt')
    await rejectsBy('프롬프트 2001자', insertRun, runRow({ prompt: '가'.repeat(2001) }), 'ck_ai_build_run_prompt')
    await rejectsBy('★ 구조가 객체가 아니다', insertRun, runRow({ spec: '[]' }), 'ck_ai_build_run_spec')
    await rejectsBy('★ 뺀 것이 배열이 아니다', insertRun, runRow({ dropped: '{}' }), 'ck_ai_build_run_dropped')

    // 더하기(0186 · BA-3) — 종류 둘 · extend ⇔ 대상 · extend 를 적용하면 database_id = 대상 · 대상 블록이 지워지면 그 제안도
    const targetId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'zq1', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [targetId, wsId],
    )
    const insertExt = `INSERT INTO ai_build_run (id, workspace_id, user_id, prompt, spec, dropped, status, database_id, applied_at, kind, target_id)
                       VALUES ($1, $2, $3, '더하기', '{"properties":[],"views":[]}'::jsonb, '[]'::jsonb, $4, $5, $6, $7, $8)`
    const extRow = (over = {}) => {
      const r = { status: 'proposed', database: null, applied: null, kind: 'extend', target: targetId, ...over }
      return [randomUUID(), wsId, userId, r.status, r.database, r.applied, r.kind, r.target]
    }
    await client.query(insertExt, extRow())
    await client.query(insertExt, extRow({ status: 'applied', database: targetId, applied: '2031-01-01T00:00:00Z' }))
    await client.query(insertExt, extRow({ status: 'discarded' }))
    await client.query(insertExt, extRow({ kind: 'create', target: null }))
    ok('ai_build_run 더하기 정상 삽입 (제안 · 적용(database_id = 대상) · 버림 · 기존 종류 create)')
    await rejectsBy('★ 모르는 종류', insertExt, extRow({ kind: 'merge' }), 'ck_ai_build_run_kind')
    await rejectsBy('★ 더하기인데 대상이 없다', insertExt, extRow({ target: null }), 'ck_ai_build_run_target')
    await rejectsBy('★ 만들기인데 대상이 있다', insertExt, extRow({ kind: 'create' }), 'ck_ai_build_run_target')
    await rejectsBy('★ 더하기를 적용했는데 database_id 가 대상이 아니다', insertExt, extRow({ status: 'applied', database: randomUUID(), applied: '2031-01-01T00:00:00Z' }), 'ck_ai_build_run_extend_result')
    await rejectsBy('★ 없는 블록을 대상으로 한다', insertExt, extRow({ target: randomUUID() }), 'ai_build_run_target_id_fkey')
    await client.query('SAVEPOINT build_target_cascade')
    let extLeft = -1
    try {
      await client.query(`DELETE FROM block WHERE id = $1`, [targetId])
      extLeft = (await client.query(`SELECT count(*)::int AS n FROM ai_build_run WHERE target_id = $1`, [targetId])).rows[0].n
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT build_target_cascade')
    }
    if (extLeft === 0) ok('★ 대상 블록을 영구히 지우면 그 더하기 제안도 함께 없어진다(CASCADE · 0186)')
    else fail(`대상 블록을 지운 뒤 더하기 제안 ${extLeft}개가 남았다(0186)`)
  }

  {
    // 공개 API 의 파일 올리기 세션(0150 · API-7 · §3.1 [보강 API-1] ⑪ · §3.10) — 상태 둘 · 이름 900바이트 · MIME 의 모양 · 파일 행은 올린 뒤에만
    // 같은 id · 길이는 올린 뒤에만(> 0) · 붙는 것은 올린 것만 · (붙음) = (만료 없음) · 시각의 차례 · 멤버십 · 파일 FK · 목록의 인덱스
    const UPLOAD_CONSTRAINTS = [
      'ck_api_file_upload_status', 'ck_api_file_upload_filename', 'ck_api_file_upload_content_type', 'ck_api_file_upload_file',
      'ck_api_file_upload_length', 'ck_api_file_upload_attached', 'ck_api_file_upload_expiry', 'ck_api_file_upload_edited',
      'fk_api_file_upload_member',
    ]
    for (const name of UPLOAD_CONSTRAINTS) {
      const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = 'api_file_upload'::regclass`, [name])).rowCount
      if (has === 1) ok(`${name} 이 있다`)
      else fail(`${name} 이 없다`)
    }
    const owner = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_api_file_upload_owner'`)).rows[0]?.indexdef ?? ''
    if (owner.includes('(workspace_id, user_id, created_at DESC, id DESC)')) ok('ix_api_file_upload_owner — 내 업로드(최근 것부터)')
    else fail(`ix_api_file_upload_owner 가 틀렸다 — ${owner || '없다'}`)

    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1, $2, 'member', 'active') ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [wsId, userId],
    )
    const fileOf = async (id) => {
      await client.query(`INSERT INTO file (id, workspace_id, region_id, storage_key, created_at) VALUES ($1, $2, 'local', $3, now())`, [id, wsId, `${wsId}/${id}.png`])
      return id
    }
    const insertUpload = `INSERT INTO api_file_upload (id, workspace_id, user_id, status, filename, content_type, content_length, file_id,
                                                       created_at, last_edited_at, expires_at, attached_at)
                          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`
    const up = (over = {}) => {
      const u = {
        id: randomUUID(), ws: wsId, user: userId, status: 'pending', filename: '점.png', type: 'image/png', length: null, file: null,
        created: '2026-11-22T00:00:00Z', edited: '2026-11-22T00:00:00Z', expires: '2026-11-22T01:00:00Z', attached: null, ...over,
      }
      return [u.id, u.ws, u.user, u.status, u.filename, u.type, u.length, u.file, u.created, u.edited, u.expires, u.attached]
    }
    const sent = await fileOf(randomUUID())
    const attached = await fileOf(randomUUID())
    const other = await fileOf(randomUUID())
    await client.query(insertUpload, up())
    await client.query(insertUpload, up({ filename: null, type: null }))
    await client.query(insertUpload, up({ id: sent, status: 'uploaded', file: sent, length: 4096, edited: '2026-11-22T00:00:05Z' }))
    await client.query(insertUpload, up({ id: attached, status: 'uploaded', file: attached, length: 1, expires: null, attached: '2026-11-22T00:00:09Z', filename: '가'.repeat(300), type: 'application/vnd.ms-excel' }))
    ok('api_file_upload 정상 삽입 (보내기 전 · 이름 · 형식 없음 · 올림 · 붙음(900바이트 이름 · 만료 없음))')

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
    await rejectsBy('★ 저장하지 않는 상태(expired — 읽을 때 판정)', insertUpload, up({ status: 'expired' }), 'ck_api_file_upload_status')
    await rejectsBy('빈 파일 이름', insertUpload, up({ filename: '' }), 'ck_api_file_upload_filename')
    await rejectsBy('★ 파일 이름 901바이트 이상(한글 301자)', insertUpload, up({ filename: '가'.repeat(301) }), 'ck_api_file_upload_filename')
    await rejectsBy('★ 대문자 MIME', insertUpload, up({ type: 'Image/PNG' }), 'ck_api_file_upload_content_type')
    await rejectsBy('MIME 의 매개변수', insertUpload, up({ type: 'text/plain; charset=utf-8' }), 'ck_api_file_upload_content_type')
    await rejectsBy('MIME 이 아니다', insertUpload, up({ type: 'png' }), 'ck_api_file_upload_content_type')
    await rejectsBy('★ 올렸는데 파일 행이 없다', insertUpload, up({ status: 'uploaded', length: 5 }), 'ck_api_file_upload_file')
    await rejectsBy('★ 보내기 전인데 파일 행을 가리킨다', insertUpload, up({ id: other, file: other }), 'ck_api_file_upload_file')
    await rejectsBy('★ 다른 id 의 파일 행(세션 id = 파일 id)', insertUpload, up({ status: 'uploaded', file: other, length: 5 }), 'ck_api_file_upload_file')
    await rejectsBy('★ 올렸는데 길이가 없다', insertUpload, up({ id: other, status: 'uploaded', file: other }), 'ck_api_file_upload_length')
    await rejectsBy('0 바이트', insertUpload, up({ id: other, status: 'uploaded', file: other, length: 0 }), 'ck_api_file_upload_length')
    await rejectsBy('보내기 전인데 길이가 있다', insertUpload, up({ length: 5 }), 'ck_api_file_upload_length')
    await rejectsBy('★ 보내기 전인데 붙었다', insertUpload, up({ expires: null, attached: '2026-11-22T00:10:00Z' }), 'ck_api_file_upload_attached')
    await rejectsBy('만든 시각보다 앞서 붙었다', insertUpload, up({ id: other, status: 'uploaded', file: other, length: 5, expires: null, attached: '2026-11-21T00:00:00Z' }), 'ck_api_file_upload_attached')
    await rejectsBy('★ 붙었는데 만료가 있다', insertUpload, up({ id: other, status: 'uploaded', file: other, length: 5, attached: '2026-11-22T00:10:00Z' }), 'ck_api_file_upload_expiry')
    await rejectsBy('★ 붙지 않았는데 만료가 없다', insertUpload, up({ expires: null }), 'ck_api_file_upload_expiry')
    await rejectsBy('만든 순간의 만료', insertUpload, up({ expires: '2026-11-22T00:00:00Z' }), 'ck_api_file_upload_expiry')
    await rejectsBy('만든 시각보다 앞선 고친 시각', insertUpload, up({ edited: '2026-11-21T23:59:59Z' }), 'ck_api_file_upload_edited')
    await rejectsBy('★ 없는 파일 행을 가리킨다', insertUpload, (() => { const id = randomUUID(); return up({ id, status: 'uploaded', file: id, length: 5 }) })(), 'api_file_upload_file_id_fkey')
    const strangerWs = randomUUID()
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, '업로드의 남', 'local', now())`, [strangerWs])
    await rejectsBy('★ 멤버였던 적 없는 워크스페이스의 업로드', insertUpload, up({ ws: strangerWs }), 'fk_api_file_upload_member')
  }

  {
    // 공개 API 의 웹훅(0151 · API-8 · §3.1 [보강 API-1] ⑫ · §3.10) — 구독: 토큰의 워크스페이스 · 사람 · 봉인한 주소 · 확인 토큰 · 카탈로그의
    // 이벤트 · 상태 넷 · 꺼짐의 까닭 · 확인 시각의 짝. 아웃박스: 종류 · 대상 · 상태 넷 · 시도 0~8 · 다음 시각 · 끝난 시각 · 보냄은 2xx ·
    // 실패는 여덟 번 · 건너뜀의 까닭 · test 의 대상 · 한 구독에 한 이벤트 한 번 · 일의 종류 api_webhook_deliver
    const HOOK_CONSTRAINTS = {
      api_webhook_subscription: [
        'ck_api_webhook_url_sealed', 'ck_api_webhook_url_hint', 'ck_api_webhook_secret_sealed', 'ck_api_webhook_event_types', 'ck_api_webhook_status',
        'ck_api_webhook_disabled_reason', 'ck_api_webhook_verification_status', 'ck_api_webhook_verification_error', 'ck_api_webhook_failures',
        'fk_api_webhook_token', 'ck_api_webhook_disabled_pair', 'ck_api_webhook_verified', 'ck_api_webhook_verified_order',
        'ck_api_webhook_verification_sent', 'ck_api_webhook_updated',
      ],
      api_webhook_event: [
        'ck_api_webhook_event_type', 'ck_api_webhook_event_entity', 'ck_api_webhook_event_authors', 'ck_api_webhook_event_data',
        'ck_api_webhook_event_status', 'ck_api_webhook_event_attempts', 'ck_api_webhook_event_http', 'ck_api_webhook_event_error',
        'ck_api_webhook_event_skip_reason', 'uq_api_webhook_event_once', 'ck_api_webhook_event_pending', 'ck_api_webhook_event_finished',
        'ck_api_webhook_event_delivered', 'ck_api_webhook_event_failed', 'ck_api_webhook_event_skipped', 'ck_api_webhook_event_attempted',
        'ck_api_webhook_event_test',
      ],
      api_token: ['uq_api_token_owner', 'ck_api_token_capabilities_known', 'ck_api_token_capabilities_nonempty', 'ck_api_token_capabilities_emails'],
    }
    for (const [table, names] of Object.entries(HOOK_CONSTRAINTS)) {
      for (const name of names) {
        const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = $2::regclass`, [name, table])).rowCount
        if (has === 1) ok(`${name} 이 있다`)
        else fail(`${name} 이 없다`)
      }
    }
    for (const [index, pattern, label] of [
      ['ix_api_webhook_event_due', /\(next_attempt_at\) WHERE \(status = 'pending'::text\)/, '워커 — 때가 된 것(기다리는 줄만)'],
      ['ix_api_webhook_event_entity', /\(subscription_id, entity_id, seq\) WHERE \(status = 'pending'::text\)/, '워커 — 같은 대상의 앞선 줄'],
      ['ix_api_webhook_event_log', /\(subscription_id, seq DESC\)/, '화면의 배달 기록'],
      ['ix_api_webhook_event_finished', /\(finished_at\) WHERE \(finished_at IS NOT NULL\)/, '끝난 줄 지우기'],
      ['ix_api_webhook_token', /\(api_token_id, created_at, id\)/, '토큰의 구독'],
    ]) {
      const def = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [index])).rows[0]?.indexdef ?? ''
      if (pattern.test(def)) ok(`${index} — ${label}`)
      else fail(`${index} 가 틀렸다 — ${def || '없다'}`)
    }

    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1, $2, 'member', 'active') ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [wsId, userId],
    )
    const hex64 = () => randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '')
    const tokenId = randomUUID()
    await client.query(
      `INSERT INTO api_token (id, user_id, workspace_id, name, token_hash, last4, created_at) VALUES ($1, $2, $3, '웹훅 프로브', $4, 'ab12', '2026-11-23T00:00:00Z')`,
      [tokenId, userId, wsId, hex64()],
    )
    // 봉인의 모양 — 판 1바이트(1) ‖ IV 12 ‖ 태그 16 ‖ 암호문(앱의 봉인 함수가 만드는 모양 · 내용은 프로브의 것)
    const sealed = Buffer.concat([Buffer.from([1]), Buffer.alloc(28, 7), Buffer.from('cipher')])
    const insertHook = `INSERT INTO api_webhook_subscription (id, workspace_id, api_token_id, user_id, url_sealed, url_hint, secret_sealed, event_types,
                                                              status, disabled_reason, verified_at, verification_sent_at, verification_status,
                                                              verification_error, consecutive_failures, created_at, updated_at)
                        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10, $11, $12, $13, $14, $15, $16, $17)`
    const hook = (over = {}) => {
      const h = {
        id: randomUUID(), ws: wsId, token: tokenId, user: userId, url: sealed, hint: 'hooks.example.com/…abcd', secret: sealed, events: ['page.created'],
        status: 'pending_verification', reason: null, verified: null, sent: null, http: null, error: null, failures: 0,
        created: '2026-11-23T00:00:00Z', updated: '2026-11-23T00:00:00Z', ...over,
      }
      return [h.id, h.ws, h.token, h.user, h.url, h.hint, h.secret, h.events, h.status, h.reason, h.verified, h.sent, h.http, h.error, h.failures, h.created, h.updated]
    }
    const activeId = randomUUID()
    await client.query(insertHook, hook())
    await client.query(insertHook, hook({ id: activeId, status: 'active', verified: '2026-11-23T00:01:00Z', sent: '2026-11-23T00:00:01Z', http: 200, events: ['comment.deleted', 'data_source.schema_updated'] }))
    await client.query(insertHook, hook({ status: 'disabled', reason: 'token_revoked' }))
    await client.query(insertHook, hook({ status: 'disabled', reason: 'failures', verified: '2026-11-23T00:01:00Z', failures: 3, sent: '2026-11-23T00:00:01Z', error: 'network: refused' }))
    await client.query(insertHook, hook({ status: 'paused', verified: '2026-11-23T00:00:00Z' }))
    ok('api_webhook_subscription 정상 삽입 (확인 전 · 켜짐 · 토큰 폐기로 꺼짐(확인 전) · 실패로 꺼짐 · 멈춤)')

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
    const verifiedAt = '2026-11-23T00:01:00Z'
    await rejectsBy('★ 평문 주소(봉인하지 않았다)', insertHook, hook({ url: Buffer.from('https://hooks.example.com/notion/secret-path') }), 'ck_api_webhook_url_sealed')
    await rejectsBy('★ 평문 확인 토큰(서명의 비밀)', insertHook, hook({ secret: Buffer.from(`secret_${'a'.repeat(43)}`) }), 'ck_api_webhook_secret_sealed')
    await rejectsBy('봉인이 너무 짧다(판 바이트만)', insertHook, hook({ url: Buffer.from([1, 2, 3]) }), 'ck_api_webhook_url_sealed')
    await rejectsBy('빈 힌트', insertHook, hook({ hint: '' }), 'ck_api_webhook_url_hint')
    await rejectsBy('★ 고른 이벤트가 없다', insertHook, hook({ events: [] }), 'ck_api_webhook_event_types')
    await rejectsBy('★ 카탈로그 밖의 이벤트', insertHook, hook({ events: ['page.created', 'page.exploded'] }), 'ck_api_webhook_event_types')
    await rejectsBy('★ test 는 고를 수 없다', insertHook, hook({ events: ['test'] }), 'ck_api_webhook_event_types')
    await rejectsBy('deprecated 이벤트(database.schema_updated)', insertHook, hook({ events: ['database.schema_updated'] }), 'ck_api_webhook_event_types')
    await rejectsBy('NULL 이 든 이벤트 목록', insertHook, hook({ events: ['page.created', null] }), 'ck_api_webhook_event_types')
    await rejectsBy('★ 모르는 상태', insertHook, hook({ status: 'deleted' }), 'ck_api_webhook_status')
    await rejectsBy('★ 까닭 없는 꺼짐', insertHook, hook({ status: 'disabled' }), 'ck_api_webhook_disabled_pair')
    await rejectsBy('켜졌는데 꺼짐의 까닭', insertHook, hook({ status: 'active', verified: verifiedAt, reason: 'failures' }), 'ck_api_webhook_disabled_pair')
    await rejectsBy('모르는 꺼짐의 까닭', insertHook, hook({ status: 'disabled', reason: 'boredom' }), 'ck_api_webhook_disabled_reason')
    await rejectsBy('★ 확인하지 않았는데 켜짐', insertHook, hook({ status: 'active' }), 'ck_api_webhook_verified')
    await rejectsBy('확인하지 않았는데 멈춤', insertHook, hook({ status: 'paused' }), 'ck_api_webhook_verified')
    await rejectsBy('★ 확인을 기다리는데 확인 시각', insertHook, hook({ verified: verifiedAt }), 'ck_api_webhook_verified')
    await rejectsBy('만든 시각보다 앞선 확인', insertHook, hook({ status: 'active', verified: '2026-11-22T00:00:00Z' }), 'ck_api_webhook_verified_order')
    await rejectsBy('보낸 적 없는데 확인 요청의 결과', insertHook, hook({ http: 200 }), 'ck_api_webhook_verification_sent')
    await rejectsBy('HTTP 상태가 아니다', insertHook, hook({ sent: verifiedAt, http: 42 }), 'ck_api_webhook_verification_status')
    await rejectsBy('★ 확인 요청의 까닭 201자(응답 본문을 담지 않는다)', insertHook, hook({ sent: verifiedAt, error: 'x'.repeat(201) }), 'ck_api_webhook_verification_error')
    await rejectsBy('음수 잇단 실패', insertHook, hook({ failures: -1 }), 'ck_api_webhook_failures')
    await rejectsBy('만든 시각보다 앞선 고친 시각', insertHook, hook({ updated: '2026-11-22T00:00:00Z' }), 'ck_api_webhook_updated')
    const strangerUser = randomUUID()
    await client.query(`INSERT INTO "user" (id, name, created_at) VALUES ($1, '웹훅의 남', now())`, [strangerUser])
    await rejectsBy('★ 토큰의 사람이 아닌 사람의 구독', insertHook, hook({ user: strangerUser }), 'fk_api_webhook_token')
    await rejectsBy('★ 없는 토큰의 구독', insertHook, hook({ token: randomUUID() }), 'fk_api_webhook_token')

    const insertEvent = `INSERT INTO api_webhook_event (id, subscription_id, workspace_id, event_id, type, entity_id, entity_type, authors, data, occurred_at,
                                                        status, attempts, next_attempt_at, last_attempt_at, last_http_status, last_error, skip_reason, finished_at)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18)`
    const at = '2026-11-23T01:00:00Z'
    const ev = (over = {}) => {
      const e = {
        id: randomUUID(), sub: activeId, ws: wsId, event: randomUUID(), type: 'test', entity: activeId, entityType: 'webhook_subscription',
        authors: JSON.stringify([{ id: userId, type: 'person' }]), data: '{}', occurred: at,
        status: 'pending', attempts: 0, next: at, last: null, http: null, error: null, skip: null, finished: null, ...over,
      }
      return [e.id, e.sub, e.ws, e.event, e.type, e.entity, e.entityType, e.authors, e.data, e.occurred, e.status, e.attempts, e.next, e.last, e.http, e.error, e.skip, e.finished]
    }
    const pageEntity = randomUUID()
    const sharedEvent = randomUUID()
    await client.query(insertEvent, ev({ event: sharedEvent }))
    await client.query(insertEvent, ev({ type: 'page.created', entity: pageEntity, entityType: 'page', status: 'pending', attempts: 3, last: at, http: 500, error: 'http_error: HTTP 500' }))
    await client.query(insertEvent, ev({ status: 'delivered', attempts: 1, next: null, last: at, http: 204, finished: at }))
    await client.query(insertEvent, ev({ status: 'failed', attempts: 8, next: null, last: at, http: 503, error: 'http_error: HTTP 503', finished: at }))
    await client.query(insertEvent, ev({ type: 'comment.created', entity: pageEntity, entityType: 'comment', status: 'skipped', next: null, skip: 'access_lost', finished: at }))
    ok('api_webhook_event 정상 삽입 (기다림 · 다시 기다림 · 보냄(204) · 실패(8번) · 건너뜀)')

    await rejectsBy('★ 모르는 이벤트 종류', insertEvent, ev({ type: 'page.exploded', entityType: 'page' }), 'ck_api_webhook_event_type')
    await rejectsBy('모르는 대상의 종류', insertEvent, ev({ type: 'page.created', entityType: 'user' }), 'ck_api_webhook_event_entity')
    await rejectsBy('저자가 배열이 아니다', insertEvent, ev({ authors: '{}' }), 'ck_api_webhook_event_authors')
    await rejectsBy('data 가 객체가 아니다', insertEvent, ev({ data: '[]' }), 'ck_api_webhook_event_data')
    await rejectsBy('★ 모르는 상태', insertEvent, ev({ status: 'sent', next: null, finished: at }), 'ck_api_webhook_event_status')
    await rejectsBy('★ 아홉 번째 시도', insertEvent, ev({ attempts: 9, last: at }), 'ck_api_webhook_event_attempts')
    await rejectsBy('★ 기다리는데 다음 시각이 없다', insertEvent, ev({ next: null }), 'ck_api_webhook_event_pending')
    await rejectsBy('끝났는데 다음 시각이 있다', insertEvent, ev({ status: 'delivered', attempts: 1, last: at, http: 200, finished: at }), 'ck_api_webhook_event_pending')
    await rejectsBy('★ 끝났는데 끝난 시각이 없다', insertEvent, ev({ status: 'skipped', skip: 'paused', next: null }), 'ck_api_webhook_event_finished')
    await rejectsBy('기다리는데 끝난 시각', insertEvent, ev({ finished: at }), 'ck_api_webhook_event_finished')
    await rejectsBy('★ 보냈는데 2xx 가 아니다', insertEvent, ev({ status: 'delivered', attempts: 1, next: null, last: at, http: 500, finished: at }), 'ck_api_webhook_event_delivered')
    await rejectsBy('보냈는데 시도한 적이 없다', insertEvent, ev({ status: 'delivered', next: null, finished: at }), 'ck_api_webhook_event_delivered')
    await rejectsBy('★ 여덟 번 전에 실패로 끝났다', insertEvent, ev({ status: 'failed', attempts: 7, next: null, last: at, finished: at }), 'ck_api_webhook_event_failed')
    await rejectsBy('★ 까닭 없는 건너뜀', insertEvent, ev({ status: 'skipped', next: null, finished: at }), 'ck_api_webhook_event_skipped')
    await rejectsBy('보냈는데 건너뜀의 까닭', insertEvent, ev({ status: 'delivered', attempts: 1, next: null, last: at, http: 200, finished: at, skip: 'paused' }), 'ck_api_webhook_event_skipped')
    await rejectsBy('모르는 건너뜀의 까닭', insertEvent, ev({ status: 'skipped', next: null, finished: at, skip: 'bored' }), 'ck_api_webhook_event_skip_reason')
    // 0178 — 능력이 모자라 건너뛴 이벤트(MC-4)는 받는다
    await client.query(insertEvent, ev({ status: 'skipped', next: null, finished: at, skip: 'capability_missing' }))
    ok('건너뜀의 까닭 capability_missing(0178)을 받는다')
    await rejectsBy('시도했는데 시도 시각이 없다', insertEvent, ev({ attempts: 1 }), 'ck_api_webhook_event_attempted')
    await rejectsBy('시도한 적 없는데 시도 시각', insertEvent, ev({ last: at }), 'ck_api_webhook_event_attempted')
    await rejectsBy('HTTP 상태가 아니다', insertEvent, ev({ attempts: 1, last: at, http: 42 }), 'ck_api_webhook_event_http')
    await rejectsBy('★ 까닭 201자(응답 본문을 담지 않는다)', insertEvent, ev({ attempts: 1, last: at, error: 'x'.repeat(201) }), 'ck_api_webhook_event_error')
    await rejectsBy('★ test 의 대상이 페이지', insertEvent, ev({ entity: pageEntity, entityType: 'page' }), 'ck_api_webhook_event_test')
    await rejectsBy('page.created 의 대상이 구독', insertEvent, ev({ type: 'page.created' }), 'ck_api_webhook_event_test')
    await rejectsBy('★ 한 구독에 같은 이벤트 두 번', insertEvent, ev({ event: sharedEvent }), 'uq_api_webhook_event_once')
    await rejectsBy('없는 구독의 줄', insertEvent, ev({ sub: randomUUID() }), 'api_webhook_event_subscription_id_fkey')

    // 묶기의 창(0152 · API-9 · §3.1 [보강 API-1] ⑬) — 묶는 종류 넷 · 기다림 · 시도 전에만 · 창 ≤ 일어난 시각 · 다음 시도 ≤ 창 + 2분 ·
    // 한 구독 · 대상 · 종류에 묶는 줄은 하나
    {
      const ixDef = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ux_api_webhook_event_collecting'`)).rows[0]?.indexdef ?? ''
      if (/UNIQUE INDEX .*\(subscription_id, entity_id, type\) WHERE \(window_started_at IS NOT NULL\)/.test(ixDef)) ok('ux_api_webhook_event_collecting — 묶는 줄은 (구독, 대상, 종류)마다 하나')
      else fail(`ux_api_webhook_event_collecting 가 틀렸다 — ${ixDef || '없다'}`)
      const insertWindow = `INSERT INTO api_webhook_event (id, subscription_id, workspace_id, event_id, type, entity_id, entity_type, data, occurred_at,
                                                           status, attempts, next_attempt_at, last_attempt_at, last_http_status, finished_at, window_started_at)
                            VALUES ($1, $2, $3, $4, $5, $6, $7, '{}'::jsonb, $8, $9, $10, $11, $12, $13, $14, $15)`
      const opened = '2026-11-24T01:00:00Z'
      const win = (over = {}) => {
        const e = {
          type: 'page.content_updated', entity: pageEntity, entityType: 'page', occurred: '2026-11-24T01:00:10Z', status: 'pending', attempts: 0,
          next: '2026-11-24T01:00:25Z', last: null, http: null, finished: null, window: opened, ...over,
        }
        return [randomUUID(), activeId, wsId, randomUUID(), e.type, e.entity, e.entityType, e.occurred, e.status, e.attempts, e.next, e.last, e.http, e.finished, e.window]
      }
      await client.query(insertWindow, win())
      await client.query(insertWindow, win({ window: null }))
      await client.query(insertWindow, win({ type: 'data_source.schema_updated', entityType: 'data_source' }))
      await client.query(insertWindow, win({ type: 'page.properties_updated', next: '2026-11-24T01:02:00Z' }))
      ok('api_webhook_event 묶는 줄 정상 삽입 (본문 · 같은 열쇠의 묶지 않는 줄 · 구조 · 상한 끝 2분)')
      await rejectsBy('★ 묶지 않는 종류(page.created)의 창', insertWindow, win({ type: 'page.created', entity: randomUUID() }), 'ck_api_webhook_event_window')
      await rejectsBy('★ 댓글의 창(댓글은 묶지 않는다)', insertWindow, win({ type: 'comment.created', entity: randomUUID(), entityType: 'comment' }), 'ck_api_webhook_event_window')
      await rejectsBy('★ 보낸 줄의 창', insertWindow, win({ entity: randomUUID(), status: 'delivered', attempts: 1, next: null, last: opened, http: 200, finished: opened }), 'ck_api_webhook_event_window')
      await rejectsBy('★ 시도한 줄의 창(봉인 뒤에만 시도한다)', insertWindow, win({ entity: randomUUID(), attempts: 1, last: opened }), 'ck_api_webhook_event_window')
      await rejectsBy('일어난 시각보다 늦은 창', insertWindow, win({ entity: randomUUID(), occurred: '2026-11-24T00:59:59Z' }), 'ck_api_webhook_event_window_order')
      await rejectsBy('★ 창 + 2분을 넘는 다음 시도(잇달아 고쳐도 2분이면 나간다)', insertWindow, win({ entity: randomUUID(), next: '2026-11-24T01:02:01Z' }), 'ck_api_webhook_event_window_cap')
      await rejectsBy('★ 같은 구독 · 대상 · 종류에 묶는 줄 둘', insertWindow, win(), 'ux_api_webhook_event_collecting')
    }

    // 구독을 지우면 그 줄들도(FK CASCADE)
    await client.query(`DELETE FROM api_webhook_subscription WHERE id = $1`, [activeId])
    const left = (await client.query(`SELECT count(*)::int AS n FROM api_webhook_event WHERE subscription_id = $1`, [activeId])).rows[0].n
    if (left === 0) ok('★ 구독을 지우면 기다리던 줄 · 기록도 사라진다(CASCADE)')
    else fail(`구독을 지웠는데 줄이 ${left}개 남았다`)

    const putJob = `INSERT INTO scheduled_job (id, kind, run_at, payload, dedupe_key) VALUES ($1, $2, now(), '{}'::jsonb, $3)`
    await client.query(putJob, [randomUUID(), 'api_webhook_deliver', `probe-${randomUUID()}`])
    ok('★ 일의 종류 api_webhook_deliver — 통과한다')
    const kindDef = (await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_scheduled_job_kind'`)).rows[0]?.def ?? ''
    if (['version_gc', 'automation_webhook', 'verification_expire', 'api_webhook_deliver'].every((k) => kindDef.includes(`'${k}'`))) ok('앞의 일의 종류도 그대로 있다')
    else fail(`일의 종류가 어긋났다: ${kindDef}`)
    await rejectsBy('★ 모르는 일의 종류(0151 뒤에도)', putJob, [randomUUID(), 'api_webhook_explode', null], 'ck_scheduled_job_kind')
  }

  console.log('\n[101] 표의 변경 기록 — 종류 · 행 · 뷰의 짝 · 한 트랜잭션에 한 줄 · 쌓기만 · 트리거 (0153 / §3.7 [보강] X-5 의 단계 — 1단계 · RT-1조각)')
  {
    const probe = async (label, sql, params, expect) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        const got = e.constraint ?? e.code
        if (got === expect) ok(`${label} — ${expect} 가 거부함 (${e.code})`)
        else fail(`${label} — ${expect} 가 아니라 ${got} 에 걸렸다 (${e.message})`)
      }
    }
    const put = `INSERT INTO data_source_change (data_source_id, kind, row_id, view_id) VALUES ($1, $2, $3, $4)`
    const ds = randomUUID()
    const row = randomUUID()
    const view = randomUUID()
    for (const [kind, r, v] of [
      ['row_upsert', row, null], ['row_delete', row, null], ['position', row, view], ['reminder', row, null],
      ['schema', null, null], ['view', null, view], ['layout', null, null],
    ]) {
      await client.query(put, [ds, kind, r, v])
    }
    ok('data_source_change 정상 삽입 — 일곱 종류(행 넷 · 구조 · 뷰 · 레이아웃) · 표 · 행 · 뷰에 FK 가 없다(지운 것도 알린다)')
    await probe('★ 모르는 종류', put, [ds, 'row_exploded', row, null], 'ck_data_source_change_kind')
    await probe('★ 행의 종류인데 행이 없다', put, [ds, 'row_upsert', null, null], 'ck_data_source_change_row')
    await probe('구조의 종류인데 행이 있다', put, [ds, 'schema', randomUUID(), null], 'ck_data_source_change_row')
    await probe('★ 보드 순서인데 뷰가 없다', put, [ds, 'position', randomUUID(), null], 'ck_data_source_change_view')
    await probe('뷰의 종류인데 뷰가 없다', put, [ds, 'view', null, null], 'ck_data_source_change_view')
    await probe('행의 종류인데 뷰가 있다', put, [ds, 'row_upsert', randomUUID(), view], 'ck_data_source_change_view')
    await probe('★ 한 트랜잭션 · 같은 표 · 같은 종류 · 같은 행은 한 줄(겹침을 버리지 않고 넣으면)', put, [ds, 'row_upsert', row, null], 'ux_data_source_change_once')
    await probe('★ 행이 없는 종류도 한 줄(NULLS NOT DISTINCT)', put, [ds, 'schema', null, null], 'ux_data_source_change_once')
    await probe('★ 기록을 고친다(쌓기만)', `UPDATE data_source_change SET view_id = view_id WHERE data_source_id = $1`, [ds], '23001')
    await probe('seq 를 손으로 준다(GENERATED ALWAYS)', `INSERT INTO data_source_change (seq, data_source_id, kind) VALUES (1, $1, 'schema')`, [randomUUID()], '428C9')
    const def = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ux_data_source_change_once'`)).rows[0]?.indexdef ?? ''
    if (/UNIQUE INDEX .*\(data_source_id, xid, kind, row_id, view_id\) NULLS NOT DISTINCT/.test(def)) ok('ux_data_source_change_once — 읽기(표 · xid 범위)와 한 트랜잭션의 겹침 버리기')
    else fail(`ux_data_source_change_once 가 틀렸다 — ${def || '없다'}`)
    const xid = (await client.query(`SELECT DISTINCT xid = pg_current_xact_id() AS mine FROM data_source_change WHERE data_source_id = $1`, [ds])).rows
    if (xid.length === 1 && xid[0].mine === true) ok('★ xid 는 쓴 트랜잭션(최상위)의 것 — 커서의 축')
    else fail(`xid 가 쓴 트랜잭션의 것이 아니다: ${JSON.stringify(xid)}`)

    // 트리거가 실제로 쌓는다 — 3계층 + 행 + 속성 + 뷰(0063 · 0067 · 0109 의 트리거 · 0153 의 함수)
    const root = randomUUID()
    const dbBlock = randomUUID()
    const source = randomUUID()
    const rowId = randomUUID()
    const blockSql = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, 'zrt1', $6, $7, '{}'::jsonb, '{}'::jsonb, now(), now())` // 앞 절의 형제와 겹치지 않는 자리
    await client.query(blockSql, [root, wsId, 'page', 'workspace', wsId, [], root])
    await client.query(blockSql, [dbBlock, wsId, 'database', 'block', root, [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '기록 프로브', now(), now())`, [source, dbBlock])
    await client.query(blockSql, [rowId, wsId, 'page', 'data_source', source, [root, dbBlock], dbBlock])
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowId, source])
    await client.query(`UPDATE page SET properties_cache = '{}'::jsonb WHERE id = $1`, [rowId]) // 같은 트랜잭션의 같은 행 — 한 줄
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at) VALUES ($1, $2, '수량', 'number', 'b0', now(), now())`,
      ['r'.padEnd(21, '1'), source], // nanoid(21) 자리 흉내
    )
    await client.query(`UPDATE block SET lifecycle = 'trashed', trashed_at = now(), trash_root_id = id WHERE id = $1`, [rowId])
    const kinds = (await client.query(`SELECT kind, row_id FROM data_source_change WHERE data_source_id = $1 ORDER BY seq`, [source])).rows
    const want = [['row_upsert', rowId], ['schema', null], ['row_delete', rowId]]
    if (JSON.stringify(kinds.map((k) => [k.kind, k.row_id])) === JSON.stringify(want)) ok('★ 트리거 — 행 넣기 · 고치기(한 줄) · 속성 · 휴지통이 맞는 종류로 쌓인다')
    else fail(`트리거가 쌓은 것이 틀렸다: ${JSON.stringify(kinds)}`)

    // 지운 자리 — 표마다 하나
    await client.query(`INSERT INTO data_source_change_floor (data_source_id, purged_through) VALUES ($1, '100')`, [source])
    ok('data_source_change_floor 정상 삽입')
    await probe('★ 표마다 지운 자리는 하나', `INSERT INTO data_source_change_floor (data_source_id, purged_through) VALUES ($1, '200')`, [source], 'pk_data_source_change_floor')
  }

  console.log('\n[102] 개인 뷰 상태 · 지운 속성의 조건을 뺀 알림 — 신호의 표시 · 알림의 CHECK · cascade (0154 / §3.6 view_user_override [보강 RT-3] · RT-3조각)')
  {
    const probe = async (label, sql, params, expect) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        const got = e.constraint ?? e.code
        if (got === expect) ok(`${label} — ${expect} 가 거부함 (${e.code})`)
        else fail(`${label} — ${expect} 가 아니라 ${got} 에 걸렸다 (${e.message})`)
      }
    }
    const root = randomUUID()
    const dbBlock = randomUUID()
    const source = randomUUID()
    const view = randomUUID()
    const prop = 'r'.padEnd(21, '3') // nanoid(21) 자리 흉내
    const blockSql = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                      VALUES ($1, $2, $3, $4, $5, 'zrt3', $6, $7, '{}'::jsonb, '{}'::jsonb, now(), now())` // 앞 절의 형제와 겹치지 않는 자리
    await client.query(blockSql, [root, wsId, 'page', 'workspace', wsId, [], root])
    await client.query(blockSql, [dbBlock, wsId, 'database', 'block', root, [root], root])
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, created_at, updated_at) VALUES ($1, $2, '개인 신호 프로브', now(), now())`, [source, dbBlock])
    await client.query(`INSERT INTO database_data_source (database_id, data_source_id, order_idx) VALUES ($1, $2, 'a0')`, [dbBlock, source])
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, order_idx, created_at, updated_at) VALUES ($1, $2, '단계', 'select', 'b0', now(), now())`,
      [prop, source],
    )
    await client.query(
      `INSERT INTO view (id, database_id, data_source_id, type, order_idx, configuration, created_at, updated_at) VALUES ($1, $2, $3, 'table', 'a0', '{}'::jsonb, now(), now())`,
      [view, dbBlock, source],
    )

    // ① 개인 설정의 넣기 · 고치기 · 지우기 → (뷰, 사람) 한 행에 그 트랜잭션의 xid · 변경 기록(모두의 델타)에는 쓰지 않는다
    const logged = async () => (await client.query(`SELECT count(*)::int AS n FROM data_source_change WHERE data_source_id = $1`, [source])).rows[0].n
    const logBefore = await logged()
    await client.query(`INSERT INTO view_user_override (view_id, user_id, filter) VALUES ($1, $2, '{"op":"and","children":[]}'::jsonb)`, [view, userId])
    await client.query(`UPDATE view_user_override SET sorts = '[]'::jsonb WHERE view_id = $1`, [view])
    await client.query(`DELETE FROM view_user_override WHERE view_id = $1`, [view])
    const marks = (await client.query(`SELECT xid = pg_current_xact_id() AS mine FROM view_personal_change WHERE view_id = $1 AND user_id = $2`, [view, userId])).rows
    if (marks.length === 1 && marks[0].mine === true) ok('★ 트리거 — 개인 설정의 넣기 · 고치기 · 지우기가 (뷰, 사람) 한 행에 그 트랜잭션의 xid 를 남긴다(지워도 남는다)')
    else fail(`개인 설정의 표시가 틀렸다: ${JSON.stringify(marks)}`)
    if ((await logged()) === logBefore) ok('★ 개인 설정은 표의 변경 기록에 쓰지 않는다(쓰면 그 표를 보는 모두의 델타가 된다)')
    else fail('개인 설정이 표의 변경 기록에 쓰였다')
    await probe('(뷰, 사람)마다 표시는 하나', `INSERT INTO view_personal_change (view_id, user_id) VALUES ($1, $2)`, [view, userId], 'pk_view_personal_change')

    // ② 알림의 CHECK
    const putNotice = `INSERT INTO view_filter_notice (view_id, user_id, property_id, property_name, reason, filters, sorts) VALUES ($1, $2, $3, $4, $5, $6, $7)`
    const shared = (await client.query(`${putNotice} RETURNING id`, [view, null, prop, '단계', 'property_deleted', 1, 1])).rows[0].id
    await client.query(putNotice, [view, userId, prop, '단계', 'type_changed', 2, 0])
    ok('view_filter_notice 정상 삽입 — 공유 층(사람 없음) · 개인 층 · 지운 속성 · 타입 바꾸기')
    await probe('★ 모르는 이유', putNotice, [view, null, prop, '단계', 'property_exploded', 1, 0], 'ck_view_filter_notice_reason')
    await probe('★ 뺀 것이 없는 알림', putNotice, [view, null, prop, '단계', 'property_deleted', 0, 0], 'ck_view_filter_notice_counts')
    await probe('뺀 수가 음수', putNotice, [view, null, prop, '단계', 'property_deleted', 2, -1], 'ck_view_filter_notice_counts')
    await probe('★ 타입 바꾸기가 정렬을 뺐다(정렬은 남는다 — ⑤)', putNotice, [view, null, prop, '단계', 'type_changed', 0, 1], 'ck_view_filter_notice_type_sorts')
    await probe('이름이 비었다', putNotice, [view, null, prop, '', 'property_deleted', 1, 0], 'ck_view_filter_notice_name')
    await probe('이름이 속성 이름의 상한(200)을 넘는다', putNotice, [view, null, prop, '가'.repeat(201), 'property_deleted', 1, 0], 'ck_view_filter_notice_name')
    await client.query(`INSERT INTO view_filter_notice_seen (notice_id, user_id) VALUES ($1, $2)`, [shared, userId])
    await probe('★ 한 사람이 한 알림을 두 번 보지 않는다', `INSERT INTO view_filter_notice_seen (notice_id, user_id) VALUES ($1, $2)`, [shared, userId], 'pk_view_filter_notice_seen')

    // ③ 뷰를 지우면 — 개인 설정의 cascade 가 트리거를 지나도 깨지지 않고(알릴 화면이 없다) 표시 · 알림 · 본 것이 함께 사라진다
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`INSERT INTO view_user_override (view_id, user_id, sorts) VALUES ($1, $2, '[]'::jsonb)`, [view, userId])
      await client.query(`DELETE FROM view WHERE id = $1`, [view])
      const left = (await client.query(
        `SELECT (SELECT count(*) FROM view_personal_change WHERE view_id = $1)::int + (SELECT count(*) FROM view_filter_notice WHERE view_id = $1)::int
              + (SELECT count(*) FROM view_filter_notice_seen WHERE notice_id = $2)::int AS n`,
        [view, shared],
      )).rows[0].n
      if (left === 0) ok('★ 뷰를 지우면 개인 설정 · 표시 · 알림 · 본 것이 함께 사라진다(트리거는 지워지는 뷰에 쓰지 않는다)')
      else fail(`뷰를 지웠는데 ${left}개가 남았다`)
    } catch (e) {
      fail(`뷰 지우기의 cascade 가 깨졌다 (${e.constraint ?? e.code} — ${e.message})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')

    // ④ 나만 보는 뷰(0208 / §3.6 [보강 OV-1]) — 모양의 CHECK · 개인 뷰의 변경은 주인에게만 · 사람을 지우면 함께
    const ownerOfView = randomUUID()
    await client.query(`INSERT INTO "user" (id, name, status, created_at) VALUES ($1, '개인 뷰 주인', 'active', now())`, [ownerOfView])
    const personalView = randomUUID()
    const putPersonal = `INSERT INTO view (id, database_id, data_source_id, owner_user_id, owner_kind, type, order_idx, configuration, default_template_page_id, created_at, updated_at)
                         VALUES ($1, $2, $3, $4, $5, $6, 'a1', '{}'::jsonb, $7, now(), now())`
    // 자리를 놓을 행이자 기본 템플릿으로 걸어 볼 행
    const templateRow = randomUUID()
    await client.query(blockSql, [templateRow, wsId, 'page', 'data_source', source, [dbBlock], dbBlock])
    await client.query(`INSERT INTO page (id, data_source_id, is_template) VALUES ($1, $2, true)`, [templateRow, source])
    const beforePersonal = await logged()
    await client.query(putPersonal, [personalView, dbBlock, source, ownerOfView, 'database_view', 'board', null])
    ok('나만 보는 뷰 정상 삽입(데이터베이스의 탭 · 보드)')
    await probe('★ 나만 보는 폼', putPersonal, [randomUUID(), dbBlock, source, ownerOfView, 'database_view', 'form', null], 'ck_view_personal_kind')
    await probe('★ 나만 보는 대시보드', putPersonal, [randomUUID(), dbBlock, source, ownerOfView, 'database_view', 'dashboard', null], 'ck_view_personal_kind')
    await probe('★ 나만 보는 레이아웃 탭', putPersonal, [randomUUID(), null, source, ownerOfView, 'layout_tab', 'table', null], 'ck_view_personal_kind')
    await probe('공유 뷰를 폼으로 두고 주인을 적기', `UPDATE view SET type = 'form', owner_user_id = $2 WHERE id = $1`, [view, ownerOfView], 'ck_view_personal_kind')
    await probe('★ 나만 보는 뷰의 기본 템플릿', `UPDATE view SET default_template_page_id = $2 WHERE id = $1`, [personalView, templateRow], 'ck_view_personal_no_template')
    await client.query(`UPDATE view SET name = '내 보드' WHERE id = $1`, [personalView])
    const position = `INSERT INTO row_position (view_id, group_key, row_id, order_idx) VALUES ($1, '', $2, 'a0')`
    await client.query(position, [personalView, templateRow])
    const mine = (await client.query(`SELECT xid = pg_current_xact_id() AS mine FROM view_personal_change WHERE view_id = $1 AND user_id = $2`, [personalView, ownerOfView])).rows
    if (mine.length === 1 && mine[0].mine === true && (await logged()) === beforePersonal) {
      ok('★ 개인 뷰의 만들기 · 고치기 · 손 순서는 변경 기록에 쓰지 않고 주인의 표시만 남긴다')
    } else fail(`개인 뷰의 신호가 틀렸다: 표시 ${JSON.stringify(mine)} · 기록 ${beforePersonal} → ${await logged()}`)
    await client.query(position, [view, templateRow])
    if ((await logged()) === beforePersonal + 1) ok('공유 뷰의 손 순서는 그대로 변경 기록에 쓴다')
    else fail('공유 뷰의 손 순서가 변경 기록에 없다')
    await client.query('SAVEPOINT probe')
    await client.query(`UPDATE view SET owner_user_id = NULL WHERE id = $1`, [personalView])
    const opened = (await client.query(`SELECT count(*)::int AS n FROM data_source_change WHERE view_id = $1 AND kind = 'view'`, [personalView])).rows[0].n
    if (opened === 1) ok('★ 개인 뷰를 모두에게 내놓으면 그때 변경 기록에 쓴다')
    else fail(`내놓은 뷰의 변경 기록이 ${opened}줄이다`)
    await client.query('ROLLBACK TO SAVEPOINT probe')
    try {
      await client.query(`DELETE FROM "user" WHERE id = $1`, [ownerOfView])
      const gone = (await client.query(`SELECT count(*)::int AS n FROM view WHERE id = $1`, [personalView])).rows[0].n
      const kept = (await client.query(`SELECT count(*)::int AS n FROM view WHERE id = $1`, [view])).rows[0].n
      if (gone === 0 && kept === 1) ok('★ 사람을 지우면 그 사람의 개인 뷰만 함께 사라진다(FK 로 막히지 않는다)')
      else fail(`사람을 지운 뒤 개인 뷰 ${gone}개 · 공유 뷰 ${kept}개`)
    } catch (e) {
      fail(`개인 뷰가 있는 사람을 지울 수 없다 (${e.constraint ?? e.code} — ${e.message})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
  }

  console.log('\n[103] 동기화 블록 — 본문 안에만 · synced_from 의 모양 · 역인덱스 (0155 · 0156 / §3.4 [보강 SB-0] SY2 · SY3 · SB-1)')
  {
    // 제약 이름으로 떨어져야 거부다 — 다른 까닭(NOT NULL · FK)으로 떨어지면 CHECK 이 없어도 통과하는 검사가 된다(10n-25)
    const probe = async (label, sql, params, expect) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        const got = e.constraint ?? e.code
        if (got === expect) ok(`${label} — ${expect} 가 거부함 (${e.code})`)
        else fail(`${label} — ${expect} 가 아니라 ${got} 에 걸렸다 (${e.message})`)
      }
    }
    const root = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'zs103', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [root, wsId],
    )
    const put = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
                 VALUES ($1, $2, $3, $4::block_parent_type, $5, $6, $7, $8, $9::jsonb, '{}'::jsonb, now(), now())`
    const inBody = (id, type, key, properties) => [id, wsId, type, 'block', root, key, [root], root, JSON.stringify(properties)]

    // 정상 — 원본(빈 속성) · 그 자식 · 원본을 가리키는 사본
    const original = randomUUID()
    await client.query(put, inBody(original, 'synced_block', 'a0', {}))
    await client.query(put, [randomUUID(), wsId, 'paragraph', 'block', original, 'a0', [root, original], root, JSON.stringify({ title: [] })])
    const copy = randomUUID()
    await client.query(put, inBody(copy, 'synced_block', 'a1', { synced_from: original }))
    ok('원본(빈 속성) · 원본의 자식 · 원본을 가리키는 사본 정상 삽입')
    // 원본에 FK 가 없다 — 원본이 없는 사본도 남는다(01 "참조는 살아있고 placeholder")
    await client.query(put, inBody(randomUUID(), 'synced_block', 'a2', { synced_from: randomUUID() }))
    ok('없는 원본을 가리키는 사본도 선다(FK 없음 — "원본이 삭제되었다" 자리)')

    await probe('★ SY3: 본문 밖(사이드바 최상위)의 동기화 블록', put,
      [randomUUID(), wsId, 'synced_block', 'workspace', wsId, 'zs104', [], randomUUID(), '{}'], 'ck_synced_block_in_body')
    await probe('★ SY2: 다른 타입의 synced_from', put, inBody(randomUUID(), 'paragraph', 'b0', { synced_from: original, title: [] }), 'ck_synced_from_shape')
    const self = randomUUID()
    await probe('★ SY2: 자기 id 를 가리키는 사본', put, inBody(self, 'synced_block', 'b1', { synced_from: self }), 'ck_synced_from_shape')
    await probe('★ SY2: uuid 가 아닌 synced_from', put, inBody(randomUUID(), 'synced_block', 'b2', { synced_from: 'not-a-uuid' }), 'ck_synced_from_shape')
    await probe('SY2: 대문자 uuid(정화가 소문자로 고친다 — 행은 소문자만)', put, inBody(randomUUID(), 'synced_block', 'b3', { synced_from: original.toUpperCase() }), 'ck_synced_from_shape')
    await probe('SY2: 문자열이 아닌 synced_from(null 은 키가 없는 것으로 쓴다)', put, inBody(randomUUID(), 'synced_block', 'b4', { synced_from: null }), 'ck_synced_from_shape')

    // 0156 이 검증했다 — NOT VALID 로 남아 있으면 기존 행을 본 적이 없다
    const { rows: validated } = await client.query(
      `SELECT conname, convalidated FROM pg_constraint WHERE conrelid = 'block'::regclass AND conname IN ('ck_synced_block_in_body', 'ck_synced_from_shape') ORDER BY conname`,
    )
    if (validated.length === 2 && validated.every((r) => r.convalidated)) ok('두 CHECK 이 검증되었다(0156 — 기존 행도 맞다)')
    else fail(`CHECK 이 없거나 검증되지 않았다: ${JSON.stringify(validated)}`)

    // 역인덱스 — 원본을 가리키는 사본을 찾는 질의의 모양(SB-2 의 해석 · SB-4 의 모두 해제)
    const { rows: copies } = await client.query(
      `SELECT id FROM block WHERE workspace_id = $1 AND type = 'synced_block' AND properties ? 'synced_from' AND properties ->> 'synced_from' = $2`,
      [wsId, original],
    )
    const { rows: index } = await client.query(`SELECT indexdef FROM pg_indexes WHERE tablename = 'block' AND indexname = 'ix_block_synced_copies'`)
    if (copies.length === 1 && copies[0].id === copy && index.length === 1 && /WHERE/.test(index[0].indexdef)) ok('역인덱스(부분 식 인덱스) — 원본 → 사본을 찾는다')
    else fail(`역인덱스가 틀렸다: ${JSON.stringify({ copies, index })}`)
  }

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

  console.log('\n[105] 프로필 사진의 경로 · 프라이버시 칸 (0160 / §3.2 [보강 AC-0] ⑬ [AC-5] · AC-5조각)')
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
    const other = randomUUID()
    for (const id of [me, other]) await client.query(`INSERT INTO "user" (id, name, created_at) VALUES ($1, 'AC-5 프로브', now())`, [id])
    const token = 'A'.repeat(11) + '_-' + 'b'.repeat(9)
    const setPhoto = `UPDATE "user" SET avatar_url = $2 WHERE id = $1`
    await rejectsBy('AC-5 ③ 바깥 주소의 사진', 'ck_user_avatar_url', setPhoto, [me, 'https://tracker.example.com/pixel.png'])
    await rejectsBy('AC-5 ③ 남의 경로의 사진', 'ck_user_avatar_url', setPhoto, [me, `/api/avatars/${other}/${token}.png`])
    await rejectsBy('AC-5 ③ 받지 않는 확장자(svg)', 'ck_user_avatar_url', setPhoto, [me, `/api/avatars/${me}/${token}.svg`])
    await rejectsBy('AC-5 ③ 토큰 길이가 틀린 경로', 'ck_user_avatar_url', setPhoto, [me, `/api/avatars/${me}/${token}x.png`])
    await rejectsBy('AC-5 ③ 경로 뒤에 붙은 것', 'ck_user_avatar_url', setPhoto, [me, `/api/avatars/${me}/${token}.png?x=1`])
    await client.query(setPhoto, [me, `/api/avatars/${me}/${token}.webp`])
    await client.query(setPhoto, [me, null])
    ok('AC-5 ③ 자기 경로의 사진 · 사진 없음은 들어간다')

    {
      const { rows } = await client.query(
        `SELECT column_default, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user' AND column_name = 'discoverable_by_email'`,
      )
      if (rows.length === 1 && rows[0].column_default === 'true' && rows[0].is_nullable === 'NO') ok('AC-5 ① discoverable_by_email — NOT NULL 기본 켬')
      else fail(`AC-5 ① discoverable_by_email 칸이 틀렸다: ${JSON.stringify(rows)}`)
    }

    // ④ 프라이버시 둘 · 사진은 사람 전용 칸 — 토큰 행위자는 트리거가 거부한다(트리거를 다시 만들며 새 칸을 넣었다)
    await asToken()
    await rejectsBy('AC-5 ④ 토큰이 발견 가능성을 끈다', 'tg_human_only_actor', `UPDATE "user" SET discoverable_by_email = false WHERE id = $1`, [me])
    await rejectsBy('AC-5 ④ 토큰이 조회 기록을 끈다', 'tg_human_only_actor', `UPDATE "user" SET analytics_opt_out = true WHERE id = $1`, [me])
    await rejectsBy('AC-5 ④ 토큰이 사진을 바꾼다', 'tg_human_only_actor', setPhoto, [me, `/api/avatars/${me}/${token}.png`])
    await asHuman()
    await client.query(`UPDATE "user" SET discoverable_by_email = false, analytics_opt_out = true WHERE id = $1`, [me])
    ok('AC-5 ④ 사람(빈 설정)은 같은 쓰기를 한다')
  }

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

  console.log('\n[108] 검색 기록 — 찾은 사람은 해시만 · 말은 정규화한 것만 · 열기는 검색 뒤 · 사람 전용 (0163 / §3.8 [보강 VA-0] [VA-5] ① ② · VA-5조각)')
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
    const ws = randomUUID()
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1, 'VA-5 프로브', 'local', now())`, [ws])
    const hash = 'c'.repeat(64)
    const add = `INSERT INTO search_query (id, workspace_id, searcher_hash, query, searched_at, opened_at) VALUES ($1, $2, $3, $4, now(), $5)`
    const row = (query, searcher = hash, opened = null) => [randomUUID(), ws, searcher, query, opened]

    // ① 찾은 사람은 64자 소문자 hex 의 해시만 — 사람 id 그대로 · 대문자 · 짧은 것은 거부(이름을 저장하지 않는다)
    await rejectsBy('VA-5 ① 사람 id 그대로의 찾은 사람', 'ck_search_query_searcher_hash', add, row('회의록', randomUUID()))
    await rejectsBy('VA-5 ① 대문자 hex 의 찾은 사람', 'ck_search_query_searcher_hash', add, row('회의록', 'C'.repeat(64)))
    await rejectsBy('VA-5 ① 63자 hex 의 찾은 사람', 'ck_search_query_searcher_hash', add, row('회의록', 'c'.repeat(63)))
    // ① 말은 정규화한 것만 — 한 글자 · 양끝 공백 · 겹친 공백 · 탭 · 줄바꿈 · 대문자 · 201자는 거부
    await rejectsBy('VA-5 ① 한 글자의 검색', 'ck_search_query_text', add, row('회'))
    await rejectsBy('VA-5 ① 양끝 공백의 검색', 'ck_search_query_text', add, row(' 회의록'))
    await rejectsBy('VA-5 ① 겹친 공백의 검색', 'ck_search_query_text', add, row('분기  보고서'))
    await rejectsBy('VA-5 ① 탭이 든 검색', 'ck_search_query_text', add, row('분기\t보고서'))
    await rejectsBy('VA-5 ① 줄바꿈이 든 검색', 'ck_search_query_text', add, row('분기\n보고서'))
    await rejectsBy('VA-5 ① 대문자의 검색', 'ck_search_query_text', add, row('Q3 Plan'))
    await rejectsBy('VA-5 ① 201자의 검색', 'ck_search_query_text', add, row('가'.repeat(201)))
    // ① 열기는 검색 뒤 — 검색보다 앞선 열기는 거부
    await rejectsBy('VA-5 ① 검색보다 앞선 열기', 'ck_search_query_opened', add, row('회의록', hash, new Date(Date.now() - 86_400_000)))
    const kept = row('q3 회의록 plan')
    await client.query(add, kept)
    await client.query(add, row('가'.repeat(200)))
    ok('VA-5 ① 정규화한 말(한글 · 소문자 · 홑공백) · 200자의 검색은 들어간다')

    // ② 사람 전용 — 토큰 행위자는 검색을 남기거나 열기를 적지 못한다 · 사람(빈 설정)은 열기를 적는다
    await asToken()
    await rejectsBy('VA-5 ② 토큰이 검색을 남긴다', 'tg_human_only_actor', add, row('분기 보고서'))
    await rejectsBy('VA-5 ② 토큰이 열기를 적는다', 'tg_human_only_actor', `UPDATE search_query SET opened_at = now() WHERE id = $1`, [kept[0]])
    await asHuman()
    await client.query(`UPDATE search_query SET opened_at = now() WHERE id = $1`, [kept[0]])
    const { rows: gone } = await client.query(`DELETE FROM search_query WHERE workspace_id = $1 RETURNING id`, [ws])
    if (gone.length === 2) ok('VA-5 ② 사람(빈 설정)은 열기를 적고 · 지우기(보존 잡)는 막지 않는다')
    else fail(`VA-5 ② 지우기가 ${gone.length}행 — 2행이어야 한다`)
  }

  console.log('\n[109] 반복 템플릿 — 닻 · 규칙 · 회차 · 멈춤 (0175 / §3.5 [보강 RP-0] ① ② ⑦ · RP-1조각)')
  {
    const rejectBy = async (label, constraint, sql, params = []) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${String(e.message).split('\n')[0]})`)
      }
    }
    // 표 · 템플릿 행 둘(하나는 반복을 둔다 · 하나는 닻의 유일성을 본다) · 보통 행 하나
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbBlock, wsId, randomUUID()],
    )
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '반복', 1)`, [dsId, dbBlock])
    const putRow = async (key, isTemplate) => {
      const id = randomUUID()
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                            created_at, last_edited_at)
         VALUES ($1, $2, 'page', 'data_source', $3, $4, ARRAY[$5::uuid], $5, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, dsId, key, dbBlock],
      )
      await client.query(`INSERT INTO page (id, data_source_id, is_template) VALUES ($1, $2, $3)`, [id, dsId, isTemplate])
      return id
    }
    const template = await putRow('a0', true)
    const plainRow = await putRow('a1', false)

    const putAnchor = `INSERT INTO automation (id, workspace_id, kind, host_property_id, host_data_source_id, host_page_id, created_by, name)
                       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`
    const anchor = randomUUID()
    await client.query(putAnchor, [anchor, wsId, 'template_repeat', null, null, template, userId, null])
    const putRepeat = `INSERT INTO template_repeat (id, anchor_kind, frequency, every_n, start_date, time_of_day, time_zone, next_run_at, last_run_at,
                                                    paused_reason, paused_at)
                       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10, $11)`
    const next = new Date('2027-01-04T00:00:00Z')
    const repeat = (over = {}) => {
      const r = { id: anchor, kind: 'template_repeat', frequency: 'weekly', every: 2, start: '2027-01-04', time: 540, tz: 'Asia/Seoul', next, last: null, reason: null, pausedAt: null, ...over }
      return [r.id, r.kind, r.frequency, r.every, r.start, r.time, r.tz, r.next, r.last, r.reason, r.pausedAt]
    }
    await client.query('SAVEPOINT probe')
    try {
      for (const [frequency, every] of [['daily', 365], ['weekly', 52], ['monthly', 12], ['yearly', 10]]) {
        await client.query(putRepeat, repeat({ frequency, every }))
        await client.query(`DELETE FROM template_repeat WHERE id = $1`, [anchor])
      }
      await client.query(putRepeat, repeat({ last: new Date('2027-01-03T00:00:00Z'), reason: 'no_permission', pausedAt: new Date(), tz: 'Etc/GMT+9', time: 0, start: '2000-01-01' }))
      await client.query(`DELETE FROM template_repeat WHERE id = $1`, [anchor])
      // 0176 — 잇단 실패로 멈춘 줄(failing) · 실패 수의 기본값 0
      await client.query(putRepeat, repeat({ reason: 'failing', pausedAt: new Date() }))
      const failing = (await client.query(`SELECT failure_count FROM template_repeat WHERE id = $1`, [anchor])).rows[0]
      if (failing?.failure_count !== 0) throw new Error(`failure_count 의 기본값이 0 이 아니다: ${failing?.failure_count}`)
      await client.query(`UPDATE template_repeat SET failure_count = 5 WHERE id = $1`, [anchor])
      await client.query(`DELETE FROM template_repeat WHERE id = $1`, [anchor])
      await client.query(`INSERT INTO scheduled_job (id, kind, run_at, dedupe_key) VALUES ($1, 'template_repeat_dispatch', now(), $2)`, [randomUUID(), `probe-${randomUUID()}`])
      ok('★ 반복의 정상 경로 — 네 빈도의 상한 · 멈춤 · 마지막 회차 · 일의 종류 template_repeat_dispatch 가 통과한다(0175)')
    } catch (e) {
      fail(`반복의 정상 경로가 거부됐다 (${e.constraint ?? e.code} — ${String(e.message).split('\n')[0]})`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    await client.query(putRepeat, repeat())

    // ① 닻 — 템플릿마다 하나 · 주인은 페이지 칸 하나 · 늘 켜져 있다
    await rejectBy('★ 템플릿마다 반복의 닻 하나', 'ux_automation_template_repeat', putAnchor, [randomUUID(), wsId, 'template_repeat', null, null, template, userId, null])
    await rejectBy('★ 반복의 닻이 데이터 소스에 붙었다', 'ck_automation_host', putAnchor, [randomUUID(), wsId, 'template_repeat', null, dsId, null, userId, null])
    await rejectBy('반복의 닻에 주인이 없다', 'ck_automation_host', putAnchor, [randomUUID(), wsId, 'template_repeat', null, null, null, userId, null])
    await rejectBy('★ 반복의 닻을 껐다 — 멈춤은 template_repeat.paused_reason 한 곳', 'ck_automation_template_repeat_anchor',
      `UPDATE automation SET enabled = false WHERE id = $1`, [anchor])
    // ② 반복의 줄은 반복의 닻만 — 다른 automation 의 만든 사람으로 돌 수 없다
    const dbAutomation = randomUUID()
    await client.query(putAnchor, [dbAutomation, wsId, 'db_automation', null, dsId, null, userId, '프로브'])
    await rejectBy('★ 반복이 DB automation 을 닻으로 가리킨다', 'fk_template_repeat_anchor', putRepeat, repeat({ id: dbAutomation }))
    await rejectBy('반복이 없는 닻을 가리킨다', 'fk_template_repeat_anchor', putRepeat, repeat({ id: randomUUID() }))
    await rejectBy('반복의 닻 종류 칸을 바꿨다', 'ck_template_repeat_anchor_kind', putRepeat, repeat({ id: dbAutomation, kind: 'db_automation' }))
    await rejectBy('같은 닻에 반복 둘', 'template_repeat_pkey', putRepeat, repeat())
    // ③ 규칙 · 회차 · 멈춤의 불변식
    const update = (set, params) => [`UPDATE template_repeat SET ${set} WHERE id = $1`, [anchor, ...params]]
    // 모르는 빈도는 간격 CHECK 에도 걸린다(빈도마다의 갈래가 없다) — PostgreSQL 은 이름순으로 먼저 본 것을 답하므로 둘 중 하나면 된다. 빈도 CHECK 은 정의로 본다
    await client.query('SAVEPOINT probe')
    try {
      await client.query(`UPDATE template_repeat SET frequency = 'hourly' WHERE id = $1`, [anchor])
      fail('모르는 빈도(hourly) — 거부되어야 하는데 통과했다')
    } catch (e) {
      if (['ck_template_repeat_frequency', 'ck_template_repeat_every'].includes(e.constraint)) ok(`모르는 빈도(hourly) — ${e.constraint} 가 거부함 (${e.code})`)
      else fail(`모르는 빈도(hourly) — ${e.constraint ?? e.code} 에 걸렸다`)
    }
    await client.query('ROLLBACK TO SAVEPOINT probe')
    const freqDef = (await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_template_repeat_frequency'`)).rows[0]?.def ?? ''
    if (['daily', 'weekly', 'monthly', 'yearly'].every((f) => freqDef.includes(`'${f}'`)) && !freqDef.includes('hourly')) ok('ck_template_repeat_frequency — 네 빈도만(0175)')
    else fail(`ck_template_repeat_frequency 가 다르다: ${freqDef}`)
    const cases = [
      ['★ 매일인데 366일마다', 'ck_template_repeat_every', `frequency = 'daily', every_n = $2`, [366]],
      ['★ 매주인데 53주마다', 'ck_template_repeat_every', 'every_n = $2', [53]],
      ['매월인데 13달마다', 'ck_template_repeat_every', `frequency = 'monthly', every_n = $2`, [13]],
      ['매년인데 11년마다', 'ck_template_repeat_every', `frequency = 'yearly', every_n = $2`, [11]],
      ['★ 간격 0', 'ck_template_repeat_every', 'every_n = $2', [0]],
      ['시작일이 2000년 전', 'ck_template_repeat_start', 'start_date = $2::date', ['1999-12-31']],
      ['시작일이 2999년 뒤', 'ck_template_repeat_start', 'start_date = $2::date', ['3000-01-01']],
      ['★ 시각이 하루를 넘는다(1440분)', 'ck_template_repeat_time', 'time_of_day = $2', [1440]],
      ['시각이 음수', 'ck_template_repeat_time', 'time_of_day = $2', [-1]],
      ['★ 시간대에 따옴표 · 공백', 'ck_template_repeat_time_zone', 'time_zone = $2', ["Asia/Seoul'; --"]],
      ['시간대가 빈 글', 'ck_template_repeat_time_zone', 'time_zone = $2', ['']],
      ['★ 마지막 회차가 다음 회차와 같다 — 같은 회차를 두 번 만든다', 'ck_template_repeat_last', 'last_run_at = next_run_at', []],
      ['마지막 회차가 다음 회차보다 뒤', 'ck_template_repeat_last', 'last_run_at = next_run_at + interval \'1 day\'', []],
      ['모르는 멈춘 까닭', 'ck_template_repeat_paused_reason', `paused_reason = $2, paused_at = now()`, ['gone']],
      ['★ 멈춘 까닭만 있고 시각이 없다', 'ck_template_repeat_paused', 'paused_reason = $2', ['creator_left']],
      ['★ 잇단 실패 수가 음수(0176)', 'ck_template_repeat_failure_count', 'failure_count = $2', [-1]],
      ['모르는 멈춘 까닭 failed(0176 뒤에도 — failing 만)', 'ck_template_repeat_paused_reason', `paused_reason = $2, paused_at = now()`, ['failed']],
      ['멈춘 시각만 있고 까닭이 없다', 'ck_template_repeat_paused', 'paused_at = now()', []],
    ]
    for (const [label, constraint, set, params] of cases) {
      const [sql, args] = update(set, params)
      await rejectBy(label, constraint, sql, args)
    }

    // ④ 고르는 인덱스는 멈추지 않은 것만
    const idx = await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_template_repeat_due'`)
    const idxDef = idx.rows[0]?.indexdef ?? ''
    if (idxDef.includes('(next_run_at)') && idxDef.includes('paused_reason IS NULL')) ok('ix_template_repeat_due — 멈추지 않은 반복의 다음 회차(0175)')
    else fail(`ix_template_repeat_due 가 다르다: ${idxDef}`)

    // ② 지우기 — 만든 페이지가 지워지면 가리킴만 비고 · 닻을 지우면 반복이 · 템플릿 행이 영구히 지워지면 닻과 반복이 함께
    await client.query('SAVEPOINT cascade')
    await client.query(`UPDATE template_repeat SET last_page_id = $2, last_run_at = '2027-01-03T00:00:00Z' WHERE id = $1`, [anchor, plainRow])
    await client.query(`DELETE FROM block WHERE id = $1`, [plainRow])
    const pointed = (await client.query(`SELECT last_page_id FROM template_repeat WHERE id = $1`, [anchor])).rows[0]
    if (pointed !== undefined && pointed.last_page_id === null) ok('만든 페이지가 영구히 지워지면 last_page_id 만 빈다(SET NULL · 반복은 남는다)')
    else fail(`만든 페이지를 지웠는데 반복이 ${pointed === undefined ? '사라졌다' : '그 페이지를 가리킨다'}`)
    await client.query(`DELETE FROM block WHERE id = $1`, [template])
    const left = (await client.query(
      `SELECT (SELECT count(*)::int FROM automation WHERE id = $1) AS anchors, (SELECT count(*)::int FROM template_repeat WHERE id = $1) AS repeats`,
      [anchor],
    )).rows[0]
    if (left.anchors === 0 && left.repeats === 0) ok('★ 템플릿 행이 영구히 지워지면 닻 · 반복이 함께 지워진다(CASCADE)')
    else fail(`템플릿을 지웠는데 닻 ${left.anchors} · 반복 ${left.repeats} 이 남았다`)
    await client.query('ROLLBACK TO SAVEPOINT cascade')
    await client.query('SAVEPOINT cascade')
    await client.query(`DELETE FROM automation WHERE id = $1`, [anchor])
    const orphan = (await client.query(`SELECT count(*)::int AS n FROM template_repeat WHERE id = $1`, [anchor])).rows[0].n
    if (orphan === 0) ok('반복을 끄면(닻을 지우면) 규칙 · 회차가 함께 지워진다(CASCADE)')
    else fail('닻을 지웠는데 반복이 남았다')
    await client.query('ROLLBACK TO SAVEPOINT cascade')
  }

  console.log('\n[MC-1] MCP 도구 호출 기록 (0177 / §3.1 [보강 MCP-1] ⑥ · MC-1조각)')
  {
    // 호출 기록의 CHECK — 상태 넷 · 인자는 sha256 hex 뿐(원문이 들어가는 실수를 막는다) · 걸린 시간은 음수가 아니다 · 토큰의 주인과 맞아야 한다
    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1, $2, 'member', 'active') ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [wsId, userId],
    )
    const tokenId = randomUUID()
    const hex = (n) => n.toString(16).padStart(64, '0')
    await client.query(
      `INSERT INTO api_token (id, user_id, workspace_id, name, token_hash, last4) VALUES ($1, $2, $3, 'MCP 프로브', $4, 'Mc1x')`,
      [tokenId, userId, wsId, hex(0xc0ffee)],
    )
    const put = `INSERT INTO mcp_tool_call (workspace_id, user_id, api_token_id, tool, target_id, status, args_digest, duration_ms)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`
    const row = (over = {}) => {
      const r = { ws: wsId, user: userId, token: tokenId, tool: 'search', target: null, status: 'ok', digest: hex(0xabc), ms: 12, ...over }
      return [r.ws, r.user, r.token, r.tool, r.target, r.status, r.digest, r.ms]
    }
    for (const status of ['ok', 'error', 'denied', 'rate_limited']) await client.query(put, row({ status, target: status === 'ok' ? randomUUID() : null }))
    ok('mcp_tool_call 정상 삽입 (상태 넷 · 대상 있음/없음)')
    const rejectsBy = async (label, params, ...names) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        if (names.includes(e.constraint)) ok(`${label} — ${e.constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${names.join(' | ')} 가 아니라 ${e.constraint ?? e.code} (${String(e.message).split('\n')[0]})`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
    await rejectsBy('★ 모르는 상태', row({ status: 'allowed' }), 'ck_mcp_tool_call_status')
    await rejectsBy('★ 인자 원문(검색어)이 digest 자리에 들어간다', row({ digest: '비밀 검색어' }), 'ck_mcp_tool_call_digest')
    await rejectsBy('digest 가 63자', row({ digest: hex(1).slice(1) }), 'ck_mcp_tool_call_digest')
    await rejectsBy('digest 가 대문자 hex', row({ digest: 'A'.repeat(64) }), 'ck_mcp_tool_call_digest')
    await rejectsBy('★ 걸린 시간이 음수', row({ ms: -1 }), 'ck_mcp_tool_call_duration')
    await rejectsBy('도구 이름이 비었다', row({ tool: '' }), 'ck_mcp_tool_call_tool')
    await rejectsBy('도구 이름에 공백', row({ tool: 'a b' }), 'ck_mcp_tool_call_tool')
    await rejectsBy('★ 다른 사람의 토큰으로 남긴 기록(주인이 다르다)', row({ user: randomUUID() }), 'fk_mcp_tool_call_token', 'mcp_tool_call_user_id_fkey')
    await rejectsBy('없는 토큰', row({ token: randomUUID() }), 'fk_mcp_tool_call_token')
    const idx = (await client.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'mcp_tool_call' ORDER BY indexname`)).rows.map((r) => r.indexname)
    if (idx.includes('ix_mcp_tool_call_workspace') && idx.includes('ix_mcp_tool_call_token')) ok('인덱스 둘 — (워크스페이스 · 시각 DESC) · (토큰 · 시각 DESC)')
    else fail(`인덱스가 다르다: ${idx.join(', ')}`)
  }

  console.log('\n[SK-1] 스킬 — 페이지의 표시 (0179 / §3.10 [보강 SK-1] · SK-1조각)')
  {
    // block.is_skill · skill_description — type='page' 만(lifecycle 과 같은 방식) · 설명은 스킬일 때만 · 1~300자 · 앞뒤 공백 없음
    const pageId = randomUUID()
    const paraId = randomUUID()
    for (const [id, type, key] of [[pageId, 'page', 'sk1'], [paraId, 'paragraph', 'sk1-para']]) {
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, $3, 'workspace', $2, $4, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, type, `${key}-${id}`],
      )
    }
    const set = `UPDATE block SET is_skill = $2, skill_description = $3 WHERE id = $1`
    await client.query(set, [pageId, true, null])
    await client.query(set, [pageId, true, 'x'.repeat(300)])
    await client.query(set, [pageId, true, '가 나\n다'])
    ok('★ 스킬 페이지 — 설명 없음 · 300자 · 가운데 공백 · 줄바꿈이 통과한다')
    const rejects = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(set, params)
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
    await rejects('★ 페이지가 아닌 블록이 스킬', 'ck_block_skill_page_only', [paraId, true, null])
    await rejects('★ 스킬이 아닌데 설명이 있다', 'ck_block_skill_description_on', [pageId, false, '설명만'])
    await rejects('★ 빈 설명(NULL 로 둔다)', 'ck_block_skill_description_shape', [pageId, true, ''])
    await rejects('★ 301자 설명', 'ck_block_skill_description_shape', [pageId, true, 'x'.repeat(301)])
    await rejects('앞 공백', 'ck_block_skill_description_shape', [pageId, true, ' x'])
    await rejects('끝 공백', 'ck_block_skill_description_shape', [pageId, true, 'x '])
    await rejects('끝 줄바꿈', 'ck_block_skill_description_shape', [pageId, true, 'x\n'])
    // 부분 인덱스 · 뷰가 새 칸을 안다 · 활동 종류
    const idx = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_block_skill'`)).rows[0]?.indexdef ?? ''
    if (/\(workspace_id\)/.test(idx) && /WHERE is_skill/.test(idx)) ok('ix_block_skill — (workspace_id) WHERE is_skill')
    else fail(`ix_block_skill 이 없거나 모양이 다르다: ${idx || '없음'}`)
    const viewSkill = (await client.query(`SELECT is_skill, skill_description FROM live_block WHERE id = $1`, [pageId])).rows[0]
    if (viewSkill?.is_skill === true) ok('live_block 이 새 칸(is_skill · skill_description)을 안다')
    else fail('live_block 이 새 칸을 모른다(뷰를 다시 만들지 않았다)')
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'page.skill_changed', '{"change":"enabled"}'::jsonb, now())`,
      [randomUUID(), wsId, pageId, userId],
    )
    ok('★ 활동 이벤트 종류 page.skill_changed — 통과한다(0179)')
    await mustReject('모르는 활동 이벤트 종류(0179 뒤에도)', `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'page.skill_exploded', '{}'::jsonb, now())`, [randomUUID(), wsId, pageId, userId])
  }

  console.log('\n[SK-2] 스킬을 만들 수 있는 사람 (0180 / §3.10 [보강 SK-1] SK-2 절 · SK-2조각)')
  {
    // security_policy.skill_creators — 'members'(기본) | 'admins' 두 값만
    await client.query(`INSERT INTO security_policy (workspace_id) VALUES ($1) ON CONFLICT (workspace_id) DO NOTHING`, [wsId])
    const def = (await client.query(`SELECT skill_creators FROM security_policy WHERE workspace_id = $1`, [wsId])).rows[0]?.skill_creators
    if (def === 'members') ok('★ 행의 기본값은 members(모든 멤버)')
    else fail(`skill_creators 의 기본값이 members 가 아니다: ${def}`)
    await client.query(`UPDATE security_policy SET skill_creators = 'admins' WHERE workspace_id = $1`, [wsId])
    ok('★ admins 가 통과한다')
    for (const bad of ['owners', 'everyone', '', 'Members']) {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(`UPDATE security_policy SET skill_creators = $2 WHERE workspace_id = $1`, [wsId, bad])
        fail(`★ skill_creators = '${bad}' — 거부되어야 하는데 통과했다`)
      } catch (e) {
        if (e.code === '23514' && e.constraint === 'ck_security_policy_skill_creators') ok(`★ skill_creators = '${bad}' — ck_security_policy_skill_creators 가 거부함`)
        else fail(`skill_creators = '${bad}' — 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
  }

  console.log('\n[NE-1] 알림 메일 배달 — 배달 표 · 설정 표 · 5분 예약 트리거 (0182 / §3.8 [보강 NE-1] · NE-1조각)')
  {
    const pageId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'rne1', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId],
    )
    const eventId = randomUUID()
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'automation.notified', '{}'::jsonb, now())`,
      [eventId, wsId, pageId, userId],
    )
    const put = `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at, read_at)
                 VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'comment', $6, now(), $7)`
    const unread = randomUUID()
    await client.query(put, [unread, userId, wsId, pageId, eventId, 'ne1:a', null])
    const row = (await client.query(`SELECT channel, state, target_email_id, scheduled_at - now() AS wait FROM notification_delivery WHERE notification_id = $1`, [unread])).rows
    if (row.length === 1 && row[0].channel === 'email' && row[0].state === 'pending' && row[0].target_email_id === emailId) ok('★ 안 읽은 알림 → 대표 주소로 pending 배달 하나가 예약된다(트리거)')
    else fail(`★ 알림 하나에 pending 배달 하나가 예약되어야 한다: ${JSON.stringify(row)}`)
    const mins = (await client.query(`SELECT extract(epoch FROM scheduled_at - now()) / 60 AS m FROM notification_delivery WHERE notification_id = $1`, [unread])).rows[0]?.m
    if (mins > 4 && mins <= 5) ok('★ 예약 시각은 지금 + 5분')
    else fail(`예약 시각이 지금 + 5분이 아니다: ${mins}분`)
    const already = randomUUID()
    await client.query(put, [already, userId, wsId, pageId, eventId, 'ne1:b', new Date()])
    const none = (await client.query(`SELECT count(*)::int AS n FROM notification_delivery WHERE notification_id = $1`, [already])).rows[0].n
    if (none === 0) ok('★ 만들 때 이미 읽음인 알림은 예약하지 않는다')
    else fail('이미 읽음인 알림에 배달이 예약되었다')
    await client.query(`INSERT INTO user_notification_pref (user_id, email) VALUES ($1, false)`, [userId])
    const off = randomUUID()
    await client.query(put, [off, userId, wsId, pageId, eventId, 'ne1:c', null])
    const offN = (await client.query(`SELECT count(*)::int AS n FROM notification_delivery WHERE notification_id = $1`, [off])).rows[0].n
    if (offN === 0) ok('★ pref.email = false 면 예약하지 않는다')
    else fail('메일을 끈 사람의 알림에 배달이 예약되었다')
    await client.query(`DELETE FROM user_notification_pref WHERE user_id = $1`, [userId])

    const deliveryId = (await client.query(`SELECT id FROM notification_delivery WHERE notification_id = $1`, [unread])).rows[0].id
    const mustReject23514 = async (label, sql, params, constraint) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        fail(`★ ${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        if (e.code === '23514' && e.constraint === constraint) ok(`★ ${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
    const upd = (set) => `UPDATE notification_delivery SET ${set} WHERE id = $1`
    await mustReject23514('모르는 막은 까닭', upd(`state = 'suppressed', suppress_reason = 'because'`), [deliveryId], 'ck_notification_delivery_reason')
    await mustReject23514('막았는데 까닭이 없다', upd(`state = 'suppressed'`), [deliveryId], 'ck_notification_delivery_suppressed')
    await mustReject23514('까닭이 있는데 막지 않았다', upd(`suppress_reason = 'user_active'`), [deliveryId], 'ck_notification_delivery_suppressed')
    await mustReject23514('보냈는데 시각이 없다', upd(`state = 'sent'`), [deliveryId], 'ck_notification_delivery_sent')
    await mustReject23514('모르는 상태', upd(`state = 'lost'`), [deliveryId], 'ck_notification_delivery_state')
    await mustReject23514('모르는 채널', upd(`channel = 'pigeon'`), [deliveryId], 'ck_notification_delivery_channel')
    await mustReject23514('이메일 배달에 수신 주소가 없다(A4)', upd(`target_email_id = NULL`), [deliveryId], 'ck_notification_delivery_email_target')
    await mustReject23514('시도 횟수 4', upd(`attempts = 4`), [deliveryId], 'ck_notification_delivery_attempts')
    for (const reason of ['user_active', 'read_before_send', 'channel_disabled', 'not_member', 'no_address']) {
      await client.query('SAVEPOINT probe')
      await client.query(upd(`state = 'suppressed', suppress_reason = '${reason}'`), [deliveryId])
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
    ok('막은 까닭 5종(user_active · read_before_send · channel_disabled · not_member · no_address)이 통과한다')
    await mustReject(
      '같은 알림 · 같은 채널의 배달 둘',
      `INSERT INTO notification_delivery (id, notification_id, channel, target_email_id, state, scheduled_at) VALUES ($1, $2, 'email', $3, 'pending', now())`,
      [randomUUID(), unread, emailId],
    )
    await client.query(`INSERT INTO scheduled_job (id, kind, run_at, dedupe_key) VALUES ($1, 'notification_email_send', now(), $2)`, [randomUUID(), `probe-${randomUUID()}`])
    ok('일의 종류 notification_email_send 가 통과한다(0182)')
  }

  console.log('\n[WH-1] 웹훅 서명 키 (0188 / §3.10 [보강 WH-1])')
  {
    const hookPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'block', $3, 'a0', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [hookPage, wsId, randomUUID()],
    )
    const put = `INSERT INTO page_webhook (id, workspace_id, page_id, url_sealed, url_hint, created_by, sign_sealed, sign_created_at)
                 VALUES ($1, $2, $3, '\\x01'::bytea, 'h', $4, $5, $6)`
    await client.query(put, [randomUUID(), wsId, hookPage, userId, null, null])
    await client.query(put, [randomUUID(), wsId, hookPage, userId, Buffer.from([1, 2, 3]), new Date()])
    ok('웹훅 둘(서명 없음 · 서명 키 있음) — 정상 경로가 통과한다')
    for (const [label, params] of [
      ['★ 서명 키만 있고 만든 날이 없다', [randomUUID(), wsId, hookPage, userId, Buffer.from([1]), null]],
      ['★ 만든 날만 있고 서명 키가 없다', [randomUUID(), wsId, hookPage, userId, null, new Date()]],
    ]) {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === 'ck_page_webhook_sign_pair') ok(`${label} — ck_page_webhook_sign_pair 가 거부함 (${e.code})`)
        else fail(`${label} — ck_page_webhook_sign_pair 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
  }

  // 0191 — automation_event.actor_user_id: 값 슬롯 actor 의 출처(VS-1). NULL 가능 · 사용자 FK ON DELETE SET NULL · FK 칼럼 부분 색인
  {
    const col = (await client.query(
      `SELECT is_nullable, data_type FROM information_schema.columns WHERE table_name = 'automation_event' AND column_name = 'actor_user_id'`,
    )).rows[0]
    if (col?.data_type === 'uuid' && col.is_nullable === 'YES') ok('automation_event.actor_user_id — uuid NULL (0191)')
    else fail(`automation_event.actor_user_id 가 다르다: ${JSON.stringify(col)}`)
    const fk = (await client.query(
      `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
        WHERE c.conrelid = 'automation_event'::regclass AND c.contype = 'f' AND pg_get_constraintdef(c.oid) LIKE '%(actor_user_id)%'`,
    )).rows[0]?.def ?? ''
    if (/REFERENCES "user"\(id\) ON DELETE SET NULL/.test(fk)) ok('actor_user_id → "user"(id) ON DELETE SET NULL (0191)')
    else fail(`actor_user_id 의 FK 가 다르다: ${fk}`)
    const idx = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_automation_event_actor'`)).rows[0]?.indexdef ?? ''
    if (idx.includes('(actor_user_id)') && idx.includes('actor_user_id IS NOT NULL')) ok('ix_automation_event_actor — FK 칼럼의 부분 색인(0191)')
    else fail(`ix_automation_event_actor 가 다르다: ${idx}`)
  }

  // 0193 — 웹훅 시험 보내기의 속도 제한 칼럼 · 배달 기록 색인(WH-2)
  {
    const col = (await client.query(
      `SELECT is_nullable, data_type FROM information_schema.columns WHERE table_name = 'page_webhook' AND column_name = 'last_test_at'`,
    )).rows[0]
    if (col?.data_type === 'timestamp with time zone' && col.is_nullable === 'YES') ok('page_webhook.last_test_at — timestamptz NULL (0193)')
    else fail(`page_webhook.last_test_at 가 다르다: ${JSON.stringify(col)}`)
    const idx = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_webhook_delivery_history'`)).rows[0]?.indexdef ?? ''
    if (idx.includes('(webhook_id, created_at DESC, id DESC)')) ok('ix_webhook_delivery_history — (webhook_id, created_at DESC, id DESC) (0193)')
    else fail(`ix_webhook_delivery_history 가 다르다: ${idx}`)
  }

  // 0192 — 관리 역할(AR-1): admin_role · workspace_member.admin_role_id · 감사 이벤트 다섯 · 요금제 키
  console.log('\n[AR-1] 관리 역할 (0192 / §3.3 [보강 AR-1] · AR-1조각)')
  {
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
    const mkUser = async (name) => {
      const id = randomUUID()
      const eid = randomUUID()
      await client.query(`INSERT INTO "user" (id, name, primary_email_id, created_at) VALUES ($1,$2,$3, now())`, [id, name, eid])
      await client.query(
        `INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at) VALUES ($1,$2,$3, now(), true, now())`,
        [eid, id, `${name}-${id.slice(0, 8)}@example.com`],
      )
      return id
    }
    const memberOf = async (ws, role) => {
      const id = await mkUser(`ar1-${role}`)
      await client.query(`INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1,$2,$3,'active')`, [ws, id, role])
      return id
    }
    const otherWs = randomUUID()
    await client.query(`INSERT INTO workspace (id, name, region_id, created_at) VALUES ($1,'다른 워크스페이스','local', now())`, [otherWs])
    const putRole = `INSERT INTO admin_role (id, workspace_id, name, caps) VALUES ($1, $2, $3, $4::text[])`
    const role = randomUUID()
    await client.query(putRole, [role, wsId, '감사 담당', ['audit.read']])
    const roleB = randomUUID()
    await client.query(putRole, [roleB, wsId, '검색 담당', ['content.read', 'content.moderate']])
    const roleOther = randomUUID()
    await client.query(putRole, [roleOther, otherWs, '감사 담당', ['audit.read']]) // 다른 워크스페이스에는 같은 이름이 된다
    ok('관리 역할 — 정상 경로(권한 하나 · 조치+열람 · 다른 워크스페이스의 같은 이름)가 통과한다')

    await rejectsBy('★ 권한이 비었다', putRole, [randomUUID(), wsId, '빈 역할', []], 'ck_admin_role_caps_nonempty')
    await rejectsBy('★ 모르는 권한', putRole, [randomUUID(), wsId, '모르는 권한', ['audit.read', 'members.manage']], 'ck_admin_role_caps_known')
    await rejectsBy('★ 중복된 권한', putRole, [randomUUID(), wsId, '중복', ['audit.read', 'audit.read']], 'ck_admin_role_caps_distinct')
    await rejectsBy('★ 조치만 있고 열람이 없다', putRole, [randomUUID(), wsId, '조치만', ['content.moderate']], 'ck_admin_role_moderate_needs_read')
    await rejectsBy('★ 이름이 비었다', putRole, [randomUUID(), wsId, '', ['audit.read']], 'ck_admin_role_name')
    await rejectsBy('★ 이름 앞뒤에 공백', putRole, [randomUUID(), wsId, ' 앞공백', ['audit.read']], 'ck_admin_role_name')
    await rejectsBy('★ 이름이 100자를 넘는다', putRole, [randomUUID(), wsId, 'ㄱ'.repeat(101), ['audit.read']], 'ck_admin_role_name')
    await rejectsBy('★ 같은 워크스페이스에 같은 이름', putRole, [randomUUID(), wsId, '감사 담당', ['audit.read']], 'ux_admin_role_name')
    await client.query(putRole, [randomUUID(), wsId, 'Auditor', ['audit.read']])
    await rejectsBy('★ 영문 이름은 대소문자만 달라도 같다', putRole, [randomUUID(), wsId, 'AUDITOR', ['audit.read']], 'ux_admin_role_name')

    // 배정 — 멤버 · 멤버 관리자만, 같은 워크스페이스의 역할만
    const member = await memberOf(wsId, 'member')
    const admin = await memberOf(wsId, 'membership_admin')
    const restricted = await memberOf(wsId, 'restricted_member')
    const guestM = await memberOf(wsId, 'guest')
    const ownerM = await memberOf(wsId, 'owner')
    const assign = `UPDATE workspace_member SET admin_role_id = $3 WHERE workspace_id = $1 AND user_id = $2`
    await client.query(assign, [wsId, member, role])
    await client.query(assign, [wsId, admin, roleB])
    ok('관리 역할 배정 — member · membership_admin 에게 같은 워크스페이스의 역할이 들어간다')
    await rejectsBy('★ 게스트에게 배정', assign, [wsId, guestM, role], 'ck_workspace_member_admin_role')
    await rejectsBy('★ 제한된 멤버에게 배정', assign, [wsId, restricted, role], 'ck_workspace_member_admin_role')
    await rejectsBy('★ owner 에게 배정', assign, [wsId, ownerM, role], 'ck_workspace_member_admin_role')
    await rejectsBy('★ 다른 워크스페이스의 역할을 가리킨다', assign, [wsId, member, roleOther], 'fk_workspace_member_admin_role')
    await rejectsBy(
      '★ 배정을 지니고 게스트로 강등(그 명령이 먼저 푼다)',
      `UPDATE workspace_member SET role = 'guest' WHERE workspace_id = $1 AND user_id = $2`,
      [wsId, member],
      'ck_workspace_member_admin_role',
    )

    // 역할을 지우면 배정이 풀린다 — 워크스페이스 칸은 그대로
    await client.query(`DELETE FROM admin_role WHERE id = $1`, [roleB])
    const after = (await client.query(`SELECT workspace_id, admin_role_id FROM workspace_member WHERE user_id = $1`, [admin])).rows[0]
    if (after?.admin_role_id === null && after.workspace_id === wsId) ok('★ 역할을 지우면 배정이 풀린다(ON DELETE SET NULL (admin_role_id) — 워크스페이스 칸은 그대로)')
    else fail(`역할을 지웠는데 배정이 ${JSON.stringify(after)}`)
    // 워크스페이스를 지우면(물리) 역할도 같이 — 멤버 행이 먼저 막아 직접 확인하지 않고 FK 정의로 본다
    const wsFk = (await client.query(
      `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c WHERE c.conrelid = 'admin_role'::regclass AND c.contype = 'f' ORDER BY 1`,
    )).rows.map((r) => r.def)
    if (wsFk.some((d) => /FOREIGN KEY \(workspace_id\) REFERENCES workspace\(id\) ON DELETE CASCADE/.test(d)) && wsFk.some((d) => /FOREIGN KEY \(created_by\) REFERENCES "user"\(id\) ON DELETE SET NULL/.test(d))) {
      ok('admin_role FK — workspace ON DELETE CASCADE · created_by ON DELETE SET NULL')
    } else fail(`admin_role 의 FK 가 다르다: ${JSON.stringify(wsFk)}`)

    // 색인
    for (const [name, needles] of [
      ['ix_workspace_member_admin_role', ['(workspace_id, admin_role_id)', 'admin_role_id IS NOT NULL']],
      ['ix_admin_role_created_by', ['(created_by)', 'created_by IS NOT NULL']],
      ['ux_admin_role_name', ['UNIQUE', '(workspace_id, lower(name))']],
    ]) {
      const def = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [name])).rows[0]?.indexdef ?? ''
      if (needles.every((n) => def.includes(n))) ok(`${name} — 있다(0192)`)
      else fail(`${name} 가 다르다: ${def}`)
    }

    // 감사 이벤트 다섯 · 요금제 키
    // VH-1(0198) — 버전 되돌리기의 감사 이벤트
    await client.query(`INSERT INTO audit_event (id, scope, workspace_id, event_type, setting_key, occurred_at) VALUES ($1, 'workspace', $2, 'page.restored_version', NULL, now())`, [randomUUID(), wsId])
    ok('VH-1 감사 이벤트 page.restored_version 이 들어간다(0198)')
    const put =`INSERT INTO audit_event (id, scope, workspace_id, event_type, setting_key, occurred_at) VALUES ($1, 'workspace', $2, $3, NULL, now())`
    for (const type of ['admin_role.created', 'admin_role.updated', 'admin_role.deleted', 'admin_role.assigned', 'admin_role.revoked']) {
      await client.query(put, [randomUUID(), wsId, type])
    }
    ok('AR-1 ④ 관리 역할의 감사 이벤트 다섯이 들어간다')
    await rejectsBy('VH-1 모르는 page 이벤트(되돌리기 이름 철자)', put, [randomUUID(), wsId, 'page.restore_version'], 'ck_audit_event_type')
    await rejectsBy('AR-1 ④ 모르는 admin_role 이벤트', put, [randomUUID(), wsId, 'admin_role.promoted'], 'ck_audit_event_type')

    // MN-1(0200) — 운영 조치의 감사 이벤트 넷 · 활동 이벤트 둘 · 알림 종류 둘
    for (const type of ['moderation.page_taken_down', 'moderation.page_reinstated', 'moderation.publishing_blocked', 'moderation.publishing_unblocked']) {
      await client.query(put, [randomUUID(), wsId, type])
    }
    ok('MN-1 운영 조치의 감사 이벤트 넷이 들어간다(0200)')
    await rejectsBy('MN-1 모르는 moderation 감사 이벤트', put, [randomUUID(), wsId, 'moderation.page_deleted'], 'ck_audit_event_type')
    const { rows: ent } = await client.query(
      `SELECT p.code, e.kind, e.value FROM plan_entitlement e JOIN plan p ON p.id = e.plan_id WHERE e.key = 'admin.custom_roles' ORDER BY p.code`,
    )
    if (JSON.stringify(ent.map((r) => [r.code, r.kind, r.value])) === JSON.stringify([['business', 'boolean', false], ['enterprise', 'boolean', true], ['free', 'boolean', false], ['plus', 'boolean', false]])) {
      ok('AR-1 ⑤ 엔타이틀먼트 admin.custom_roles — Enterprise 만 true')
    } else fail(`AR-1 ⑤ 엔타이틀먼트 admin.custom_roles 가 요금제와 맞지 않는다 — ${JSON.stringify(ent)}`)

    // RQ-1(0199) — 요청한 사람 단위의 수 제한이 세는 색인 둘
    for (const [name, needles] of [
      ['ix_access_request_rate', ['(workspace_id, requester_id, created_at DESC)']],
      ['ix_access_request_open_by_requester', ['(workspace_id, requester_id)', "status = 'pending'"]],
    ]) {
      const def = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = $1`, [name])).rows[0]?.indexdef ?? ''
      if (needles.every((n) => def.includes(n))) ok(`${name} — 있다(0199)`)
      else fail(`${name} 가 다르다: ${def}`)
    }

    // RQ-3(0201) — 멤버 추가 요청: 들일 사람의 이메일 칸 · 대기 요청의 유일성 · 감사 종류
    const addMember = `INSERT INTO access_request (id, workspace_id, kind, requester_id, invitee_email, status) VALUES ($1, $2, $3, $4, $5, 'pending')`
    const addMemberId = randomUUID()
    await client.query(addMember, [addMemberId, wsId, 'add_member', userId, 'Invitee-Probe@Example.com'])
    ok('RQ-3 멤버 추가 요청 한 줄이 들어간다(0201)')
    await rejectsBy('RQ-3 이메일 없는 add_member', addMember, [randomUUID(), wsId, 'add_member', userId, null], 'ck_access_request_invitee')
    await rejectsBy('RQ-3 이메일 있는 join_workspace(멤버 추가 요청이 아닌 종류)', addMember, [randomUUID(), wsId, 'join_workspace', userId, 'x@example.com'], 'ck_access_request_invitee')
    await rejectsBy('RQ-3 요청한 사람 없는 add_member', addMember, [randomUUID(), wsId, 'add_member', null, 'nobody@example.com'], 'ck_access_request_add_member_requester')
    await rejectsBy('★ RQ-3 같은 이메일(대소문자만 다르다)의 둘째 대기 요청', addMember, [randomUUID(), wsId, 'add_member', userId, 'invitee-probe@example.com'], 'ux_access_request_add_member_pending')
    await client.query(`UPDATE access_request SET status = 'ignored', decided_by = $2, decided_at = now() WHERE id = $1`, [addMemberId, userId])
    await client.query(addMember, [randomUUID(), wsId, 'add_member', userId, 'invitee-probe@example.com'])
    ok('RQ-3 처리된 뒤에는 같은 이메일로 다시 요청할 수 있다')
    await client.query(put, [randomUUID(), wsId, 'workspace.member_add_requested'])
    ok('RQ-3 감사 이벤트 workspace.member_add_requested 가 들어간다(0201)')
    await rejectsBy('RQ-3 모르는 member 감사 이벤트', put, [randomUUID(), wsId, 'member.add_request'], 'ck_audit_event_type')

    // RQ-4(0202) — 게스트 추가 요청: 페이지 · 요청한 사람 · 레벨 · 들일 이메일 · 한 페이지 한 이메일에 대기 하나 · 알림 · 활동 · 감사 종류
    const guestPage = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'rq4a', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [guestPage, wsId],
    )
    const guestPageB = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, 'rq4b', '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [guestPageB, wsId],
    )
    const addGuest = `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, invitee_email, requested_level, status)
                      VALUES ($1, $2, 'add_guest', $3, $4, $5, $6, 'pending')`
    const addGuestId = randomUUID()
    await client.query(addGuest, [addGuestId, wsId, guestPage, userId, 'Guest-Probe@Example.com', 'view'])
    ok('RQ-4 게스트 추가 요청 한 줄이 들어간다(0202)')
    // 같은 사람이 같은 페이지에 다른 이메일로 둘째 요청 — 옛 (node_id, requester_id, kind) 유일성은 게스트 요청을 비운다
    await client.query(addGuest, [randomUUID(), wsId, guestPage, userId, 'guest-probe-2@example.com', 'edit'])
    ok('RQ-4 같은 사람이 같은 페이지에 다른 이메일로 둘째 대기 요청을 낼 수 있다(ux_access_request_pending 은 add_guest 를 비운다)')
    await rejectsBy('★ RQ-4 같은 페이지 · 같은 이메일(대소문자만 다르다)의 둘째 대기 요청', addGuest, [randomUUID(), wsId, guestPage, userId, 'guest-probe@example.com', 'view'], 'ux_access_request_add_guest_pending')
    await client.query(addGuest, [randomUUID(), wsId, guestPageB, userId, 'guest-probe@example.com', 'view'])
    ok('RQ-4 다른 페이지에는 같은 이메일의 대기 요청이 따로 선다')
    await rejectsBy('RQ-4 레벨 없는 add_guest', addGuest, [randomUUID(), wsId, guestPage, userId, 'nolevel@example.com', null], 'ck_access_request_add_guest_target')
    await rejectsBy('RQ-4 페이지 없는 add_guest', addGuest, [randomUUID(), wsId, null, userId, 'nopage@example.com', 'view'], 'ck_access_request_add_guest_target')
    await rejectsBy('RQ-4 요청한 사람 없는 add_guest', addGuest, [randomUUID(), wsId, guestPage, null, 'nobody2@example.com', 'view'], 'ck_access_request_add_guest_target')
    await rejectsBy('RQ-4 이메일 없는 add_guest', addGuest, [randomUUID(), wsId, guestPage, userId, null, 'view'], 'ck_access_request_invitee')
    await client.query(`UPDATE access_request SET status = 'approved', decided_by = $2, decided_at = now() WHERE id = $1`, [addGuestId, userId])
    await client.query(addGuest, [randomUUID(), wsId, guestPage, userId, 'guest-probe@example.com', 'view'])
    ok('RQ-4 처리된 뒤에는 같은 페이지 · 같은 이메일로 다시 요청할 수 있다')
    // 접근 요청의 유일성은 그대로다 — (페이지, 사람, 종류)마다 대기 하나
    const pageAccess = `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, status) VALUES ($1, $2, 'page_access', $3, $4, 'pending')`
    await client.query(pageAccess, [randomUUID(), wsId, guestPage, userId])
    await rejectsBy('★ RQ-4 뒤에도 접근 요청의 둘째 대기 요청은 거부된다', pageAccess, [randomUUID(), wsId, guestPage, userId], 'ux_access_request_pending')
    const guestEventId = randomUUID()
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'access.guest_requested', '{}'::jsonb, now())`,
      [guestEventId, wsId, guestPage, userId],
    )
    ok('RQ-4 활동 이벤트 access.guest_requested 가 들어간다(0202)')
    const putNotice = `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
                       VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], $6, 'guest_request:x', now())`
    await client.query(putNotice, [randomUUID(), userId, wsId, guestPage, guestEventId, 'guest_requested'])
    ok('RQ-4 알림 종류 guest_requested 가 들어간다(0202)')
    await rejectsBy('RQ-4 모르는 알림 종류(0202 뒤에도)', putNotice, [randomUUID(), userId, wsId, guestPage, guestEventId, 'guest_denied'], 'notification_kind_check')
    await client.query(put, [randomUUID(), wsId, 'workspace.guest_add_requested'])
    ok('RQ-4 감사 이벤트 workspace.guest_add_requested 가 들어간다(0202)')
    await rejectsBy('RQ-4 모르는 guest 감사 이벤트', put, [randomUUID(), wsId, 'guest.add_request'], 'ck_audit_event_type')

    // RQ-5(0203) — 게스트의 멤버 요청: 한 사람에 대기 하나 · 요청한 사람이 있고 페이지가 없다 · 감사 종류
    const joinReq = `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, status) VALUES ($1, $2, 'join_workspace', $3, $4, 'pending')`
    const joinId = randomUUID()
    await client.query(joinReq, [joinId, wsId, null, userId])
    ok('RQ-5 게스트의 멤버 요청 한 줄이 들어간다(0203)')
    await rejectsBy('★ RQ-5 같은 사람의 둘째 대기 요청', joinReq, [randomUUID(), wsId, null, userId], 'ux_access_request_join_pending')
    await rejectsBy('RQ-5 요청한 사람 없는 join_workspace', joinReq, [randomUUID(), wsId, null, null], 'ck_access_request_join_target')
    await rejectsBy('RQ-5 페이지가 달린 join_workspace', joinReq, [randomUUID(), wsId, guestPage, userId], 'ck_access_request_join_target')
    await client.query(`UPDATE access_request SET status = 'ignored', decided_by = $2, decided_at = now() WHERE id = $1`, [joinId, userId])
    await client.query(joinReq, [randomUUID(), wsId, null, userId])
    ok('RQ-5 처리된 뒤에는 같은 사람이 다시 요청할 수 있다')
    await client.query(put, [randomUUID(), wsId, 'workspace.membership_requested'])
    ok('RQ-5 감사 이벤트 workspace.membership_requested 가 들어간다(0203)')
    await rejectsBy('RQ-5 모르는 membership 감사 이벤트', put, [randomUUID(), wsId, 'workspace.membership_asked'], 'ck_audit_event_type')
  }

  console.log('\n[DD-1] 데이터베이스 설명 (0218 / §3.5 [보강 DD-1])')
  {
    const dbId = randomUUID()
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'database', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [dbId, wsId, `dbdesc-${dbId}`],
    )
    await client.query(`INSERT INTO database (id, created_at, updated_at) VALUES ($1, now(), now())`, [dbId])
    const setDescription = `UPDATE database SET description = $2 WHERE id = $1`
    for (const [label, value] of [['한 줄', '설명'], ['여러 줄', '첫 줄\n\n둘째 줄'], ['2,000자', '가'.repeat(2000)], ['없음은 SQL NULL', null]]) {
      await client.query(setDescription, [dbId, value])
      ok(`데이터베이스 설명 — ${label}`)
    }
    for (const [label, value] of [['빈 글', ''], ['앞 공백', ' 설명'], ['앞 줄바꿈', '\n설명'], ['뒤 공백', '설명 '], ['뒤 줄바꿈', '설명\n'], ['2,001자', '가'.repeat(2001)]]) {
      await mustReject(`★ 데이터베이스 설명 — ${label}`, setDescription, [dbId, value])
    }
  }

  console.log('\n[SL-1] 페이지 트리 · 휴지통 목록의 부분 색인 (0213 / §3.4 [보강 SL-1])')
  {
    const { rows } = await client.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'block' AND indexname IN ('ix_block_page_tree', 'ix_block_trash')`,
    )
    const defOf = (name) => rows.find((r) => r.indexname === name)?.indexdef ?? ''
    const kinds = /type = ANY \(ARRAY\['page'::text, 'database'::text\]\)/
    const tree = defOf('ix_block_page_tree')
    if (/\(workspace_id, perm_scope_id\)/.test(tree) && /lifecycle = 'live'/.test(tree) && kinds.test(tree) && /parent_type <> 'data_source'/.test(tree)) {
      ok('ix_block_page_tree — (workspace_id, perm_scope_id) · 살아 있는 페이지와 데이터베이스만(표의 행 · 본문 블록은 없다)')
    } else fail(`ix_block_page_tree 가 없거나 모양이 다르다: ${tree || '없음'}`)
    const trash = defOf('ix_block_trash')
    if (/\(workspace_id, trashed_at DESC\)/.test(trash) && /lifecycle = 'trashed'/.test(trash) && kinds.test(trash) && /trash_root_id = id/.test(trash)) {
      ok('ix_block_trash — 휴지통의 삭제 루트만(페이지 · 데이터베이스)')
    } else fail(`ix_block_trash 가 없거나 모양이 다르다: ${trash || '없음'}`)
  }

  await client.query('ROLLBACK')
  console.log('\n  · 검증 데이터는 롤백됨 (DB 는 깨끗한 상태)')
} catch (e) {
  await client.query('ROLLBACK').catch(() => {})
  fail(`검증 중 오류: ${e.message}`)
} finally {
  await client.end()
}

console.log('')
if (failed) {
  console.error('스키마 검증 실패.\n')
  process.exit(1)
}
console.log('스키마 검증 통과 — 정본대로 반영되었고 불변식이 실제로 거부한다.\n')
