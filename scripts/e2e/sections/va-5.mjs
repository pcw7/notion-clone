import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, clickSelector, createUser, ctx, evaluate, joinAs, json, key, MOD, sectionIf, sectionThrew, send,
    session, textOf, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('조회 분석 — 워크스페이스 분석 · 검색 · AI (VA-5 · F-17-02)')) { try {
    // 정본 §3.8 [보강 VA-0] [VA-5]. 설정 → 워크스페이스 → 분석 → AI · 검색(소유자 · Enterprise).
    // ① 멤버 둘(앤 · 밥)이 검색창(Ctrl+K)에서 같은 말을 두 번씩 찾는다 — 글자를 하나씩 치다 앞부분에서 잠깐 멈춰도(그 결과가 섰다) 검색은 멈춘
    //    말 하나 · 결과를 열면 같은 행에 열기(앤 — 멈춘 뒤 열기 · 곧바로 열기 · 밥 — 곧바로 열기 · 열지 않고 Esc) ② 앤만 찾은 말(두 번 — 기록
    //    API) ③ 소유자 · Enterprise — 탭 넷(End 키로 검색 탭) · 둘이 찾은 말(검색 4 · 검색한 사람 2 · 클릭률 75%) · 앤만 찾은 말 · 앞부분은 없다 ·
    //    CSV ④ AI 탭 — 원장에 넣은 고정 줄(가짜 — AI 를 부르지 않는다): 앤 작업 1(실패는 빠진다) · 합 · 90일 그래프 ⑤ 멤버 — 검색 · AI 탭이 없고
    //    API 는 forbidden ⑥ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접 건다) · 패널을 96px 로 묶어도 두 탭이 칸 안. 스스로 데이터를 만든다 —
    //    E2E_ONLY 로 홀로 돈다. 끝에 요금제 · 소유자 세션 · 흉내 · 넣은 원장 줄을 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { grantAccess } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const stamp = Date.now()
    const half = `검색${stamp}`
    const word = `${half}분석`
    const solo = `혼자${stamp}찾기`
    const before = (await dbQuery(`SELECT plan_code FROM workspace WHERE id = $1`, [workspaceId]))[0]?.plan_code ?? 'business'
    const cookieOf = (token) => ({ ...json, cookie: `nc_session=${token}` })
    const PANEL = '[data-testid="workspace-analytics"]'
    const SEARCH_TAB = '[data-testid="workspace-analytics-search"]'
    const AI_TAB = '[data-testid="workspace-analytics-ai"]'
    const QROW = (q) => `${SEARCH_TAB} [data-testid="workspace-search-row"][data-query="${q}"]`
    const AROW = (userId) => `${AI_TAB} [data-testid="workspace-ai-row"][data-user-id="${userId}"]`
    const HIT = (pageId) => `[data-testid="search-hit"][data-page-id="${pageId}"]`
    const rowsFor = (q) => dbQuery(`SELECT opened_at IS NOT NULL AS opened FROM search_query WHERE workspace_id = $1 AND query = $2 ORDER BY searched_at`, [workspaceId, q])
    const waitRows = async (q, n, opened, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 200) {
        const rows = await rowsFor(q)
        if (rows.length === n && rows.filter((r) => r.opened).length === opened) return true
        await sleep(200)
      }
      return false
    }
    const openAnalytics = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.analytics` })
      return waitHydrated('[data-testid="workspace-analytics-tab-content"]', 15000)
    }
    const tabsNow = () => evaluate(`[...document.querySelectorAll('${PANEL} [role="tab"]')].map((t) => t.dataset.testid.replace('workspace-analytics-tab-', ''))`)
    const insertedAi = []

    /** 검색창에서 한 번 찾는다 — 글자를 하나씩(앞부분 뒤에 0.6초 쉰다 — 그 결과가 서고 멈춤 시계가 돈다). how: 멈춘 뒤 열기 · 곧바로 열기 · Esc. */
    const searchOnce = async (token, how) => {
      await browseAs(token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitHydrated('[data-testid="sidebar-workspace-switcher"]', 15000)
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('[data-testid="search-overlay"]')`)); i += 1) {
        await key('k', MOD)
        await waitFor(`!!document.querySelector('[data-testid="search-overlay"]')`, 1500)
      }
      await evaluate(`document.querySelector('[data-testid="search-input"]')?.focus()`)
      for (const ch of half) await typeText(ch)
      await sleep(600)
      for (const ch of word.slice(half.length)) await typeText(ch)
      const shown = await waitFor(`document.querySelector('[data-testid="search-input"]')?.value === ${JSON.stringify(word)} && !!document.querySelector('${HIT(page)}')`, 10000)
      if (how !== 'open') await sleep(2200) // 멈춘 말(1.5초)이 남을 시간
      if (how === 'escape') await key('Escape')
      else {
        await clickSelector(HIT(page))
        await waitFor(`location.pathname.endsWith('/${page}')`, 10000)
      }
      return shown
    }

    // 찾을 페이지 — 소유자가 만들고 두 멤버에게 보기로 나눈다
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `분석 문서 ${word}` }) })).json()).page.id
    const ann = await joinAs(workspaceId, await createUser(`검색 앤 ${stamp}`), 'member')
    const bob = await joinAs(workspaceId, await createUser(`검색 밥 ${stamp}`), 'member')
    await grantAccess(ctx, page, { type: 'user', id: ann.userId }, 'view')
    await grantAccess(ctx, page, { type: 'user', id: bob.userId }, 'view')

    try {
      await dbQuery(`UPDATE workspace SET analytics_enabled = true WHERE id = $1`, [workspaceId])

      // ① 두 멤버가 두 번씩 — 한 번 연 검색창마다 검색 하나 · 연 것은 같은 행에
      const annSettled = await searchOnce(ann.token, 'settle-open')
      const afterFirst = await waitRows(word, 1, 1)
      const annQuick = await searchOnce(ann.token, 'open')
      const afterSecond = await waitRows(word, 2, 2)
      const bobQuick = await searchOnce(bob.token, 'open')
      const bobEscape = await searchOnce(bob.token, 'escape')
      const afterAll = await waitRows(word, 4, 3)
      const halfRows = (await rowsFor(half)).length
      check('★ 검색 기록 — 글자마다 · 앞부분의 멈춤은 세지 않는다 · 한 번 연 검색창의 멈춘 말이 검색 하나 · 결과를 열면 같은 행에 열기(멈춘 뒤 열어도 한 행) · Esc 는 열기 없음',
        annSettled && annQuick && bobQuick && bobEscape && afterFirst && afterSecond && afterAll && halfRows === 0,
        JSON.stringify({ annSettled, annQuick, bobQuick, bobEscape, afterFirst, afterSecond, rows: await rowsFor(word), halfRows }))

      // ② 앤만 찾은 말 — 두 번(기록 API · 화면이 보내는 것과 같은 몸체)
      const soloSent = []
      for (let i = 0; i < 2; i += 1) {
        const res = await fetch(`${BASE}/api/workspaces/${workspaceId}/search/log`, { method: 'POST', headers: cookieOf(ann.token), body: JSON.stringify({ id: crypto.randomUUID(), q: solo, opened: false }) })
        soloSent.push(res.status)
      }
      check('앤만 찾은 말 — 기록 API 는 204 · 두 행', soloSent.every((s) => s === 204) && (await rowsFor(solo)).length === 2, JSON.stringify(soloSent))

      // ③ 소유자 · Enterprise — 탭 넷 · End 키로 검색 탭 · 둘이 찾은 말만
      await setWorkspacePlan(workspaceId, 'enterprise')
      await browseAs(session)
      await openAnalytics()
      const ownerTabs = await tabsNow()
      await evaluate(`document.querySelector('[data-testid="workspace-analytics-tab-members"]')?.focus()`)
      await key('End')
      const byEnd = await waitFor(`document.querySelector('[data-testid="workspace-analytics-tab-search"]')?.getAttribute('aria-selected') === 'true'
          && document.activeElement?.dataset.testid === 'workspace-analytics-tab-search'`, 5000)
      const shownRow = await waitFor(`!!document.querySelector(${JSON.stringify(QROW(word))})`, 15000)
      const cell = (q, k) => textOf(`${QROW(q)} [data-col="${k}"]`)
      const row = { searches: await cell(word, 'searches'), searchers: await cell(word, 'searchers'), ctr: await cell(word, 'ctr') }
      const hidden = await evaluate(`({ solo: !!document.querySelector(${JSON.stringify(QROW(solo))}), half: !!document.querySelector(${JSON.stringify(QROW(half))}) })`)
      const summaryCtr = await textOf(`${SEARCH_TAB} [data-testid="workspace-search-ctr"]`)
      check('★ 소유자 · Enterprise — 탭 넷(멤버 → 콘텐츠 → AI → 검색 · End 키) · 둘이 두 번씩 찾은 말(검색 4 · 검색한 사람 2 · 클릭률 75%) · 앤만 찾은 말 · 앞부분은 없다',
        JSON.stringify(ownerTabs) === JSON.stringify(['members', 'content', 'ai', 'search']) && byEnd && shownRow
          && row.searches === '4' && row.searchers === '2' && row.ctr === '75%' && !hidden.solo && !hidden.half && /^\d+%$/.test(summaryCtr ?? ''),
        JSON.stringify({ ownerTabs, byEnd, shownRow, row, hidden, summaryCtr }))

      const csvHref = await evaluate(`document.querySelector(${JSON.stringify(`${SEARCH_TAB} [data-testid="workspace-search-csv"]`)})?.getAttribute('href') ?? ''`)
      const csv = await fetch(`${BASE}${csvHref}`, { headers: authed })
      const csvBytes = new Uint8Array(await csv.arrayBuffer())
      const csvLines = new TextDecoder().decode(csvBytes).split('\r\n')
      check('★ 검색 CSV — 지금 기간의 주소 · text/csv · BOM · 머리 · 둘이 찾은 말(4 · 2 · 3 · 75) · 앤만 찾은 말은 없다',
        csvHref.includes('/analytics/search/csv?days=90') && csv.status === 200 && (csv.headers.get('content-type') ?? '').startsWith('text/csv')
          && csvBytes[0] === 0xef && csvBytes[1] === 0xbb && csvBytes[2] === 0xbf && csvLines[0] === '검색어,검색,검색한 사람,결과를 연 검색,클릭률(%)'
          && csvLines.includes(`${word},4,2,3,75`) && !csvLines.some((l) => l.includes(solo)),
        JSON.stringify({ csvHref, status: csv.status, head: csvLines[0], mine: csvLines.filter((l) => l.includes(String(stamp))) }))

      // ④ AI 탭 — 원장에 고정한 줄(가짜 · AI 를 부르지 않는다): 소유자 둘 · 앤 하나 · 앤의 실패 하나(빠진다)
      for (const [userId, status] of [[ctx.userId, 'completed'], [ctx.userId, 'completed'], [ann.userId, 'completed'], [ann.userId, 'failed']]) {
        const id = crypto.randomUUID()
        insertedAi.push(id)
        await dbQuery(`INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at) VALUES ($1, $2, $3, 'ask', $4, 'plan', 'e2e-fake', now(), now())`, [id, workspaceId, userId, status])
      }
      await clickSelector('[data-testid="workspace-analytics-tab-ai"]')
      const aiReady = await waitFor(`!!document.querySelector(${JSON.stringify(AROW(ann.userId))}) && !!document.querySelector('[data-testid="workspace-ai-chart"] path[data-day]')`, 15000)
      const ai = await evaluate(`(() => { const n = (s) => Number(document.querySelector(s)?.textContent ?? NaN)
          return { ann: n(${JSON.stringify(`${AROW(ann.userId)} [data-col="actions"]`)}), owner: n(${JSON.stringify(`${AROW(ctx.userId)} [data-col="actions"]`)}),
            actions: n('[data-testid="workspace-ai-actions"]'), members: parseInt(document.querySelector('[data-testid="workspace-ai-members"]')?.textContent ?? 'NaN', 10),
            days: document.querySelector('[data-testid="workspace-ai-chart"]')?.dataset.days ?? null } })()`)
      check('★ AI 탭 — 원장의 실패를 뺀 줄: 앤 작업 1 · 소유자 2 이상 · 합(작업 · AI 를 쓴 멤버) · 90일 그래프에 오늘 막대',
        aiReady && ai.ann === 1 && ai.owner >= 2 && ai.actions >= 3 && ai.members >= 2 && ai.days === '90', JSON.stringify({ aiReady, ai }))

      // ⑤ 멤버 — 분석 절은 콘텐츠 탭 하나 · 검색 · AI 읽기 · CSV 는 forbidden
      await browseAs(ann.token)
      await openAnalytics()
      const memberTabs = await tabsNow()
      const forbidden = []
      for (const path of ['search', 'search/csv', 'ai']) {
        const res = await fetch(`${BASE}/api/workspaces/${workspaceId}/analytics/${path}?days=90&tz=UTC`, { headers: cookieOf(ann.token) })
        forbidden.push(`${res.status}:${(await res.json().catch(() => ({}))).error ?? ''}`)
      }
      check('★ 멤버 — 검색 · AI 탭이 없다(콘텐츠 하나) · 검색 · CSV · AI 읽기는 403 forbidden',
        JSON.stringify(memberTabs) === JSON.stringify(['content']) && forbidden.every((f) => f === '403:forbidden'), JSON.stringify({ memberTabs, forbidden }))

      // ⑥ 폰 폭(375) · 어두운 테마 · 패널 96px — AI 탭 · 검색 탭이 칸 안(표는 자기 칸 안에서 민다)
      await browseAs(session)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await openAnalytics()
      await clickSelector('[data-testid="workspace-analytics-tab-ai"]')
      await waitFor(`!!document.querySelector('[data-testid="workspace-ai-chart"] path[data-day]')`, 15000)
      const fitsIn = (tabSel, tableSel) => evaluate(`(() => { const panel = document.querySelector('${PANEL}'); const p = panel?.getBoundingClientRect()
          const tab = document.querySelector(${JSON.stringify(tabSel)}); const box = document.querySelector(${JSON.stringify(tableSel)})?.parentElement; const was = panel?.style.width ?? ''
          const wide = { p: p && { left: Math.round(p.left), right: Math.round(p.right) }, inner: innerWidth, scroll: document.documentElement.scrollWidth, scrollsInside: box ? box.scrollWidth > box.clientWidth : null }
          if (panel) panel.style.width = '96px'
          const narrow = tab ? { scroll: tab.scrollWidth, client: tab.clientWidth } : null
          if (panel) panel.style.width = was
          return { ...wide, narrow } })()`)
      const aiFits = await fitsIn(AI_TAB, `${AI_TAB} [data-testid="workspace-ai-table"]`)
      const colorAs = (theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const b = document.querySelector('[data-testid="workspace-ai-chart"] path[data-day]'); const v = document.querySelector('[data-testid="workspace-ai-actions"]')
          const out = { bar: b ? getComputedStyle(b).fill : null, text: v ? getComputedStyle(v).color : null }
          root.dataset.theme = was; return out })()`)
      const light = await colorAs('light')
      const dark = await colorAs('dark')
      await clickSelector('[data-testid="workspace-analytics-tab-search"]')
      await waitFor(`!!document.querySelector(${JSON.stringify(QROW(word))})`, 15000)
      const searchFits = await fitsIn(SEARCH_TAB, `${SEARCH_TAB} [data-testid="workspace-search-table"]`)
      const fine = (f) => !!f.p && f.p.left >= 0 && f.p.right <= f.inner + 1 && f.scroll <= f.inner + 1 && f.scrollsInside === true && !!f.narrow && f.narrow.scroll <= f.narrow.client + 1
      check('★ 폰 폭(375) — AI · 검색 탭이 화면 안(가로 스크롤 없음 · 표는 자기 칸 안에서 민다 · 패널을 96px 로 묶어도 칸이 넘치지 않는다) · 어두운 테마에서 막대 · 글자색이 바뀐다',
        fine(aiFits) && fine(searchFits) && light.bar !== null && light.bar !== dark.bar && light.text !== dark.text,
        JSON.stringify({ aiFits, searchFits, light, dark }))
    } finally {
      await setWorkspacePlan(workspaceId, before).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
      if (insertedAi.length > 0) await dbQuery(`DELETE FROM ai_usage WHERE id = ANY($1::uuid[])`, [insertedAi]).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
