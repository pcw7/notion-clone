import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, E2E_CPU_THROTTLE, pausedCount, releasePaused, rscCount, sectionIf, sectionThrew, send, textRun, waitFor, workspaceId,
  } = e2e

  if (sectionIf('떠나기 전 대기 — 살아나는 중인 화면 (도구 · F-04-24)')) { try {
    // 판 도구가 떠나기 전에 기다리는 것(`send` 의 대기)을 본다. 서버가 그린 카드만 보고 넘어온 검사가 살아나는 중인 화면을 떠나면, 그 화면이
    // 뒤늦게 구독을 열고 렌더 뒤의 변경을 곧바로 받아 다시 읽기를 시작해 떠나는 이동이 그것을 끊었다("The destination stream closed early"
    // — 갤러리 2f-1 · #380 · #381 의 전체 판). CPU 를 느리게 해 화면이 살아나는 동안 떠나고, **다음 문서를 붙잡아 둔 채** 3초 동안 옛
    // 화면이 다시 읽기를 시작하는지 센다 — 붙잡은 동안 시작한 다시 읽기는 놓는 순간 끊긴다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `떠나기 전 ${stamp}` })).body.database
    const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const rowOf = async (t) => (await api('POST', `/views/${db.defaultViewId}/rows`, {
      cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(t)] } }],
    })).body.row.id
    await rowOf('가')
    const gallery = (await api('POST', `/databases/${db.id}/views`, { name: '갤러리', type: 'gallery' })).body.view.id
    await send('Emulation.setCPUThrottlingRate', { rate: 10 })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${gallery}` })
      check('전제 — 서버가 그린 카드가 섰다', await waitFor(`document.querySelectorAll('[data-testid="db-gallery-card"]').length === 1`, 20000))
      const before = rscCount()
      // 렌더 뒤의 변경 — 화면이 구독을 열면 서버가 곧바로 "바뀌었다"를 보낸다(#250)
      await rowOf('나')
      // 서비스 워커(OF-1)가 페이지 이동을 먼저 받으면 그 요청은 워커 대상에서 나가 이 화면의 Fetch 가 붙잡지 못한다 — 이 절은 워커와
      // 무관한 화면의 동작을 보므로 이 동안만 워커를 비켜 간다(전체 판 97babe1 이 잡았다)
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: `*leave=${stamp}*`, resourceType: 'Document', requestStage: 'Request' }] })
      const leaving = send('Page.navigate', { url: `${BASE}/w/${workspaceId}?leave=${stamp}` })
      for (let i = 0; i < 600 && pausedCount() === 0; i += 1) await sleep(50)
      const held = pausedCount() > 0
      const atLeave = rscCount()
      const streamsAtLeave = e2e.cdp.openStreams()
      // 옛 화면은 아직 살아 있다 — 붙잡은 채 3초 지켜본다(살아나는 중이었다면 그 사이 구독을 열고 그 신호에 다시 읽기를 시작한다 —
      // 기다리지 않는 반사실에서 0.5초 안에 시작했다). 그동안은 `evaluate` 로 옛 화면에 묻지 못한다 — `Page.navigate` 가 걸려 있는 동안
      // `Runtime.evaluate` 는 돌아오지 않았다(옛 화면의 JS 는 돈다 — 구독 · 다시 읽기가 나갔다). 그래서 네트워크 사건으로만 센다.
      await sleep(3000)
      const whileLeaving = rscCount()
      await send('Fetch.disable')
      await releasePaused()
      await leaving
      await waitFor(`location.search.includes('leave=${stamp}')`, 20000)
      // 끊긴 다시 읽기의 수는 보지 않는다 — 이 장면(CPU 10배)에서는 떠나기 전의 다시 읽기도 데이터를 다 받은 직후 브라우저가
      // `net::ERR_ABORTED` 로 닫는 일이 잦았다(화면의 JS 는 abort · cancel 을 부르지 않았다 · 서버 오류는 없었다 — HANDOFF §7). 떠나는 이동과
      // 무관한 현상이라 이 절의 주장이 아니다.
      // 상세(FL-2) — 각 셈이 오른 시각과 그때 도우미가 본 것(열린 구독 수 · 받은 신호 · 시작한 다시 읽기) — 도우미가 "조용함" 을 일찍 판정했는가
      const seen = JSON.stringify({ before, atLeave, whileLeaving, streamsAtLeave, events: e2e.cdp.recentEvents(stamp), requests: e2e.cdp.recentRequests(stamp), sinceMs: Date.now() - stamp })
      check('전제 — 떠날 때 다음 문서를 붙잡았다', held)
      check('전제 — 렌더 뒤의 변경이 다시 읽기를 불렀다(떠나기 전이든 떠나는 동안이든)', whileLeaving > before, seen)
      check('★ 떠나는 동안 옛 화면이 다시 읽기를 시작하지 않았다 — 판 도구가 화면이 살아나 신호의 다시 읽기를 끝낼 때까지 기다렸다',
        whileLeaving === atLeave, seen)
    } finally {
      await send('Emulation.setCPUThrottlingRate', { rate: E2E_CPU_THROTTLE > 1 ? E2E_CPU_THROTTLE : 1 })
      await send('Fetch.disable').catch(() => undefined)
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      await releasePaused()
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
