import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[128] 비밀 초대 링크 — 살아 있는 것 하나 · 멤버로만 · 기한 · 여러 번 쓴다 (0227 / §3.3 [보강 IL-1])')
  {
    const put = (over = {}) => {
      const row = { kind: 'link', email: null, role: 'member', token_hash: randomUUID(), expires_at: '2099-01-01', revoked_at: null, accepted_at: null, accepted_by: null, ...over }
      return client.query(
        `INSERT INTO workspace_invite (id, workspace_id, kind, email, token_hash, role, created_by, created_at, expires_at, revoked_at, accepted_at, accepted_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8, $9, $10, $11) RETURNING id`,
        [randomUUID(), wsId, row.kind, row.email, row.token_hash, row.role, userId, row.expires_at, row.revoked_at, row.accepted_at, row.accepted_by],
      )
    }
    const tryReject = async (label, constraint, run_) => {
      await client.query('SAVEPOINT probe')
      try {
        await run_()
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${constraint} 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await client.query(`UPDATE workspace_invite SET revoked_at = now() WHERE workspace_id = $1 AND kind = 'link' AND revoked_at IS NULL`, [wsId])
    const { rows } = await put()
    ok('초대 링크 하나 — 정상 경로가 통과한다')
    await tryReject('★ 살아 있는 링크 둘', 'ux_workspace_invite_link_live', () => put())
    await tryReject('★ 기한이 지난 링크도 끄기 전에는 하나로 센다', 'ux_workspace_invite_link_live', () => put({ expires_at: '2000-01-01' }))
    await client.query(`UPDATE workspace_invite SET revoked_at = now() WHERE id = $1`, [rows[0].id])
    await put()
    ok('★ 끈 뒤에는 새 링크가 선다')
    const off = { revoked_at: '2026-01-01' } // 하나뿐 규칙에 걸리지 않게 꺼진 행으로 모양만 본다
    for (const role of ['owner', 'membership_admin']) await tryReject(`★ ${role} 로 들이는 링크`, 'ck_workspace_invite_link', () => put({ ...off, role }))
    await tryReject('★ 기한이 없는 링크', 'ck_workspace_invite_link', () => put({ ...off, expires_at: null }))
    await tryReject('★ 토큰이 없는 링크', 'ck_workspace_invite_link', () => put({ ...off, token_hash: null }))
    await tryReject('★ 받아들인 것으로 적힌 링크', 'ck_workspace_invite_link', () => put({ ...off, accepted_at: '2026-01-01', accepted_by: userId }))
    await put({ kind: 'email', email: `probe-${randomUUID()}@example.test`, role: 'owner', expires_at: null, accepted_at: '2026-01-01', accepted_by: userId })
    ok('이메일 초대는 그대로다')
  }
}
