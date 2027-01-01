import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, clickSelector, createUser, ctx, evaluate, joinAs, key, move, pagesUrl, sectionIf, sectionThrew, send,
    session, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('조회 분석 — 페이지 분석 탭 (VA-2 · F-17-02)')) { try {
    // 정본 §3.8 [보강 VA-0] ⑦ ⑧ ⑩ [VA-2]. 소유자의 페이지에 편집 멤버(두 번째 사람)와 보기만 하는 멤버를 둔다.
    // ① 보기만 하는 멤버 — "업데이트 및 분석" 패널에 분석 탭이 없고, 아래의 "내 조회 기록"을 "기록하지 않음"으로 바꾸면 다시 연 것이
    //    세지 않는다(그 전의 조회는 남는다 — 소급하지 않는다) ② 두 번째 멤버가 연다 · 공개 화면의 익명 방문 하나(DB) ③ 소유자 — 분석 탭:
    //    오늘 막대를 가리키면(마우스) · 그래프에 포커스하고 End(키보드)면 "오늘 · 조회 4 · 고유 4" · 화살표로 어제 · 본 사람에 두 번째 멤버 ·
    //    익명은 "익명 방문자 1명"(한 명씩 서지 않는다) ④ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접 건다 — 앞 절이 계정 테마를 바꿔 두면
    //    미디어 흉내가 먹지 않는다 · VA-1 이 배운 것) — 패널이 화면 안 · 막대 색이 바뀐다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    //    끝에 소유자 세션 · 흉내를 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { grantAccess, revokeAccess } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now()
    const viewsBy = async (pageId, userId) => (await dbQuery(`SELECT count(*)::int AS n FROM page_view WHERE page_id = $1 AND user_id = $2`, [pageId, userId]))[0].n
    const waitViewsBy = async (pageId, userId, n, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 200) {
        if ((await viewsBy(pageId, userId)) === n) return true
        await sleep(200)
      }
      return false
    }
    const DIALOG = '[data-testid="page-updates"]'
    const TAB = '[data-testid="page-updates-tab-analytics"]'
    const HISTORY = `${DIALOG} [data-testid="page-view-history"]`
    const CHART = '[data-testid="page-analytics-chart"]'
    const READOUT = '[data-testid="page-analytics-readout"]'
    const ready = () => waitHydrated('[data-testid="page-topbar"] nav[aria-label="상위 경로"]', 15000)
    const openPanel = async () => {
      await waitHydrated('[data-testid="page-updates-open"]', 15000)
      for (let tries = 0; tries < 6; tries += 1) {
        await clickSelector('[data-testid="page-updates-open"]')
        if (await waitFor(`!!document.querySelector('${DIALOG}')`, 2000)) return true
      }
      return false
    }
    const readout = () => evaluate(`document.querySelector('${READOUT}')?.textContent ?? null`)
    try {
      // 수집이 켜져 있어야 한다 — 앞 절이 끈 채로 끝났을 때를 대비해 켠다(워크스페이스 · 소유자의 계정 층)
      await dbQuery(`UPDATE workspace SET analytics_enabled = true WHERE id = $1`, [workspaceId])
      await dbQuery(`UPDATE "user" SET analytics_opt_out = false WHERE id = $1`, [ctx.userId])
      const page = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `분석 탭 ${stamp}` }) })).json()).page.id
      const second = await joinAs(workspaceId, await createUser(`분석 두번째 ${stamp}`), 'member')
      const reader = await joinAs(workspaceId, await createUser(`분석 보기만 ${stamp}`), 'member')
      await grantAccess(ctx, page, { type: 'user', id: ctx.userId }, 'full_access')
      await revokeAccess(ctx, page, { type: 'workspace_everyone', id: null })
      await grantAccess(ctx, page, { type: 'user', id: second.userId }, 'edit')
      await grantAccess(ctx, page, { type: 'user', id: reader.userId }, 'view')

      // ① 보기만 하는 멤버 — 연 것은 조회 하나 · 패널에 분석 탭이 없다 · 내 조회 기록만 선다
      await browseAs(reader.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await ready()
      const readerFirst = await waitViewsBy(page, reader.userId, 1)
      const readerPanel = await openPanel()
      const historyReady = await waitFor(`document.querySelector('${HISTORY}')?.dataset.record === 'true'`, 8000)
      const readerView = await evaluate(`(() => { const d = document.querySelector('${DIALOG}')
          return { tab: !!document.querySelector('${TAB}'), tablist: !!d?.querySelector('[role="tablist"]'), analytics: !!d?.querySelector('[data-testid="page-analytics"]'),
            label: d?.getAttribute('aria-label'), text: d?.querySelector('[data-testid="page-view-history"]')?.textContent ?? '' } })()`)
      check('★ 보기만 하는 멤버 — "업데이트 및 분석" 패널에 분석 탭이 없고(수도 없다) 아래에 "내 조회 기록"(기록 · 기록하지 않음)이 선다',
        readerFirst && readerPanel && historyReady && !readerView.tab && !readerView.tablist && !readerView.analytics && readerView.label === '업데이트 및 분석'
          && readerView.text.includes('기록하지 않음'), JSON.stringify({ readerFirst, readerPanel, historyReady, readerView }))
      await evaluate(`document.querySelector('${HISTORY} [data-testid="page-view-history-off"]')?.click()`)
      const optedOut = await waitFor(`document.querySelector('${HISTORY}')?.dataset.record === 'false' && document.querySelector('${HISTORY}')?.dataset.blockedBy === 'page'`, 8000)
      const optRow = (await dbQuery(`SELECT count(*)::int AS n FROM page_view_opt_out WHERE page_id = $1 AND user_id = $2`, [page, reader.userId]))[0].n
      // 겹침 간격(60초) 밖으로 민 뒤 다시 연다 — 기록이 켜져 있었다면 둘째 조회가 선다
      await dbQuery(`UPDATE page_view SET viewed_at = viewed_at - interval '61 seconds' WHERE page_id = $1 AND user_id = $2`, [page, reader.userId])
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await ready()
      await sleep(1500) // 화면이 알릴 것이 있었다면 알릴 시간
      const readerAfter = await viewsBy(page, reader.userId)
      check('★ "기록하지 않음"으로 바꾸면 그 뒤에 연 것은 세지 않는다 — 앞의 조회 하나는 남는다(소급하지 않는다)',
        optedOut && optRow === 1 && readerAfter === 1, JSON.stringify({ optedOut, optRow, readerAfter }))

      // ② 두 번째 멤버가 연다 · 공개 화면의 익명 방문 하나
      await browseAs(second.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await ready()
      const secondCounted = await waitViewsBy(page, second.userId, 1)
      const anonHash = randomUUID().replace(/-/g, '').repeat(2)
      await dbQuery(`INSERT INTO page_view (workspace_id, page_id, visitor_hash) VALUES ($1, $2, $3)`, [workspaceId, page, anonHash])

      // ③ 소유자 — 분석 탭
      await browseAs(session)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await ready()
      const ownerCounted = await waitViewsBy(page, ctx.userId, 1)
      await openPanel()
      const tabShown = await waitFor(`!!document.querySelector('${TAB}')`, 5000)
      await clickSelector(TAB)
      const chartReady = await waitFor(`!!document.querySelector('${CHART} path[data-day]')`, 10000)
      const summary = await evaluate(`({ total: document.querySelector('[data-testid="page-analytics-total"]')?.textContent, unique: document.querySelector('[data-testid="page-analytics-unique"]')?.textContent,
          selected: document.querySelector('${TAB}')?.getAttribute('aria-selected'), days: document.querySelector('${CHART}')?.dataset.days })`)
      check('★ 편집자 — 분석 탭이 서고 누르면 그래프 · 기간의 합(조회 4 · 고유 4 — 보기만 · 두 번째 · 익명 · 나) · 기본 30일',
        secondCounted && ownerCounted && tabShown && chartReady && summary.total === '4' && summary.unique === '4' && summary.selected === 'true' && summary.days === '30',
        JSON.stringify({ secondCounted, ownerCounted, tabShown, chartReady, summary }))

      // 마우스로 오늘 막대를 가리킨다
      const todayBar = await evaluate(`(() => { const bars = [...document.querySelectorAll('${CHART} path[data-day]')]; const b = bars.at(-1); if (!b) return null
          b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { day: b.dataset.day, x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      if (todayBar) await move(todayBar.x, todayBar.y)
      const hovered = await waitFor(`document.querySelector('${READOUT}')?.textContent === '오늘 · 조회 4 · 고유 4'`, 3000)
      const hoverActive = await evaluate(`document.querySelector('${CHART} path[data-day="${todayBar?.day}"]')?.dataset.active ?? null`)
      check('★ 오늘 막대를 가리키면 "오늘 · 조회 4 · 고유 4" — 그 막대가 고른 날이 된다', hovered && hoverActive === 'true',
        JSON.stringify({ todayBar, readout: await readout(), hoverActive }))
      await move(5, 5) // 그래프 밖으로

      // 키보드 — 그래프에 포커스 · End 는 오늘 · ← 는 어제(0 — 1월 1일이면 작년이라 해가 붙는다) · 낭독기의 글(aria-valuetext)도 같다
      await evaluate(`document.querySelector('${CHART}')?.focus()`)
      await key('End')
      const keyToday = await waitFor(`document.querySelector('${READOUT}')?.textContent === '오늘 · 조회 4 · 고유 4'`, 3000)
      const valueText = await evaluate(`document.querySelector('${CHART}')?.getAttribute('aria-valuetext')`)
      await key('ArrowLeft')
      const keyYesterday = await waitFor(`/^(\\d+년 )?\\d+월 \\d+일 · 조회 0 · 고유 0$/.test(document.querySelector('${READOUT}')?.textContent ?? '')`, 3000)
      check('★ 키보드 — 그래프에 포커스하고 End 면 오늘 · ← 면 어제(조회 0) · 슬라이더의 aria-valuetext 가 같은 글',
        keyToday && valueText === '오늘 · 조회 4 · 고유 4' && keyYesterday, JSON.stringify({ keyToday, valueText, readout: await readout() }))

      const people = await evaluate(`(() => {
          const rows = [...document.querySelectorAll('[data-testid="page-analytics-viewer"]')]
          return { ids: rows.map((r) => r.dataset.userId ?? null), second: rows.find((r) => r.dataset.userId === ${JSON.stringify(second.userId)})?.textContent ?? '',
            anon: document.querySelector('[data-testid="page-analytics-anonymous"]')?.textContent ?? '',
            created: document.querySelector('[data-testid="page-analytics-created"]')?.dataset.userId ?? null,
            avatars: rows.filter((r) => r.querySelector('[data-testid="person-avatar"]')).length } })()`)
      check('★ 본 사람 — 두 번째 멤버(이름 · 조회 1회) · 보기만 · 나 셋(아바타) · 익명은 "익명 방문자 1명" 한 줄로만 · 만든 사람은 나',
        people.ids.length === 3 && people.ids.includes(second.userId) && people.ids.includes(reader.userId) && people.ids.includes(ctx.userId)
          && people.second.includes(`분석 두번째 ${stamp}`) && people.second.includes('조회 1회') && people.avatars === 3
          && people.anon.startsWith('익명 방문자 1명') && !people.ids.includes(null) && people.created === ctx.userId,
        JSON.stringify(people))

      // ④ 폰 폭 · 어두운 테마 — 폰 폭으로 처음부터 연다 · 패널이 화면 안 · 막대 색이 바뀐다(테마는 `data-theme` 를 직접)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await ready()
      await openPanel()
      await waitFor(`!!document.querySelector('${TAB}')`, 5000)
      await clickSelector(TAB)
      await waitFor(`!!document.querySelector('${CHART} path[data-day]')`, 10000)
      const fits = await evaluate(`(() => { const d = document.querySelector('${DIALOG}')?.getBoundingClientRect(); const c = document.querySelector('${CHART}')?.getBoundingClientRect()
          const m = document.querySelector('[data-testid="page-menu"]')?.getBoundingClientRect(); const bar = document.querySelector('[data-testid="page-topbar"]')?.getBoundingClientRect()
          return { d: d && { left: Math.round(d.left), right: Math.round(d.right), width: Math.round(d.width) }, chart: c && Math.round(c.width), inner: innerWidth, scroll: document.documentElement.scrollWidth,
            menu: m && { left: Math.round(m.left), right: Math.round(m.right) }, topbar: bar && { left: Math.round(bar.left), right: Math.round(bar.right) } } })()`)
      const colorAs = (theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const b = document.querySelector('${CHART} path[data-day]'); const d = document.querySelector('${DIALOG}')
          const bar = b ? getComputedStyle(b).fill : null; const bg = d ? getComputedStyle(d).backgroundColor : null
          root.dataset.theme = was; return { bar, bg } })()`)
      const light = await colorAs('light')
      const dark = await colorAs('dark')
      check('★ 폰 폭(375) — 패널이 화면 안(가로 스크롤 없음 · 그래프가 선다) · 어두운 테마에서 막대 · 패널 바탕이 바뀐다',
        !!fits.d && fits.d.left >= 0 && fits.d.right <= fits.inner + 1 && fits.d.width >= 280 && fits.chart > 200 && fits.scroll <= fits.inner + 1
          && light.bar !== dark.bar && light.bg !== dark.bg, JSON.stringify({ fits, light, dark }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
