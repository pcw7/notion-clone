export default async function run({ client, ok, fail, wsId, userId }) {
  console.log('\n[132] 임시 멤버의 기한 · 만료를 훑는 잡 (0231 / §3.3 [보강 TM-1])')
  {
    const attempt = async (sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(
          `INSERT INTO workspace_member (workspace_id, user_id, role, status, join_method, accepted_at) VALUES ($1, $2, 'member', 'active', 'invite_email', now())
           ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = 'member', status = 'active', removed_at = NULL, is_temporary = false, expires_at = NULL`,
          [wsId, userId],
        )
        await client.query(sql, params)
        return 'ok'
      } catch (error) {
        return error.constraint ?? error.code ?? error.message
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT probe')
      }
    }
    const expect = async (label, want, sql, params) => {
      const got = await attempt(sql, params)
      if (got === want || (want === 'refused' && got !== 'ok')) ok(label)
      else fail(`${label} — ${got}`)
    }
    const set = (fields) => `UPDATE workspace_member SET ${fields} WHERE workspace_id = $1 AND user_id = $2`
    const who = [wsId, userId]
    await expect('기한이 있는 임시 멤버는 담긴다', 'ok', set(`is_temporary = true, expires_at = now() + interval '30 days'`), who)
    await expect('★ 기한 없는 임시 멤버는 거부한다', 'refused', set('is_temporary = true'), who)
    await expect('★ 임시가 아닌데 기한이 있으면 거부한다', 'ck_workspace_member_expiry_is_temporary', set(`expires_at = now() + interval '30 days'`), who)
    await expect('★ 임시 멤버는 member 역할뿐이다', 'refused', set(`is_temporary = true, expires_at = now() + interval '30 days', role = 'restricted_member'`), who)
    const job = `INSERT INTO scheduled_job (id, kind, dedupe_key, run_at) VALUES (gen_random_uuid(), $1, $2, now())`
    await expect('만료를 훑는 잡은 담긴다', 'ok', job, ['member_expiry', 'probe-132'])
    await expect('★ 모르는 잡은 여전히 거부한다', 'ck_scheduled_job_kind', job, ['member_expiry_all', 'probe-132'])
  }
}
