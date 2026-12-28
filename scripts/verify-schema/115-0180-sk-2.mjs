export default async function run({ client, ok, fail, wsId }) {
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
}
