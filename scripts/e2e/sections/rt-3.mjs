import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, createUser, evaluate, joinAs, openTab, sectionIf, sectionThrew, send, session, SYNC_TRACE_JS, syncDiag, textRun,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('DB 실시간 — 개인 뷰 · 지운 속성 (RT-3 · F-05-16)')) { try {
    // 같은 사람(동료)의 두 탭 A · B 와 다른 사람(주인)의 탭(주 탭). A 가 개인 필터를 바꾸면 B 가 따라오고(서버 화면을 다시 부른다 — 칩 ·
    // 행) 주인의 탭은 아무것도 받지 않는다(`data-sync` 가 그대로 — 끝에 주인의 칸 하나를 고쳐 그 탭이 살아 있음을 본다). 주인이 그 개인
    // 필터가 쓰는 속성을 지우면 B 에 띠가 한 번 서고 나머지 조건은 그대로 걸린다. 쿠키는 브라우저 전체가 나눠 쓴다 — 주 탭(주인)을 먼저
    // 연 뒤 쿠키를 동료로 바꿔 A · B 를 연다(열린 구독은 연 때의 사람이다). 끝나면 되돌린다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `개인 뷰 ${stamp}` })).body.database
    const view = db.defaultViewId
    const props = `/data-sources/${db.dataSourceId}/properties`
    const qty = (await api('POST', props, { name: '수량', type: 'number' })).body.property.id
    const stage = (await api('POST', props, { name: '단계', type: 'select' })).body.property.id
    const plan = (await api('POST', `${props}/${stage}/options`, { name: '기획' })).body.option.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const rowOf = async (t, n, planned) => (await api('POST', `/views/${view}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(t)] } },
      { propertyId: qty, value: { type: 'number', number: n } },
      ...(planned ? [{ propertyId: stage, value: { type: 'select', select: { id: plan } } }] : []),
    ] })).body.row.id
    await rowOf('가', 3, true)
    await rowOf('나', 30, true)
    const da = await rowOf('다', 12, false)
    await rowOf('라', 20, true)
    const mate = await joinAs(workspaceId, await createUser(`개인 뷰 동료 ${stamp}`), 'member')
    const titlesJs = `[...document.querySelectorAll('[data-testid="db-table"] tbody tr')].map((tr) => tr.querySelector('[data-testid="db-row-title"]')?.textContent ?? '').join(',')`
    const syncJs = `(() => { const t = document.querySelector('[data-testid="db-table"]'); return t ? { last: t.dataset.sync ?? null, delta: Number(t.dataset.syncDelta), full: Number(t.dataset.syncFull) } : null })()`
    const sync = () => evaluate(syncJs)
    const NOTICE = '[data-testid="db-filter-notice-item"]'

    // 주인 — 주 탭이 연다. 맞추기 한 번을 치르고 기준을 잡는다(렌더 커서가 앞선 쓰기를 아직 넘지 못했으면 첫 델타가 다시 읽기가 된다 · RT-2 절과 같다)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`${titlesJs} === '가,나,다,라'`, 15000)
    await sleep(800)
    const warm = await sync()
    await api('PATCH', `/rows/${da}`, { cells: [{ propertyId: qty, value: { type: 'number', number: 13 } }] })
    check('전제 — 주인의 탭이 맞추기를 한 번 치렀다',
      await waitFor(`(() => { const s = ${syncJs}; return !!s && s.delta + s.full > ${warm.delta + warm.full} })()`, 10000), JSON.stringify(await sync()))
    await sleep(500)
    const ownerBase = await sync()
    const ownerBaseAt = Date.now()

    await send('Network.setCookie', { name: 'nc_session', value: mate.token, domain: 'localhost', path: '/', httpOnly: true })
    const tabA = await openTab(`${BASE}/w/${workspaceId}/db/${db.id}`)
    let tabAOpen = true
    let tabB = null
    try {
      await tabA.waitFor(`${titlesJs} === '가,나,다,라'`, 15000)
      tabB = await openTab(`${BASE}/w/${workspaceId}/db/${db.id}`, { network: true }) // 띠 검사의 진단(받은 이벤트 · 요청)
      await tabB.waitFor(`${titlesJs} === '가,나,다,라'`, 15000)
      await tabB.evaluate(SYNC_TRACE_JS)
      await sleep(1000) // 두 탭의 구독이 붙을 때까지
      check('전제 — 동료의 두 탭이 열렸다 · 개인 필터 없음', !(await tabB.evaluate(`!!document.querySelector('[data-testid="db-personal"]')`)), String(await tabB.evaluate(titlesJs)))

      // ── ① A 가 개인 필터를 건다 → B 가 따라온다(칩 · 행) ──
      // 실패 상세(FL-1) — B 의 제목 · `data-sync` 가 바뀐 때 · 받은 SSE 이벤트 · 구독 수 · A 의 쓰기 응답 시각
      const writes = []
      const t0 = Date.now()
      const diagB = async () => JSON.stringify({ titles: String(await tabB.evaluate(titlesJs)), diag: JSON.parse(await syncDiag(tabB, t0, writes)) })
      writes.push({ what: 'A 개인 필터 PATCH', at: Date.now() })
      const set = await tabA.evaluate(`fetch(${JSON.stringify(`/api/workspaces/${workspaceId}/views/${view}/personal`)}, {
          method: 'PATCH', headers: { 'content-type': 'application/json' },
          body: ${JSON.stringify(JSON.stringify({ filter: { op: 'and', children: [
          { property_id: stage, operator: 'equals', value: plan },
          { property_id: qty, operator: 'greater_than', value: 5 },
        ] } }))},
        }).then((r) => r.status)`)
      writes[0].status = set
      writes[0].ms = Date.now() - writes[0].at
      check('전제 — A 가 개인 필터를 걸었다(200)', set === 200, String(set))
      const followed = await tabB.waitFor(`${titlesJs} === '나,라' && !!document.querySelector('[data-testid="db-personal"]')`, 10000)
      check('★ 같은 사람의 다른 탭(B)이 따라온다 — 개인 필터의 행(기획 · 5 초과) · "나만 보는 필터" 칩',
        followed, followed ? '' : await diagB())
      await sleep(1500) // 주인에게 늦게 가는 것이 없는지 — 그동안 A 는 쓸 일이 끝났다(닫는다 — 뒤로 밀린 탭 · 연결 수를 줄인다)
      await tabA.close().catch(() => undefined)
      tabAOpen = false

      // ── ② 다른 사람(주인)의 탭은 아무것도 받지 않는다 — 다시 읽지 않았다 ──
      await send('Page.bringToFront')
      await sleep(800)
      const ownerAfter = await sync()
      const ownerOk = JSON.stringify(ownerAfter) === JSON.stringify(ownerBase) && (await evaluate(titlesJs)) === '가,나,다,라'
        && !(await evaluate(`!!document.querySelector('[data-testid="db-personal"]')`))
      check('★ 다른 사람(주인)의 탭은 다시 읽지 않는다 — data-sync 그대로 · 행 그대로 · 칩 없음',
        ownerOk,
        // 진단(실패 때만) — ownerBase 를 잡은 뒤 주인 탭이 받은 SSE 이벤트 · 시작한 다시 읽기 요청(시각은 ownerBase 로부터)
        ownerOk ? '' : JSON.stringify({
          ownerBase, ownerAfter, titles: await evaluate(titlesJs), sinceBaseMs: Date.now() - ownerBaseAt,
          ownerEvents: e2e.cdp.recentEvents(ownerBaseAt), ownerRequests: e2e.cdp.recentRequests(ownerBaseAt),
        }))
      const liveAt = Date.now()
      await api('PATCH', `/rows/${da}`, { cells: [{ propertyId: qty, value: { type: 'number', number: 14 } }] })
      // 전체 판의 부하에서 10초가 모자란 적이 있다(홀로는 통과) — 살아 있음만 보면 되므로 넉넉히
      const ownerLive = await waitFor(`(() => { const s = ${syncJs}; return !!s && s.delta + s.full > ${ownerAfter.delta + ownerAfter.full} })()`, 20000)
      check('대조 — 주인의 탭은 살아 있다(행을 고치면 맞춘다)', ownerLive,
        // 진단(실패 때만 — §7 "표 변경 알림 2k-2" 와 같은 줄기) — 고친 뒤 이 탭이 받은 신호 · 시작한 다시 읽기
        ownerLive ? JSON.stringify(await sync()) : JSON.stringify({ sync: await sync(), sinceMs: Date.now() - liveAt, events: e2e.cdp.recentEvents(liveAt), requests: e2e.cdp.recentRequests(liveAt) }))

      // ── ③ 주인이 그 개인 필터가 쓰는 속성(단계)을 지운다 → B 에 띠가 한 번 · 남은 조건(5 초과)은 그대로 ──
      // 주인의 탭을 먼저 치운다 — 쿠키는 브라우저 전체가 나눠 쓰므로 지금 그 탭의 요청은 **동료의 자격**으로 간다. 표의 신호에 화면을 다시 읽으면
      // 동료의 알림을 받아 띄우고 "봤다"고 적어, B 의 다시 읽기가 늦은 판(부하)에서는 B 에 띠가 서지 않았다(FX-24 의 영향 판).
      await send('Page.navigate', { url: 'about:blank' })
      await tabB.send('Page.bringToFront')
      // 진단 — 띠가 서고 사라지는 것을 적는다(한순간 서고 곧 사라지면 폴링이 놓친다). 판정에는 쓰지 않는다.
      await tabB.evaluate(`(() => {
          window.__noticeLog = []
          let last = undefined
          const note = () => {
            const el = document.querySelector('[data-testid="db-filter-notice"]')
            const text = el ? el.textContent : null
            if (text === last) return
            last = text
            window.__noticeLog.push({ t: Date.now(), text })
          }
          note()
          new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true })
        })()`)
      const removedAt = Date.now()
      const removed = await api('DELETE', `${props}/${stage}`)
      writes.push({ what: '주인이 단계 속성 DELETE', at: removedAt, ms: Date.now() - removedAt, status: removed.status })
      check('전제 — 주인이 단계를 지웠다', removed.status === 200, String(removed.status))
      const noticeOk = await tabB.waitFor(`[...document.querySelectorAll('${NOTICE}')].some((e) => e.textContent.includes('나만 보는 필터') && e.textContent.includes("'단계'"))`, 15000)
      let noticeDetail = ''
      if (!noticeOk) {
        const log = await tabB.evaluate(`window.__noticeLog ?? null`).catch(() => null)
        const flickered = Array.isArray(log) && log.some((l) => l.text !== null) && log[log.length - 1]?.text === null
        noticeDetail = `${flickered ? '띠가 섰다가 사라졌다 — ' : ''}${JSON.stringify({
          now: String(await tabB.evaluate(`document.querySelector('[data-testid="db-filter-notice"]')?.textContent ?? '(띠 없음)'`)),
          noticeLog: Array.isArray(log) ? log.map((l) => ({ at: `+${l.t - removedAt}ms`, text: l.text === null ? null : l.text.slice(0, 80) })) : log,
          bEvents: tabB.recentEvents(removedAt), bRequests: tabB.recentRequests(removedAt),
          diag: JSON.parse(await diagB()),
        })}`
      }
      check('★ 동료의 화면에 띠가 선다 — 나만 보는 필터에서 삭제된 속성 \'단계\'의 조건을 뺐다', noticeOk, noticeDetail)
      const kept = await tabB.waitFor(`${titlesJs} === '나,다,라' && !!document.querySelector('[data-testid="db-personal"]')`, 10000)
      check('★ 나머지 조건(수량 5 초과)은 그대로 걸린다 — 뷰 전체가 풀리지 않았다(가 3 은 빠진 채)',
        kept, kept ? '' : await diagB())
      await sleep(800) // 띠가 "봤다"를 적을 때까지(띄우자마자 보낸다)
      await tabB.send('Page.reload')
      await tabB.waitFor(`${titlesJs} === '나,다,라'`, 15000)
      await sleep(800)
      check('★ 띠는 한 번만 — 다시 열면 없다',
        !(await tabB.evaluate(`!!document.querySelector('[data-testid="db-filter-notice"]')`)), String(await tabB.evaluate(titlesJs)))
    } finally {
      if (tabB !== null) await tabB.close().catch(() => undefined)
      if (tabAOpen) await tabA.close().catch(() => undefined)
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
