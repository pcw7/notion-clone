import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, clickSelector, clickUntil, createUser, ctx, evaluate, has, joinAs, sectionIf, sectionThrew, send,
    session, titlePropertyOf, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('관련 데이터베이스 탭 — 탭 안의 새 행 · 사람 · 관계 · 롤업 열 · 피크 넘기기 · 만들 권한 (LT-3 · F-16-08)')) { try {
    // 정본 [보강 LT-3]. 준비(API): 프로젝트 ↔ 할 일 양방향 relation · 프로젝트 A · B · C · D · 할 일 b1(담당 · 참조 · 롤업 값이 있다 · B 의 것) · 탭 하나.
    // A(할 일 0개) → 탭 → "관련 항목이 없습니다" + "+ 새로 만들기" → 누르면 표에 새 행 · DB 에서 그 행의 relation = A · A 쪽에도 그 행 · 같은 틱의 두 번 누름은 하나만.
    // B → 사람 · 관계 · 롤업 열이 이름 · 제목 · 값으로 보인다. 대상 표를 읽기만 하는 멤버에게는 "+ 새로 만들기" 가 없다. 피크에서 빠르게 넘기면 중간 행의 탭 요청은 나가지 않는다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const stamp = Date.now()
    const projects = (await api('POST', '/databases', { name: `새 행 프로젝트 ${stamp}` })).body.database
    const tasks = (await api('POST', '/databases', { name: `새 행 할 일 ${stamp}` })).body.database
    const mate = await joinAs(workspaceId, await createUser(`탭 담당 ${stamp}`), 'member')
    // "할 일" 은 mate 에게 읽기만 — 만들 권한이 없다(프로젝트는 그대로 모두에게 열려 있다)
    for (const body of [
      { action: 'grant', principal: { type: 'user', id: ctx.userId }, level: 'full_access' },
      { action: 'revoke', principal: { type: 'workspace_everyone' } },
      { action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' },
    ]) await api('POST', `/pages/${tasks.id}/access`, body)

    const rowIn = async (db, titleProp, title) =>
      (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
    const pTitle = await titlePropertyOf(projects)
    const tTitle = await titlePropertyOf(tasks)
    const size = (await api('POST', `/data-sources/${projects.dataSourceId}/properties`, { name: '규모', type: 'number' })).body.property.id
    const twoWay = (await api('POST', `/data-sources/${tasks.dataSourceId}/relations`, { name: '프로젝트', targetDataSourceId: projects.dataSourceId, twoWay: { name: '할 일들' } })).body
    const who = (await api('POST', `/data-sources/${tasks.dataSourceId}/properties`, { name: '담당', type: 'people' })).body.property.id
    const oneWay = (await api('POST', `/data-sources/${tasks.dataSourceId}/relations`, { name: '참조', targetDataSourceId: projects.dataSourceId })).body
    await api('POST', `/data-sources/${tasks.dataSourceId}/rollups`, { name: '프로젝트 규모', relationPropertyId: twoWay.property.id, targetPropertyId: size, function: 'sum' })
    const projectRows = []
    for (const name of ['A', 'B', 'C', 'D']) projectRows.push(await rowIn(projects, pTitle, `새 행 프로젝트 ${name}`))
    const [rowA, rowB, rowC, rowD] = projectRows
    await api('PATCH', `/rows/${rowB}`, { cells: [{ propertyId: size, value: { type: 'number', number: 7 } }] })
    const b1 = await rowIn(tasks, tTitle, '할 일 b1')
    await api('PATCH', `/rows/${b1}`, { cells: [{ propertyId: who, value: { type: 'people', people: [{ id: mate.userId }] } }] })
    await api('POST', `/rows/${b1}/relations/${twoWay.property.id}`, { add: [rowB] })
    await api('POST', `/rows/${b1}/relations/${oneWay.property.id}`, { add: [rowA] })
    const made = await api('POST', `/data-sources/${projects.dataSourceId}/layout/tabs`, { version: '0', relationPropertyId: twoWay.syncedPropertyId })
    check('전제 — 탭 하나가 선다(201)', made.status === 201, JSON.stringify(made.body))
    const P = twoWay.syncedPropertyId
    const Q = twoWay.property.id

    const URL_OF = (row) => `${BASE}/w/${workspaceId}/${row}`
    // 탭 안은 데이터베이스 표 그대로다(LT-4)
    const TAB_ROWS = '[data-testid="layout-tab-panel"] [data-testid="db-table"] tbody tr[data-row-id]'
    const rowCount = () => evaluate(`document.querySelectorAll('${TAB_ROWS}').length`)
    const edgesFrom = async (property, from) => (await dbQuery(`SELECT to_page_id FROM relation_edge WHERE property_id = $1 AND from_page_id = $2`, [property, from])).map((r) => r.to_page_id)
    const edgesTo = async (property, to) => (await dbQuery(`SELECT from_page_id FROM relation_edge WHERE property_id = $1 AND to_page_id = $2`, [property, to])).map((r) => r.from_page_id)
    const openTab = async (url) => {
      await send('Page.navigate', { url })
      await waitHydrated('[data-testid="row-title"]', 20000)
      await waitFor(`!!document.querySelector('[data-testid="layout-tabs"]')`, 15000)
      await clickUntil('[data-testid="layout-tab"]', `!!document.querySelector('[data-testid="layout-tab-panel"]')`, 5, 4000)
    }

    // ① A — 관련 항목 0개 → "+ 새로 만들기" → 곧바로 표에 보이고 두 쪽 모두 이어진다
    await openTab(URL_OF(rowA))
    check('★ 관련 항목이 없으면 "관련 항목이 없습니다" 옆에 "+ 새로 만들기" 가 선다',
      (await waitFor(`!!document.querySelector('[data-testid="layout-tab-empty"]') && !!document.querySelector('[data-testid="layout-tab-new-row"]')`, 15000)),
      await evaluate(`document.querySelector('[data-testid="layout-tab-panel"]')?.innerText ?? '없음'`))
    await clickSelector('[data-testid="layout-tab-new-row"]')
    check('★ 누르면 표에 새 행 하나가 곧바로 보인다(빈 상태가 사라진다)',
      (await waitFor(`document.querySelectorAll('${TAB_ROWS}').length === 1`, 15000)) && !(await has('[data-testid="layout-tab-empty"]')),
      String(await rowCount()))
    const fromQ = await edgesFrom(Q, (await edgesFrom(P, rowA))[0] ?? rowA)
    const madeRows = await edgesFrom(P, rowA)
    check('★ DB — 새 행의 relation(할 일 쪽 "프로젝트")이 A 이고 A 쪽("할 일들")에도 그 행이 있다 · b1 이 아니다',
      madeRows.length === 1 && madeRows[0] !== b1 && fromQ.length === 1 && fromQ[0] === rowA && JSON.stringify(await edgesTo(Q, rowA)) === JSON.stringify(madeRows),
      JSON.stringify({ madeRows, fromQ }))
    check('새 행은 대상 표(할 일)의 행이다', (await dbQuery(`SELECT 1 FROM page WHERE id = $1 AND data_source_id = $2`, [madeRows[0], tasks.dataSourceId])).length === 1)

    // 같은 틱의 두 번 누름은 하나만(ref)
    await openTab(URL_OF(rowC))
    await waitFor(`!!document.querySelector('[data-testid="layout-tab-new-row"]')`, 15000)
    await evaluate(`(() => { const b = document.querySelector('[data-testid="layout-tab-new-row"]'); b.click(); b.click() })()`)
    await waitFor(`document.querySelectorAll('${TAB_ROWS}').length >= 1`, 15000)
    await sleep(900)
    check('★ 같은 틱의 두 번 누름은 새 행 하나만 만든다(ref 가 막는다)', (await rowCount()) === 1 && (await edgesFrom(P, rowC)).length === 1, JSON.stringify([await rowCount(), (await edgesFrom(P, rowC)).length]))

    // ② B — 사람 · 관계 · 롤업 열
    await openTab(URL_OF(rowB))
    await waitFor(`document.querySelectorAll('${TAB_ROWS}').length === 1`, 15000)
    const columns = (await api('GET', `/views/${tasks.defaultViewId}`)).body.view.columns
    const cells = await evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('${TAB_ROWS} td[data-property-id]')].map((td) => [td.dataset.propertyId, td.innerText.trim()])))`)
    const parsed = JSON.parse(cells)
    const textOf = (id) => parsed[id] ?? ''
    const idOf = (name) => columns.find((c) => c.name === name)?.propertyId
    check('★ 사람 열은 이름으로 · 관계 열은 제목으로 · 롤업 열은 값으로 보인다',
      textOf(who).includes(`탭 담당 ${stamp}`) && textOf(oneWay.property.id).includes('새 행 프로젝트 A') && textOf(twoWay.property.id).includes('새 행 프로젝트 B') && textOf(idOf('프로젝트 규모')).includes('7'),
      cells)
    check('열은 뷰에 보이는 것 전부다(LT-4)', Object.keys(parsed).length === columns.filter((c) => c.visible).length, cells)

    // ③ 대상 표를 읽기만 하는 멤버 — 볼 수는 있고 "+ 새로 만들기" 가 없다 · 서버도 거부한다
    try {
      await browseAs(mate.token)
      await openTab(URL_OF(rowD))
      await waitFor(`!!document.querySelector('[data-testid="layout-tab-empty"]')`, 15000)
      await sleep(400)
      check('★ 대상 표(할 일)를 읽기만 하는 멤버에게는 "+ 새로 만들기" 가 없다 · 빈 상태는 그대로 보인다',
        !(await has('[data-testid="layout-tab-new-row"]')) && (await has('[data-testid="layout-tab-empty"]')))
      const denied = await fetch(`${BASE}/api/workspaces/${workspaceId}/data-sources/${projects.dataSourceId}/layout/tabs/${made.body.tabId}/rows`, {
        method: 'POST', headers: { ...authed, cookie: `nc_session=${mate.token}` }, body: JSON.stringify({ currentPageId: rowD }),
      })
      check('서버도 만들기를 거부한다(403) · 행이 남지 않는다', denied.status === 403 && (await edgesFrom(P, rowD)).length === 0, String(denied.status))
    } finally {
      await browseAs(session)
    }

    // ④ 피크에서 위 · 아래로 빠르게 넘기기 — 중간 행(B)의 탭 요청은 나가지 않는다(디바운스 · LT-2 가 남긴 것)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${projects.id}?peek=${rowA}` })
    await waitFor(`!!document.querySelector('[data-testid="row-peek"] [data-testid="layout-tab"]')`, 20000)
    await clickUntil('[data-testid="row-peek"] [data-testid="layout-tab"]', `!!document.querySelector('[data-testid="row-peek"] [data-testid="layout-tab-panel"]')`, 5, 4000)
    await waitFor(`document.querySelectorAll('[data-testid="row-peek"] ${TAB_ROWS}').length >= 1`, 15000)
    const nextSel = '[data-testid="row-peek"] a[data-testid="peek-next"]'
    const nextTo = (id) => `document.querySelector(${JSON.stringify(nextSel)})?.getAttribute('href')?.includes(${JSON.stringify(id)})`
    const tabRowUrls = () => evaluate(`JSON.stringify(performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\\/layout\\/tabs\\/[^/]+\\/rows/.test(n)))`)
    await waitFor(nextTo(rowB), 10000)
    await evaluate(`document.querySelector(${JSON.stringify(nextSel)}).click()`)
    check('전제 — 다음 행(B)의 피크가 열리고 그 "다음"은 C 를 가리킨다', await waitFor(nextTo(rowC), 10000))
    await evaluate(`document.querySelector(${JSON.stringify(nextSel)}).click()`)
    await waitFor(`new URLSearchParams(location.search).get('peek') === ${JSON.stringify(rowC)}`, 10000)
    await sleep(1500)
    const urls = JSON.parse(await tabRowUrls())
    const forB = urls.filter((u) => u.includes(`currentPageId=${rowB}`)).length
    let forC = urls.filter((u) => u.includes(`currentPageId=${rowC}`)).length
    const kept = await has('[data-testid="row-peek"] [data-testid="layout-tab-panel"]')
    check('★ 피크에서 빠르게 두 번 넘기면 중간 행(B)의 탭 행 요청은 나가지 않는다', forB === 0, JSON.stringify(urls))
    if (!kept) {
      // 피크가 바뀌면 고른 탭이 유지되지 않는다 — 넘긴 뒤 탭을 고른 때의 요청 수로 센다
      await clickUntil('[data-testid="row-peek"] [data-testid="layout-tab"]', `!!document.querySelector('[data-testid="row-peek"] [data-testid="layout-tab-panel"]')`, 5, 4000)
      // 답이 온 요청만 세어진다 — 느린 판(전체 판 44b6857)에서는 1.2초 안에 하나도 안 왔다. 하나가 올 때까지 기다리고, 둘째가 오지 않는지 조금 더 본다
      const countC = async () => JSON.parse(await tabRowUrls()).filter((u) => u.includes(`currentPageId=${rowC}`)).length
      for (let i = 0; i < 40 && (await countC()) === 0; i += 1) await sleep(250)
      await sleep(1200)
      forC = await countC()
    }
    check(`마지막 행(C)의 탭 행 요청은 하나다 (피크를 넘길 때 고른 탭이 ${kept ? '유지된다' : '유지되지 않아 넘긴 뒤 탭을 골랐다'})`, forC === 1, JSON.stringify([kept, forC]))
  } catch (thrown) { await sectionThrew(thrown) } }
}
