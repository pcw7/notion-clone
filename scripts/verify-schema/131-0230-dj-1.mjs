export default async function run({ client, ok, fail, wsId }) {
  console.log('\n[131] 허용 이메일 도메인의 모양 (0230 / §3.3 [보강 DJ-1])')
  {
    const set = async (domains) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(`UPDATE workspace SET allowed_email_domains = $2::text[] WHERE id = $1`, [wsId, domains])
        return 'ok'
      } catch (error) {
        return error.constraint ?? error.code ?? error.message
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT probe')
      }
    }
    const expect = async (label, domains, want) => {
      const got = await set(domains)
      if (got === want) ok(label)
      else fail(`${label} — ${got}`)
    }
    const refused = 'ck_workspace_allowed_email_domains'
    await expect('회사 도메인 · 퓨니코드 · 하위 도메인은 담긴다', ['example.com', 'xn--hu1b07h.example', 'dev.example.co.kr'], 'ok')
    await expect('빈 목록은 담긴다', [], 'ok')
    await expect('★ 대문자는 거부한다', ['Example.com'], refused)
    await expect('★ 점이 없는 이름은 거부한다', ['localhost'], refused)
    await expect('★ @ 가 든 것은 거부한다', ['me@example.com'], refused)
    await expect('★ 빈 글은 거부한다', ['example.com', ''], refused)
    await expect('★ NULL 원소는 거부한다', ['example.com', null], refused)
    await expect('★ 줄바꿈이 붙은 것은 거부한다', ['example.com\n'], refused)
    await expect('열 개까지 담긴다', Array.from({ length: 10 }, (_, i) => `d${i}.example`), 'ok')
    await expect('★ 열한 개는 거부한다', Array.from({ length: 11 }, (_, i) => `d${i}.example`), refused)
  }
}
