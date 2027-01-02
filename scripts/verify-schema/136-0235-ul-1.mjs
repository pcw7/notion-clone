// 게시한 페이지의 암호(0235 / §3.3 [보강 UL-1]) — 해시의 CHECK 가 평문을 거부하고, 링크를 지우면 실패 줄도 사라진다.
import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, mustRejectBy, wsId }) {
  console.log('\n[136] 게시한 페이지의 암호 (0235 / §3.3 [보강 UL-1])')
  const page = randomUUID()
  await client.query(
    `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id,
                        properties, format, created_at, last_edited_at)
     VALUES ($1, $2, 'page', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
    [page, wsId, `z${randomUUID().replace(/-/g, '')}`],
  )
  await client.query(`INSERT INTO public_link (node_id, enabled, token) VALUES ($1, true, $2)`, [page, 'ulProbeTokenulProbe000'])

  await mustRejectBy(
    '★ 평문 암호는 password_hash 에 못 들어간다',
    'ck_public_link_password_argon2id',
    `UPDATE public_link SET password_hash = 'plain-password' WHERE node_id = $1`,
    [page],
  )
  await client.query(`UPDATE public_link SET password_hash = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$dGFndGFndGFndGFndGFn' WHERE node_id = $1`, [page])
  ok('argon2id 모양의 해시는 들어간다')
  await mustRejectBy(
    '방문자 칸에 IP 원문',
    'ck_public_unlock_failure_visitor',
    `INSERT INTO public_unlock_failure (node_id, visitor) VALUES ($1, '203.0.113.7')`,
    [page],
  )

  await client.query('SAVEPOINT cascade')
  await client.query(`INSERT INTO public_unlock_failure (node_id, visitor) VALUES ($1, $2)`, [page, 'a'.repeat(64)])
  await client.query(`DELETE FROM public_link WHERE node_id = $1`, [page])
  const left = (await client.query(`SELECT count(*)::int AS n FROM public_unlock_failure WHERE node_id = $1`, [page])).rows[0].n
  if (left === 0) ok('★ 링크를 지우면 실패 줄도 사라진다(CASCADE)')
  else fail(`링크를 지웠는데 실패 줄이 ${left}개 남았다`)
  await client.query('ROLLBACK TO SAVEPOINT cascade')
}
