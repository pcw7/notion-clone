export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, evaluate, key, openSearchOverlay, readRes, searchHitIds, sectionIf, sectionThrew, send,
    textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('속성 값으로 행 찾기 (PS-1 · F-07-01)')) { try {
    // 검색 덮개에서 데이터베이스 행을 텍스트 속성에 적은 말로 찾는다 — 스니펫이 그 말을 보인다 · 누르면 그 행이 열린다 · 값을 고치면 옛 말로는
    // 안 나온다. 자기 데이터를 스스로 만든다(API).
    const x = String(Date.now()).slice(-7)
    const created = (await readRes(await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `속성검색표${x}` }) }))).body?.database
    const schema = (await readRes(await fetch(`${apiUrl}/data-sources/${created?.dataSourceId}/properties`, { headers: authed }))).body?.schema
    const titleId = (schema?.properties ?? []).find((p) => p.type === 'title')?.id
    const memoId = (await readRes(await fetch(`${apiUrl}/data-sources/${created?.dataSourceId}/properties`, {
      method: 'POST', headers: authed, body: JSON.stringify({ name: '메모', type: 'rich_text' }),
    }))).body?.property?.id
    const cells = (title, memo) => [
      { propertyId: titleId, value: { type: 'title', title: [textRun(title)] } },
      { propertyId: memoId, value: { type: 'rich_text', rich_text: memo === '' ? [] : [textRun(memo)] } },
    ]
    const oldWord = `옛속성말${x}`
    const newWord = `새속성말${x}`
    const row = (await readRes(await fetch(`${apiUrl}/views/${created?.defaultViewId}/rows`, {
      method: 'POST', headers: authed, body: JSON.stringify({ cells: cells(`속성행${x}`, `거래처 메모는 ${oldWord} 이다`) }),
    }))).body?.row?.id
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
    await ask(oldWord)
    check('★ 텍스트 속성에 적은 말로 그 행이 나온다', typeof row === 'string' && (await onlyHit(row)), JSON.stringify({ row, hits: await searchHitIds() }))
    const hitText = await evaluate(`document.querySelector('[data-testid="search-hit"][data-page-id="${row}"]')?.textContent ?? ''`)
    check('스니펫이 속성 값의 그 자리를 보인다', hitText.includes(oldWord), hitText)

    await clickSelector(`[data-testid="search-hit"][data-page-id="${row}"]`)
    check('★ 누르면 그 행이 열린다',
      await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}/${row}`)} && (document.body?.textContent ?? '').includes(${JSON.stringify(`속성행${x}`)})`, 15000),
      await evaluate('location.pathname'))

    const patched = await readRes(await fetch(`${apiUrl}/rows/${row}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ cells: cells(`속성행${x}`, `거래처 메모는 ${newWord} 이다`) }) }))
    await openSearchOverlay()
    await ask(newWord)
    const foundNew = await onlyHit(row)
    await ask(oldWord)
    // 옛 말로는 맞는 결과가 없다 — 결과 없음이거나 오타 대체(10p-3)의 안내(대체는 응답에서만 서므로 앞 질의의 결과가 남은 것과 가른다)
    const goneOld = await waitFor(`(!!document.querySelector('[data-testid="search-empty"]') || !!document.querySelector('[data-testid="search-fuzzy"]'))
        && ![...document.querySelectorAll('[data-testid="search-hit"]')].some((e) => (e.textContent ?? '').includes(${JSON.stringify(oldWord)}))`, 8000)
    check('★ 값을 고치면 새 말로 찾고 옛 말로는 맞는 결과가 없다', patched.status === 200 && foundNew && goneOld,
      JSON.stringify({ patched: patched.status, foundNew, goneOld, hits: await searchHitIds() }))
    await key('Escape')
  } catch (thrown) { await sectionThrew(thrown) } }
}
