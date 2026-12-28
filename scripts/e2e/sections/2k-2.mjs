import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickOn, evaluate, key, mainView, pausedCount, releasePaused, sectionIf, sectionThrew, send, SYNC_TRACE_JS, syncDiag,
    textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('표 변경 알림 — 화면 (2k-2 · F-04-24)')) { try {
    // 다른 곳(API)에서 바꾸면 새로고침 없이 표가 맞춰진다 — 새 행 · 제목 · 집계 · 뷰 필터. 내가 고쳐 조건 밖이 된 행은 남고 "조건 밖", 남이
    // 고쳐 나간 행은 빠진다. 편집 중에도 다른 행은 맞추고 편집칸은 그대로다(RT-4 — 전에는 다 미뤘다). 남이 속성을 더하면 표가 새로 선다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `실시간 ${stamp}` })).body.database
    const view = db.defaultViewId
    const props = `/data-sources/${db.dataSourceId}/properties`
    const qty = (await api('POST', props, { name: '수량', type: 'number' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const rowOf = async (t, n) => (await api('POST', `/views/${view}/rows`, {
      cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(t)] } }, { propertyId: qty, value: { type: 'number', number: n } }],
    })).body.row.id
    const ga = await rowOf('가', 3)
    const na = await rowOf('나', 30)
    await api('PATCH', `/views/${view}/columns/${titleProp}`, { calculation: 'count_all' })
    const titlesJs = `[...document.querySelectorAll('[data-testid="db-table"] tbody tr')].map((tr) => tr.querySelector('[data-testid="db-row-title"]')?.textContent ?? '').join(',')`
    const titles = () => evaluate(titlesJs)
    const footerJs = `document.querySelector('[data-testid="db-table"] tfoot td[data-property-id="${titleProp}"]')?.textContent ?? ''`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`${titlesJs} === '가,나'`, 15000)
    await evaluate(SYNC_TRACE_JS) // 진단(FL-2) — `data-sync` 가 바뀐 때를 쌓는다
    // 구독(SSE)이 실제로 열린 것을 본다 — 시간만 기다리면 부하에서 구독이 열리기 전에 쓰고, 그 신호는 아무도 받지 않는다(FL-2)
    for (let i = 0; i < 100 && !(e2e.cdp.openStreams() > 0); i++) await sleep(100)
    await sleep(800) // 구독이 붙은 뒤 서버의 구독 등록이 끝날 때까지

    // ── 새 행 · 제목 · 집계 ──
    const addWrites = []
    const addAt = Date.now()
    const da = await rowOf('다', 12)
    addWrites.push({ what: '행 다 추가', at: Date.now(), status: 201, ms: Date.now() - addAt })
    check('★ 다른 곳에서 행을 더하면 새로고침 없이 선다 · 열 집계도(3)',
      await waitFor(`${titlesJs} === '가,나,다' && (${footerJs}).includes('3')`, 8000),
      JSON.stringify({ titles: await titles(), footer: await evaluate(footerJs), diag: JSON.parse(await syncDiag(mainView, addAt, addWrites)) }))
    // 진단(실패 때만 — §7 "표 변경 알림 2k-2") — 전체 판의 부하에서 표가 한동안 변경을 따라오지 않는다. 그 구간에 이 탭이 받은 신호 ·
    // 시작한 다시 읽기 · 표의 맞추기 수(`data-sync*`)를 싣는다
    const syncStateJs = `(() => { const t = document.querySelector('[data-testid="db-table"]'); return t ? { last: t.dataset.sync ?? null, delta: t.dataset.syncDelta ?? null, full: t.dataset.syncFull ?? null } : null })()`
    const followed = async (expected, since) => {
      const ok = await waitFor(`${titlesJs} === ${JSON.stringify(expected)}`, 8000)
      const now = await titles()
      return { ok, detail: ok ? now : JSON.stringify({ titles: now, sinceMs: Date.now() - since, sync: await evaluate(syncStateJs), events: e2e.cdp.recentEvents(since), requests: e2e.cdp.recentRequests(since) }) }
    }
    const titleAt = Date.now()
    await api('PATCH', `/rows/${na}`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('나!')] } }] })
    const titleFollowed = await followed('가,나!,다', titleAt)
    check('★ 다른 곳에서 제목을 고치면 따라 바뀐다', titleFollowed.ok, titleFollowed.detail)

    // ── 뷰 필터가 바뀌면 행이 맞춰진다(수량 > 10) ──
    const filterAt = Date.now()
    await api('PATCH', `/views/${view}`, { filter: { property_id: qty, operator: 'greater_than', value: 10 } })
    const filterFollowed = await followed('나!,다', filterAt)
    check('★ 뷰의 필터가 바뀌면 행이 맞춰진다(가 빠짐)', filterFollowed.ok, filterFollowed.detail)

    // ── 내가 고쳐 조건 밖이 된 행은 남고 "조건 밖" ──
    await clickOn(`tr[data-row-id="${da}"] td[data-property-id="${qty}"]`)
    await key('Enter')
    if (await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 5000)) {
      await evaluate(`document.querySelector('[data-testid="db-cell-input"]').select()`)
      await typeText('5')
      await key('Enter')
    }
    check('★ 내가 고쳐 조건 밖이 된 행은 바로 지우지 않는다 — "조건 밖"을 단다',
      await waitFor(`!!document.querySelector('tr[data-row-id="${da}"] [data-testid="db-row-outside"]')`, 8000) && (await titles()).includes('다'),
      await titles())
    await api('PATCH', `/rows/${na}`, { cells: [{ propertyId: qty, value: { type: 'number', number: 1 } }] })
    check('★ 남이 고쳐 조건 밖이 된 행은 빠진다', await waitFor(`!document.querySelector('tr[data-row-id="${na}"]')`, 8000), await titles())

    // ── 편집 중에도 다른 행은 맞춘다 — 그 행만 붙든다(RT-4 · 정본 X-5 의 단계 ⑲ · 전에는 편집이 끝날 때까지 다 미뤘다) ──
    await api('PATCH', `/views/${view}`, { filter: null })
    await waitFor(`!!document.querySelector('tr[data-row-id="${ga}"]')`, 8000)
    await clickOn(`tr[data-row-id="${ga}"] td[data-property-id="${titleProp}"]`)
    await key('Enter')
    const editing = await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 5000)
    const ra = await rowOf('라', 50)
    check('★ 편집 중에도 다른 행은 맞춘다 — 새 행(라)이 서고 편집칸은 그대로(RT-4)',
      editing && (await waitFor(`!!document.querySelector('tr[data-row-id="${ra}"]') && document.activeElement?.matches('[data-testid="db-cell-input"]') === true`, 8000)),
      await titles())
    await key('Escape')
    check('편집을 닫아도 새 행(라)은 그대로', await waitFor(`!document.querySelector('[data-testid="db-cell-input"]') && !!document.querySelector('tr[data-row-id="${ra}"]')`, 8000), await titles())

    // ── 남이 속성을 더하면 표가 새로 선다 ──
    await api('POST', props, { name: '메모', type: 'rich_text' })
    check('★ 남이 속성을 더하면 표가 새로 선다(머리에 메모)',
      await waitFor(`[...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')].some((th) => th.textContent.includes('메모'))`, 10000))

    // ── 구독이 붙기 전의 변경(#250) — 변경 알림 주소를 막은 채 표를 열고, 남이 행을 더한 뒤 막음을 푼다. 다시 붙은 구독이 그 사이의
    // 변경을 따라와야 한다(고치기 전에는 첫 `ready` 를 "바뀌었다"로 치지 않아 따라오지 못했다 — #249 의 전체 e2e 가 부하에서 찾은 틈)
    // 막지 않고 **붙잡는다**(`Fetch`) — 막으면(`setBlockedURLs`) EventSource 가 다시 붙지 않고 닫힌다. 붙잡힌 요청은 놓을 때 서버에 닿는다
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/changes*', requestStage: 'Request' }] })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('tr[data-row-id="${ra}"]')`, 15000)
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      const ma = await rowOf('마', 60)
      await sleep(800)
      check('전제 — 구독이 붙잡혀 있는 동안에는 따라오지 않는다',
        pausedCount() > 0 && !(await evaluate(`!!document.querySelector('tr[data-row-id="${ma}"]')`)), JSON.stringify([pausedCount(), await titles()]))
      await send('Fetch.disable')
      await releasePaused()
      check('★ 구독이 붙기 전에 더한 행도 구독이 붙으면 따라온다 — 서버가 렌더 시각 뒤의 변경을 곧바로 알린다(#250)',
        await waitFor(`!!document.querySelector('tr[data-row-id="${ma}"]')`, 15000), await titles())
    } finally {
      await send('Fetch.disable').catch(() => undefined)
      await releasePaused()
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
