import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, createPage, createUser, ctx, evaluate, joinAs, json, pagesUrl, sectionIf, sectionThrew, send, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('조회 분석 — 기록 · 옵트아웃 (VA-1 · F-17-02 · F-17-03)')) { try {
    // 정본 §3.8 [보강 VA-0] ② ④ ⑤ ⑦ ⑧. ① 문서로 연 자식 B 와 경로 링크로 옮겨 간 부모 A 가 조회 하나씩(읽기 API 의 오늘 총 · 고유 · 조회자)
    // ② 소유자가 설정 → 일반의 "페이지 조회 분석" 을 끈다(폰 폭 · 어두운 테마에서도 그 줄이 선다) → 새로 연 C 는 조회가 없고 읽기는 비운다 →
    // 다시 켜면 A 의 조회가 돌아온다 ③ 볼 수만 있는 멤버는 읽기가 403 · 자기 조회 끄기는 된다 ④ 공개 화면 — 쿠키 없이 받으면 proxy 가 방문자
    // 쿠키를 심고 그 조회가 그 쿠키의 해시로 남는다 · 다시 쿠키 없이 받으면 새 고유 · 신고 경로에는 쿠키를 만들지 않는다. 스스로 데이터를
    // 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 수집 스위치를 켜 두고 흉내(폭 · 테마)를 푼다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { visitorHash } = await import(new URL('../../../src/lib/analytics/visitor.ts', import.meta.url).href)
    const { grantAccess, revokeAccess } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const { publishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    const stamp = Date.now()
    const analyticsOf = async (pageId, headers = authed) => {
      const r = await fetch(`${pagesUrl}/${pageId}/analytics?days=7&tz=Asia/Seoul`, { headers })
      return { status: r.status, a: r.status === 200 ? (await r.json()).analytics : null }
    }
    const viewsIn = async (pageId) => (await dbQuery(`SELECT count(*)::int AS n FROM page_view WHERE page_id = $1`, [pageId]))[0].n
    const waitViews = async (pageId, n, ms = 8000) => {
      for (let waited = 0; waited < ms; waited += 200) {
        if ((await viewsIn(pageId)) === n) return true
        await sleep(200)
      }
      return false
    }
    const switchInDb = async () => (await dbQuery(`SELECT analytics_enabled AS enabled FROM workspace WHERE id = $1`, [workspaceId]))[0].enabled
    const waitSwitch = async (want) => {
      for (let i = 0; i < 50; i += 1) {
        if ((await switchInDb()) === want) return true
        await sleep(100)
      }
      return false
    }
    const ROW = '[data-testid="setting-row"][data-setting-key="workspace.analytics_enabled"]'
    const CONTROL = `${ROW} [data-testid="setting-control"]`
    const ready = (sel = '[data-testid="page-topbar"] nav[aria-label="상위 경로"]') => waitHydrated(sel, 15000)
    // 스위치를 누르고 서버(DB)가 바라는 값이 될 때까지 기다린다(FL-3). 전체 판에서 다시 켜기 클릭이 먹지 않아 뒤 두 줄이 `blockedBy:"workspace"` 로
    // 연쇄했다. 누르기 전에 **붙었고 누를 수 있다**(disabled 아님 · 저장 중 아님 · 첫 값이 섰다 = 바라는 값의 반대)를 기다린다. 그래도 안 되면
    // **이 절을 멈춘다**(전제 실패 하나 — 다시 누르면 늦게 온 첫 응답과 겹쳐 도로 돌릴 수 있다). 실패 상세에 누르기 직전의 스위치 · 쓰기 요청과 응답.
    const pressSwitch = async (want, what) => {
      const hydrated = await waitHydrated(CONTROL, 15000)
      const stateJs = `(() => { const e = document.querySelector(${JSON.stringify(CONTROL)}); return e ? { checked: e.checked, ariaChecked: e.getAttribute('aria-checked'), disabled: e.disabled, ariaBusy: e.getAttribute('aria-busy') } : null })()`
      const pressable = await waitFor(`(() => { const s = ${stateJs}; return !!s && !s.disabled && s.ariaBusy === null && s.checked === ${JSON.stringify(!want)} })()`, 10000)
      await evaluate(`(() => {
          if (window.__switchWrites) return true
          window.__switchWrites = []
          const original = window.fetch
          window.fetch = async (...args) => {
            const method = String(args[1]?.method ?? 'GET')
            const note = method !== 'GET' && String(args[0]).includes('/settings/') ? { method, sentAt: Date.now() } : null
            if (note) window.__switchWrites.push(note)
            const response = await original(...args)
            if (note) { note.status = response.status; note.doneAt = Date.now() }
            return response
          }
          return true
        })()`)
      const before = await evaluate(stateJs)
      const clickedAt = Date.now()
      await evaluate(`document.querySelector(${JSON.stringify(CONTROL)})?.click()`)
      const got = await waitSwitch(want)
      if (!got) {
        const after = await evaluate(stateJs).catch((e) => ({ error: String(e) }))
        const writes = await evaluate(`window.__switchWrites ?? null`).catch(() => null)
        throw new Error(`★ 조회 분석 스위치를 ${what} 못했다 — 이 절을 멈춘다(전제 실패 하나): ${JSON.stringify({
          want, hydrated, pressable, before, after, sinceClickMs: Date.now() - clickedAt, lastSeenInDb: await switchInDb(),
          writes: writes?.map((w) => ({ method: w.method, status: w.status ?? null, sentAfterClickMs: w.sentAt - clickedAt, doneAfterClickMs: w.doneAt ? w.doneAt - clickedAt : null })) ?? null,
        })}`)
      }
      return got
    }
    try {
      const pageA = await createPage({ title: `조회 부모 ${stamp}` })
      const pageB = await createPage({ title: `조회 자식 ${stamp}`, parentPageId: pageA })
      const pageC = await createPage({ title: `조회 꺼진 뒤 ${stamp}` })

      // ① 문서로 연 B · 경로 링크로 옮겨 간 A — 새로 연 것마다 조회 하나
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageB}` })
      await ready()
      const bCounted = await waitViews(pageB, 1)
      await evaluate(`document.querySelector(${JSON.stringify(`[data-testid="page-topbar"] nav[aria-label="상위 경로"] a[href="/w/${workspaceId}/${pageA}"]`)})?.click()`)
      const movedToA = await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}/${pageA}`)}`, 10000)
      await ready()
      const aCounted = await waitViews(pageA, 1)
      const first = await analyticsOf(pageA)
      check('★ 새로 연 페이지는 조회 하나 — 문서로 연 B · 앱 안에서 옮겨 간 A · 읽기 API 의 오늘 총 1 · 고유 1 · 조회자에 나',
        bCounted && movedToA && aCounted && first.status === 200 && first.a.enabled && first.a.total === 1 && first.a.unique === 1
          && first.a.days.length === 7 && first.a.days.at(-1).total === 1 && first.a.viewers.length === 1 && first.a.viewers[0].userId === ctx.userId,
        JSON.stringify({ bCounted, movedToA, aCounted, status: first.status, total: first.a?.total, days: first.a?.days?.map((d) => d.total), viewers: first.a?.viewers?.map((v) => v.userId) }))

      // ② 소유자가 설정 → 일반에서 끈다(화면으로) — 폰 폭 · 어두운 테마에서도 그 줄이 선다
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.general` })
      const rowReady = await waitHydrated(CONTROL, 15000)
      const shown = await evaluate(`(() => { const row = document.querySelector(${JSON.stringify(ROW)}); return { label: row?.textContent.includes('페이지 조회 분석') ?? false, on: document.querySelector(${JSON.stringify(CONTROL)})?.checked ?? null } })()`)
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await sleep(300)
      const fits = await evaluate(`(() => { const row = document.querySelector(${JSON.stringify(ROW)}); const r = row?.getBoundingClientRect(); return !!r && r.width > 0 && r.right <= innerWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1 })()`)
      await send('Emulation.clearDeviceMetricsOverride')
      // 테마는 `<html data-theme>` 로 건다 — 앞 절이 계정의 테마를 밝게 · 어둡게로 정해 두면 미디어 흉내(prefers-color-scheme)가 먹지 않는다
      // (전체 판에서만 같은 색이 나왔다). 원래 값으로 되돌린다
      const colorAs = (theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}; const c = getComputedStyle(document.querySelector(${JSON.stringify(ROW)})).color; root.dataset.theme = was; return c })()`)
      const lightColor = await colorAs('light')
      const darkColor = await colorAs('dark')
      check('설정 → 일반에 "페이지 조회 분석" 토글(기본 켬) · 폰 폭(390)에서 칸 밖으로 넘치지 않는다 · 어두운 테마에서 글자색이 바뀐다',
        rowReady && shown.label && shown.on === true && fits && lightColor !== darkColor, JSON.stringify({ rowReady, shown, fits, lightColor, darkColor }))
      const off = await pressSwitch(false, '끄지')
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageC}` })
      await ready()
      await sleep(1500) // 화면이 알릴 것이 있었다면 알릴 시간
      const offRead = await analyticsOf(pageA)
      check('★ 끄면 — 새로 연 C 에 조회가 없고 · 읽기는 비운다(enabled false · 총 0 · 조회자 없음) · 행은 남는다',
        off && (await viewsIn(pageC)) === 0 && offRead.status === 200 && offRead.a.enabled === false && offRead.a.total === 0
          && offRead.a.viewers.length === 0 && (await viewsIn(pageA)) === 1,
        JSON.stringify({ off, c: await viewsIn(pageC), status: offRead.status, enabled: offRead.a?.enabled, total: offRead.a?.total }))
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.general` })
      const onAgain = await pressSwitch(true, '다시 켜지')
      const back = await analyticsOf(pageA)
      check('다시 켜면 남아 있던 A 의 조회가 돌아온다', onAgain && back.a?.enabled === true && back.a.total === 1, JSON.stringify({ onAgain, total: back.a?.total }))

      // ③ 볼 수만 있는 멤버 — 읽기는 403 · 자기 조회 끄기는 된다(자기 흔적의 일)
      const reader = await joinAs(workspaceId, await createUser(`조회 보기만 ${stamp}`), 'member')
      const asReader = { ...json, cookie: `nc_session=${reader.token}` }
      const shared = await createPage({ title: `조회 보기만의 페이지 ${stamp}` })
      await grantAccess(ctx, shared, { type: 'user', id: ctx.userId }, 'full_access')
      await revokeAccess(ctx, shared, { type: 'workspace_everyone', id: null })
      await grantAccess(ctx, shared, { type: 'user', id: reader.userId }, 'view')
      const readerRead = await analyticsOf(shared, asReader)
      const optOut = await fetch(`${pagesUrl}/${shared}/analytics/view-history`, { method: 'PUT', headers: asReader, body: JSON.stringify({ record: false }) })
      const optBody = optOut.ok ? await optOut.json() : null
      const ownerRead = await analyticsOf(shared)
      check('★ 볼 수만 있는 멤버는 페이지 분석을 못 읽는다(403) · 자기 조회 끄기는 된다 · 소유자는 읽는다',
        readerRead.status === 403 && optOut.status === 200 && optBody?.record === false && optBody?.blockedBy === 'page' && ownerRead.status === 200,
        JSON.stringify({ reader: readerRead.status, optOut: optOut.status, optBody, owner: ownerRead.status }))

      // ④ 공개 화면 — 쿠키 없이 받으면 proxy 가 방문자 쿠키를 심고 그 조회가 그 쿠키의 해시로 남는다
      const published = await publishPage(ctx, pageA)
      const token = published.ok ? published.value.token : null
      const visitorOf = (res) => res.headers.getSetCookie().find((c) => c.startsWith('nc_visitor='))?.split(';')[0].slice('nc_visitor='.length) ?? null
      const anon1 = await fetch(`${BASE}/p/${token}`, { redirect: 'manual' })
      const key1 = visitorOf(anon1)
      const latestHash = async () => (await dbQuery(`SELECT visitor_hash FROM page_view WHERE page_id = $1 AND visitor_hash IS NOT NULL ORDER BY id DESC LIMIT 1`, [pageA]))[0]?.visitor_hash ?? null
      const hash1 = await latestHash()
      const anon2 = await fetch(`${BASE}/p/${token}`, { redirect: 'manual' })
      const key2 = visitorOf(anon2)
      const again = await fetch(`${BASE}/p/${token}`, { redirect: 'manual', headers: { cookie: `nc_visitor=${key1}` } })
      const report = await fetch(`${BASE}/p/${token}/report`, { redirect: 'manual' })
      const publicRead = await analyticsOf(pageA)
      check('★ 공개 화면의 익명 조회 — 심은 쿠키의 해시로 남고(쿠키 값은 저장하지 않는다) · 쿠키 없이 다시 받으면 새 고유 · 같은 쿠키는 접힌다 · 신고 경로에는 쿠키가 없다',
        anon1.status === 200 && typeof key1 === 'string' && hash1 === visitorHash(workspaceId, key1) && anon2.status === 200 && key2 !== null && key2 !== key1
          && again.status === 200 && visitorOf(again) === null && visitorOf(report) === null
          && publicRead.a?.total === 3 && publicRead.a.unique === 3 && publicRead.a.viewers.length === 1,
        JSON.stringify({ s1: anon1.status, key1: key1 !== null, hashMatches: hash1 === (key1 && visitorHash(workspaceId, key1)), s2: anon2.status, fresh2: key2 !== key1, again: visitorOf(again), report: visitorOf(report), total: publicRead.a?.total, unique: publicRead.a?.unique }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined)
      await dbQuery(`UPDATE workspace SET analytics_enabled = true WHERE id = $1`, [workspaceId]).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
