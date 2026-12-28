import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail }) {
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
}
