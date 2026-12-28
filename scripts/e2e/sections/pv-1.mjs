export default async function run(e2e) {
  const { api, BASE, check, evaluate, sectionIf, sectionThrew, send, textRun, waitFor } = e2e

  if (sectionIf('공개 화면의 뷰 — 목록 · 갤러리 · 보드 (PV-1 · F-06-08)')) { try {
    // 첫 뷰의 레이아웃대로 — 보드(선택으로 묶음: 옵션 순서의 열 · 없음 열) · 갤러리 · 목록. 다중 선택으로 묶은 보드는 표(날짜 · 숫자 · 글은 PV-6). 고르는 행은 어느 모양이든 같다
    // (필터 밖의 행 · 템플릿은 어디에도 없다). 카드 · 줄은 그 행의 공개 주소로 간다. 공개 화면은 세션을 읽지 않는다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `공개 뷰 ${stamp}` })).body.database
    const view = db.defaultViewId
    const score = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '점수', type: 'number' })).body.property.id
    const stage = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })).body.property.id
    const tags = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '태그', type: 'multi_select' })).body.property.id
    const doing = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options`, { name: '진행 중' })).body.option.id
    const done = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options`, { name: '끝' })).body.option.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const row = (title, n, option) => api('POST', `/views/${view}/rows`, {
      cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        { propertyId: score, value: { type: 'number', number: n } },
        ...(option === null ? [] : [{ propertyId: stage, value: { type: 'select', select: { id: option } } }]),
      ],
    })
    const ids = {}
    for (const [t, n, o] of [['가', 5, doing], ['나', 20, doing], ['다', 30, done], ['라', 40, null]]) ids[t] = (await row(t, n, o)).body.row.id
    await api('POST', `/data-sources/${db.dataSourceId}/templates`, { title: '숨은 양식' })
    // 점수 > 15 · 내림차순 → 라 · 다 · 나 (가는 필터 밖)
    await api('PATCH', `/views/${view}`, { filter: { property_id: score, operator: 'greater_than', value: 15 }, sorts: [{ property_id: score, direction: 'desc' }] })
    const token = (await api('PUT', `/pages/${db.id}/publish`)).body?.token
    check('PV-1 · 데이터베이스를 게시한다 — 토큰', typeof token === 'string', String(token))

    const patched = await api('PATCH', `/views/${view}`, { type: 'board', groupBy: { property_id: stage } })
    check('PV-1 · 첫 뷰를 단계로 묶은 보드로 바꾼다', patched.status === 200, JSON.stringify(patched.body).slice(0, 200))

    // 공개 화면 — 늘 새로 연다(수화 전에 읽는 서버 그림)
    const openPublic = async (path = '') => send('Page.navigate', { url: `${BASE}/p/${token}${path}` })
    const columnsJs = `[...document.querySelectorAll('[data-testid="public-board-column"]')].map((c) => (c.getAttribute('data-group') || '(없음)') + ':' + [...c.querySelectorAll('[data-testid="public-card"] a')].map((a) => a.textContent.trim()).join('/')).join('|')`
    const wantColumns = `(없음):라|${doing}:나|${done}:다`
    await openPublic()
    check('★ 공개 보드 — 열은 옵션 순서(없음 · 진행 중 · 끝) · 카드는 같은 행 순서 · 필터 밖의 행은 없다',
      await waitFor(`${columnsJs} === ${JSON.stringify(wantColumns)}`, 15000), await evaluate(columnsJs))
    const heads = await evaluate(`[...document.querySelectorAll('[data-testid="public-board-column"] .pub-board-head')].map((h) => h.textContent.replace(/\\s+/g, ' ').trim()).join(',')`)
    check('보드 열 머리 — 없음 · 진행 중 · 끝', heads === '없음 1,진행 중 1,끝 1', heads)
    check('보드는 보드 상자 안에 서고 표는 없다', await evaluate(`!!document.querySelector('[data-testid="public-db-board"]') && !document.querySelector('.pub-db-table')`))

    const cardHref = await evaluate(`document.querySelector('[data-testid="public-board-column"][data-group="${done}"] [data-testid="public-card"] a')?.getAttribute('href') ?? '(링크 없음)'`)
    check('★ 카드는 그 행의 공개 주소로 간다', cardHref === `/p/${token}/${ids['다']}`, cardHref)
    await send('Page.navigate', { url: `${BASE}${cardHref}` })
    check('★ 카드를 따라 열면 행의 공개 화면(속성 묶음 · 점수 30)',
      await waitFor(`(document.querySelector('[data-testid="public-row-properties"]')?.textContent ?? '').includes('30')`, 15000),
      await evaluate(`document.querySelector('[data-testid="public-row-properties"]')?.textContent ?? location.pathname`))

    // 갤러리
    await api('PATCH', `/views/${view}`, { type: 'gallery', groupBy: null })
    await openPublic()
    const cardsJs = `[...document.querySelectorAll('[data-testid="public-db-gallery"] [data-testid="public-card"] a')].map((a) => a.textContent.trim()).join(',')`
    check('★ 공개 갤러리 — 카드가 행 순서대로(라 · 다 · 나)', await waitFor(`${cardsJs} === '라,다,나'`, 15000), await evaluate(cardsJs))
    check('갤러리 카드에 보이는 속성이 든다(점수 40)', await evaluate(`(document.querySelector('[data-testid="public-db-gallery"] [data-testid="public-card"]')?.textContent ?? '').includes('40')`))

    // 목록
    await api('PATCH', `/views/${view}`, { type: 'list' })
    await openPublic()
    const linesJs = `[...document.querySelectorAll('[data-testid="public-db-list"] [data-testid="public-db-row"] a')].map((a) => a.textContent.trim()).join(',')`
    check('★ 공개 목록 — 줄이 행 순서대로(라 · 다 · 나) · 갤러리 상자는 없다',
      await waitFor(`${linesJs} === '라,다,나' && !document.querySelector('[data-testid="public-db-gallery"]')`, 15000), await evaluate(linesJs))
    check('목록 줄은 그 행의 공개 주소로 간다', await evaluate(`document.querySelector('[data-testid="public-db-list"] a')?.getAttribute('href')`) === `/p/${token}/${ids['라']}`)

    // 다중 선택으로 묶은 보드 → 표(날짜 · 숫자 · 글로 묶은 보드는 PV-6 이 그린다)
    await api('PATCH', `/views/${view}`, { type: 'board', groupBy: { property_id: tags } })
    await openPublic()
    const rowsJs = `[...document.querySelectorAll('.pub-db-table [data-testid="public-db-row-link"]')].map((a) => a.textContent.trim()).join(',')`
    check('★ 다중 선택으로 묶은 보드는 표로 그린다(보드 상자 없음 · 행은 같다)',
      await waitFor(`${rowsJs} === '라,다,나' && !document.querySelector('[data-testid="public-db-board"]')`, 15000),
      `${await evaluate(rowsJs)} · 보드 ${await evaluate(`!!document.querySelector('[data-testid="public-db-board"]')`)}`)

    await api('DELETE', `/pages/${db.id}/publish`)
  } catch (thrown) { await sectionThrew(thrown) } }
}
