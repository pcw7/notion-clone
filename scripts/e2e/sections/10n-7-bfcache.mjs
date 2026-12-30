export default async function run(e2e) {
  const { api, BASE, check, devtoolsPort, evaluate, sectionIf, sectionThrew, send, tabs, textRun, waitFor, workspaceId } = e2e

  if (sectionIf('뒤로 가기 캐시 — 표 변경 구독 (10n-7 · F-04-24)')) { try {
    const sectionStart = Date.now()
    // 떠난 표 화면이 뒤로 가기 캐시(bfcache)에 얼어 있는 동안 표 변경 구독(SSE)을 닫는다(`use-table-changes.ts`). 전에는 그 구독이 열린 채
    // 남아 표 화면을 몇 번 옮겨 다니면 호스트당 연결 6개를 다 차지했고, 새 화면의 요청이 서버에 닿지도 못했다(관계형 대상 목록이 8초 넘게
    // 오지 않아 판이 멈췄다 · 링크가 보이기만 해도 미리받던 동안은 떠날 때 진행 중인 요청이 있어 화면이 캐시에 들지 못해 가려졌다).
    // 그 막힘을 이 절에서 다시 만들지는 못했다(여덟 번 오가도 막히지 않았다 — 크롬이 얼린 화면의 연결을 붙드는 조건을 흉내 내지 못했다).
    // 그래서 불변식을 직접 본다 — 문서마다 먼저 도는 기록기가 EventSource 의 열기 · 닫기를 세고, 캐시에서 돌아온 화면이 "떠날 때 닫고
    // 돌아와 다시 열었는가" 를 말한다. 원래 멈춘 장면은 관계형 절이다(닫지 않으면 두 판 모두 멈췄다).
    // 돌아오면 다시 읽는다 — 숨은 동안 더한 행이 선다.
    const stamp = Date.now()
    // 앞 절이 닫지 못한 탭을 거둔다(FL-1) — 열린 탭이 있으면 브라우저가 화면을 캐시에 넣지 않을 수 있다(메모리 · 프로세스 압박). 거둔 수를 상세에 적는다
    const leftoverTabs = tabs.length
    for (const tab of tabs.splice(0)) {
      await send('Target.closeTarget', { targetId: tab.targetId }).catch(() => undefined)
      tab.ws.close()
    }
    const pageTargets = async () => {
      const list = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json().catch(() => [])
      return list.filter((t) => t.type === 'page').length
    }
    const dbs = []
    for (let i = 0; i < 2; i += 1) dbs.push((await api('POST', '/databases', { name: `캐시 ${i} ${stamp}` })).body.database)
    // 문서마다 먼저 도는 기록기 — 캐시에서 돌아왔는지(pageshow · persisted) · EventSource 의 열기 · 닫기 수
    const { identifier: restoreWatch } = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.addEventListener('pageshow', (e) => { if (e.persisted) window.__restored = (window.__restored ?? 0) + 1 })
          ;(() => { const O = window.EventSource; if (!O) return; window.__esOpened = 0; window.__esClosed = 0
            window.EventSource = function (...args) { const s = new O(...args); window.__esOpened += 1; const close = s.close.bind(s)
              s.close = () => { window.__esClosed += 1; close() }; return s }
            window.EventSource.prototype = O.prototype })()
          ;(() => { const f = window.fetch; window.__treeAnswered = 0; window.__deltaAnswered = 0
            window.fetch = function (input, init) { const p = f.call(this, input, init); const url = String(typeof input === 'string' ? input : input?.url)
              if (url.includes('/tree/changes')) p.then(() => { window.__treeAnswered += 1 }, () => {})
              if (url.includes('/changes/delta')) p.then(() => { window.__deltaAnswered += 1 }, () => {})
              return p } })()`,
    })
    const titleProp = (await api('GET', `/views/${dbs[0].defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    // 첫째 표 → 둘째 표(문서째 옮긴다 — 첫째가 캐시에 든다). 트리 묻기(FX-15)의 답을 하나 받은 뒤에 옮긴다 — 그 답의 헤더가 캐시를 막을 수 있다(FX-16).
    // 그 사이 첫째 표에 행을 더하고 뒤로 간다 — 첫째 표가 캐시에서 돌아온다. 브라우저는 제 사정(`masked` — 메모리 · 상한)으로도 캐시를 버리므로 세
    // 번까지 해 본다(FX-34). 우리 화면이 막는 것이면 세 번 다 돌아오지 못한다.
    let hidden = ''
    let restored = false
    let tries = 0
    while (!restored && tries < 3) {
      tries += 1
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbs[0].id}?v=${dbs[0].defaultViewId}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"]') && window.__esOpened >= 1 && window.__treeAnswered >= 1`, 15000)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbs[1].id}?v=${dbs[1].defaultViewId}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
      hidden = `숨은 동안 ${stamp} ${tries}`
      await api('POST', `/views/${dbs[0].defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(hidden)] } }] })
      await evaluate('history.back()')
      restored = await waitFor(`(window.__restored ?? 0) >= 1 && location.pathname.includes(${JSON.stringify(dbs[0].id)})`, 8000)
    }
    // 실패 상세(FL-1) — 브라우저가 캐시를 거부한 까닭(`notRestoredReasons` — 캐시에서 돌아오지 못한 문서의 이동 기록에만 선다 · 돌아왔으면 null) ·
    // 열린 탭 수 · `window.__restored` · 돌아온 문서의 `navigation.type`
    const cacheDetail = async () => JSON.stringify(await evaluate(`(() => {
        const nav = performance.getEntriesByType('navigation')[0]
        return {
          restored: window.__restored ?? 0, navType: nav?.type ?? null, path: location.pathname,
          notRestoredReasons: nav && 'notRestoredReasons' in nav ? JSON.parse(JSON.stringify(nav.notRestoredReasons)) : '(이 브라우저는 notRestoredReasons 를 모른다)',
        }
      })()`).catch((e) => ({ error: String(e) })).then(async (page) => ({ ...page, pageTargets: await pageTargets(), leftoverTabs })))
    check('전제 — 뒤로 가면 화면이 캐시에서 돌아온다(pageshow · persisted)', restored, restored ? `${tries}번째에 돌아왔다` : await cacheDetail())
    const es = await evaluate('({ opened: window.__esOpened, closed: window.__esClosed })')
    check('★ 캐시에 들 때 구독을 닫았고 돌아와 다시 열었다 — 얼어 있는 동안 연결을 붙들지 않는다(닫기 ≥ 1 · 열기 ≥ 2)',
      es.closed >= 1 && es.opened >= 2, JSON.stringify(es))
    check('★ 캐시에서 돌아온 표는 다시 읽는다 — 숨은 동안 더한 행이 선다',
      await waitFor(`(document.querySelector('[data-testid="db-table"]')?.textContent ?? '').includes(${JSON.stringify(hidden)})`, 8000))
    const after = `돌아온 뒤 ${stamp}`
    await api('POST', `/views/${dbs[0].defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(after)] } }] })
    check('★ 그리고 다시 구독한다 — 돌아온 뒤에 더한 행도 새로고침 없이 선다',
      await waitFor(`(document.querySelector('[data-testid="db-table"]')?.textContent ?? '').includes(${JSON.stringify(after)})`, 8000))
    // 변경을 받은 뒤(표 변경 따라잡기 `changes/delta` 의 답을 받았다)에도 다시 캐시에 든다 — 그 답이 `no-store` 면 이 문서는 더 캐시에 들지 못한다(FX-17)
    const deltas = await evaluate('window.__deltaAnswered ?? 0')
    check('전제 — 이 표가 변경 따라잡기의 답을 받았다', deltas >= 1, String(deltas))
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbs[1].id}?v=${dbs[1].defaultViewId}` })
    await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
    await evaluate('history.back()')
    check('★ 변경을 받은 뒤에도 뒤로 가면 다시 캐시에서 돌아온다(FX-17)',
      await waitFor(`(window.__restored ?? 0) >= 2 && location.pathname.includes(${JSON.stringify(dbs[0].id)})`, 8000),
      `${await cacheDetail()} · no-store 로 답받은 JS 요청: ${JSON.stringify(e2e.cdp.noStoreResponses(sectionStart))}`)
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: restoreWatch })
  } catch (thrown) { await sectionThrew(thrown) } }
}
