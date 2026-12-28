export default async function run(e2e) {
  const { api, check, sectionIf, sectionThrew } = e2e

  if (sectionIf('행 동시 추가 (F-03-16)')) { try {
    // 같은 표에 행을 동시에 여럿 더해도 모두 201 이다 — 전에는 형제의 마지막 키를 잠금 없이 읽어 한쪽이 500 이었다(HANDOFF §3.3-301).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `동시 표 ${stamp}` })).body.database
    const made = await Promise.all([1, 2, 3, 4, 5, 6].map(() => api('POST', `/views/${db.defaultViewId}/rows`, {})))
    check('★ 같은 표에 동시에 행 여섯 — 모두 201', made.every((r) => r.status === 201), JSON.stringify(made.map((r) => r.status)))
    const rows = (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows ?? []
    check('여섯 행이 모두 표에 있다', rows.length === 6 && new Set(rows.map((r) => r.id)).size === 6, String(rows.length))
  } catch (thrown) { await sectionThrew(thrown) } }
}
