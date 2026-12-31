export default async function run({ client, ok, fail, wsId, userId }) {
  console.log('\n[130] 마지막으로 나간 시각 — 다시 들어와도 남는다 (0229 / §3.3 [보강 IL-1] ④)')
  {
    const read = async () =>
      (await client.query(`SELECT removed_at, last_removed_at, last_removed_at = '2026-01-02T00:00:00Z' AS kept FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [wsId, userId])).rows[0]
    await client.query('SAVEPOINT probe')
    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status, join_method, accepted_at) VALUES ($1, $2, 'member', 'active', 'invite_email', now())
       ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = 'active', removed_at = NULL`,
      [wsId, userId],
    )
    if ((await read())?.last_removed_at === null) ok('나간 적이 없으면 비어 있다')
    else fail('나간 적이 없는데 마지막으로 나간 시각이 있다')
    await client.query(`UPDATE workspace_member SET status = 'removed', removed_at = '2026-01-02T00:00:00Z' WHERE workspace_id = $1 AND user_id = $2`, [wsId, userId])
    if ((await read())?.kept === true) ok('나가면 마지막으로 나간 시각이 적힌다')
    else fail('나가도 마지막으로 나간 시각이 적히지 않는다')
    await client.query(`UPDATE workspace_member SET status = 'active', removed_at = NULL WHERE workspace_id = $1 AND user_id = $2`, [wsId, userId])
    const back = await read()
    if (back?.removed_at === null && back.kept === true) ok('★ 다시 들어와도 마지막으로 나간 시각은 남는다')
    else fail(`★ 다시 들어오니 마지막으로 나간 시각이 지워졌다 (${JSON.stringify(back)})`)
    await client.query('ROLLBACK TO SAVEPOINT probe')
  }
}
