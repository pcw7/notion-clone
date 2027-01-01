import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, has, joinAs, key, pageErrors, sectionIf, sectionThrew, send,
    session, setDark, setSelect, snap, titlePropertyOf, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('관련 데이터베이스 탭의 필터 · 정렬 · 보이는 열 (LT-5 · F-16-08)')) { try {
    // 정본 [보강 LT-5]. 프로젝트 A(할 일 t1 점수 3 · t2 끝남 · t3 점수 2) · B(t4 끝남 · t5). 탭 메뉴에서 끝난 일 빼기 → 점수 차례 → 메모 열 끄기 —
    // 새로 읽어도 · 다른 행에서도 같다. 걸린 표시 · 새 행 · 못 고치는 사람에게는 메뉴가 없다 · 375px 에서 넘치지 않는다.
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const errorsBefore = pageErrors.length
    const stamp = Date.now()
    const projects = (await api('POST', '/databases', { name: `설정 프로젝트 ${stamp}` })).body.database
    const tasks = (await api('POST', '/databases', { name: `설정 할 일 ${stamp}` })).body.database
    const ds = tasks.dataSourceId
    const prop = async (name, type) => (await api('POST', `/data-sources/${ds}/properties`, { name, type })).body.property.id
    const done = await prop('끝', 'checkbox')
    const score = await prop('점수', 'number')
    const note = await prop('메모', 'rich_text')
    const twoWay = (await api('POST', `/data-sources/${ds}/relations`, { name: '프로젝트', targetDataSourceId: projects.dataSourceId, twoWay: { name: '할 일들' } })).body
    const Q = twoWay.property.id
    const P = twoWay.syncedPropertyId
    const pTitle = await titlePropertyOf(projects)
    const tTitle = await titlePropertyOf(tasks)
    const rowIn = async (db, titleProp, title, cells = []) =>
      (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }, ...cells] })).body.row.id
    const number = (n) => ({ propertyId: score, value: { type: 'number', number: n } })
    const checked = { propertyId: done, value: { type: 'checkbox', checkbox: true } }
    const rowA = await rowIn(projects, pTitle, '설정 A')
    const rowB = await rowIn(projects, pTitle, '설정 B')
    const t1 = await rowIn(tasks, tTitle, '할 일 t1', [number(3)])
    const t2 = await rowIn(tasks, tTitle, '할 일 t2', [checked, number(1)])
    const t3 = await rowIn(tasks, tTitle, '할 일 t3', [number(2)])
    const t4 = await rowIn(tasks, tTitle, '할 일 t4', [checked])
    const t5 = await rowIn(tasks, tTitle, '할 일 t5')
    for (const [row, to] of [[t1, rowA], [t2, rowA], [t3, rowA], [t4, rowB], [t5, rowB]]) await api('POST', `/rows/${row}/relations/${Q}`, { add: [to] })
    const tabs = `/data-sources/${projects.dataSourceId}/layout/tabs`
    const made = await api('POST', tabs, { version: '0', relationPropertyId: P })
    check('전제 — 탭이 서고 할 일 다섯이 이어졌다', made.status === 201 && [done, score, note, rowA, rowB, t5].every((x) => typeof x === 'string'), JSON.stringify(made.status))
    const tabId = made.body.tabId
    const savedTab = async () => (await api('GET', tabs)).body.tabs.find((t) => t.id === tabId)

    const PANEL = '[data-testid="layout-tab-panel"]'
    const ROWS = `${PANEL} [data-testid="db-table"] tbody tr[data-row-id]`
    const SETTINGS = '[data-testid="layout-tab-settings"]'
    const RULE = `${SETTINGS} [data-testid="db-filter-rule"]`
    const rowIds = () => evaluate(`[...document.querySelectorAll(${JSON.stringify(ROWS)})].map((e) => e.dataset.rowId)`)
    const rowsAre = (expected) => waitFor(`[...document.querySelectorAll(${JSON.stringify(ROWS)})].map((e) => e.dataset.rowId).join() === ${JSON.stringify(expected.join())}`, 15000)
    const heads = () => evaluate(`[...document.querySelectorAll(${JSON.stringify(`${PANEL} [data-testid="db-table"] thead th`)})].map((e) => e.innerText.trim())`)
    const applied = () => evaluate(`document.querySelector('[data-testid="layout-tab-applied"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`)
    const openTab = async (row) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${row}` })
      await waitHydrated('[data-testid="row-title"]', 20000)
      await waitFor(`!!document.querySelector('[data-testid="layout-tabs"]')`, 15000)
      await clickUntil('[data-testid="layout-tab"]', `!!document.querySelector('[data-testid="layout-tab-panel"]')`, 5, 4000)
      await waitFor(`!!document.querySelector(${JSON.stringify(`${PANEL} [data-testid="db-table"]`)})`, 15000)
    }
    const openPanel = async (kind) => {
      await waitHydrated('[data-testid="layout-tab-menu"]', 15000)
      await clickUntil('[data-testid="layout-tab-menu"]', `!!document.querySelector('[data-testid="layout-tab-menu-panel"]')`, 5, 3000)
      await clickSelector(`[data-testid="layout-tab-open-${kind}"]`)
      return waitFor(`!!document.querySelector('${SETTINGS} [role="dialog"]')`, 15000)
    }
    const closePanel = async () => {
      await clickSelector('[data-testid="layout-tab-settings-close"]')
      await waitFor(`!document.querySelector('${SETTINGS}')`, 5000)
    }

    await openTab(rowA)
    check('전제 — 탭에 A 의 할 일 셋 · 걸린 표시는 없다', (await rowsAre([t1, t2, t3])) && (await applied()) === null, JSON.stringify(await rowIds()))

    // 메뉴 · 고르기 창이 탭 줄에 잘리지 않고 눈에 보인다 — 항목 가운데의 맨 위 요소가 그 항목이다(스크롤하지 않고 잰다)
    const visibleItems = (testId) => evaluate(`[...document.querySelectorAll('[data-testid="${testId}"] [role="menuitem"]')].map((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })`)
    await waitHydrated('[data-testid="layout-tab-menu"]', 15000)
    await clickUntil('[data-testid="layout-tab-menu"]', `!!document.querySelector('[data-testid="layout-tab-menu-panel"]')`, 5, 3000)
    const items = await visibleItems('layout-tab-menu-panel')
    check('★ 탭 메뉴의 항목 일곱이 모두 보인다(탭 줄에 잘리지 않는다)', items.length === 7 && items.every(Boolean), JSON.stringify(items))
    await key('Escape')
    await clickSelector('[data-testid="layout-tab-add"]')
    await waitFor(`!!document.querySelector('[data-testid="layout-tab-option"]')`, 8000)
    const options = await visibleItems('layout-tab-picker')
    check('★ "+" 의 관계 고르기 창도 보인다', options.length > 0 && options.every(Boolean), JSON.stringify(options))
    await key('Escape')

    // ① 필터 — 끝난 일 빼기
    const filterOpen = await openPanel('filter')
    check('★ 메뉴의 "필터" — 패널이 서고 두 가지 말(모든 행 · 뺄 수 없는 조건)을 적는다',
      filterOpen && (await evaluate(`(() => { const t = document.querySelector('[data-testid="db-filter-panel"]')?.innerText ?? ''; return t.includes('모든 행의 이 탭에 적용됩니다') && t.includes('이 조건은 뺄 수 없습니다') })()`)))
    check('자동 조건은 패널에 줄로 서지 않는다', (await evaluate(`document.querySelectorAll('${RULE}').length`)) === 0)
    await clickSelector(`${SETTINGS} [data-testid="db-filter-add"]`)
    await waitFor(`!!document.querySelector('${RULE}')`, 5000)
    await setSelect(`${RULE} select[aria-label="필터 속성"]`, done)
    await waitFor(`!!document.querySelector('${RULE} select[data-testid="db-filter-value"]')`, 5000)
    // "같지 않음 · 체크됨" — 체크한 적 없는 칸(셀이 없다)도 남는다("같음 · 체크 안 됨" 은 적힌 칸만 맞는 지금의 규칙이다)
    await setSelect(`${RULE} select[aria-label="필터 조건"]`, 'does_not_equal')
    check('★ 끝난 일을 빼면 행이 준다 · 패널은 그대로 열려 있다', (await rowsAre([t1, t3])) && (await has('[data-testid="db-filter-panel"]')), JSON.stringify(await rowIds()))
    check('★ 걸린 표시 "필터 1"', await waitFor(`document.querySelector('[data-testid="layout-tab-applied"]')?.innerText.trim() === '필터 1'`, 8000), String(await applied()))
    await snap('lt5_filter.png')
    await key('Escape')
    check('★ Esc 로 패널을 닫고 포커스는 탭 메뉴 단추로', (await waitFor(`!document.querySelector('${SETTINGS}')`, 5000)) && (await evaluate(`document.activeElement?.dataset.testid === 'layout-tab-menu'`)))

    // ② 정렬 — 점수 오름차순
    await openPanel('sort')
    await clickSelector(`${SETTINGS} [data-testid="db-sort-add"]`)
    await waitFor(`!!document.querySelector('${SETTINGS} [data-testid="db-sort-rule"]')`, 5000)
    await setSelect(`${SETTINGS} select[aria-label="정렬 속성"]`, score)
    check('★ 정렬하면 차례가 바뀐다(점수 2 → 3)', await rowsAre([t3, t1]), JSON.stringify(await rowIds()))
    check('★ 걸린 표시 "필터 1 · 정렬 1"', await waitFor(`document.querySelector('[data-testid="layout-tab-applied"]')?.innerText.replace(/\\s+/g, ' ').trim() === '필터 1 · 정렬 1'`, 8000), String(await applied()))
    await snap('lt5_sort.png')
    await closePanel()

    // ③ 표시를 눌러 패널 · 보이는 속성
    await clickSelector('[data-testid="layout-tab-applied-filter"]')
    check('★ 걸린 표시를 누르면 그 패널이 열린다(저장된 조건 한 줄)', (await waitFor(`!!document.querySelector('${RULE}')`, 10000)) && (await evaluate(`document.querySelectorAll('${RULE}').length`)) === 1)
    await closePanel()
    await openPanel('columns')
    const COLUMN = (id) => `${SETTINGS} [data-testid="layout-tab-column"][data-property-id="${id}"]`
    await snap('lt5_columns.png')
    check('★ 대상 표의 속성마다 스위치 — 이름은 끌 수 없다',
      (await evaluate(`document.querySelectorAll('${SETTINGS} [role="switch"]').length`)) === 5 &&
        (await evaluate(`document.querySelector('${COLUMN(tTitle)}')?.getAttribute('aria-disabled') === 'true'`)))
    await clickSelector(COLUMN(tTitle))
    await clickSelector(COLUMN(note))
    const noteGone = () => waitFor(`![...document.querySelectorAll(${JSON.stringify(`${PANEL} [data-testid="db-table"] thead th`)})].some((e) => e.innerText.includes('메모'))`, 15000)
    check('★ 메모 열을 끄면 표에서 빠진다 · 이름 열은 남는다', (await noteGone()) && (await heads()).length > 0 && (await rowsAre([t3, t1])), JSON.stringify(await heads()))
    check('스위치도 꺼져 있다', (await evaluate(`document.querySelector('${COLUMN(note)}')?.getAttribute('aria-checked') === 'false'`)))
    await closePanel()

    // ④ 새로 읽어도 · 다른 행에서도
    await openTab(rowA)
    check('★ 새로 읽어도 걸러지고 · 정렬되고 · 열이 빠진 채다', (await rowsAre([t3, t1])) && (await noteGone()), JSON.stringify([await rowIds(), await heads()]))
    await openTab(rowB)
    check('★ 다른 행(B)의 탭에도 같은 설정 — 끝난 t4 는 빠지고 메모 열이 없다', (await rowsAre([t5])) && (await noteGone()) && (await applied()) === '필터 1 · 정렬 1', JSON.stringify([await rowIds(), await applied()]))

    // ⑤ 새 행 — 조건이 값을 정하면 채워져 남고, 못 정하는 조건이면 만든 화면에만 남는다(데이터베이스 표와 같다)
    await openTab(rowA)
    await rowsAre([t3, t1])
    await waitHydrated(`${PANEL} [data-testid="layout-tab-new-row"]`, 15000)
    await clickSelector(`${PANEL} [data-testid="layout-tab-new-row"]`)
    await waitFor(`document.querySelectorAll(${JSON.stringify(ROWS)}).length === 3`, 15000)
    const filled = (await rowIds()).find((id) => id !== t1 && id !== t3)
    await openTab(rowA)
    check('★ "끝 ≠ 체크됨" 에서 만든 행은 새로 읽어도 남는다', await waitFor(`!!document.querySelector(${JSON.stringify(`${PANEL} tr[data-row-id="${filled}"]`)})`, 15000), JSON.stringify(await rowIds()))
    const version = (await api('GET', tabs)).body.version
    const narrowed = await api('PATCH', `${tabs}/${tabId}`, { version, filter: { property_id: note, operator: 'is_not_empty' }, sorts: [] })
    await openTab(rowA)
    check('맞는 행이 없으면 "조건에 맞는 관련 항목이 없습니다"', narrowed.status === 200 && (await waitFor(`document.querySelector('[data-testid="layout-tab-empty"]')?.innerText.includes('조건에 맞는')`, 10000)))
    await waitHydrated(`${PANEL} [data-testid="layout-tab-new-row"]`, 15000)
    await clickSelector(`${PANEL} [data-testid="layout-tab-new-row"]`)
    await waitFor(`document.querySelectorAll(${JSON.stringify(ROWS)}).length === 1`, 15000)
    await sleep(2500)
    check('★ 조건 밖의 새 행은 만든 화면에 남는다', (await rowIds()).length === 1, JSON.stringify(await rowIds()))
    await openTab(rowA)
    check('★ 새로 읽으면 조건 밖의 행은 없다', await waitFor(`!!document.querySelector('[data-testid="layout-tab-empty"]')`, 10000), JSON.stringify(await rowIds()))

    // ⑥ 좁은 화면 · 어두운 화면
    const back = (await api('GET', tabs)).body.version
    await api('PATCH', `${tabs}/${tabId}`, { version: back, filter: { property_id: done, operator: 'does_not_equal', value: true }, sorts: [{ property_id: score, direction: 'asc' }] })
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await openTab(rowA)
      await evaluate(`document.querySelector('[data-testid="layout-tabs"]').scrollIntoView()`)
      await snap('lt5_375_applied.png')
      await waitHydrated('[data-testid="layout-tab-menu"]', 15000)
      await clickUntil('[data-testid="layout-tab-menu"]', `!!document.querySelector('[data-testid="layout-tab-menu-panel"]')`, 5, 3000)
      const narrowMenu = await evaluate(`(() => { const r = document.querySelector('[data-testid="layout-tab-menu-panel"]').getBoundingClientRect(); return { left: r.left, right: r.right, view: window.innerWidth } })()`)
      check('★ 375px — 탭 메뉴가 화면 안에 선다', narrowMenu.left >= 0 && narrowMenu.right <= narrowMenu.view, JSON.stringify(narrowMenu))
      await snap('lt5_375_menu.png')
      await key('Escape')
      for (const kind of ['filter', 'columns']) {
        await openPanel(kind)
        await waitFor(`!!document.querySelector('${kind === 'filter' ? RULE : `${SETTINGS} [role="switch"]`}')`, 10000)
        const box = await evaluate(`(() => { const r = document.querySelector('${SETTINGS} [role="dialog"]').getBoundingClientRect(); return { left: r.left, right: r.right, doc: document.documentElement.scrollWidth, view: window.innerWidth } })()`)
        check(`★ 375px — ${kind} 패널이 화면을 넘지 않는다`, box.left >= 0 && box.right <= box.view && box.doc <= box.view, JSON.stringify(box))
        await snap(`lt5_375_${kind}.png`)
        await closePanel()
      }
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
    try {
      await setDark(true)
      await openTab(rowA)
      await waitHydrated('[data-testid="layout-tab-menu"]', 15000)
      await clickUntil('[data-testid="layout-tab-menu"]', `!!document.querySelector('[data-testid="layout-tab-menu-panel"]')`, 5, 3000)
      await snap('lt5_dark_menu.png')
      await key('Escape')
      await openPanel('filter')
      await waitFor(`!!document.querySelector('${RULE}')`, 10000)
      await snap('lt5_dark_filter.png')
      await closePanel()
      await openPanel('columns')
      await snap('lt5_dark_columns.png')
      await closePanel()
    } finally {
      await setDark(false)
    }
    await openTab(rowA)
    await waitHydrated('[data-testid="layout-tab-menu"]', 15000)
    await clickUntil('[data-testid="layout-tab-menu"]', `!!document.querySelector('[data-testid="layout-tab-menu-panel"]')`, 5, 3000)
    await snap('lt5_menu.png')
    await key('Escape')

    // ⑦ 레이아웃을 못 고치는 사람 — 메뉴가 없고 걸린 표시는 글뿐
    const mate = await joinAs(workspaceId, await createUser(`탭 설정 읽기 ${stamp}`), 'member')
    for (const body of [
      { action: 'grant', principal: { type: 'user', id: e2e.ctx.userId }, level: 'full_access' },
      { action: 'revoke', principal: { type: 'workspace_everyone' } },
      { action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' },
    ]) await api('POST', `/pages/${projects.id}/access`, body)
    try {
      await browseAs(mate.token)
      await openTab(rowA)
      await waitFor(`!!document.querySelector('[data-testid="layout-tab-applied"]')`, 15000)
      check('★ 못 고치는 사람 — 탭 메뉴가 없고 걸린 표시는 글뿐(누를 단추 없음)',
        !(await has('[data-testid="layout-tab-menu"]')) && !(await has('[data-testid="layout-tab-applied"] button')) && (await applied()) === '필터 1 · 정렬 1', String(await applied()))
    } finally {
      await browseAs(session)
    }

    const kept = await savedTab()
    check('저장된 것은 사용자 몫만(자동 조건은 돌려주지 않는다)', kept.filter.property_id === done, JSON.stringify(kept.filter))
    check('★ 콘솔 오류가 없다', pageErrors.length === errorsBefore, JSON.stringify(pageErrors.slice(errorsBefore)).slice(0, 400))
  } catch (thrown) { await sectionThrew(thrown) } }
}
