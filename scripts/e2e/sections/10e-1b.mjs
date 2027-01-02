import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { authed, BASE, check, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('성능 계측 — 브라우저의 수집기 (10e-1b · F-12-18)')) { try {
    // e2e 서버는 표본 비율 1 — 페이지를 새로 읽고 편집기가 서면 화면을 떠나(다른 주소로) 수집기가 보낸 것을 표에서 본다 · 경로는 틀만.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const made = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `계측 ${Date.now()}` }) })
    const page = (await made.json()).page.id
    // 받는 쪽은 사람마다 1분에 60번까지다 — 전체 판은 앞 절들이 화면을 빨리 넘겨 그 몫을 다 쓰고, 그러면 첫 신호가 429 로 버려진다(FX-34)
    let limited = 0
    while (limited < 65 && (await fetch(`${BASE}/api/perf`, { method: 'POST', headers: authed, body: '{"events":[]}' })).status === 429) {
      limited += 1
      await sleep(1000)
    }
    const marker = (await dbQuery(`SELECT coalesce(max(id), 0)::text AS max FROM perf_event`))[0].max
    // 보고기는 화면이 선 뒤에 늦게 받는다(BD-7) — 서기 전에 떠나면 그 읽기는 남지 않는다(정본에 적은 한계). 보고기가 세워진 **뒤에** 웹 바이탈이
    // 관찰을 시작하므로 그 관찰을 신호로 기다린다. 워커가 맡은 화면에서 떠나며 보낸 것이 워커를 기다리다 사라졌다(OF-6 — 전체 판 두 번) — 아래에서
    // 워커가 맡은 채로 다섯 번 떠난다.
    const watch = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const observe = PerformanceObserver.prototype.observe
        PerformanceObserver.prototype.observe = function (o) { if (o?.type === 'largest-contentful-paint') window.__vitalsAt ??= performance.now(); return observe.apply(this, arguments) }
      })()` })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}?from=perf` })
    await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    const readyAt = await evaluate(`performance.now()`)
    const standing = await waitFor(`window.__vitalsAt !== undefined`, 15000)
    const vitalsAt = await evaluate(`window.__vitalsAt ?? null`)
    await sleep(500)
    await send('Page.navigate', { url: 'about:blank' })
    let rows = []
    for (let i = 0; i < 40; i += 1) {
      rows = await dbQuery(`SELECT metric_key, route, completed, sample_rate FROM perf_event WHERE id > $1 ORDER BY id`, [marker])
      if (rows.some((r) => r.metric_key === 'editor_ready')) break
      await sleep(250)
    }
    const metrics = new Set(rows.map((r) => r.metric_key))
    const editor = rows.find((r) => r.metric_key === 'editor_ready')
    check('★ 화면을 떠나면 수집기가 보낸다 — editor_ready(끝남) · TTFB · FCP · 경로는 틀만 · 표본 비율 1',
      editor !== undefined && editor.completed === true && editor.route === '/w/[id]/[id]' && metrics.has('TTFB') && metrics.has('FCP')
        && rows.every((r) => r.sample_rate === 1 && !r.route.includes(page) && !r.route.includes('perf')),
      JSON.stringify({ rows, standing, readyAt, vitalsAt, limited }))

    const tries = []
    for (let n = 0; n < 5; n += 1) {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}?from=perf&n=${n}` })
      await waitFor(`location.search.endsWith('n=${n}') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      const worker = await waitFor(`!!navigator.serviceWorker.controller`, 15000)
      // 수집기가 관찰을 시작해야 보낼 것이 있다 — 바쁠 때 0.8초로는 모자랐다(FX-39)
      await waitFor(`window.__vitalsAt !== undefined`, 15000)
      await sleep(800)
      const from = (await dbQuery(`SELECT coalesce(max(id), 0)::text AS max FROM perf_event`))[0].max
      await send('Page.navigate', { url: 'about:blank' })
      // 10초까지 — 실패 글로 "늦게 왔다"(ms)와 "사라졌다"(다른 것만 왔다)를 가른다
      const left = Date.now()
      let came = false
      for (let i = 0; i < 50 && !came; i += 1) {
        await sleep(200)
        came = (await dbQuery(`SELECT 1 FROM perf_event WHERE id > $1 AND metric_key = 'editor_ready' LIMIT 1`, [from])).length > 0
      }
      const ms = Date.now() - left
      const others = (await dbQuery(`SELECT DISTINCT metric_key FROM perf_event WHERE id > $1 AND metric_key <> 'editor_ready' ORDER BY 1`, [from])).map((r) => r.metric_key)
      tries.push({ worker, came, ms, others })
    }
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watch.identifier })
    check('★ 서비스 워커가 맡은 화면에서 떠나도 보낸 것이 사라지지 않는다 — 다섯 번 모두(OF-6)', tries.every((t) => t.worker && t.came), JSON.stringify(tries))
  } catch (thrown) { await sectionThrew(thrown) } }
}
