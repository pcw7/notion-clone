export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, evaluate, key, openSearchOverlay, readRes, searchHitIds, sectionIf, sectionThrew, send,
    textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('전역 검색의 데이터베이스 행 (10p-1 · F-07-01)')) { try {
    // 검색 덮개에서 데이터베이스 행을 이름으로 찾는다 — 경로에 데이터베이스가 서고 누르면 그 행의 페이지가 열린다 · 이름을 바꾸면 새
    // 이름으로 · 같은 말의 템플릿은 나오지 않는다(R1). 자기 데이터를 스스로 만든다(API).
    const x = String(Date.now()).slice(-7)
    const dbName = `검색표${x}`
    const created = (await readRes(await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: dbName }) }))).body?.database
    const schema = (await readRes(await fetch(`${apiUrl}/data-sources/${created?.dataSourceId}/properties`, { headers: authed }))).body?.schema
    const titleId = (schema?.properties ?? []).find((p) => p.type === 'title')?.id
    const titleCells = (text) => [{ propertyId: titleId, value: { type: 'title', title: [textRun(text)] } }]
    const row = (await readRes(await fetch(`${apiUrl}/views/${created?.defaultViewId}/rows`, {
      method: 'POST', headers: authed, body: JSON.stringify({ cells: titleCells(`행검색${x} 첫이름`) }),
    }))).body?.row?.id
    const template = await readRes(await fetch(`${apiUrl}/data-sources/${created?.dataSourceId}/templates`, {
      method: 'POST', headers: authed, body: JSON.stringify({ title: `행검색${x} 틀` }),
    }))
    // 막 띄운 서버의 첫 검색은 느릴 수 있다(홀로 돌린 첫 판에서 8초 안에 오지 않았다) — 15초
    const onlyHit = (id) => waitFor(`(() => {
        const ids = [...document.querySelectorAll('[data-testid="search-hit"]')].map((e) => e.dataset.pageId)
        return ids.length === 1 && ids[0] === ${JSON.stringify(id)}
      })()`, 15000)
    const ask = async (query) => {
      await evaluate(`(() => { const el = document.querySelector('[data-testid="search-input"]'); el?.focus(); el?.select() })()`)
      await typeText(query)
    }

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
    await waitFor(`!!document.querySelector('[data-testid="sidebar-workspace-switcher"]')`, 15000)
    await openSearchOverlay()
    await ask(`행검색${x}`)
    const overlayState = () => evaluate(`JSON.stringify({ overlay: !!document.querySelector('[data-testid="search-overlay"]'),
        input: document.querySelector('[data-testid="search-input"]')?.value ?? null,
        results: (document.querySelector('[data-testid="search-results"]')?.textContent ?? '').slice(0, 120) })`)
    check('★ 데이터베이스 행을 이름으로 찾는다 — 같은 말의 템플릿은 나오지 않는다',
      typeof row === 'string' && template.status === 201 && (await onlyHit(row)),
      JSON.stringify({ hits: await searchHitIds(), template: template.status, row, state: JSON.parse(await overlayState()) }))
    const hitText = await evaluate(`document.querySelector('[data-testid="search-hit"][data-page-id="${row}"]')?.textContent ?? ''`)
    check('결과의 경로에 데이터베이스가 선다', hitText.includes(dbName), hitText)

    await clickSelector(`[data-testid="search-hit"][data-page-id="${row}"]`)
    check('★ 누르면 그 행의 페이지가 열린다',
      await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}/${row}`)} && (document.body?.textContent ?? '').includes(${JSON.stringify(`행검색${x} 첫이름`)})`, 15000),
      await evaluate('location.pathname'))

    // 이름 바꾸기(셀 고치기) — 새 이름으로 찾고 옛 이름으로는 찾지 않는다
    const renamed = await readRes(await fetch(`${apiUrl}/rows/${row}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ cells: titleCells(`행검색${x} 새이름`) }) }))
    await openSearchOverlay()
    await ask(`행검색${x} 새이름`)
    const foundNew = await onlyHit(row)
    await ask(`행검색${x} 첫이름`)
    // 옛 이름으로는 맞는 결과가 없다 — 결과 없음이거나 오타 대체(10p-3)의 안내가 선다(대체는 비슷한 새 이름을 보여 줄 수 있다 — 안내는
    // 대체의 응답에서만 서므로 앞 질의의 결과가 남은 것과 가른다). 어느 쪽이든 옛 이름의 결과는 없다
    const goneOld = await waitFor(`(!!document.querySelector('[data-testid="search-empty"]') || !!document.querySelector('[data-testid="search-fuzzy"]'))
        && ![...document.querySelectorAll('[data-testid="search-hit"]')].some((e) => (e.textContent ?? '').includes(${JSON.stringify(`행검색${x} 첫이름`)}))`, 8000)
    check('★ 이름을 바꾸면 새 이름으로 찾고 옛 이름으로는 맞는 결과가 없다', renamed.status === 200 && foundNew && goneOld,
      JSON.stringify({ renamed: renamed.status, foundNew, goneOld, hits: await searchHitIds() }))
    await key('Escape')
  } catch (thrown) { await sectionThrew(thrown) } }
}
