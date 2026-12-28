export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, evaluate, key, openSearchOverlay, readRes, sectionIf, sectionThrew, send, typeText,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('검색 오타 대체 (10p-3 · F-07-02)')) { try {
    // 맞는 결과가 0건이면 제목의 낱말 유사도로 찾는다 — 덮개가 "비슷한 제목" 이라고 먼저 말하고 가장 닮은 것이 맨 위 · 누르면 열린다 · 맞는
    // 결과가 있으면 그 안내가 없다(정본 §3.9 [보강] 검색 오타 대체). 자기 데이터를 스스로 만든다(API). 표지는 숫자 대신 글자다 — 숫자가 든
    // 말은 다른 제목의 숫자(도장)와 비슷해 대체가 그것들을 데려온다. 앞 판들이 같은 머리의 페이지를 남겨도 표지가 같은 것은 이것뿐이다.
    const nonce = String(Date.now()).slice(-7).split('').map((d) => 'abcdefghij'[Number(d)]).join('')
    const title = `분기보고서 ${nonce}`
    const created = await readRes(await fetch(`${apiUrl}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title }) }))
    const pageId = created.body?.page?.id
    // 괄호로 감싼다 — 이 식을 `&&` 옆에 끼우는데, `&&` 와 `??` 를 괄호 없이 섞으면 문법 오류다
    const firstHit = `(document.querySelector('[data-testid="search-hit"]')?.dataset.pageId ?? null)`
    const view = () => evaluate(`JSON.stringify({ first: ${firstHit}, fuzzy: !!document.querySelector('[data-testid="search-fuzzy"]'),
        hits: document.querySelectorAll('[data-testid="search-hit"]').length, text: (document.querySelector('[data-testid="search-results"]')?.textContent ?? '').slice(0, 120) })`)
    const ask = async (query) => {
      await evaluate(`(() => { const el = document.querySelector('[data-testid="search-input"]'); el?.focus(); el?.select() })()`)
      await typeText(query)
    }

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
    await waitFor(`!!document.querySelector('[data-testid="sidebar-workspace-switcher"]')`, 15000)
    await openSearchOverlay()
    await ask(`분기보고사 ${nonce}`)
    // 막 띄운 서버의 첫 검색은 느릴 수 있다(10p-1 의 첫 판) — 15초
    const shown = typeof pageId === 'string'
      && (await waitFor(`!!document.querySelector('[data-testid="search-fuzzy"]') && ${firstHit} === ${JSON.stringify(pageId)}`, 15000))
    check('★ 맞는 결과가 없으면 비슷한 제목을 보여 준다 — 그렇다고 먼저 말하고 가장 닮은 것이 맨 위', shown,
      JSON.stringify({ created: created.status, pageId, view: JSON.parse(await view()) }))

    await clickSelector(`[data-testid="search-hit"][data-page-id="${pageId}"]`)
    check('누르면 그 페이지가 열린다',
      await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}/${pageId}`)}`, 15000), await evaluate('location.pathname'))

    await openSearchOverlay()
    await ask(title)
    const exact = await waitFor(`${firstHit} === ${JSON.stringify(pageId)} && document.querySelectorAll('[data-testid="search-hit"]').length === 1
        && !document.querySelector('[data-testid="search-fuzzy"]')`, 15000)
    check('★ 맞는 결과가 있으면 비슷한 제목의 안내가 없다', exact, await view())
    await key('Escape')
  } catch (thrown) { await sectionThrew(thrown) } }
}
