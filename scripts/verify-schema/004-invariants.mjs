import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, mustReject }) {
  console.log('\n[4] 불변식이 실제로 막는가')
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

  return { userId, wsId, emailId }
}
