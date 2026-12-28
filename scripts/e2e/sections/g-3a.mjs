export default async function run(e2e) {
  const {
    BASE, callJson, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, textRun, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('갤러리의 그룹 (G-3a · F-04-05 · F-04-04)')) { try {
    // 갤러리도 view.group_by 로 묶는다 — 그룹마다 한 덩이의 카드 격자(그 그룹의 카드만) · 그 그룹의 "새로 만들기"는 그 그룹의 값을 채운다 ·
    // 다른 곳의 변경을 따라온다(덩이들이 구독 하나를 나눠 쓴다). 정본 [보강 G-3]. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const made = (await callJson('POST', '/databases', { name: `갤러리 그룹 ${stamp}` })).database
    const status = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '상태', type: 'status' })).property.id
    const props = (await callJson('GET', `/data-sources/${made.dataSourceId}/properties`)).schema.properties
    const opt = Object.fromEntries(props.find((p) => p.id === status).options.map((o) => [o.name, o.id]))
    const titleProp = props.find((p) => p.type === 'title').id
    const rowOf = (title, option) => callJson('POST', `/views/${made.defaultViewId}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
      { propertyId: status, value: { type: 'status', status: { id: opt[option] } } },
    ] })
    for (const [title, option] of [['가', '진행 중'], ['나', '진행 중'], ['라', '완료']]) await rowOf(title, option)
    const gallery = (await callJson('POST', `/databases/${made.id}/views`, { type: 'gallery', name: '갤러리' })).view.id
    await callJson('PATCH', `/views/${gallery}`, { groupBy: { property_id: status, hide_empty: true } })
    const doing = `[data-testid="db-group"][data-group-key="${opt['진행 중']}"]`
    const done = `[data-testid="db-group"][data-group-key="${opt['완료']}"]`
    const cardsExpr = (chunk) => `[...document.querySelectorAll('${chunk} [data-testid="db-gallery-card"] [data-testid="db-gallery-card-title"]')].map((t) => t.textContent.trim()).join('')`
    const look = () => evaluate(`({ groups: document.querySelectorAll('[data-testid="db-group"]').length, doing: ${cardsExpr(doing)}, done: ${cardsExpr(done)},
        galleries: document.querySelectorAll('[data-testid="db-group"] [data-testid="db-gallery"]').length })`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${gallery}` })
    check('★ 갤러리가 그룹마다 한 덩이 — 그 그룹의 카드만(가나 · 라)',
      await waitFor(`document.querySelectorAll('[data-testid="db-group"]').length === 2 && ${cardsExpr(doing)} === '가나' && ${cardsExpr(done)} === '라'
          && document.querySelectorAll('[data-testid="db-group"] [data-testid="db-gallery"]').length === 2`, 15000), JSON.stringify(await look()))

    await waitHydrated(`${done} [data-testid="db-gallery-add"]`)
    await clickSelector(`${done} [data-testid="db-gallery-add"]`)
    await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-gallery-title-input'`, 8000)
    await typeText('바')
    await key('Enter')
    await waitFor(`${cardsExpr(done)} === '라바'`, 8000)
    await send('Page.reload', {})
    check('★ 그 그룹의 "새로 만들기"는 그 그룹의 값을 채운다 — 다시 열어도 그 덩이(라바)',
      await waitFor(`${cardsExpr(done)} === '라바' && ${cardsExpr(doing)} === '가나'`, 15000), JSON.stringify(await look()))

    await waitHydrated(`${doing} [data-testid="db-gallery-add"]`)
    await rowOf('사', '진행 중')
    check('다른 곳의 변경을 따라온다 — 진행 중 덩이에 카드가 선다(가나사)', await waitFor(`${cardsExpr(doing)} === '가나사'`, 15000), JSON.stringify(await look()))
  } catch (thrown) { await sectionThrew(thrown) } }
}
