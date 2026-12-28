import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, clickUntil, evaluate, key, move, press, release, sectionIf, sectionThrew, send, textRun, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('늦게 온 옛 서버 화면 (FX-21 · FX-22 · F-05-06 · F-04-03 · F-04-05 · F-04-07)')) { try {
    // 다시 부른 서버 화면이 **내 옮기기보다 먼저** 읽고 나중에 도착해도 옮긴 카드가 옛 자리로 돌아가지 않는다(정본 X-5 의 단계 [보강 FX-21]).
    // 서버 렌더의 답과 옮기기의 답을 페이지 안에서 붙잡아 두 차례를 만든다 — ① 옮기기를 보내는 중에 렌더가 온다 ② 옮기기가 끝난 뒤에 온다.
    // 그동안 카드가 섰던 자리를 모두 적어 옛 자리가 한 번이라도 나오면 떨어진다. 보드 · 갤러리(차례) · 달력. 자기 데이터(API).
    const stamp = Date.now()
    const until = async (read, want, ms = 10000) => {
      let got
      for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if ((got = await read()) === want) return true
      return false
    }
    const centerOf = (sel) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.x, top: r.y, h: r.height } })()`)
    const drag = async (from, to) => {
      await move(from.x, from.y)
      await press(from.x, from.y)
      for (let i = 1; i <= 10; i += 1) {
        await move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10, true)
        await sleep(16)
      }
      await release(to.x, to.y)
    }
    /** 붙잡기를 건다 — `renders`(이 화면의 서버 렌더) · `writes`(이 화면의 쓰기)는 답을 다 받은 뒤 `open` 이 될 때까지 넘기지 않는다. */
    const arm = () => evaluate(`(() => {
        const real = window.__realFetch ?? (window.__realFetch = window.fetch)
        const gate = () => { let open; const promise = new Promise((done) => { open = done }); return { promise, open } }
        const held = window.__held = { render: gate(), write: gate(), renders: 0, writes: 0, sent: 0, passed: 0 }
        window.fetch = async (...args) => {
          const url = new URL(String(args[0]?.url ?? args[0]), location.href)
          const method = (args[1]?.method ?? args[0]?.method ?? 'GET').toUpperCase()
          // 타임라인은 서버 화면이 아니라 창을 다시 읽는다(FX-22) · 링크의 미리 받기는 화면이 받아들이는 것이 아니라 붙잡지 않는다(헛통과)
          const prefetch = new Headers(args[1]?.headers).has('next-router-prefetch')
          const isRender = method === 'GET' && (document.querySelector('[data-testid="db-timeline"]') !== null
            ? url.pathname.endsWith('/timeline')
            : url.searchParams.has('_rsc') && url.pathname === location.pathname && !prefetch)
          const isWrite = method !== 'GET' && url.pathname.startsWith('/api/workspaces/')
          // 쓰기를 보내기 전에 시작한 렌더는 모두 그 쓰기를 모른다 — 하나라도 그냥 넘기면 붙잡아 둔 것을 밀어내 헛통과한다(FX-22)
          const early = isRender && held.sent === 0
          if (isWrite) held.sent += 1
          const answer = await real(...args)
          if (window.__held !== held || (!isRender && !isWrite)) return answer
          await answer.clone().arrayBuffer()
          if (isRender) { held.renders += 1; if (early) await held.render.promise; else held.passed += 1 }
          else { held.writes += 1; await held.write.promise }
          return answer
        }
        return true
      })()`)
    // 바뀜의 신호(SSE)도 붙잡을 수 있게 한다 — `__quiet` 인 동안 온 것은 쌓아 두었다가 `__loud()` 가 넘긴다. 내 쓰기의 신호가 새 렌더를 부르면
    // 붙잡아 둔 옛 렌더는 받아들여지기 전에 밀려나, "신호보다 먼저 닿은 옛 화면" 을 볼 수 없다
    const { identifier: quietable } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
        const Real = window.EventSource
        if (!Real) return
        const late = []
        window.EventSource = class extends Real {
          addEventListener(type, fn, options) { super.addEventListener(type, (event) => { if (window.__quiet) late.push(() => fn(event)); else fn(event) }, options) }
        }
        window.__loud = () => { window.__quiet = false; for (const run of late.splice(0)) run() }
      })()` })
    /** `expr` 의 값이 바뀔 때마다 적는다. */
    const watch = (expr) => evaluate(`(() => {
        window.__watch?.disconnect()
        window.__seen = []
        const look = () => { const now = ${expr}; if (window.__seen.at(-1) !== now) window.__seen.push(now) }
        window.__watch = new MutationObserver(look)
        window.__watch.observe(document.body, { subtree: true, childList: true, attributes: true })
        look()
      })()`)
    const seen = () => evaluate(`window.__seen`)
    const openGate = (name) => evaluate(`window.__held.${name}.open()`)
    const held = (name, count = 1) => waitFor(`(window.__held?.${name} ?? 0) >= ${count}`, 15000)
    /**
     * 한 차례 — 남의 변경으로 서버 렌더를 부르고(붙잡힘) · 내가 옮기고 · 정한 차례로 놓는다. `old` 는 옛 자리의 값 · `next` 는 새 자리의 값.
     */
    const round = async ({ poke, act, where, old, next, order }) => {
      await arm()
      await poke()
      if (!(await held('renders'))) return { ok: false, why: '서버 렌더가 오지 않았다' }
      await evaluate('window.__quiet = true')
      await act()
      if (!(await waitFor(`${where} === ${JSON.stringify(next)}`, 5000))) return { ok: false, why: `먼저 그리기가 없다 ${await evaluate(where)}` }
      await watch(where)
      if (!(await held('writes'))) return { ok: false, why: '쓰기가 가지 않았다' }
      if (order === 'render-first') {
        await openGate('render')
        await sleep(400)
        await openGate('write')
        await sleep(400)
      } else {
        await openGate('write')
        await sleep(400)
        await openGate('render')
        await sleep(400)
      }
      await evaluate('window.__loud()')
      // 옛 화면을 버렸으면 다시 부른 것이 온다 — 그것까지 받아들인 뒤에 본다
      const again = await waitFor('window.__held.passed >= 1', 10000)
      await sleep(600)
      const places = await seen()
      await evaluate('window.__watch.disconnect(); window.__held = null')
      return { ok: again && !places.includes(old) && places.at(-1) === next, why: JSON.stringify({ again, places, old, next }) }
    }

    const db = (await api('POST', '/databases', { name: `늦은 화면 ${stamp}`, privateTop: true })).body.database
    try {
      const addProp = async (name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).body.property.id
      // 여러 값으로 묶은 보드는 남의 변경마다 서버 화면을 다시 부른다(RT-5 ㉓)
      const state = await addProp('상태', 'multi_select')
      const due = await addProp('마감', 'date')
      const option = async (name) => (await api('POST', `/data-sources/${db.dataSourceId}/properties/${state}/options`, { name })).body.option.id
      const [first, second, third] = [await option('하나'), await option('둘'), await option('셋')]
      const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const row = async (title, day) => (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        { propertyId: state, value: { type: 'multi_select', multi_select: [{ id: first }] } },
        { propertyId: due, value: { type: 'date', date: { start: day } } },
      ] })).body.row.id
      const a = await row('가', '2026-03-10')
      const b = await row('나', '2026-03-17')
      const c = await row('다', '2026-03-24')
      const addView = async (type, extra = {}) => (await api('POST', `/databases/${db.id}/views`, { type, name: type, ...extra })).body.view.id
      // 남의 변경 — 화면을 새로 세우지 않고 서버 렌더만 다시 부르게 한다(다른 행의 제목 · 뷰의 이름)
      let n = 0
      const pokeRow = async () => {
        n += 1
        await api('PATCH', `/rows/${b}`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(`나${n}`)] } }] })
      }
      const pokeName = (view) => async () => {
        n += 1
        await api('PATCH', `/views/${view}`, { name: `이름 ${n}` })
      }

      // ── 보드 ──
      const board = await addView('board', { groupBy: { property_id: state } })
      const card = `[data-testid="db-board-card"][data-row-id="${a}"]`
      const columnOf = `[...document.querySelectorAll('${card}')].map((e) => e.closest('[data-testid="db-board-column"]').dataset.groupKey).join('+')`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${board}` })
      await waitHydrated(`${card} [data-testid="db-card-move"]`)
      const moveTo = (key) => async () => {
        await clickSelector(`${card} [data-testid="db-card-move"]`)
        const target = `[data-testid="db-card-move-to"][data-group-key="${key}"]`
        await waitFor(`!!document.querySelector('${target}')`, 5000)
        await clickSelector(target)
      }
      const stateOf = async () => ((await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows ?? []).find((r) => r.id === a)?.properties?.[state]?.multi_select?.map((o) => o.id).join('+')
      let result = await round({ poke: pokeRow, act: moveTo(second), where: columnOf, old: first, next: second, order: 'render-first' })
      check('★ 보드 — 옮기기를 보내는 중에 온 옛 화면은 카드를 되돌리지 않는다', result.ok && (await until(stateOf, second)), result.why)
      result = await round({ poke: pokeRow, act: moveTo(third), where: columnOf, old: second, next: third, order: 'write-first' })
      check('★ 보드 — 옮긴 뒤에 온 옛 화면도 카드를 되돌리지 않는다', result.ok && (await until(stateOf, third)), result.why)

      // ── 갤러리 — 차례만 바꾸면 행의 버전이 오르지 않는다 ──
      const gallery = await addView('gallery')
      const order = `[...document.querySelectorAll('[data-testid="db-gallery-card"]')].map((e) => e.dataset.rowId).join()`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${gallery}` })
      const grip = `[data-testid="db-gallery-card"][data-row-id="${c}"] [data-testid="db-gallery-grip"]`
      await waitHydrated(grip)
      result = await round({
        poke: pokeName(gallery),
        act: async () => {
          const to = await centerOf(`[data-testid="db-gallery-card"][data-row-id="${a}"]`)
          await drag(await centerOf(grip), { x: to.left + 10, y: to.y })
        },
        where: order, old: [a, b, c].join(), next: [c, a, b].join(), order: 'render-first',
      })
      check('★ 갤러리 — 차례를 보내는 중에 온 옛 화면은 옛 차례로 되돌리지 않는다', result.ok, result.why)

      // ── 달력 ──
      const calendar = await addView('calendar')
      const bar = `[data-testid="db-cal-event"][data-row-id="${a}"]`
      // 막대가 선 날 — 막대의 가운데를 담은 날짜 칸
      const dayOf = `(() => { const e = document.querySelector('${bar}'); if (!e) return '(없음)'; const r = e.getBoundingClientRect(); const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
          return [...document.querySelectorAll('[data-testid="db-cal-day"]')].find((d) => { const q = d.getBoundingClientRect(); return x >= q.x && x <= q.right && y >= q.y && y <= q.bottom })?.dataset.day ?? '?' })()`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${calendar}&m=2026-03` })
      await waitHydrated(bar)
      const dragDay = (day) => async () => drag(await centerOf(bar), await centerOf(`[data-testid="db-cal-day"][data-day="${day}"]`))
      const dateOf = async () => ((await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows ?? []).find((r) => r.id === a)?.properties?.[due]?.date?.start
      result = await round({ poke: pokeRow, act: dragDay('2026-03-12'), where: dayOf, old: '2026-03-10', next: '2026-03-12', order: 'render-first' })
      check('★ 달력 — 날짜를 보내는 중에 온 옛 화면은 막대를 되돌리지 않는다', result.ok && (await until(dateOf, '2026-03-12')), result.why)
      result = await round({ poke: pokeRow, act: dragDay('2026-03-19'), where: dayOf, old: '2026-03-12', next: '2026-03-19', order: 'write-first' })
      check('★ 달력 — 날짜를 바꾼 뒤에 온 옛 화면도 막대를 되돌리지 않는다', result.ok && (await until(dateOf, '2026-03-19')), result.why)
      // 카드의 연필로 연 팝오버에서 고친 것도 같다 — 막대가 되돌아왔다 다시 가면 새로 서서 닫은 뒤의 포커스까지 잃는다
      const dateCell = `[data-testid="db-card-edit-popover"] td[data-property-id="${due}"]`
      /** `card` 의 연필로 팝오버를 열어 날짜 칸에 날을 넣고 저장한다. */
      const editFrom = (card, day) => async () => {
        const over = await centerOf(card)
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: over.x, y: over.y })
        await clickUntil(`${card} [data-testid="db-card-edit"]`, `!!document.querySelector('${dateCell}')`)
        await clickUntil(dateCell, `document.querySelector('${dateCell}')?.contains(document.activeElement) === true`)
        await key('Enter')
        // 날짜 칸의 편집은 고르개(DE-1) — 몸으로 나간 층이라 칸 안에서 찾지 않는다
        await waitFor(`document.activeElement?.matches('[data-testid="db-date-picker"] [data-testid="db-cell-input"]') === true`, 5000)
        await evaluate(`(() => { const el = document.querySelector('[data-testid="db-date-picker"] [data-testid="db-cell-input"]')
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '${day}'); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)
        await key('Enter')
      }
      const editInPopover = (day) => editFrom(bar, day)
      result = await round({ poke: pokeRow, act: editInPopover('2026-03-26'), where: dayOf, old: '2026-03-19', next: '2026-03-26', order: 'write-first' })
      check('★ 달력 — 카드의 팝오버로 날짜를 고친 뒤에 온 옛 화면도 막대를 되돌리지 않는다', result.ok && (await until(dateOf, '2026-03-26')), result.why)

      // ── 팝오버의 쓰기를 보내는 중 (FX-22) — 팝오버의 저장도 이 화면의 쓰기로 센다 ──
      const popover = '[data-testid="db-card-edit-popover"]'
      const closePopover = async () => {
        for (let i = 0; i < 3 && (await evaluate(`!!document.querySelector('${popover}')`)); i += 1) {
          await key('Escape')
          await waitFor(`!document.querySelector('${popover}')`, 1500)
        }
      }
      const onBar = `!!document.activeElement?.closest('${bar}')`
      await closePopover()
      let focused = false
      const editAndClose = async () => {
        await editInPopover('2026-03-05')()
        await waitFor(`${dayOf} === '2026-03-05'`, 5000)
        await closePopover()
        focused = await waitFor(onBar, 3000)
      }
      result = await round({ poke: pokeRow, act: editAndClose, where: dayOf, old: '2026-03-26', next: '2026-03-05', order: 'render-first' })
      check('★ 달력 — 카드의 팝오버로 고친 날짜를 보내는 중에 온 옛 화면은 막대를 되돌리지 않는다', result.ok && (await until(dateOf, '2026-03-05')), result.why)
      check('★ 달력 — 팝오버를 닫고 돌아간 포커스도 그 막대에 남는다', focused && (await evaluate(onBar)), `${focused} ${await evaluate(`document.activeElement?.tagName`)}`)
      // 보드 · 갤러리도 같은 팝오버다 — 카드의 날짜 배지를 본다
      for (const [name, view, testId, poke, day, label, before] of [
        ['보드', board, 'db-board-card', pokeRow, '2026-04-07', '4월 7일', '3월 5일'],
        ['갤러리', gallery, 'db-gallery-card', pokeName(gallery), '2026-05-08', '5월 8일', '4월 7일'],
      ]) {
        await api('PATCH', `/views/${view}/columns/${due}`, { visible: true })
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
        const own = `[data-testid="${testId}"][data-row-id="${a}"]`
        const badge = `(document.querySelector('${own}')?.textContent.match(/\\d+월 \\d+일/)?.[0] ?? '(없음)')`
        await waitHydrated(own)
        result = await round({ poke, act: editFrom(own, day), where: badge, old: before, next: label, order: 'render-first' })
        check(`★ ${name} — 카드의 팝오버로 고친 값을 보내는 중에 온 옛 화면은 카드를 되돌리지 않는다`, result.ok && (await until(dateOf, day)), result.why)
        await closePopover()
      }

      // ── 타임라인 — 창을 통째로 다시 읽는다. 보내는 중인 행 · 이미 더 새 행은 지금 것을 남긴다 ──
      const near = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
      await api('PATCH', `/rows/${a}`, { cells: [{ propertyId: due, value: { type: 'date', date: { start: near(1) } } }] })
      const timeline = await addView('timeline')
      const line = `[data-testid="timeline-bar"][data-row-id="${a}"]`
      const lineRow = `[data-testid="timeline-table-row"][data-row-id="${a}"]`
      const startOf = `(document.querySelector('${line}')?.dataset.start ?? '(없음)')`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${timeline}` })
      await waitHydrated(line)
      result = await round({ poke: pokeRow, act: editFrom(lineRow, near(3)), where: startOf, old: near(1), next: near(3), order: 'render-first' })
      check('★ 타임라인 — 팝오버로 고친 날짜를 보내는 중에 온 옛 창은 막대를 되돌리지 않는다', result.ok && (await until(dateOf, near(3))), result.why)
      await closePopover()
      result = await round({ poke: pokeRow, act: editFrom(lineRow, near(5)), where: startOf, old: near(3), next: near(5), order: 'write-first' })
      check('★ 타임라인 — 날짜를 고친 뒤에 온 옛 창도 막대를 되돌리지 않는다', result.ok && (await until(dateOf, near(5))), result.why)
      await closePopover()
      const nudge = async () => {
        await evaluate(`document.querySelector('${line}').focus()`)
        await key('ArrowRight', 1) // Alt
      }
      result = await round({ poke: pokeRow, act: nudge, where: startOf, old: near(5), next: near(6), order: 'render-first' })
      check('★ 타임라인 — 막대에서 바로 옮긴 날짜를 보내는 중에 온 옛 창도 되돌리지 않는다', result.ok && (await until(dateOf, near(6))), result.why)
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: quietable }).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
