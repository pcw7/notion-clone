export default async function run(e2e) {
  const { api, check, sectionIf, sectionThrew } = e2e

  if (sectionIf('검색 필터 — 라우트 (10a-1 · F-07-03)')) { try {
    // 검색 라우트가 쿼리의 필터를 명령에 넘긴다 — 이 페이지 아래(검색어 없이도) · 제목만 · 내가 만든 · 틀린 값은 버린다(400 이 아니다).
    const stamp = Date.now().toString(36)
    const parent = (await api('POST', '/pages', { title: `필터 위 ${stamp}` })).body?.page?.id
    const child = (await api('POST', '/pages', { title: `필터 아래 ${stamp}`, parentPageId: parent })).body?.page?.id
    const ids = async (qs) => ((await api('GET', `/search?${qs}`)).body?.results ?? []).map((r) => r.pageId)
    const within = await ids(`q=&within=${parent}`)
    const titled = await ids(`q=${encodeURIComponent(`필터 아래 ${stamp}`)}&titleOnly=1&createdBy=me`)
    const bad = await api('GET', `/search?q=${encodeURIComponent(stamp)}&edited=decade&within=nope`)
    check('★ 검색 라우트가 필터를 넘긴다 — 이 페이지 아래(검색어 없이) · 제목만 · 내가 만든 · 틀린 값은 버린다',
      JSON.stringify(within) === JSON.stringify([child]) && titled.includes(child) && bad.status === 200 && (bad.body?.results ?? []).length >= 2,
      JSON.stringify([within, titled, bad.status, (bad.body?.results ?? []).length]))
  } catch (thrown) { await sectionThrew(thrown) } }
}
