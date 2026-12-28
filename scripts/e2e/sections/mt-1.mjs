import { setTimeout as sleep } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'

export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickSelector, clickUntil, confirmMoveIfAsked, evaluate, fulfillPaused, key, pausedCount, readBody,
    releasePaused, releasePausedReversed, sectionIf, sectionThrew, send, snap, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('옮기기 창의 목적지는 창을 열 때 묻는다 (MT-1 · F-02-08)')) { try {
    // 정본 §3.5 [보강 MT-1]. 페이지 · 데이터베이스 화면의 서버 렌더에 다른 페이지의 제목이 실리지 않는다(전에는 워크스페이스의 모든 페이지 · 행이 화면마다
    // 실렸다). 창을 열면 묻고(그동안 "불러오는 중") 서고, 치면 150ms 뒤에 다시 묻고, 늦게 온 앞의 답은 버린다(차례표) · 실패하면 한 줄 + 다시 시도.
    // 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만 · 크기는 MT1_ROWS=행 수 가 주어졌을 때만 잰다.
    const stamp = Date.now().toString(36)
    const pageOf = async (title, where = {}) => (await api('POST', '/pages', { title, ...where })).body.page.id
    const parent = await pageOf(`엠티부모 ${stamp}`)
    const host = await pageOf(`엠티본문 ${stamp}`, { parentPageId: parent })
    const child = await pageOf(`엠티자손 ${stamp}`, { parentPageId: host })
    const alpha = await pageOf(`엠티알파 ${stamp}`)
    const beta = await pageOf(`엠티베타 ${stamp}`)
    const db = (await api('POST', '/databases', { name: `엠티표 ${stamp}` })).body.database
    const rowTitle = (await api('GET', `/data-sources/${db.dataSourceId}/properties`)).body.schema.properties.find((p) => p.type === 'title').id
    const addRow = async (title) => (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: rowTitle, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
    const ROWNAME = `엠티행 ${stamp}`
    const rowId = await addRow(ROWNAME)
    // 다른 표의 항목 — 사이드바에도 이 화면에도 없는 제목(화면의 HTML 에 실렸는지 본다)
    const db2 = (await api('POST', '/databases', { name: `엠티표둘 ${stamp}` })).body.database
    const rowTitle2 = (await api('GET', `/data-sources/${db2.dataSourceId}/properties`)).body.schema.properties.find((p) => p.type === 'title').id
    const ROWNAME2 = `엠티먼행 ${stamp}`
    await api('POST', `/views/${db2.defaultViewId}/rows`, { cells: [{ propertyId: rowTitle2, value: { type: 'title', title: [textRun(ROWNAME2)] } }] })

    const TARGET = (id) => `[data-testid="move-to-page"][data-page-id="${id}"]`
    const FILTER = 'input[aria-label="이동할 위치 검색"]'
    const optionIds = async () => JSON.parse(await evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid="move-to-page"]')].map((e) => e.dataset.pageId))`))
    const setFilter = (text) => evaluate(`(() => {
        const el = document.querySelector('${FILTER}')
        if (!el) return false
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(text)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return el.value === ${JSON.stringify(text)}
      })()`)
    const openPicker = async () => {
      await waitHydrated('[data-testid="move-open"]', 15000)
      return clickUntil('[data-testid="move-open"]', `!!document.querySelector('[data-testid="move-picker"]')`, 5, 3000)
    }
    // 페이지 메뉴("···") 안의 창은 Esc 로 닫히고, 머리의 단추는 한 번 더 누르면 닫힌다 — 닫힌 것이 보일 때까지 둘 다 해 본다
    const closePicker = async () => {
      await key('Escape')
      if (await waitFor(`!document.querySelector('[data-testid="move-picker"]')`, 1500)) return true
      if (await evaluate(`!!document.querySelector('[data-testid="move-open"]')`)) await clickSelector('[data-testid="move-open"]')
      return waitFor(`!document.querySelector('[data-testid="move-picker"]')`, 3000)
    }
    // 앞 목록은 답이 올 때까지 남는다 — 이미 서 있던 줄이 아니라 모든 줄이 이름표를 품을 때까지 기다린다
    const narrowedToStamp = () =>
      waitFor(`(() => { const rows = [...document.querySelectorAll('[data-testid="move-to-page"]')]; return rows.length > 0 && rows.every((row) => row.textContent.includes('${stamp}')) })()`, 10000)
    const htmlOf = async (path) => (await fetch(`${BASE}${path}`, { headers: authed })).text()
    const theme = await evaluate(`document.documentElement.dataset.theme ?? null`)
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── ① 창을 열기 전 — 화면의 HTML 에 다른 페이지 제목이 없다(사이드바에 없는 행의 제목으로 본다) ──
      const pageHtml = await htmlOf(`/w/${workspaceId}/${host}`)
      const dbHtml = await htmlOf(`/w/${workspaceId}/db/${db.id}`)
      check('★ 페이지 화면의 서버 렌더에 다른 페이지(행)의 제목이 실리지 않는다 — 열기 전에는 묻지도 싣지도 않는다',
        pageHtml.includes(`엠티본문 ${stamp}`) && !pageHtml.includes(ROWNAME2), JSON.stringify({ own: pageHtml.includes(`엠티본문 ${stamp}`), other: pageHtml.includes(ROWNAME2), bytes: pageHtml.length }))
      check('★ 데이터베이스 화면의 서버 렌더에도 — 항목이 아닌 다른 페이지의 제목이 실리지 않는다',
        dbHtml.includes(`엠티표 ${stamp}`) && !dbHtml.includes(ROWNAME2),
        JSON.stringify({ own: dbHtml.includes(`엠티표 ${stamp}`), other: dbHtml.includes(ROWNAME2), bytes: dbHtml.length }))

      // ── ② 열면 묻는다 — "불러오는 중" 한 줄 → 목록 · 현재 위치가 맨 위 · 자기와 자손은 없다 ──
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
      await waitFor(`!!document.querySelector('[data-testid="move-open"]')`, 15000)
      await send('Fetch.enable', { patterns: [{ urlPattern: '*/move/targets*', requestStage: 'Request' }] })
      const up = await openPicker()
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      const asked = pausedCount() >= 1
      const loadingShown = await waitFor(`!!document.querySelector('[data-testid="move-loading"]')`, 3000)
      await snap('mt1-loading-1280-light.png')
      const noOptionYet = (await optionIds()).length === 0
      await releasePaused()
      await send('Fetch.disable')
      const listed = await waitFor(`!!document.querySelector('${TARGET(parent)}')`, 10000)
      const first = (await optionIds())[0]
      const ids = await optionIds()
      await snap('mt1-empty-1280-light.png')
      check('★ 창을 열면 그때 묻고 그동안 "불러오는 중" 한 줄이다 — 목록이 서고 지금 놓인 페이지가 맨 위(현재 위치)다',
        up && asked && loadingShown && noOptionYet && listed && first === parent && (await evaluate(`document.querySelector('${TARGET(parent)}')?.disabled === true`)),
        JSON.stringify({ up, asked, loadingShown, noOptionYet, listed, first, ids: ids.length }))
      // 전체 판의 DB 는 페이지가 쌓여 첫 50개에 이 절의 것이 다 들지 않는다 — 이 절의 이름표(stamp)로 좁혀 본다
      await setFilter(stamp)
      await narrowedToStamp()
      const mine = await optionIds()
      check('★ 자기와 자손은 목록에 없고 다른 페이지 · 데이터베이스 항목의 페이지는 있다',
        !ids.includes(host) && !ids.includes(child) && !mine.includes(host) && !mine.includes(child)
          && mine.includes(alpha) && mine.includes(beta) && mine.includes(rowId) && mine.includes(parent), JSON.stringify({ ids: ids.length, mine }))

      // ── ③ 치면 찾는다 — 150ms 뒤에 다시 묻고 앞 목록은 답이 올 때까지 남는다 ──
      await setFilter('엠티알')
      const found = await waitFor(`document.querySelectorAll('[data-testid="move-to-page"]').length === 1 && !!document.querySelector('${TARGET(alpha)}')`, 5000)
      await snap('mt1-search-1280-light.png')
      check('★ 글자를 치면 서버가 찾는다 — 제목이 맞는 것만 남는다', found, JSON.stringify(await optionIds()))
      await setFilter('엠티없는글자')
      const empty = await waitFor(`document.querySelectorAll('[data-testid="move-to-page"]').length === 0 && (document.querySelector('[data-testid="move-picker"]')?.textContent ?? '').includes('옮길 수 있는 곳이 없습니다')`, 5000)
      check('맞는 것이 없으면 "옮길 수 있는 곳이 없습니다"', empty)

      // ── ④ 늦은 앞의 답이 이기지 않는다 — 요청을 붙잡아 차례를 뒤집는다 ──
      await setFilter('')
      await waitFor(`!!document.querySelector('${TARGET(parent)}')`, 5000)
      await send('Fetch.enable', { patterns: [{ urlPattern: '*/move/targets*', requestStage: 'Request' }] })
      try {
        await setFilter('엠티알')
        for (let i = 0; i < 100 && pausedCount() < 1; i += 1) await sleep(50)
        await setFilter('엠티베')
        for (let i = 0; i < 100 && pausedCount() < 2; i += 1) await sleep(50)
        const held = pausedCount()
        await releasePausedReversed()
        const gotBeta = await waitFor(`!!document.querySelector('${TARGET(beta)}')`, 5000)
        await sleep(800)
        const finalIds = await optionIds()
        check('★ 앞 검색어의 답이 나중에 와도 화면은 마지막 검색어의 답이다(차례표)',
          held === 2 && gotBeta && finalIds.length === 1 && finalIds[0] === beta, JSON.stringify({ held, gotBeta, finalIds }))
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused()
      }

      // ── ⑤ 실패하면 한 줄로 말하고 다시 시도할 수 있다 ──
      await closePicker()
      await send('Fetch.enable', { patterns: [{ urlPattern: '*/move/targets*', requestStage: 'Request' }] })
      try {
        await openPicker()
        for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
        await fulfillPaused(503, { error: 'busy' })
        const failed = await waitFor(`!!document.querySelector('[data-testid="move-load-error"]')`, 5000)
        await snap('mt1-failed-1280-light.png')
        const nothingElse = (await optionIds()).length === 0
        await send('Fetch.disable')
        await clickSelector('[data-testid="move-load-retry"]')
        // 검색어(엠티베)는 닫았다 열어도 남는다 — 다시 시도하면 그 검색어의 답이 선다
        const back = await waitFor(`!!document.querySelector('${TARGET(beta)}') && !document.querySelector('[data-testid="move-load-error"]')`, 5000)
        check('★ 묻기가 실패하면 한 줄로 말하고 "다시 시도" 로 목록이 선다', failed && nothingElse && back, JSON.stringify({ failed, nothingElse, back }))
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused()
      }

      // ── ⑥ 골라서 옮긴다 — 검색 → 선택 → 본문에 선다 ──
      await setFilter('엠티알')
      await waitFor(`document.querySelectorAll('[data-testid="move-to-page"]').length === 1 && !!document.querySelector('${TARGET(alpha)}')`, 5000)
      await clickSelector(TARGET(alpha))
      await confirmMoveIfAsked()
      const moved = await waitFor(`!document.querySelector('[data-testid="move-picker"]')`, 15000)
      let inAlpha = false
      for (let i = 0; i < 40 && !inAlpha; i += 1) {
        inAlpha = (await readBody(alpha)).doc.blocks.some((b) => b.id === host)
        if (!inAlpha) await sleep(250)
      }
      check('★ 찾아서 고르면 옮겨진다 — 새 부모의 본문에 서고 화면은 그 자리에 머문다', moved && inAlpha && (await evaluate('location.pathname')) === `/w/${workspaceId}/${host}`,
        JSON.stringify({ moved, inAlpha, path: await evaluate('location.pathname'), picker: await evaluate(`document.querySelector('[data-testid="move-picker"]')?.innerText ?? null`) }))

      // ── ⑦ 데이터베이스 화면 — 같은 창 · 자기 항목은 없다 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('[data-testid="move-open"]')`, 15000)
      await openPicker()
      await setFilter(stamp)
      const dbListed = await narrowedToStamp()
      const dbIds = await optionIds()
      check('★ 데이터베이스 화면의 옮기기 창도 열 때 묻는다 — 자기 항목의 페이지는 없다', dbListed && !dbIds.includes(rowId) && dbIds.includes(beta), JSON.stringify(dbIds))
      await closePicker()

      // ── ⑧ 폭 390 · 어둡게 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
      await openPicker()
      await waitFor(`!!document.querySelector('${TARGET(alpha)}')`, 8000)
      const box = JSON.parse((await evaluate(`(() => { const r = document.querySelector('[data-testid="move-picker"]')?.getBoundingClientRect(); return JSON.stringify(r ? { left: r.left, right: r.right, width: innerWidth } : null) })()`)) ?? 'null')
      check('★ 폭 390 — 창이 화면 안에 다 선다', box !== null && box.left >= 0 && box.right <= 390, JSON.stringify(box))
      await snap('mt1-empty-390-light.png')
      await evaluate(`document.documentElement.dataset.theme = 'dark'`)
      await snap('mt1-empty-390-dark.png')
      await evaluate(`document.documentElement.dataset.theme = '${theme ?? 'system'}'`)
      await closePicker()
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── 크기 — MT1_ROWS 행을 더하고 화면 HTML 을 잰다(압축 전 · gzip) ──
      const manyRows = Number(process.env.MT1_ROWS ?? 0)
      if (manyRows > 0) {
        const size = async (path) => { const html = await htmlOf(path); return { raw: Buffer.byteLength(html), gzip: gzipSync(html).length } }
        const small = { page: await size(`/w/${workspaceId}/${parent}`), db: await size(`/w/${workspaceId}/db/${db.id}`) }
        let next = 0
        await Promise.all(Array.from({ length: 8 }, async () => { while (next < manyRows) { const i = next; next += 1; await addRow(`엠티행 ${stamp} ${i}`) } }))
        const big = { page: await size(`/w/${workspaceId}/${parent}`), db: await size(`/w/${workspaceId}/db/${db.id}`) }
        console.log(`MT1 HTML 크기 — 행 ${manyRows}개를 더하기 전 ${JSON.stringify(small)} · 뒤 ${JSON.stringify(big)}`)
        check('(잰 값) 행을 더해도 화면 HTML 이 행 수에 비례해 늘지 않는다', big.page.raw - small.page.raw < 20000, JSON.stringify({ small, big }))
      }
    } finally {
      await send('Fetch.disable').catch(() => undefined)
      await releasePaused().catch(() => undefined)
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      await evaluate(`document.documentElement.dataset.theme = '${theme ?? 'system'}'`).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride')
      for (const one of [parent, host, alpha, beta, db.id, db2.id]) await api('POST', `/pages/${one}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
