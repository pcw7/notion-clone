import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail }) {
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
}
