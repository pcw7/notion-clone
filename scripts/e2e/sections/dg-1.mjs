export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, createUser, ctx, evaluate, joinAs, key, sectionIf, sectionThrew, send, session, setDark, snap, textRun,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('대시보드의 전체 필터 (DG-1 · F-13-11)')) { try {
    // 필터 하나로 여러 위젯을 함께 좁힌다 — 속성이 있는 위젯(표 · 보드)만 좁혀지고 없는 위젯(다른 소스의 차트)은 힌트를 단다. 키보드로 걸면
    // 나만의 것 · 새로 받아도 남는다 · 동료는 그대로 · "모두에게 저장" 하면 동료도("나" 는 보는 사람마다) · 초기화 · "전체로 열기" 의 안내 줄.
    // 자기 데이터를 스스로 만든다.
    const stamp = Date.now()
    const mate = await joinAs(workspaceId, await createUser(`필터 동료 ${stamp}`), 'member')
    const titleOf = async (viewId) => (await api('GET', `/views/${viewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId

    /** 분야(선택)가 있는 표 — `rows` 는 [제목, 분야, 담당 id | null]. */
    const source = async (name, options, rows, withOwner) => {
      const db = (await api('POST', '/databases', { name: `${name}${stamp}` })).body.database
      const ds = db.dataSourceId
      const title = await titleOf(db.defaultViewId)
      const field = (await api('POST', `/data-sources/${ds}/properties`, { name: '분야', type: 'select' })).body.property.id
      const owner = withOwner ? (await api('POST', `/data-sources/${ds}/properties`, { name: '담당', type: 'people' })).body.property.id : null
      const ids = {}
      for (const option of options) ids[option] = (await api('POST', `/data-sources/${ds}/properties/${field}/options`, { name: option })).body.option.id
      for (const [text, value, person] of rows) {
        await api('POST', `/views/${db.defaultViewId}/rows`, {
          cells: [
            { propertyId: title, value: { type: 'title', title: [textRun(text)] } },
            { propertyId: field, value: { type: 'select', select: { id: ids[value] } } },
            ...(person === null ? [] : [{ propertyId: owner, value: { type: 'people', people: [{ id: person }] } }]),
          ],
        })
      }
      return { db, ds }
    }
    const main = await source('전체필터그릇', ['웹', '앱'], [['일1', '웹', ctx.userId], ['일2', '앱', null], ['일3', '웹', mate.userId]], true)
    const other = await source('전체필터원본', ['웹', '운영'], [['남1', '웹', null], ['남2', '운영', null]], false)
    const db = main.db
    await api('POST', `/databases/${db.id}/linked-sources`, { dataSourceId: other.db.dataSourceId })
    const dash = (await api('POST', `/databases/${db.id}/views`, { type: 'dashboard', name: `전체필터${stamp}` })).body.view.id
    const addWidget = async (body) => (await api('POST', `/views/${dash}/dashboard/widgets`, body)).body.widgetId
    const tableW = await addWidget({ dataSourceId: main.ds, type: 'table' })
    const boardW = await addWidget({ dataSourceId: main.ds, type: 'board', row: 0 })
    const chartW = await addWidget({ dataSourceId: other.ds, type: 'chart' })

    const URL = `${BASE}/w/${workspaceId}/db/${db.id}?v=${dash}`
    const W = (id) => `[data-testid="db-widget"][data-widget-id="${id}"]`
    const settled = `document.querySelectorAll('[data-testid="db-widget"]').length === 3 && !document.querySelector('[data-testid="db-widget-loading"]')`
    const shapeJs = `JSON.stringify([
      document.querySelectorAll('${W(tableW)} [data-testid="db-table"] tbody [data-testid="db-row-title"]').length,
      document.querySelectorAll('${W(boardW)} [data-testid="db-board-card"]').length,
      document.querySelectorAll('${W(chartW)} [data-testid="chart-mark"]').length,
    ])`
    const shape = () => evaluate(shapeJs)
    // 셋째 수는 차트의 막대 — 선택지 둘과 "없음" 까지 셋이고, 전체 필터가 걸려도 그대로다.
    const shows = ([table, board]) => waitFor(`${settled} && ${shapeJs} === '${JSON.stringify([table, board, 3])}'`, 15000)
    const hint = (id) => evaluate(`document.querySelector('${W(id)} [data-testid="db-widget-filter-hint"]')?.textContent ?? null`)
    const band = `document.querySelector('[data-testid="db-personal"]')?.textContent ?? ''`
    const chips = `[...document.querySelectorAll('[data-testid="db-filter-chip"]')].map((c) => c.textContent).join('|')`

    const open = async () => {
      await send('Page.navigate', { url: URL })
      await waitFor(settled, 20000)
      await waitHydrated('[data-testid="db-filter-button"]', 15000)
    }
    const focus = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e?.focus(); return document.activeElement === e })()`)
    /** 초점을 두고 Enter — 단추는 글자(\r)가 실린 keyDown 이어야 눌린다. */
    const press = async (selector) => {
      await waitFor(`!!document.querySelector(${JSON.stringify(selector)})`, 5000)
      await focus(selector)
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...enter })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
    }

    await open()
    check('★ 대시보드에 "필터" 단추가 선다 — 정렬 · 속성은 없다 · 처음에는 모두 보인다',
      (await shows([3, 3])) && !(await evaluate(`!!document.querySelector('[data-testid="db-sort-button"], [data-testid="db-properties-button"]')`)),
      await shape())

    // 키보드로 — 필터 → 규칙 더하기 → 속성(↓) → 값 → "나"
    await press('[data-testid="db-filter-button"]')
    await press('[data-testid="db-filter-add"]')
    const PROPERTY = '[data-testid="db-filter-rule"] select[aria-label="필터 속성"]'
    await waitFor(`!!document.querySelector('${PROPERTY}')`, 5000)
    const optionText = await evaluate(`[...document.querySelector('${PROPERTY}').options].map((o) => o.textContent).join('|')`)
    check('★ 속성은 이름 · 타입으로 합친 것 — 옆에 "위젯 3개 중 N개"',
      optionText.includes('담당 · 위젯 3개 중 2개') && optionText.includes('분야 · 위젯 3개 중 3개'), optionText)
    await focus(PROPERTY)
    for (let i = 0; i < 8 && (await evaluate(`document.querySelector('${PROPERTY}').value`)) !== 'people:담당'; i += 1) await key('ArrowDown')
    check('키보드(↓)로 속성 "담당" 을 고른다', (await evaluate(`document.querySelector('${PROPERTY}').value`)) === 'people:담당')
    await press('[data-testid="db-filter-value"]')
    await press('[data-testid="db-filter-me"]')
    check('★ 표 · 보드는 좁혀지고(1행) 담당이 없는 차트는 그대로다',
      await shows([1, 1]), await shape())
    check('★ 차트 위젯 머리에 "속성이 없어" 힌트 · 나머지에는 없다',
      (await hint(chartW)) === `'담당' 속성이 없어 필터가 걸리지 않습니다` && (await hint(tableW)) === null && (await hint(boardW)) === null,
      JSON.stringify([await hint(tableW), await hint(boardW), await hint(chartW)]))
    check('★ "나만 보는 필터" · 칩', (await evaluate(band)).includes('나만 보는 필터') && (await evaluate(chips)).includes('담당'), await evaluate(chips))
    await key('Escape')
    await snap('dg1-light.png')

    await open()
    check('★ 새로 받아도 남는다', (await shows([1, 1])) && (await evaluate(band)).includes('나만 보는 필터'), await shape())

    try {
      await browseAs(mate.token)
      await open()
      check('★ 동료는 그대로다', (await shows([3, 3])) && (await evaluate(chips)) === '', await shape())
    } finally {
      await browseAs(session)
    }

    await open()
    await press('[data-testid="db-personal-publish"]')
    check('★ "모두에게 저장" — 띠가 사라진다', await waitFor(`!document.querySelector('[data-testid="db-personal"]') && ${chips} !== ''`, 10000), await evaluate(band))
    try {
      await browseAs(mate.token)
      await open()
      check('★ 동료도 좁혀진다 — "나" 는 보는 사람(동료의 행 1)', await shows([1, 1]), await shape())
    } finally {
      await browseAs(session)
    }

    // 되돌리기 — 규칙을 지우면 나만의 것 · 초기화로 공유 것
    await open()
    await press('[data-testid="db-filter-button"]')
    await press('[data-testid="db-filter-remove"]')
    check('규칙을 지우면 나만 전부 본다', (await shows([3, 3])) && (await evaluate(band)).includes('나만 보는 필터'), await shape())
    await key('Escape')
    await press('[data-testid="db-personal-reset"]')
    check('★ 초기화 — 공유 필터로 돌아간다', (await shows([1, 1])) && (await waitFor(`!document.querySelector('[data-testid="db-personal"]')`, 5000)), await shape())

    // 전체로 열기 — 걸린 채 · 안내 줄
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?view=${tableW}` })
    const noted = await waitFor(`!!document.querySelector('[data-testid="db-dashboard-filter-note"]')
      && document.querySelectorAll('[data-testid="db-table"] tbody [data-testid="db-row-title"]').length === 1`, 15000)
    check('★ "전체로 열기" — 전체 필터가 걸린 채이고 안내 줄 · 위젯의 칩에는 섞이지 않는다 · 대시보드 링크',
      noted && (await evaluate(chips)) === ''
        && (await evaluate(`document.querySelector('[data-testid="db-dashboard-filter-note"] a')?.getAttribute('href')`)) === `/w/${workspaceId}/db/${db.id}?v=${dash}`,
      JSON.stringify([noted, await evaluate(chips)]))
    await snap('dg1-full.png')

    // 사진 — 좁은 화면 · 어두운 화면(패널을 연 채)
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await open()
      await shows([1, 1])
      const overflow = await evaluate(`document.documentElement.scrollWidth - window.innerWidth`)
      check('375px — 문서가 가로로 흐르지 않는다', overflow <= 0, String(overflow))
      await snap('dg1-375-light.png')
      await setDark(true)
      await press('[data-testid="db-filter-button"]')
      await waitFor(`!!document.querySelector('[data-testid="db-filter-rule"]')`, 5000)
      await snap('dg1-375-dark.png')
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
    }

    // 열어 둔 화면이 따라온다 — 동료가 자기 로그인으로 "모두에게 저장" 하는 동안 내 화면은 새로 받지 않는다
    const asMate = { ...authed, cookie: `nc_session=${mate.token}` }
    const publishByMate = async (value) => {
      const set = await api('PATCH', `/views/${dash}/personal`, { filter: { property_id: 'select:분야', operator: 'equals', value } }, asMate)
      const published = await api('POST', `/views/${dash}/personal`, undefined, asMate)
      return [set.status, published.status]
    }
    const titles = `[...document.querySelectorAll('[data-testid="db-table"] tbody [data-testid="db-row-title"]')].map((t) => t.textContent).join('|')`
    const titlesAre = (...expected) => waitFor(`(() => { const t = ${titles}; const e = ${JSON.stringify(expected)}; return t.split('|').length === e.length && e.every((x) => t.includes(x)) })()`, 15000)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?view=${tableW}` })
    await titlesAre('일1')
    await waitHydrated('[data-testid="db-filter-button"]', 15000)
    const first = await publishByMate('앱')
    check('★ "전체로 열기" 로 열어 둔 위젯 — 동료가 저장하면 새로 받지 않고 따라온다', await titlesAre('일2'),
      JSON.stringify([first, await evaluate(titles)]))

    // 대시보드 화면의 위젯은 변경을 구독하지 않는다(DB-1 ④ — 연 때의 판) — 다시 열면 새 값으로 선다
    const second = await publishByMate('웹')
    await open()
    check('대시보드를 다시 열면 위젯 · 필터 칩이 동료가 저장한 값', (await shows([2, 2])) && (await waitFor(`${chips}.includes('분야')`, 5000)),
      JSON.stringify([second, await shape(), await evaluate(chips)]))
  } catch (thrown) { await sectionThrew(thrown) } }
}
