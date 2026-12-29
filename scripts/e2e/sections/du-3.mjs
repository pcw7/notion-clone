export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickSelector, ctx, databaseRef, evaluate, key, para, saveBody, sectionIf, sectionThrew, send, setDark, snap, src, textRun,
    typeText, waitFor, waitHydrated,
  } = e2e

  if (sectionIf('공개 데이터베이스 복제 (DU-3 · F-06-08)')) { try {
    // 표 · 보드가 든 페이지를 복제해 사본에서 두 탭이 보이고 칸을 고친다 → 게시한 데이터베이스에서 바로 복제 → 100줄 안내.
    // 받는 워크스페이스는 이 절에서 만들고 끝에 지운다. 게시도 해제한다.
    const { query } = await import(src('db/pool.ts'))
    const stamp = Date.now()
    const LINK = '[data-testid="public-duplicate-link"]'
    const SUBMIT = '[data-testid="public-duplicate-submit"]'
    const RADIO = '[data-testid="public-duplicate-workspace"]'
    const TAB = '[data-testid="db-view-tab"]'
    const workspaceName = `표를 받는 곳 ${stamp}`
    const published = []
    let target = null

    const open = async (path, selector) => {
      await send('Page.navigate', { url: `${BASE}${path}` })
      return waitFor(`location.pathname + location.search === ${JSON.stringify(path)} && !!document.querySelector('${selector}')`, 15000)
    }
    const publish = async (pageId) => {
      const res = await api('PUT', `/pages/${pageId}/publish`)
      published.push(pageId)
      await api('PATCH', `/pages/${pageId}/publish`, { allowDuplicate: true })
      return res.body.token
    }
    const addProperty = async (db, name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).body.property.id
    const titlePropertyIn = async (db) =>
      (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const addRow = (db, titleProperty, title, cells = []) =>
      api('POST', `/views/${db.defaultViewId}/rows`, {
        cells: [{ propertyId: titleProperty, value: { type: 'title', title: [textRun(title)] } }, ...cells],
      })
    const duplicateTo = async (token) => {
      await open(`/p/${token}/duplicate`, SUBMIT)
      await waitHydrated(`${RADIO}[value="${target}"]`)
      await clickSelector(`${RADIO}[value="${target}"]`)
      await waitFor(`document.querySelector('${SUBMIT}')?.disabled === false`, 5000)
      await clickSelector(SUBMIT)
    }
    const narrowFits = async (photo) => {
      await setDark(true)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await new Promise((resolve) => setTimeout(resolve, 400))
      const fits = await evaluate(`document.documentElement.scrollWidth <= innerWidth`)
      await snap(photo)
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
      return fits
    }

    try {
      // ── 원본 — 표 · 보드가 든 페이지(숨긴 열 하나) ──
      const root = (await api('POST', '/pages', { title: `표가 든 안내 ${stamp}` })).body.page.id
      const db = (await api('POST', `/pages/${root}/databases`, { name: `할 일 표 ${stamp}` })).body.database
      const titleProp = await titlePropertyIn(db)
      const memo = await addProperty(db, '메모', 'rich_text')
      const stage = await addProperty(db, '단계', 'select')
      const hiddenName = `숨긴열${stamp}`
      const hidden = await addProperty(db, hiddenName, 'rich_text')
      const option = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options`, { name: '진행' })).body.option.id
      await api('PATCH', `/views/${db.defaultViewId}`, { name: '전체 표' })
      const board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '단계 보드', groupBy: { property_id: stage } })).body.view.id
      await api('PATCH', `/views/${db.defaultViewId}/columns/${hidden}`, { visible: false })
      await api('PATCH', `/views/${board}/columns/${hidden}`, { visible: false })
      for (const [title, note] of [['첫 일', '적어 둔 메모'], ['둘째 일', '']]) {
        await addRow(db, titleProp, title, [
          { propertyId: memo, value: { type: 'rich_text', rich_text: [textRun(note)] } },
          { propertyId: hidden, value: { type: 'rich_text', rich_text: [textRun(`비밀값${stamp}`)] } },
          { propertyId: stage, value: { type: 'select', select: { id: option } } },
        ])
      }
      await saveBody(root, { blocks: [para('표 앞의 글'), databaseRef(db), para('표 뒤의 글')] })
      const token = await publish(root)

      const made = await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name: workspaceName }) })).json()
      target = made.workspaceId

      // ① 화면에서 복제 — 빠진 것이 없으니 바로 사본으로 간다
      await duplicateTo(token)
      const arrived = await waitFor(`location.pathname.startsWith('/w/${target}/') && location.pathname.split('/').length === 4`, 20000)
      const copyId = arrived ? String(await evaluate(`location.pathname.split('/')[3]`)) : null
      const tabs = () => evaluate(`[...document.querySelectorAll('${TAB}')].map((t) => t.textContent.trim())`)
      const tabbed = await waitFor(`document.querySelectorAll('${TAB}').length === 2`, 20000)
      const names = await tabs()
      check('★ 복제 — 사본 페이지 안의 데이터베이스에 표 · 보드 두 탭이 선다',
        arrived && tabbed && names[0].endsWith('전체 표') && names[1].endsWith('단계 보드'), JSON.stringify([copyId, names]))
      const headers = () => evaluate(`[...document.querySelectorAll('thead th[data-property-id]')].map((th) => th.textContent.trim())`)
      await waitFor(`document.querySelectorAll('thead th[data-property-id]').length === 3`, 10000)
      const shown = await headers()
      check('숨긴 열은 사본에 없다 — 열 셋', shown.length === 3 && !shown.some((t) => t.includes(hiddenName))
        && !(await evaluate(`document.body.textContent.includes(${JSON.stringify(`비밀값${stamp}`)})`)), JSON.stringify(shown))

      // ② 사본의 칸을 고친다
      const memoCell = `[...document.querySelectorAll('tbody tr[data-row-id] td[data-property-id]')].find((td) => td.textContent.trim() === '적어 둔 메모')`
      await waitFor(`!!(${memoCell})`, 10000)
      const marked = await evaluate(`(() => { const td = ${memoCell}; if (!td) return false; td.setAttribute('data-e2e-du3', '1'); td.scrollIntoView({ block: 'center' }); return true })()`)
      const CELL = 'td[data-e2e-du3="1"]'
      await waitHydrated(CELL)
      await clickSelector(CELL)
      await waitFor(`document.querySelector('${CELL}')?.getAttribute('aria-selected') === 'true'`, 5000)
      await key('Enter')
      const editing = await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 8000)
      await evaluate(`document.activeElement?.select?.()`)
      await typeText('사본에서 고친 메모')
      await key('Enter')
      const valuesIn = async (ws) =>
        JSON.stringify(await query(`SELECT v.text_value FROM page_property_value v JOIN block b ON b.id = v.page_id WHERE b.workspace_id = $1`, [ws]))
      let saved = ''
      for (let i = 0; i < 40 && !saved.includes('사본에서 고친 메모'); i++) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        saved = await valuesIn(target)
      }
      const original = await valuesIn(ctx.workspaceId)
      check('★ 사본의 칸을 고칠 수 있다 — 원본은 그대로',
        marked && editing && saved.includes('사본에서 고친 메모') && !saved.includes(`비밀값${stamp}`) && !original.includes('사본에서 고친 메모'),
        JSON.stringify([marked, editing, saved.slice(0, 300)]))
      await snap('du3-copy-table.png')

      // ③ 보드 탭
      await evaluate(`[...document.querySelectorAll('${TAB}')].find((t) => t.textContent.trim().endsWith('단계 보드'))?.click()`)
      const boarded = await waitFor(`[...document.querySelectorAll('[data-testid="db-board-card"]')].length === 2
          && [...document.querySelectorAll('[data-testid="db-board-column"]')].some((c) => c.textContent.includes('진행'))`, 10000)
      check('보드 탭 — 옮긴 옵션의 열에 카드가 선다', boarded,
        String(await evaluate(`document.querySelector('[data-testid="db-board"]')?.textContent ?? '(보드 없음)'`)))
      await snap('du3-copy-board-light.png')
      check('375px · 어두움 — 사본에 가로 넘침이 없다', await narrowFits('du3-copy-board-375-dark.png'))

      // ④ 게시한 데이터베이스에서 바로
      const solo = (await api('POST', '/databases', { name: `게시한 목록 ${stamp}`, privateTop: true })).body.database
      const soloTitle = await titlePropertyIn(solo)
      await addRow(solo, soloTitle, '목록의 한 줄')
      const soloToken = await publish(solo.id)
      const onPublic = await open(`/p/${soloToken}`, LINK)
      const href = await evaluate(`document.querySelector('${LINK}')?.getAttribute('href') ?? null`)
      await snap('du3-public-database-light.png')
      const publicFits = await narrowFits('du3-public-database-375-dark.png')
      check('★ 게시한 데이터베이스에도 `복제` 링크 — 375px 에서 가로 넘침이 없다', onPublic && href === `/p/${soloToken}/duplicate` && publicFits,
        JSON.stringify([onPublic, href, publicFits]))
      await duplicateTo(soloToken)
      const atDb = await waitFor(`location.pathname.startsWith('/w/${target}/db/')
          && [...document.querySelectorAll('[data-testid="db-table"] [data-row-id]')].some((e) => e.textContent.includes('목록의 한 줄'))`, 20000)
      check('★ 게시한 데이터베이스를 바로 복제 — 사본 데이터베이스가 열리고 행이 있다', atDb, String(await evaluate('location.pathname')))

      // ⑤ 여러 모양의 탭 — 달력 · 시간축 · 차트 · 지도 · 갤러리 · 목록이 사본에서도 그 모양으로 그려진다
      const many = (await api('POST', '/databases', { name: `여러 모양 ${stamp}`, privateTop: true })).body.database
      const manyTitle = await titlePropertyIn(many)
      const due = await addProperty(many, '기한', 'date')
      const kind = await addProperty(many, '종류', 'select')
      const spot = await addProperty(many, '곳', 'place')
      const kindOption = (await api('POST', `/data-sources/${many.dataSourceId}/properties/${kind}/options`, { name: '회의' })).body.option.id
      const today = new Date().toISOString().slice(0, 10)
      const shapes = [['calendar', 'db-calendar'], ['timeline', 'db-timeline'], ['chart', 'db-chart'], ['map', 'db-map'], ['gallery', 'db-gallery'], ['list', 'db-table']]
      for (const [type] of shapes) {
        const res = await api('POST', `/databases/${many.id}/views`, { type, name: `모양 ${type}`, ...(type === 'chart' ? { groupBy: { property_id: kind } } : {}) })
        if (res.status >= 300) check(`전제: ${type} 뷰`, false, JSON.stringify(res.body))
      }
      await addRow(many, manyTitle, '여러 모양의 줄', [
        { propertyId: due, value: { type: 'date', date: { start: today } } },
        { propertyId: kind, value: { type: 'select', select: { id: kindOption } } },
        { propertyId: spot, value: { type: 'place', place: { name: '시청', address: '', lat: 37.5663, lng: 126.9779 } } },
      ])
      await duplicateTo(await publish(many.id))
      check('전제: 여러 모양의 사본이 열린다', await waitFor(`location.pathname.startsWith('/w/${target}/db/') && document.querySelectorAll('${TAB}').length === 7`, 20000))
      for (const [type, testid] of shapes) {
        await clickSelector(`${TAB}:nth-of-type(1)`).catch(() => {})
        await evaluate(`[...document.querySelectorAll('${TAB}')].find((t) => t.textContent.trim().endsWith('모양 ${type}'))?.click()`)
        const content = type === 'chart' ? '회의' : type === 'map' ? null : '여러 모양의 줄'
        const drawn = await waitFor(`(() => { const e = document.querySelector('[data-testid="${testid}"]'); return !!e
          && [...document.querySelectorAll('${TAB}')].find((t) => t.getAttribute('aria-selected') === 'true' || t.getAttribute('aria-current'))?.textContent.trim().endsWith('모양 ${type}')
          && ${content === null ? `!!document.querySelector('[data-testid="db-map-pin"]')` : `e.textContent.includes('${content}')`} })()`, 12000)
        check(`★ 사본의 ${type} 탭이 그 모양으로 그려진다`, drawn, String(await evaluate(`(document.querySelector('main') ?? document.body).innerText.slice(0, 300)`)))
        await snap(`du3-shape-${type}.png`)
      }

      // ⑥ 101줄 — 처음 100줄 안내
      const big = (await api('POST', '/databases', { name: `긴 표 ${stamp}`, privateTop: true })).body.database
      const bigTitle = await titlePropertyIn(big)
      for (let i = 0; i < 101; i++) await addRow(big, bigTitle, `줄 ${i}`)
      const bigToken = await publish(big.id)
      await duplicateTo(bigToken)
      const resulted = await waitFor(`!!document.querySelector('[data-testid="public-duplicate-result"]')`, 30000)
      const result = await evaluate(`({ role: document.querySelector('[data-testid="public-duplicate-result"]')?.getAttribute('role'),
          text: document.querySelector('[data-testid="public-duplicate-result"] p')?.textContent,
          href: document.querySelector('[data-testid="public-duplicate-open"]')?.getAttribute('href') })`)
      check('★ 100줄을 넘는 표 — 결과에 알리고 `사본 열기` 는 데이터베이스로',
        resulted && result.role === 'status' && result.text === '데이터베이스를 복제했습니다. 데이터베이스 1개는 처음 100줄만 복제했습니다.'
          && (result.href ?? '').startsWith(`/w/${target}/db/`),
        JSON.stringify(result))
      await snap('du3-result-light.png')
      check('375px · 어두움 — 결과 화면에 가로 넘침이 없다', await narrowFits('du3-result-375-dark.png'))
      const rowsIn = (await query(
        `SELECT count(*)::int AS n FROM block r JOIN data_source s ON s.id = r.parent_id
          WHERE s.owner_database_id = $1 AND r.parent_type = 'data_source' AND r.lifecycle = 'live'`, [(result.href ?? '').split('/').pop() || null]))[0].n
      check('사본의 행은 100줄', rowsIn === 100, String(rowsIn))
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
      for (const pageId of published) await api('DELETE', `/pages/${pageId}/publish`)
      if (target !== null) {
        await fetch(`${BASE}/api/workspaces/${target}`, { method: 'DELETE', headers: authed, body: JSON.stringify({ confirmName: workspaceName }) })
      }
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
