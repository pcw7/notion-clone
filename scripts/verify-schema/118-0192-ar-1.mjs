import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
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
}
