import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, clickSelector, createUser, ctx, evaluate, joinAs, json, sectionIf, sectionThrew, send, session, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('조회 분석 — 워크스페이스 분석 · 멤버 (VA-3 · F-17-02)')) { try {
    // 정본 §3.8 [보강 VA-0] ⑫ [VA-3]. 설정 → 워크스페이스 → 분석(소유자 · Enterprise).
    // ① Business — 절은 서지만 요금제 안내만 · API 는 plan_required ② 멤버 둘 — 앤은 페이지를 열고(조회) 제목을 고친다(편집) · 밥은 계정의
    //    조회 기록을 끄고 제목을 두 번(1분 안 — 편집 하나) 고친 뒤 연다(조회가 남지 않는다) ③ 소유자 · Enterprise(`plan:set` 과 같은
    //    `setWorkspacePlan`) — 멤버 표에 앤 조회 1 · 편집 1 · 밥 조회 0 · 편집 1 · 밥에게 눈 표지 · 가장 활발한 편집자 · 기본 90일 그래프 ·
    //    머리로 정렬(마우스 · 키보드 Enter) · CSV(같은 수 · BOM · 머리) · 30일로 바꾸면 그래프 30칸 ④ 멤버 — 분석 절에 멤버 탭이 없다(VA-4
    //    부터 콘텐츠 탭만) · 멤버 API 는 forbidden ⑤ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접 건다 — VA-1 이 배운 것) — 패널이 화면 안 · 막대 · 글자색이
    //    바뀐다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 요금제 · 소유자 세션 · 흉내를 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { grantAccess } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const stamp = Date.now()
    const before = (await dbQuery(`SELECT plan_code FROM workspace WHERE id = $1`, [workspaceId]))[0]?.plan_code ?? 'business'
    const cookieOf = (token) => ({ ...json, cookie: `nc_session=${token}` })
    const countOf = async (table, column, pageId, userId) =>
      (await dbQuery(`SELECT count(*)::int AS n FROM ${table} WHERE page_id = $1 AND ${column} = $2`, [pageId, userId]))[0].n
    const waitCount = async (table, column, pageId, userId, n, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 200) {
        if ((await countOf(table, column, pageId, userId)) === n) return true
        await sleep(200)
      }
      return false
    }
    const PANEL = '[data-testid="workspace-analytics"]'
    const ROW = (userId) => `${PANEL} [data-testid="workspace-analytics-row"][data-user-id="${userId}"]`
    const membersApi = `${BASE}/api/workspaces/${workspaceId}/analytics/members?days=90&tz=UTC`
    const openAnalytics = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.analytics` })
      return waitFor(`!!document.querySelector('${PANEL}') || !!document.querySelector('[data-testid="workspace-analytics-plan-required"]')
          || document.querySelector('[data-testid="settings-title"]')?.textContent === '프로필'`, 15000)
    }
    const readPage = () => waitHydrated('[data-testid="page-topbar"] nav[aria-label="상위 경로"]', 15000)
    const rename = (token, pageId, title) =>
      fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${pageId}`, { method: 'PATCH', headers: cookieOf(token), body: JSON.stringify({ title }) })
    const cells = (userId) => evaluate(`(() => { const r = document.querySelector('${ROW(userId)}'); if (!r) return null
        const c = (k) => r.querySelector('[data-col="' + k + '"]')?.textContent ?? null
        const eye = r.querySelector('[data-testid="workspace-analytics-view-off"]')
        return { views: c('views'), edits: c('edits'), last: c('lastActive'), off: r.dataset.viewHistoryOff ?? null, eye: eye && { title: eye.getAttribute('title'), label: eye.getAttribute('aria-label') } } })()`)
    const order = () => evaluate(`[...document.querySelectorAll('${PANEL} [data-testid="workspace-analytics-row"]')].map((r) => r.dataset.userId)`)
    // 지금 선 줄의 편집 수 — 차례와 같은 순간에 읽는다(다음 정렬 뒤에 읽으면 줄이 바뀌어 있다)
    const editsInOrder = () => evaluate(`[...document.querySelectorAll('${PANEL} [data-testid="workspace-analytics-row"] [data-col="edits"]')].map((c) => Number(c.textContent))`)
    const sortState = () => evaluate(`[...document.querySelectorAll('${PANEL} th[aria-sort]')].map((th) => th.querySelector('[data-testid="workspace-analytics-sort"]')?.dataset.key + ':' + th.getAttribute('aria-sort')).join(' ')`)

    try {
      await dbQuery(`UPDATE workspace SET analytics_enabled = true WHERE id = $1`, [workspaceId])
      await dbQuery(`UPDATE "user" SET analytics_opt_out = false WHERE id = $1`, [ctx.userId])

      // ① Business — 절은 서지만 요금제 안내만
      await setWorkspacePlan(workspaceId, 'business')
      await openAnalytics()
      const planNote = await evaluate(`document.querySelector('[data-testid="workspace-analytics-plan-required"]')?.textContent ?? ''`)
      const apiBusiness = await fetch(membersApi, { headers: authed })
      const navHas = await evaluate(`[...document.querySelectorAll('[data-testid="settings-nav-link"]')].some((a) => a.dataset.section === 'workspace.analytics')`)
      check('Enterprise 가 아니면 — 소유자의 내비에 분석이 서되 요금제 안내만 · API 는 plan_required',
        navHas && planNote.includes('엔터프라이즈') && !(await evaluate(`!!document.querySelector('${PANEL}')`)) && apiBusiness.status === 403
          && (await apiBusiness.json()).error === 'plan_required', JSON.stringify({ navHas, planNote }))

      // ② 데이터 — 앤은 열고 고친다 · 밥은 조회 기록을 끄고 두 번 고친 뒤 연다
      const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `분석 멤버 ${stamp}` }) })).json()).page.id
      const ann = await joinAs(workspaceId, await createUser(`분석 앤 ${stamp}`), 'member')
      const bob = await joinAs(workspaceId, await createUser(`분석 밥 ${stamp}`), 'member')
      await grantAccess(ctx, page, { type: 'user', id: ann.userId }, 'edit')
      await grantAccess(ctx, page, { type: 'user', id: bob.userId }, 'edit')
      await dbQuery(`UPDATE "user" SET analytics_opt_out = true WHERE id = $1`, [bob.userId])
      await browseAs(ann.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await readPage()
      const annViewed = await waitCount('page_view', 'user_id', page, ann.userId, 1)
      const annRenamed = (await rename(ann.token, page, `앤이 고친 ${stamp}`)).status
      const bobRenamed = [(await rename(bob.token, page, `밥이 고친 ${stamp}`)).status, (await rename(bob.token, page, `밥이 또 고친 ${stamp}`)).status]
      await browseAs(bob.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await readPage()
      await sleep(1500) // 화면이 알릴 것이 있었다면 알릴 시간
      const counts = {
        annViews: await countOf('page_view', 'user_id', page, ann.userId), annEdits: await countOf('page_edit', 'user_id', page, ann.userId),
        bobViews: await countOf('page_view', 'user_id', page, bob.userId), bobEdits: await countOf('page_edit', 'user_id', page, bob.userId),
      }
      check('★ 편집 수 — 앤이 연 것은 조회 하나 · 제목을 고친 것은 편집 하나 · 밥의 1분 안 두 번은 편집 하나 · 조회 기록을 끈 밥의 조회는 없다',
        annViewed && annRenamed === 200 && bobRenamed.every((s) => s === 200) && JSON.stringify(counts) === JSON.stringify({ annViews: 1, annEdits: 1, bobViews: 0, bobEdits: 1 }),
        JSON.stringify({ annViewed, annRenamed, bobRenamed, counts }))

      // ③ 소유자 · Enterprise — 멤버 탭
      await setWorkspacePlan(workspaceId, 'enterprise')
      await browseAs(session)
      await openAnalytics()
      const rowsReady = await waitFor(`!!document.querySelector('${ROW(ann.userId)}') && !!document.querySelector('${ROW(bob.userId)}')`, 15000)
      const annCells = await cells(ann.userId)
      const bobCells = await cells(bob.userId)
      // 가장 활발한 편집자 — 편집이 많은 다섯(전체 판에서는 앞 절의 멤버가 더 많이 고쳤을 수 있다 — 그러면 다섯이 모두 편집 1 이상)
      const topRows = await evaluate(`[...document.querySelectorAll('${PANEL} [data-testid="workspace-analytics-top-editor"]')].map((li) => [li.dataset.userId, Number(/편집 (\\d+)회/.exec(li.textContent)?.[1] ?? NaN)])`)
      const top = topRows.map(([id]) => id)
      const topEdits = topRows.map(([, n]) => n)
      const ranked = (who) => top.includes(who) || (top.length === 5 && topEdits.every((n) => n >= 1))
      const chart = await evaluate(`({ days: document.querySelector('[data-testid="workspace-analytics-chart"]')?.dataset.days ?? null,
          today: !!document.querySelector('[data-testid="workspace-analytics-chart"] path[data-day]'), range: document.querySelector('${PANEL} [data-testid="workspace-analytics-range"] input:checked')?.dataset.days ?? null,
          tab: document.querySelector('[data-testid="workspace-analytics-tab-members"]')?.getAttribute('aria-selected') ?? null })`)
      check('★ 소유자 · Enterprise — 멤버 표에 다른 멤버의 조회 · 편집(앤 1 · 1 — 마지막 활동 오늘) · 밥은 조회 0 · 편집 1 · 눈 표지("조회 기록을 끈 멤버") · 가장 활발한 편집자에 둘 · 멤버 탭 · 기본 90일 그래프',
        rowsReady && annCells?.views === '1' && annCells?.edits === '1' && (annCells?.last ?? '').startsWith('오늘') && annCells?.off === null && annCells?.eye === null
          && bobCells?.views === '0' && bobCells?.edits === '1' && bobCells?.off === 'true' && bobCells?.eye?.title === '조회 기록을 끈 멤버' && bobCells?.eye?.label === '조회 기록을 끈 멤버'
          && top.length >= 2 && top.length <= 5 && topEdits.every((n, i) => i === 0 || topEdits[i - 1] >= n) && ranked(ann.userId) && ranked(bob.userId)
          && chart.days === '90' && chart.today && chart.range === '90' && chart.tab === 'true',
        JSON.stringify({ rowsReady, annCells, bobCells, topRows, chart }))

      // 정렬 — 처음은 조회가 많은 차례(앤이 밥보다 앞) · "페이지 편집" 머리를 누르면 그 칸의 내림차순 · 다시 누르면 오름차순 · 키보드 Enter 도
      const firstOrder = await order()
      await clickSelector(`${PANEL} [data-testid="workspace-analytics-sort"][data-key="edits"]`)
      const editsDesc = await waitFor(`!!document.querySelector(${JSON.stringify(`${PANEL} th[aria-sort="descending"] [data-key="edits"]`)})`, 3000)
      const descEdits = await editsInOrder()
      await clickSelector(`${PANEL} [data-testid="workspace-analytics-sort"][data-key="edits"]`)
      const editsAsc = await waitFor(`!!document.querySelector(${JSON.stringify(`${PANEL} th[aria-sort="ascending"] [data-key="edits"]`)})`, 3000)
      const ascEdits = await editsInOrder()
      await evaluate(`document.querySelector(${JSON.stringify(`${PANEL} [data-testid="workspace-analytics-sort"][data-key="lastActive"]`)})?.focus()`)
      // 단추는 글자가 실린 Enter(keypress)로 눌린다 — `key()` 의 rawKeyDown 은 단추를 누르지 않는다
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
      const byKeyboard = await waitFor(`!!document.querySelector(${JSON.stringify(`${PANEL} th[aria-sort="descending"] [data-key="lastActive"]`)})`, 3000)
      const annAt = firstOrder.indexOf(ann.userId)
      const bobAt = firstOrder.indexOf(bob.userId)
      check('★ 정렬 — 처음은 조회가 많은 차례 · 편집 머리 → 내림차순(aria-sort) · 다시 → 오름차순 · 키보드(Enter)로 마지막 활동',
        (bobAt === -1 || (annAt !== -1 && annAt < bobAt)) && editsDesc && editsAsc && byKeyboard && descEdits.length > 0 && descEdits.length === ascEdits.length
          && descEdits.every((v, i) => Number.isInteger(v) && (i === 0 || descEdits[i - 1] >= v)) && ascEdits.every((v, i) => Number.isInteger(v) && (i === 0 || ascEdits[i - 1] <= v)),
        JSON.stringify({ sort: await sortState(), descEdits, ascEdits }))

      // CSV — 단추의 주소 그대로 · 같은 수 · BOM · 머리
      const csvHref = await evaluate(`document.querySelector('${PANEL} [data-testid="workspace-analytics-csv"]')?.getAttribute('href') ?? ''`)
      const csv = await fetch(`${BASE}${csvHref}`, { headers: authed })
      const csvBytes = new Uint8Array(await csv.arrayBuffer())
      const csvText = new TextDecoder().decode(csvBytes)
      const csvLine = (name) => csvText.split('\r\n').find((l) => l.startsWith(`${name},`))?.split(',') ?? null
      const annCsv = csvLine(`분석 앤 ${stamp}`)
      const bobCsv = csvLine(`분석 밥 ${stamp}`)
      check('★ CSV — 지금 기간의 주소 · text/csv · BOM · 머리 · 앤(조회 1 · 편집 1) · 밥(0 · 1 · 끔) — 표와 같은 수',
        csvHref.includes('/analytics/members/csv?days=90') && csv.status === 200 && (csv.headers.get('content-type') ?? '').startsWith('text/csv')
          && csvBytes[0] === 0xef && csvBytes[1] === 0xbb && csvBytes[2] === 0xbf && csvText.startsWith('이름,이메일,역할,페이지 조회,페이지 편집,마지막 활동,조회 기록') // TextDecoder 가 BOM 을 뗀다
          && annCsv?.[3] === '1' && annCsv?.[4] === '1' && bobCsv?.[3] === '0' && bobCsv?.[4] === '1' && bobCsv?.[6] === '끔',
        JSON.stringify({ csvHref, status: csv.status, annCsv, bobCsv }))

      // 기간 — 30일을 고르면 그래프가 30칸 · CSV 주소도 30일
      await evaluate(`document.querySelector('${PANEL} [data-testid="workspace-analytics-range"] input[data-days="30"]')?.click()`)
      const month = await waitFor(`document.querySelector('[data-testid="workspace-analytics-chart"]')?.dataset.days === '30'
          && (document.querySelector('${PANEL} [data-testid="workspace-analytics-csv"]')?.getAttribute('href') ?? '').includes('days=30')`, 8000)
      check('기간 — 30일을 고르면 그래프가 30칸 · CSV 도 30일', month, JSON.stringify(await evaluate(`document.querySelector('[data-testid="workspace-analytics-chart"]')?.dataset.days`)))

      // ④ 멤버 — 분석 절은 서지만(VA-4 — 콘텐츠 탭) 멤버 탭은 없다 · 멤버 API 는 forbidden
      await browseAs(ann.token)
      await openAnalytics()
      await waitFor(`!!document.querySelector('[data-testid="workspace-analytics-tab-content"]')`, 15000)
      const memberView = await evaluate(`({ panel: !!document.querySelector('${PANEL}'), membersTab: !!document.querySelector('[data-testid="workspace-analytics-tab-members"]'),
          rows: document.querySelectorAll('${PANEL} [data-testid="workspace-analytics-row"]').length,
          nav: [...document.querySelectorAll('[data-testid="settings-nav-link"]')].some((a) => a.dataset.section === 'workspace.analytics') })`)
      const memberApi = await fetch(membersApi, { headers: cookieOf(ann.token) })
      const memberCsv = await fetch(`${BASE}/api/workspaces/${workspaceId}/analytics/members/csv`, { headers: cookieOf(ann.token) })
      check('★ 멤버 — 분석 절에 멤버 탭이 없다(콘텐츠 탭만 — VA-4) · 멤버 표 없음 · 멤버 읽기 · CSV 는 403 forbidden',
        memberView.panel && memberView.nav && !memberView.membersTab && memberView.rows === 0 && memberApi.status === 403 && (await memberApi.json()).error === 'forbidden' && memberCsv.status === 403,
        JSON.stringify({ memberView, api: memberApi.status, csv: memberCsv.status }))

      // ⑤ 폰 폭 · 어두운 테마 — 폰 폭으로 처음부터 연다 · 패널이 화면 안 · 막대 · 글자색이 바뀐다(테마는 `data-theme` 를 직접)
      await browseAs(session)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await openAnalytics()
      await waitFor(`!!document.querySelector('[data-testid="workspace-analytics-chart"] path[data-day]')`, 15000)
      const fits = await evaluate(`(() => { const p = document.querySelector('${PANEL}')?.getBoundingClientRect(); const c = document.querySelector('[data-testid="workspace-analytics-chart"]')?.getBoundingClientRect()
          return { p: p && { left: Math.round(p.left), right: Math.round(p.right), width: Math.round(p.width) }, chart: c && Math.round(c.width), inner: innerWidth, scroll: document.documentElement.scrollWidth } })()`)
      const colorAs = (theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const b = document.querySelector('[data-testid="workspace-analytics-chart"] path[data-day]'); const v = document.querySelector('${PANEL} [data-testid="workspace-analytics-views"]')
          const bar = b ? getComputedStyle(b).fill : null; const text = v ? getComputedStyle(v).color : null
          root.dataset.theme = was; return { bar, text } })()`)
      const light = await colorAs('light')
      const dark = await colorAs('dark')
      check('★ 폰 폭(375) — 패널 · 그래프가 화면 안(가로 스크롤 없음) · 어두운 테마에서 막대 · 글자색이 바뀐다',
        !!fits.p && fits.p.left >= 0 && fits.p.right <= fits.inner + 1 && fits.chart > 0 && fits.scroll <= fits.inner + 1 && light.bar !== dark.bar && light.text !== dark.text,
        JSON.stringify({ fits, light, dark }))
    } finally {
      await setWorkspacePlan(workspaceId, before).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
