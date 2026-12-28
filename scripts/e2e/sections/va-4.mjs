export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, clickSelector, createUser, ctx, evaluate, joinAs, json, key, sectionIf, sectionThrew, send, session,
    typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('조회 분석 — 워크스페이스 분석 · 콘텐츠 (VA-4 · F-17-02)')) { try {
    // 정본 §3.8 [보강 VA-0] ⑬ [VA-4]. 설정 → 워크스페이스 → 분석 → 콘텐츠(게스트가 아닌 멤버 · Enterprise · 볼 수 있는 페이지만).
    // ① 소유자 · Enterprise(`plan:set` 과 같은 `setWorkspacePlan`) — 탭 둘(멤버 → 콘텐츠 · 화살표로 옮긴다) · 이름으로 찾으면 모두의 페이지 한 줄
    //    (조회 2 · 고유 1 · 링크) — 밥의 개인 페이지는 소유자에게도 없다 ② 멤버 앤 — 탭은 콘텐츠 하나 · 찾기 전에는 여러 줄 · 찍은 말로 찾으면
    //    모두의 페이지 한 줄(밥의 개인 페이지 없음) · 머리 "페이지 1개" · 콘텐츠 API 도 같다(밥은 둘) ③ CSV — 지금 조건의 주소 · text/csv · BOM ·
    //    그 줄 하나 · 밥의 페이지 없음 ④ 정렬 — 조회 머리를 누르면 오름차순(aria-sort) ⑤ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접 —
    //    VA-1 이 배운 것) — 패널이 화면 안 · 표는 칸 안에서 민다 · 글자색이 바뀐다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 요금제 ·
    //    소유자 세션 · 흉내를 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { grantAccess } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const { createPage, titleFromPlainText } = await import(new URL('../../../src/lib/block/page.ts', import.meta.url).href)
    const stamp = `va4${Date.now()}`
    const before = (await dbQuery(`SELECT plan_code FROM workspace WHERE id = $1`, [workspaceId]))[0]?.plan_code ?? 'business'
    const cookieOf = (token) => ({ ...json, cookie: `nc_session=${token}` })
    const PANEL = '[data-testid="workspace-analytics"]'
    const CONTENT = '[data-testid="workspace-analytics-content"]'
    const ROW = (pageId) => `${CONTENT} [data-testid="workspace-content-row"][data-page-id="${pageId}"]`
    const contentApi = (q) => `${BASE}/api/workspaces/${workspaceId}/analytics/content?days=30&tz=UTC&q=${encodeURIComponent(q)}`
    const openContent = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.analytics` })
      await waitHydrated('[data-testid="workspace-analytics-tab-content"]', 15000)
      await clickSelector('[data-testid="workspace-analytics-tab-content"]')
      return waitFor(`!!document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-count"]`)})`, 15000)
    }
    const rowIds = () => evaluate(`[...document.querySelectorAll(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-row"]`)})].map((r) => r.dataset.pageId)`)
    const tabsNow = () => evaluate(`[...document.querySelectorAll('${PANEL} [role="tab"]')].map((t) => t.dataset.testid.replace('workspace-analytics-tab-', '') + ':' + t.getAttribute('aria-selected'))`)
    const cells = (pageId) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(ROW(pageId))}); if (!r) return null
        const c = (k) => r.querySelector('[data-col="' + k + '"]')?.textContent ?? null
        return { views: c('views'), viewers: c('viewers'), href: r.querySelector('a')?.getAttribute('href') ?? null } })()`)
    // 이름으로 찾기 — 칸에 찍고 그 말로 좁혀진 줄이 설 때까지(치기를 멈춘 뒤 250ms 에 묻는다)
    const search = async (text) => {
      await evaluate(`document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-search"]`)})?.focus()`)
      await typeText(text)
      return waitFor(`(document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-csv"]`)})?.getAttribute('href') ?? '').includes(${JSON.stringify(`q=${encodeURIComponent(text)}`)})
          && document.querySelector('${CONTENT} [aria-busy]')?.getAttribute('aria-busy') === 'false'`, 8000)
    }

    try {
      await dbQuery(`UPDATE workspace SET analytics_enabled = true WHERE id = $1`, [workspaceId])
      await setWorkspacePlan(workspaceId, 'enterprise')
      const ann = await joinAs(workspaceId, await createUser(`콘텐츠 앤 ${stamp}`), 'member')
      const bob = await joinAs(workspaceId, await createUser(`콘텐츠 밥 ${stamp}`), 'member')
      const shared = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `콘텐츠 모두 ${stamp}` }) })).json()).page.id
      const other = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: '콘텐츠 분석의 다른 페이지' }) })).json()).page.id
      for (const page of [shared, other]) await grantAccess(ctx, page, { type: 'user', id: ann.userId }, 'view')
      const secret = (await createPage(bob.ctx, { privateTop: true, title: titleFromPlainText(`콘텐츠 밥 개인 ${stamp}`) })).id
      await dbQuery(
        `INSERT INTO page_view (workspace_id, page_id, user_id, viewed_at) VALUES ($1, $2, $3, now()), ($1, $2, $3, now() - interval '1 hour'), ($1, $4, $5, now())`,
        [workspaceId, shared, ann.userId, secret, bob.userId],
      )

      // ① 소유자 — 탭 둘(멤버가 먼저) · 화살표로 콘텐츠 · 찾으면 모두의 페이지 한 줄 · 밥의 개인 페이지는 없다
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.analytics` })
      // 탭 줄의 키 처리기가 붙은 뒤에 누른다(서버가 그린 단추에는 아직 처리기가 없다)
      await waitHydrated('[data-testid="workspace-analytics-tab-members"]', 15000)
      const ownerTabs = await tabsNow()
      await evaluate(`document.querySelector('[data-testid="workspace-analytics-tab-members"]')?.focus()`)
      await key('ArrowRight')
      const byArrow = await waitFor(`document.querySelector('[data-testid="workspace-analytics-tab-content"]')?.getAttribute('aria-selected') === 'true'
          && document.activeElement?.dataset.testid === 'workspace-analytics-tab-content'
          && !!document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-count"]`)})
          && document.querySelector('[data-testid="workspace-analytics-members"]')?.hidden === true`, 15000)
      const ownerFound = await search(stamp)
      const ownerRows = await rowIds()
      const ownerCells = await cells(shared)
      check('★ 소유자 · Enterprise — 탭 넷(멤버 → 콘텐츠 → AI → 검색 · VA-5) · 화살표(→)로 콘텐츠 탭 · 이름으로 찾으면 모두의 페이지 한 줄(조회 2 · 고유 1 · 링크) — 밥의 개인 페이지는 소유자에게도 없다',
        JSON.stringify(ownerTabs) === JSON.stringify(['members:true', 'content:false', 'ai:false', 'search:false']) && byArrow && ownerFound
          && JSON.stringify(ownerRows) === JSON.stringify([shared]) && ownerCells?.views === '2' && ownerCells?.viewers === '1' && ownerCells?.href === `/w/${workspaceId}/${shared}`,
        JSON.stringify({ ownerTabs, byArrow, ownerFound, ownerRows, ownerCells }))

      // ② 멤버 앤 — 콘텐츠 탭 하나 · 찾기 전에는 여러 줄 · 찾으면 한 줄 · API 도 같다(밥은 자기 개인 페이지까지 둘)
      await browseAs(ann.token)
      const annOpened = await openContent()
      const annTabs = await tabsNow()
      const beforeSearch = (await rowIds()).length
      const annFound = await search(stamp)
      const annRows = await rowIds()
      const count = await evaluate(`document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-count"]`)})?.textContent ?? ''`)
      const annApi = await (await fetch(contentApi(stamp), { headers: cookieOf(ann.token) })).json()
      const bobApi = await (await fetch(contentApi(stamp), { headers: cookieOf(bob.token) })).json()
      const ids = (body) => (body.analytics?.pages ?? []).map((p) => p.pageId).sort()
      check('★ 멤버 — 탭은 콘텐츠 하나 · 찾기 전 여러 줄 → 이름으로 찾으면 모두의 페이지 한 줄("페이지 1개") · 다른 멤버의 개인 페이지는 없다 · API 도 같다(밥은 자기 것까지 둘)',
        annOpened && JSON.stringify(annTabs) === JSON.stringify(['content:true']) && beforeSearch >= 2 && annFound && JSON.stringify(annRows) === JSON.stringify([shared])
          && count === '페이지 1개' && JSON.stringify(ids(annApi)) === JSON.stringify([shared]) && JSON.stringify(ids(bobApi)) === JSON.stringify([shared, secret].sort()),
        JSON.stringify({ annOpened, annTabs, beforeSearch, annFound, annRows, count, annApi: ids(annApi), bobApi: ids(bobApi) }))

      // ③ CSV — 지금 조건(찾는 말)의 주소 · text/csv · BOM · 그 줄 하나 · 밥의 페이지 없음
      const csvHref = await evaluate(`document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-csv"]`)})?.getAttribute('href') ?? ''`)
      const csv = await fetch(`${BASE}${csvHref}`, { headers: cookieOf(ann.token) })
      const csvBytes = new Uint8Array(await csv.arrayBuffer())
      const csvLines = new TextDecoder().decode(csvBytes).split('\r\n').filter((l) => l !== '')
      check('★ CSV — 지금 조건의 주소 · text/csv · BOM · 머리 + 그 줄 하나(조회 2 · 고유 1) · 밥의 개인 페이지 없음',
        csvHref.includes('/analytics/content/csv?') && csvHref.includes(`q=${stamp}`) && csv.status === 200 && (csv.headers.get('content-type') ?? '').startsWith('text/csv')
          && csvBytes[0] === 0xef && csvBytes[1] === 0xbb && csvBytes[2] === 0xbf && csvLines[0] === '페이지,팀스페이스,조회,고유 조회자,마지막 편집,마지막 편집자,만든 때,만든 사람,페이지 ID'
          && csvLines.length === 2 && csvLines[1].startsWith(`콘텐츠 모두 ${stamp},`) && csvLines[1].split(',').slice(2, 4).join(',') === '2,1' && csvLines[1].endsWith(`,${shared}`)
          && !csvLines.some((l) => l.includes('밥 개인')),
        JSON.stringify({ csvHref, status: csv.status, csvLines }))

      // ④ 정렬 — 지금 정렬(조회 ↓)의 머리를 다시 누르면 오름차순 · 다시 읽는다
      await clickSelector(`${CONTENT} [data-testid="workspace-content-sort"][data-key="views"]`)
      const ascending = await waitFor(`!!document.querySelector(${JSON.stringify(`${CONTENT} th[aria-sort="ascending"] [data-key="views"]`)})
          && (document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-csv"]`)})?.getAttribute('href') ?? '').includes('dir=asc')`, 5000)
      check('정렬 — 조회 머리를 다시 누르면 오름차순(aria-sort) · CSV 주소도 같은 차례', ascending)

      // ⑤ 폰 폭 · 어두운 테마 — 폰 폭으로 처음부터 연다 · 패널이 화면 안 · 표는 칸 안에서 민다 · 글자색이 바뀐다(테마는 `data-theme` 를 직접)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await openContent()
      // 큰 글자 · 좁은 화면에서는 내용 칸이 100px 안팎까지 준다(영향 판에서 96px — 날짜 칸이 넘쳤다) — 패널을 96px 로 묶어도 칸 안에 든다
      const fits = await evaluate(`(() => { const panel = document.querySelector('${PANEL}'); const p = panel?.getBoundingClientRect(); const box = document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-table"]`)})?.parentElement
          const tab = document.querySelector(${JSON.stringify(CONTENT)}); const was = panel?.style.width ?? ''
          if (panel) panel.style.width = '96px'
          const narrow = tab ? { scroll: tab.scrollWidth, client: tab.clientWidth } : null
          if (panel) panel.style.width = was
          return { p: p && { left: Math.round(p.left), right: Math.round(p.right) }, scrollsInside: box ? box.scrollWidth > box.clientWidth : null, inner: innerWidth, scroll: document.documentElement.scrollWidth, narrow } })()`)
      const colorAs = (theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const head = document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-count"]`)}); const field = document.querySelector(${JSON.stringify(`${CONTENT} [data-testid="workspace-content-search"]`)})
          const out = { text: head ? getComputedStyle(head).color : null, border: field ? getComputedStyle(field).borderTopColor : null }
          root.dataset.theme = was; return out })()`)
      const light = await colorAs('light')
      const dark = await colorAs('dark')
      check('★ 폰 폭(375) — 패널이 화면 안(가로 스크롤 없음 · 표는 자기 칸 안에서 민다 · 패널을 96px 로 묶어도 칸이 넘치지 않는다) · 어두운 테마에서 글자 · 칸 테두리 색이 바뀐다',
        !!fits.p && fits.p.left >= 0 && fits.p.right <= fits.inner + 1 && fits.scroll <= fits.inner + 1 && fits.scrollsInside === true
          && !!fits.narrow && fits.narrow.scroll <= fits.narrow.client + 1
          && light.text !== null && light.text !== dark.text && light.border !== dark.border,
        JSON.stringify({ fits, light, dark }))
    } finally {
      await setWorkspacePlan(workspaceId, before).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
