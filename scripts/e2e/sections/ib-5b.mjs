import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, click, clickSelector, clickUntil, createUser, databaseRef, evaluate, fulfillPaused, gap, has, joinAs, key,
    MOD, move, openPageEditor, para, pausedCount, press, rect, release, releasePaused, releasePausedReversed, same, saveBody, sectionIf,
    sectionThrew, send, session, SHIFT, textOf, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('본문 안의 캘린더 · 타임라인 · 차트 · 지도 (IB-5b · F-04-06 · F-04-07)')) { try {
    // 정본 §3.5 [보강 IB-1] ㊴ ~ ㊹. 남은 네 뷰도 데이터베이스 화면의 부품 그대로 본문 안에 선다 — 캘린더의 달은 이 자리의 상태(페이지 주소 그대로)이고,
    // 막대를 끌면 날짜가 바뀌며 블록은 그대로다. 구독은 여전히 하나. 폼 · 대시보드는 안내와 여는 링크다. Esc 로 골라 둔 블록은 안을 누르면 풀린다.
    // 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const ALT = 1
    const until = async (read, ok, ms = 8000) => {
      let value = null
      for (let t = 0; t < ms; t += 200) {
        value = await read()
        if (ok(value)) return { ok: true, value }
        await sleep(200)
      }
      return { ok: false, value }
    }
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const now = new Date()
    const dayOf = (offset) => ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset))
    const monthOf = (offset) => ymd(new Date(now.getFullYear(), now.getMonth() + offset, 1)).slice(0, 7)
    const addView = async (db, name, extra) => (await api('POST', `/databases/${db.id}/views`, { name, ...extra })).body.view.id
    const addProp = async (source, name, type) => (await api('POST', `/data-sources/${source}/properties`, { name, type })).body.property.id
    const dated = (db, date) => ({ propertyId: db.due, value: { type: 'date', date } })
    const staged = (db, option) => ({ propertyId: db.stage, value: { type: 'select', select: { id: db.opt[option] } } })
    const placed = (db, name, lat, lng) => ({ propertyId: db.spot, value: { type: 'place', place: { name, address: '', lat, lng } } })
    const addRow = async (db, text, cells = []) => {
      db.rows[text] = (await api('POST', `/views/${db.view}/rows`, { cells: [{ propertyId: db.title, value: { type: 'title', title: [textRun(text)] } }, ...cells] })).body.row.id
    }
    const setCells = (db, row, cells) => api('PATCH', `/rows/${db.rows[row]}`, { cells })
    const onServer = async (db, text) => ((await api('GET', `/views/${db.view}/rows`)).body?.rows ?? []).find((r) => r.id === db.rows[text] || r.title === text) ?? null
    const dateOf = (db, row) => {
      const date = row?.properties?.[db.due]?.date
      return date ? `${date.start}~${date.end ?? ''}` : null
    }
    const BOX = (db) => `[data-block-id="${db.id}"] .blk-database-preview`
    const IN = (db, testid, more = '') => `${BOX(db)} [data-testid="${testid}"]${more}`
    const TAB = (db, view) => IN(db, 'db-view-tab', `[data-view-id="${view}"]`)
    const DAY = (db, day) => IN(db, 'db-cal-day', `[data-day="${day}"]`)
    const EVENT = (db, row) => IN(db, 'db-cal-event', `[data-row-id="${db.rows[row]}"]`)
    const BAR = (db, row) => IN(db, 'timeline-bar', `[data-row-id="${db.rows[row]}"]`)
    const PIN = (db, row) => IN(db, 'db-map-pin', `[data-row-id="${db.rows[row]}"]`)
    const PEEK = '[data-testid="row-peek"]'
    /** 그 자리의 모양 — 캘린더의 달 · 칸마다의 막대 · 타임라인의 막대 · 차트의 값 · 지도의 핀. */
    const SHAPE = (db) => `(() => {
        const box = document.querySelector('${BOX(db)}')
        const all = (id) => [...(box?.querySelectorAll('[data-testid="' + id + '"]') ?? [])]
        const days = all('db-cal-day').map((e) => ({ day: e.dataset.day, r: e.getBoundingClientRect() }))
        return {
          state: box?.dataset.state ?? null,
          current: box?.querySelector('[data-testid="db-view-tab"][aria-current]')?.dataset.viewId ?? null,
          busy: all('inline-db-view')[0]?.getAttribute('aria-busy') ?? null,
          preview: !!box?.querySelector('.blk-inline-db-preview, .blk-database-table'),
          failed: all('inline-db-period-failed').length > 0,
          flat: [...(box?.querySelectorAll('tbody tr[data-row-id]') ?? [])].map((r) => r.dataset.rowId),
          month: all('db-calendar')[0]?.dataset.month ?? null,
          events: Object.fromEntries(all('db-cal-event').map((e) => {
            const r = e.getBoundingClientRect()
            return [e.dataset.rowId, days.find((d) => d.r.left - 1 <= r.left && r.left < d.r.right && d.r.top <= r.top && r.top < d.r.bottom)?.day ?? null]
          })),
          bars: Object.fromEntries(all('timeline-bar').map((b) => [b.dataset.rowId, b.dataset.start + '~' + b.dataset.end])),
          marks: Object.fromEntries(all('chart-mark').map((m) => [m.dataset.key, Number(m.dataset.value)])),
          pins: all('db-map-pin').map((p) => p.dataset.rowId),
        }
      })()`
    const shape = (db) => evaluate(SHAPE(db))
    const shapeIs = (db, test, ms = 10000) => waitFor(`(() => { const s = ${SHAPE(db)}; return ${test} })()`, ms)
    const up = (db, view, test, ms = 20000) => shapeIs(db, `s.state === 'ready' && s.current === '${view}' && s.busy === null && ${test}`, ms)
    const centered = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center', inline: 'nearest' })`)
    const blockIds = () => evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id]')].map((e) => e.dataset.blockId).join()`)
    const CHOSEN = (db) => `document.querySelector('[data-block-id="${db.id}"]')?.classList.contains('blk-selected') === true`
    const chosen = (db) => evaluate(CHOSEN(db))
    const active = () => evaluate(`({ testid: document.activeElement?.dataset?.testid ?? (document.activeElement?.classList.contains('ProseMirror') ? 'editor' : document.activeElement?.tagName ?? null), row: document.activeElement?.closest('[data-row-id]')?.dataset.rowId ?? null })`)
    const place = () => evaluate(`({ href: location.href, history: history.length, y: Math.round(scrollY), x: Math.round(scrollX), doc: window.__ifDoc ?? null })`)
    const dragFrom = async (sx, sy, tx, ty, before = async () => null) => {
      await move(sx, sy)
      await press(sx, sy)
      for (let i = 1; i <= 12; i += 1) {
        await move(sx + ((tx - sx) * i) / 12, sy + ((ty - sy) * i) / 12, true)
        await sleep(16)
      }
      const seen = await before()
      await release(tx, ty)
      return seen
    }
    const { identifier: watch } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        window.__ifStreams = []
        window.EventSource = class extends EventSource { constructor(url, init) { super(url, init); window.__ifStreams.push(this) } }
        window.__ifNow = 0
        window.__ifDrag = 0
        document.addEventListener('dragstart', () => { window.__ifDrag += 1 }, true)
        performance.setResourceTimingBufferSize(5000)
        const realNow = Date.now.bind(Date)
        Date.now = () => realNow() + window.__ifNow
      ` })
    const STREAMS = `window.__ifStreams.filter((s) => s.readyState !== 2 && /\\/data-sources\\/[^/]+\\/changes/.test(s.url)).map((s) => s.url.split('/data-sources/')[1].split('/')[0]).join()`
    const onlyStream = (db) => waitFor(`${STREAMS} === '${db.source}'`, 8000)
    /** 16초가 지난 뒤 탭이 다시 보인 것처럼 — 꺼진 자리가 저절로 다시 읽는다. */
    const wakeUp = () => evaluate(`(() => { window.__ifNow += 16000; document.dispatchEvent(new Event('visibilitychange')) })()`)
    /** 이 자리의 다시 읽기가 멎었다 — 앞의 일이 부른 것이 뒤의 검사에 섞이지 않게. */
    const quiet = async (db) => {
      const reads = () => evaluate(`performance.getEntriesByType('resource').filter((r) => r.name.includes('/databases/${db.id}/screen')).length`)
      let seen = await reads()
      for (let i = 0; i < 12; i += 1) {
        await sleep(1200)
        const next = await reads()
        if (next === seen) return
        seen = next
      }
    }
    /** 그 부품에만 있는 글자를 받은 스크립트에서 찾는다. */
    const gotCode = () => evaluate(`Promise.all(performance.getEntriesByType('resource').filter((r) => r.name.includes('/_next/static/') && r.name.includes('.js')).map((r) => fetch(r.name).then((x) => x.text(), () => ''))).then((all) => Object.fromEntries([['calendar', 'db-cal-undated-more'], ['timeline', 'timeline-avoid-weekends'], ['chart', 'chart-grid-line'], ['map', 'db-map-popup-open']].map(([kind, mark]) => [kind, all.some((text) => text.includes(mark))])))`)
    const pages = []
    try {
      const page = (await api('POST', '/pages', { title: `날짜 본문 ${stamp}`, privateTop: true })).body.page.id
      pages.push(page)
      const inlineDb = async (name) => {
        const made = (await api('POST', `/pages/${page}/databases`, { name })).body.database
        const title = (await api('GET', `/views/${made.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
        return { id: made.id, view: made.defaultViewId, source: made.dataSourceId, title, rows: {}, opt: {} }
      }
      const db = await inlineDb('가')
      const near = await inlineDb('나')
      await addRow(near, '나 1')
      Object.assign(db, { due: await addProp(db.source, '마감', 'date'), stage: await addProp(db.source, '단계', 'select'), spot: await addProp(db.source, '위치', 'place') })
      for (const name of ['하나', '둘']) db.opt[name] = (await api('POST', `/data-sources/${db.source}/properties/${db.stage}/options`, { name })).body.option.id
      const month = monthOf(0)
      // 오늘을 걸친 사흘(타임라인의 처음 창에 보인다) · 이 달의 10일(캘린더) · 날짜 없는 것
      await addRow(db, '가 1', [dated(db, { start: `${month}-10` }), staged(db, '하나'), placed(db, '서울역', 37.55, 126.97)])
      await addRow(db, '가 2', [dated(db, { start: dayOf(-1), end: dayOf(1) }), staged(db, '하나'), placed(db, '부산역', 35.11, 129.04)])
      await addRow(db, '가 3', [staged(db, '둘')])
      const cal = await addView(db, '달력', { type: 'calendar' })
      const line = await addView(db, '시간축', { type: 'timeline' })
      const chart = await addView(db, '차트', { type: 'chart', groupBy: { property_id: db.stage } })
      const map = await addView(db, '지도', { type: 'map' })
      const form = (await api('POST', `/databases/${db.id}/forms`, { name: '폼' })).body.form.viewId
      const board = await addView(db, '대시보드', { type: 'dashboard' })
      const KINDS = {
        calendar: { view: cal, ready: `s.month !== null` },
        timeline: { view: line, ready: `Object.keys(s.bars).length > 0` },
        chart: { view: chart, ready: `Object.keys(s.marks).length > 0` },
        map: { view: map, ready: `s.pins.length > 0` },
      }
      const pick = async (kind) => {
        await clickSelector(TAB(db, KINDS[kind].view))
        return up(db, KINDS[kind].view, `${KINDS[kind].ready} && !s.preview`)
      }
      const front = para('앞 글')
      await saveBody(page, { blocks: [front, ...gap(6, '위'), databaseRef(db), databaseRef(near), ...gap(30, '아래')] })

      // ── ① 탭 — 종류마다의 코드는 처음 볼 때 ──
      await openPageEditor(page)
      await shapeIs(db, `s.state === 'ready' && s.flat.length === 3 && s.busy === null`, 20000)
      await evaluate(`window.__ifDoc = 'same'`)
      const codes = { table: await gotCode() }
      const stood = {}
      for (const kind of Object.keys(KINDS)) {
        stood[kind] = await pick(kind)
        codes[kind] = await gotCode()
      }
      const only = (kind) => Object.entries(codes[kind]).filter(([, got]) => got).map(([name]) => name).join()
      check('★ 탭을 고르면 캘린더 · 타임라인 · 차트 · 지도가 그 자리에 선다(미리보기가 아니다) · 그 종류의 코드는 처음 볼 때 받는다',
        Object.values(stood).every(Boolean) && only('table') === '' && only('calendar') === 'calendar' && only('timeline') === 'calendar,timeline' && only('chart') === 'calendar,timeline,chart' && only('map') === 'calendar,timeline,chart,map', JSON.stringify({ stood, codes }))

      // ── ② 캘린더 — 달을 넘긴다 ──
      await pick('calendar')
      const blocks = await blockIds()
      await centered(IN(db, 'db-calendar'))
      await clickSelector(IN(db, 'db-cal-next'))
      const nextUp = await shapeIs(db, `s.month === '${monthOf(1)}' && s.busy === null`)
      const before = await place()
      const focusKept = (await active()).testid
      // 달력이 새로 서도 포커스는 그 단추에 남는다 — 이어서 Enter 로 넘긴다(단추는 글자가 실린 Enter 라야 눌린다)
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) })
      const byKey = await shapeIs(db, `s.month === '${monthOf(2)}' && s.busy === null`)
      const after = await place()
      check('★ 캘린더의 달을 넘겨도 페이지의 주소 · 방문 기록 · 문서 · 스크롤은 그대로다 · 포커스는 누른 단추에 남아 키로 이어 넘긴다',
        nextUp && byKey && focusKept === 'db-cal-next' && before.doc === 'same' && same(before, after) && before.href === `${BASE}/w/${workspaceId}/${page}`, JSON.stringify({ nextUp, byKey, focusKept, before, after, month: (await shape(db)).month }))

      await quiet(db)
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: `*/databases/${db.id}/screen*`, requestStage: 'Request' }] })
      const held = async (n) => {
        for (let i = 0; i < 60 && pausedCount() < n; i += 1) await sleep(50)
        return pausedCount()
      }
      try {
        const NEXT = await rect(IN(db, 'db-cal-next'))
        const tapNext = () => click(NEXT.x + NEXT.w / 2, NEXT.y + NEXT.h / 2)
        await tapNext()
        const one = await held(1)
        await tapNext()
        const two = await held(2)
        const waiting = await shape(db)
        await releasePausedReversed()
        const last = await shapeIs(db, `s.month === '${monthOf(4)}' && s.busy === null`)
        await sleep(1200)
        const settled = (await shape(db)).month
        check('★ 거푸 눌러 빠르게 넘기면 두 달을 간다 — 답이 뒤바뀌어 와도 마지막에 청한 달이 선다 · 넘기는 동안 앞의 달이 남고 바쁨을 알린다',
          one === 1 && two === 2 && waiting.month === monthOf(2) && waiting.busy === 'true' && last && settled === monthOf(4), JSON.stringify({ one, two, waiting: [waiting.month, waiting.busy], settled }))
        await tapNext()
        await held(1)
        await fulfillPaused(500, { error: 'internal' })
        const told = await shapeIs(db, `s.failed && s.busy === null && s.month === '${monthOf(4)}'`)
        await clickSelector(IN(db, 'db-cal-prev'), { settle: false })
        await held(1)
        await releasePaused()
        const stepped = await shapeIs(db, `s.month === '${monthOf(3)}' && !s.failed && s.busy === null`)
        check('★ 넘긴 달을 못 읽으면 앞의 달을 둔 채 한 줄로 말한다 — 다음에 누르면 서 있는 달에서 한 칸이다', told && stepped, JSON.stringify({ told, stepped, month: (await shape(db)).month }))
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused().catch(() => undefined)
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      }
      await clickSelector(IN(db, 'db-cal-today'))
      const home = await up(db, cal, `s.month === '${month}' && s.events['${db.rows['가 1']}'] === '${month}-10'`)

      // ── ③ 캘린더 — 막대를 다른 날로 ──
      await waitHydrated(EVENT(db, '가 1'))
      await centered(DAY(db, `${month}-17`))
      await sleep(200)
      const bar = await rect(EVENT(db, '가 1'))
      const cell = await rect(DAY(db, `${month}-17`))
      const stayed = await place()
      const lit = await dragFrom(bar.x + bar.w / 2, bar.y + bar.h / 2, cell.x + cell.w / 2, cell.y + cell.h / 2, () => waitFor(`!!document.querySelector('${DAY(db, `${month}-17`)}[data-drop-target]')`, 3000))
      const landed = await shapeIs(db, `s.events['${db.rows['가 1']}'] === '${month}-17'`)
      const stored = await until(() => onServer(db, '가 1'), (row) => dateOf(db, row) === `${month}-17~`)
      check('★ 캘린더의 막대를 다른 날로 끌면 날짜가 바뀐다 — 블록은 끌리지도 골라지지도 않고 본문은 굴러가지 않는다',
        home && lit && landed && stored.ok && (await blockIds()) === blocks && !(await chosen(db)) && (await evaluate('window.__ifDrag')) === 0 && same(await place(), stayed), JSON.stringify({ home, lit, landed, stored: dateOf(db, stored.value), native: await evaluate('window.__ifDrag'), shape: await shape(db) }))

      await clickSelector(`${DAY(db, `${month}-03`)} [data-testid="db-cal-add"]`)
      const naming = await waitFor(`document.activeElement?.dataset?.testid === 'db-cal-title-input'`, 8000)
      await typeText('달력에서 만든 행')
      await key('Enter')
      const made = await until(() => onServer(db, '달력에서 만든 행'), (row) => row !== null)
      db.rows['새 행'] = made.value?.id ?? ''
      check('★ 칸의 "+" — 그 날이 채워진 행이 서고 제목을 바로 받는다 · 본문에 글이 새지 않는다',
        naming && dateOf(db, made.value) === `${month}-03~` && (await blockIds()) === blocks && (await shapeIs(db, `s.events['${db.rows['새 행']}'] === '${month}-03'`)), JSON.stringify({ naming, made: dateOf(db, made.value), shape: await shape(db) }))

      // ── ④ 옆 창 ──
      const peekUp = (row) => waitFor(`!!document.querySelector('${PEEK} [data-frame-page="${db.rows[row]}"]') && document.querySelector('${PEEK} .blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      const steps = () => evaluate(`['peek-prev', 'peek-next'].map((id) => { const e = document.querySelector('${PEEK} [data-testid="' + id + '"]'); return e?.getAttribute('href') ? new URL(e.href).searchParams.get('peek') : null })`)
      const closePeek = async () => {
        await evaluate(`document.querySelector('${PEEK} [data-testid="peek-close"]').click()`)
        await waitFor(`!document.querySelector('${PEEK}')`, 5000)
      }
      const openers = { calendar: ['db-cal-event-open', `${EVENT(db, '가 1')} [data-testid="db-cal-event-open"]`], timeline: ['timeline-bar', BAR(db, '가 2')] }
      const peeks = {}
      for (const [kind, [testid, sel]] of Object.entries(openers)) {
        const row = kind === 'calendar' ? '가 1' : '가 2'
        await pick(kind)
        const drawn = await evaluate(`[...new Set([...document.querySelectorAll('${IN(db, kind === 'calendar' ? 'db-cal-event' : 'timeline-row')}')].map((e) => e.dataset.rowId))]`)
        const spot = drawn.indexOf(db.rows[row])
        await clickSelector(sel)
        const opened = await peekUp(row)
        const url = await evaluate('location.pathname + location.search')
        const sides = await steps()
        await closePeek()
        const back = await until(active, (a) => a.testid === testid && a.row === db.rows[row], 5000)
        peeks[kind] = { opened, url: url === `/w/${workspaceId}/${page}?peek=${db.rows[row]}`, sides: same(sides, [drawn[spot - 1] ?? null, drawn[spot + 1] ?? null]), back: back.ok, standing: (await shape(db)).current === KINDS[kind].view }
      }
      // 지도 — 핀의 말풍선에서
      await pick('map')
      await clickSelector(PIN(db, '가 2'))
      const bubble = await waitFor(`document.querySelector('${IN(db, 'db-map-popup-open')}')?.textContent === '가 2'`, 8000)
      await clickSelector(IN(db, 'db-map-popup-open'))
      const fromPin = await peekUp('가 2')
      await closePeek()
      const pinBack = await until(active, (a) => a.testid === 'db-map-pin' && a.row === db.rows['가 2'], 5000)
      check('★ 막대 · 핀을 누르면 본문 위의 옆 창이다 — 이전 · 다음은 그 뷰가 보여 주는 차례이고, 닫으면 포커스는 연 막대 · 핀으로',
        Object.values(peeks).every((seen) => Object.values(seen).every(Boolean)) && bubble && fromPin && pinBack.ok, JSON.stringify({ peeks, bubble, fromPin, pinBack: pinBack.value }))

      // ── ⑤ 타임라인 — 막대를 끈다 ──
      await pick('timeline')
      await centered(BAR(db, '가 2'))
      await waitHydrated(BAR(db, '가 2'))
      await sleep(200)
      const span = await rect(BAR(db, '가 2'))
      const dayPx = span.w / 3
      const still = await place()
      await dragFrom(span.x + span.w / 2, span.y + span.h / 2, span.x + span.w / 2 + 2 * dayPx, span.y + span.h / 2)
      const shifted = await until(() => onServer(db, '가 2'), (row) => dateOf(db, row) === `${dayOf(1)}~${dayOf(3)}`)
      const drawnBar = await shapeIs(db, `s.bars['${db.rows['가 2']}'] === '${dayOf(1)}~${dayOf(3)}'`)
      check('★ 타임라인의 막대를 끌면 기간이 통째로 옮겨진다 — 블록은 그대로다', shifted.ok && drawnBar && (await blockIds()) === blocks && !(await chosen(db)) && (await evaluate('window.__ifDrag')) === 0 && same(await place(), still), JSON.stringify({ stored: dateOf(db, shifted.value), shape: await shape(db) }))

      // 줄이 많아도 틀의 높이를 넘지 않는다 — 안에서 굴리면 왼쪽 표가 따라오고 머리는 남는다
      for (let i = 1; i <= 16; i += 1) await addRow(db, `줄 ${i}`, [dated(db, { start: dayOf(i % 5) })])
      await shapeIs(db, `Object.keys(s.bars).length >= 18`, 15000)
      const framed = await evaluate(`(async () => {
          const scroll = document.querySelector('${IN(db, 'timeline-scroll')}')
          const table = document.querySelector('${IN(db, 'timeline-table')}')
          const y = scrollY
          scroll.scrollTop = scroll.scrollHeight
          await new Promise((r) => setTimeout(r, 300))
          const head = table.firstElementChild.getBoundingClientRect()
          const box = table.getBoundingClientRect()
          const rows = table.lastElementChild.getBoundingClientRect()
          const bars = [...scroll.querySelectorAll('[data-testid="timeline-bar"]')].map((b) => b.getBoundingClientRect())
          const lowest = bars.reduce((a, b) => (b.bottom > a.bottom ? b : a))
          const seen = { height: Math.round(scroll.getBoundingClientRect().height), rolled: scroll.scrollTop > 100, together: Math.abs(scroll.scrollTop - table.scrollTop) <= 1, head: Math.abs(head.top - box.top) < 2, line: Math.abs((rows.top + rows.bottom) / 2 - (lowest.top + lowest.bottom) / 2) < 4, page: scrollY === y }
          scroll.scrollTop = 0
          return seen
        })()`)
      check('★ 줄이 많은 타임라인은 400px 안에서 굴러간다 — 왼쪽 표의 줄이 나란히 따라오고 머리는 남으며 본문은 그 자리', framed.height === 400 && framed.rolled && framed.together && framed.head && framed.line && framed.page, JSON.stringify(framed))

      // ── ⑥ 차트 — 다른 요청이 고치면 따라온다 · 구독은 하나 ──
      await pick('chart')
      const started = (await shape(db)).marks
      await clickSelector(IN(db, 'inline-db-chart'))
      const mine = await onlyStream(db)
      await setCells(db, '가 3', [staged(db, '하나')])
      await setCells(db, '줄 1', [staged(db, '하나')])
      const followed = await shapeIs(db, `s.marks['${db.opt['하나']}'] === 4`)
      const tall = await evaluate(`Math.round(document.querySelector('${IN(db, 'inline-db-chart')}').getBoundingClientRect().height)`)
      for (let i = 0; i < 40 && e2e.cdp.openStreams() !== 1; i += 1) await sleep(50)
      check('★ 다른 요청이 고치면 차트의 값이 따라온다 — 이 페이지의 변경 구독은 만진 것 하나다 · 높이는 480px 안',
        started[db.opt['하나']] === 2 && mine && followed && (await evaluate(STREAMS)) === db.source && e2e.cdp.openStreams() === 1 && tall <= 480, JSON.stringify({ started, mine, followed, streams: await evaluate(STREAMS), cdp: e2e.cdp.openStreams(), tall, shape: await shape(db) }))

      // ── ⑦ 꺼진 것 ── 옆 표를 만지면 꺼진다 · 다시 읽을 때 새것을 받아들인다
      await pick('calendar')
      await clickSelector(IN(db, 'db-cal-next'))
      await shapeIs(db, `s.month === '${monthOf(1)}' && s.busy === null`)
      await clickSelector(IN(near, 'db-table', ' td'))
      const off = await onlyStream(near)
      await quiet(db)
      await evaluate(`void (window.__ifCal = document.querySelector('${IN(db, 'db-calendar')}'))`)
      await setCells(db, '가 3', [dated(db, { start: `${monthOf(1)}-15` })])
      await sleep(800)
      const stale = (await shape(db)).events[db.rows['가 3']] === undefined
      await wakeUp()
      const fresh = await shapeIs(db, `s.month === '${monthOf(1)}' && s.events['${db.rows['가 3']}'] === '${monthOf(1)}-15'`)
      check('★ 꺼진 캘린더 — 다시 읽을 때 넘겨 둔 달에서 제자리로 맞는다(새로 서지 않는다) · 구독은 옆의 것 하나',
        off && stale && fresh && (await evaluate(`window.__ifCal === document.querySelector('${IN(db, 'db-calendar')}')`)) && (await evaluate(STREAMS)) === near.source, JSON.stringify({ off, stale, fresh, streams: await evaluate(STREAMS), shape: await shape(db) }))
      await pick('timeline')
      await clickSelector(IN(near, 'db-table', ' td'))
      const offLine = await onlyStream(near)
      await quiet(db)
      await evaluate(`void (window.__ifLine = document.querySelector('${IN(db, 'db-timeline')}'))`)
      await setCells(db, '가 2', [dated(db, { start: dayOf(0), end: dayOf(1) })])
      await sleep(800)
      const oldBar = (await shape(db)).bars[db.rows['가 2']] === `${dayOf(1)}~${dayOf(3)}`
      await wakeUp()
      const newBar = await shapeIs(db, `s.bars['${db.rows['가 2']}'] === '${dayOf(0)}~${dayOf(1)}'`)
      check('★ 꺼진 타임라인 — 다시 읽을 때 보던 창을 제자리에서 맞춘다', offLine && oldBar && newBar && (await evaluate(`window.__ifLine === document.querySelector('${IN(db, 'db-timeline')}')`)), JSON.stringify({ offLine, oldBar, newBar, shape: await shape(db) }))

      // ── ⑧ 키 · 고른 블록의 파란 바탕 ──
      /** 앞 글에서 화살표로 내려가 블록을 고르고 Enter. */
      const enterBlock = async () => {
        const above = await evaluate(`document.querySelector('[data-block-id="${db.id}"]').previousElementSibling.dataset.blockId`)
        for (let i = 0; i < 20; i += 1) {
          await clickSelector(`[data-block-id="${above}"] p`)
          await key('End')
          if (await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${above}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 500)) break
        }
        for (let i = 0; i < 4 && !(await evaluate(`!!document.querySelector('[data-block-id="${db.id}"] .ProseMirror-selectednode, [data-block-id="${db.id}"].blk-selected')`)); i += 1) {
          await key('ArrowDown')
          await sleep(80)
        }
        await key('Enter')
      }
      const keys = {}
      const FIRST = { calendar: 'db-cal-event-open', timeline: 'timeline-bar', chart: 'db-view-tab', map: 'db-map-pin' }
      for (const [kind, testid] of Object.entries(FIRST)) {
        await pick(kind)
        await enterBlock()
        const entered = await waitFor(`document.activeElement?.dataset?.testid === '${testid}' && !!document.activeElement.closest('${BOX(db)}')`, 3000)
        await key('Escape')
        const left = await waitFor(`document.activeElement?.classList.contains('ProseMirror') && ${CHOSEN(db)}`, 3000)
        keys[kind] = { entered, left }
      }
      check('★ 블록을 고르고 Enter — 캘린더 · 타임라인은 첫 막대 · 지도는 첫 핀 · 차트는 고른 탭 · Esc 로 나와 블록이 골라진다', Object.values(keys).every((seen) => seen.entered && seen.left), JSON.stringify(keys))

      // 지도의 말풍선은 Esc 한 번에 닫히고 포커스는 핀에 — 한 번 더 누르면 나간다
      await clickSelector(PIN(db, '가 1'))
      await waitFor(`!!document.querySelector('${IN(db, 'db-map-popup-open')}')`, 5000)
      const unmarked = !(await chosen(db))
      await evaluate(`document.querySelector('${IN(db, 'db-map-popup-open')}').focus()`)
      await key('Escape')
      const onPin = await waitFor(`document.activeElement === document.querySelector('${PIN(db, '가 1')}') && !document.querySelector('${IN(db, 'db-map-popup-open')}')`, 3000)
      const inside = !(await chosen(db))
      await key('Escape')
      const leftMap = await waitFor(CHOSEN(db), 3000)
      check('★ 지도의 Esc — 열린 말풍선을 먼저 닫고 핀에 남는다 · 한 번 더 누르면 블록을 고른다', unmarked && onPin && inside && leftMap, JSON.stringify({ unmarked, onPin, inside, leftMap, active: await active() }))

      // 골라 둔 블록의 파란 바탕 — 안을 누르거나 포커스가 들면 풀린다. 포커스 · 치던 글은 그대로다
      await pick('calendar')
      const reselect = async () => {
        await clickSelector(`${EVENT(db, '가 1')} [data-testid="db-cal-event-head"]`)
        await evaluate(`document.querySelector('${IN(db, 'db-cal-event-open')}').focus()`)
        await key('Escape')
        return waitFor(`document.activeElement?.classList.contains('ProseMirror') && ${CHOSEN(db)}`, 3000)
      }
      const blue = []
      blue.push(await reselect())
      await clickSelector(IN(db, 'db-cal-next'))
      await shapeIs(db, `s.month === '${monthOf(1)}' && s.busy === null`)
      blue.push(!(await chosen(db)), (await active()).testid === 'db-cal-next')
      await clickSelector(IN(db, 'db-cal-today'))
      await shapeIs(db, `s.month === '${month}' && s.busy === null`)
      blue.push(await reselect())
      await clickSelector(TAB(db, db.view))
      await shapeIs(db, `s.current === '${db.view}' && s.flat.length > 0 && s.busy === null`)
      blue.push(!(await chosen(db)))
      const cellOne = `${BOX(db)} tr[data-row-id="${db.rows['가 1']}"] td[data-property-id="${db.title}"]`
      await clickSelector(cellOne)
      await key('Escape')
      await key('Escape')
      blue.push(await waitFor(`document.activeElement?.classList.contains('ProseMirror') && ${CHOSEN(db)}`, 3000))
      // 키로 들어간 칸에 치는 글 — 풀기가 포커스 · 캐럿을 건드리지 않는다
      await key('Enter')
      await waitFor(`document.activeElement?.closest('[data-cell]') != null`, 3000)
      blue.push(!(await chosen(db)))
      await key('Enter')
      await waitFor(`document.activeElement?.dataset?.testid === 'db-cell-input'`, 3000)
      await key('End')
      await typeText(' 이어서')
      const typed = await evaluate(`({ value: document.activeElement?.value ?? null, caret: document.activeElement?.selectionStart ?? null })`)
      await key('Enter')
      check('★ 골라 둔 블록 안을 누르거나 키로 들면 블록 고르기(파란 바탕)가 풀린다 — 포커스는 누른 것에 남고 이어 친 글도 그 칸에 든다',
        blue.every(Boolean) && typed.value?.endsWith(' 이어서') && typed.caret === typed.value.length && (await blockIds()) === blocks && (await until(async () => ((await api('GET', `/views/${db.view}/rows`)).body?.rows ?? []).some((r) => r.title === typed.value), Boolean)).ok, JSON.stringify({ blue, typed, active: await active() }))

      // ── ⑨ 지도는 화면에 들 때 ── 탭 줄만 보이는 자리에서 고르면 지도는 아직 서지 않는다(서는 순간 타일을 부른다)
      await openPageEditor(page)
      await shapeIs(db, `s.state === 'ready' && s.flat.length > 0 && s.busy === null`, 20000)
      await waitHydrated(TAB(db, map))
      await evaluate('scrollTo(0, 0)')
      const tab = await rect(TAB(db, map))
      const empty = {}
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: Math.ceil(tab.y + tab.h) + 1, deviceScaleFactor: 1, mobile: false })
      try {
        await sleep(300)
        await click(tab.x + tab.w / 2, tab.y + tab.h / 2)
        empty.up = await up(db, map, 'true')
        await sleep(700)
        empty.map = await has(IN(db, 'db-map'))
        empty.height = await evaluate(`Math.round(document.querySelector('${IN(db, 'inline-db-view')}').getBoundingClientRect().height)`)
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }
      await centered(IN(db, 'inline-db-view'))
      const seenMap = await shapeIs(db, `s.pins.length === 2`)
      check('★ 지도는 화면에 들 때 선다 — 그전에는 같은 높이의 빈 자리다', empty.up && !empty.map && empty.height === 480 && seenMap, JSON.stringify({ empty, seenMap, tab }))

      // ── ⑩ 폼 · 대시보드 ──
      const notes = {}
      for (const [name, view] of [['폼', form], ['대시보드', board]]) {
        await clickSelector(TAB(db, view))
        const standing = await up(db, view, `!s.preview && s.flat.length === 0`)
        notes[name] = { standing, text: ((await textOf(IN(db, 'inline-db-preview'))) ?? '').includes(`${name}: 본문 안에서는 열지 않습니다.`), href: (await evaluate(`document.querySelector('${IN(db, 'inline-db-open-view')}')?.getAttribute('href') ?? null`)) === `/w/${workspaceId}/db/${db.id}?v=${view}` }
      }
      check('★ 폼 · 대시보드 탭은 안내 한 줄과 "데이터베이스에서 열기"(그 뷰의 주소)다', Object.values(notes).every((note) => Object.values(note).every(Boolean)), JSON.stringify(notes))

      // ── ⑪ 도구줄 · 꼴 — 본문의 것을 적어 두고 끝에서 데이터베이스 화면과 견준다 ──
      const BUTTONS = (root) => `[...document.querySelectorAll('${root} button:is([data-testid^="db-"][data-testid$="-button"], [data-testid$="-settings"])')].map((e) => e.dataset.testid + ':' + e.textContent).join()`
      /** 부품 안 모든 것의 꼴 — 편집기의 제목 · 목록 · 링크 · 글 규칙이 새면 다르다(폭에 달린 것 · `overflow-wrap` 은 재지 않는다). */
      const ROOTS = { calendar: 'db-calendar', timeline: 'db-timeline', chart: 'db-chart', map: 'db-map' }
      const STYLES = (kind) => `(() => {
          const root = document.querySelector('[data-testid="${ROOTS[kind]}"]')
          if (!root) return null
          const props = ['fontSize', 'fontWeight', 'fontStyle', 'fontFamily', 'lineHeight', 'letterSpacing', 'color', 'fill', 'textDecorationLine', 'whiteSpace', 'wordBreak', 'userSelect', 'listStyleType', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginBottom', 'borderTopWidth', 'borderRadius', 'backgroundColor', 'cursor']
          // 높이가 묶인 타임라인의 틀(왼쪽 표의 아래 여백 · 굴려도 남는 머리)은 본문에만 있다
          const picked = [...root.querySelectorAll('*')].filter((e) => !e.matches('[data-testid="timeline-table"], .sticky'))
          const lines = picked.map((e) => { const style = getComputedStyle(e); return [e.tagName.toLowerCase(), e.dataset?.testid ?? '', ...props.map((p) => style[p])].join('|') })
          return [...new Set(lines)].sort()
        })()`
      const tools = { body: {}, screen: {} }
      const looks = { body: {}, screen: {} }
      for (const kind of Object.keys(KINDS)) {
        await pick(kind)
        await clickUntil(IN(db, 'inline-db-tools'), `!!document.querySelector('${IN(db, 'db-toolbar')}')`)
        tools.body[kind] = await evaluate(BUTTONS(IN(db, 'db-toolbar')))
        if (kind === 'map') await clickSelector(PIN(db, '가 2'))
        await move(3, 3)
        await sleep(400)
        looks.body[kind] = await evaluate(STYLES(kind))
      }

      // ── ⑫ 제안 모드 · 볼 수만 있는 사람 ──
      const DOORS = ['db-cal-add', 'db-cal-resize-end', 'timeline-bar-start', 'timeline-bar-end']
      const doors = () => evaluate(`Object.fromEntries(${JSON.stringify(DOORS)}.map((id) => [id, document.querySelectorAll('.blk-editor [data-testid="' + id + '"]').length]))`)
      const closedIn = async () => {
        const seen = {}
        for (const kind of ['calendar', 'timeline']) {
          await pick(kind)
          seen[kind] = Object.values(await doors()).every((n) => n === 0)
        }
        return seen
      }
      await pick('calendar')
      const openDoors = await doors()
      for (let i = 0; i < 4 && !(await has('[data-testid="suggestion-mode-pill"]')); i += 1) {
        await key('s', MOD | SHIFT | ALT)
        await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 2000)
      }
      const suggesting = await waitFor(`!!document.querySelector('${IN(db, 'inline-db-suggesting')}')`, 3000)
      const suggestDoors = await closedIn()
      await clickSelector('[data-testid="suggestion-mode-pill"] button[aria-label="제안 모드 끄기"]')
      const mate = await joinAs(workspaceId, await createUser(`날짜 본문 동료 ${stamp}`), 'member')
      await api('POST', `/pages/${page}/access`, { action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' })
      try {
        await browseAs(mate.token)
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
        await waitFor(`!!document.querySelector('${BOX(db)}')`, 15000)
        await shapeIs(db, `s.state === 'ready' && s.flat.length > 0`, 20000)
        const mateDoors = await closedIn()
        await pick('calendar')
        await centered(DAY(db, `${month}-24`))
        await sleep(200)
        const fixed = await rect(EVENT(db, '가 1'))
        const away = await rect(DAY(db, `${month}-24`))
        const tried = await dragFrom(fixed.x + fixed.w * 0.8, fixed.y + fixed.h / 2, away.x + away.w / 2, away.y + away.h / 2, () => has('[data-drop-target], [data-dragging]'))
        const kept = dateOf(db, await onServer(db, '가 1')) === `${month}-17~`
        await clickSelector(IN(db, 'db-cal-next'))
        const steps2 = await shapeIs(db, `s.month === '${monthOf(1)}' && s.busy === null`)
        check('★ 제안 모드 · 볼 수만 있는 사람 — 막대는 보이고 만들기 · 손잡이가 없으며 끌리지 않는다 · 달은 넘길 수 있다',
          openDoors['db-cal-add'] === 42 && openDoors['db-cal-resize-end'] > 0 && suggesting && Object.values(suggestDoors).every(Boolean) && Object.values(mateDoors).every(Boolean) && tried === false && kept && steps2, JSON.stringify({ openDoors, suggesting, suggestDoors, mateDoors, tried, kept, steps2 }))
      } finally {
        await browseAs(session)
      }

      // ── ⑬ 폭 390 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await openPageEditor(page)
        await shapeIs(db, `s.state === 'ready' && s.flat.length > 0`, 20000)
        const fits = {}
        for (const kind of Object.keys(KINDS)) {
          await pick(kind)
          await centered(IN(db, ROOTS[kind]))
          fits[kind] = await evaluate(`(() => {
              const doc = document.documentElement
              const editor = document.querySelector('.blk-editor')
              const r = document.querySelector('${IN(db, ROOTS[kind])}').getBoundingClientRect()
              return { doc: doc.scrollWidth - doc.clientWidth, editor: editor.scrollWidth - editor.clientWidth, inside: r.left >= 0 && r.right <= innerWidth }
            })()`)
        }
        // 날짜 없는 행의 목록 — 줄의 끝에 선 단추가 열어도 화면 안에 든다
        await addRow(db, '날짜 없는 것')
        for (const [kind, chip, list] of [['calendar', 'db-cal-undated', 'db-cal-undated-list'], ['timeline', 'timeline-undated', 'timeline-undated-panel']]) {
          await pick(kind)
          const LIST = `document.querySelector('[data-testid="${list}"]')`
          const opened = await clickUntil(IN(db, chip), `!!${LIST}`)
          await waitFor(`${LIST}?.textContent.includes('날짜 없는 것')`, 5000)
          fits[`${kind} 목록`] = await evaluate(`(() => { const doc = document.documentElement; const r = ${LIST}?.getBoundingClientRect(); return { doc: doc.scrollWidth - doc.clientWidth, editor: 0, inside: ${opened} && r.left >= 0 && r.right <= innerWidth } })()`)
          await key('Escape')
          fits[`${kind} 목록`].inside &&= await waitFor(`!${LIST} && document.activeElement?.dataset?.testid === '${chip}'`, 3000)
        }
        check('★ 390px — 네 뷰 · 날짜 없는 행의 목록 모두 본문에 가로 넘침이 없고 화면 안에 선다(목록의 Esc 는 목록만 닫는다)', Object.values(fits).every((f) => f.doc <= 0 && f.editor <= 0 && f.inside), JSON.stringify(fits))
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }

      // 데이터베이스 화면의 같은 뷰와 견준다(마지막에 — 이 절의 나머지는 본문에 있다)
      for (const [kind, { view }] of Object.entries(KINDS)) {
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
        await waitFor(`!!document.querySelector('[data-testid="${ROOTS[kind]}"]') && !!document.querySelector('[data-testid="db-toolbar"]')`, 15000)
        tools.screen[kind] = await evaluate(BUTTONS('[data-testid="db-toolbar"]'))
        if (kind === 'map') {
          await waitFor(`document.querySelectorAll('[data-testid="db-map-pin"]').length === 2`, 15000)
          await clickSelector(`[data-testid="db-map-pin"][data-row-id="${db.rows['가 2']}"]`)
        }
        await move(3, 3)
        await sleep(400)
        looks.screen[kind] = await evaluate(STYLES(kind))
      }
      const leaks = Object.keys(KINDS).flatMap((kind) => (looks.body[kind] ?? ['없음']).filter((line) => !(looks.screen[kind] ?? []).includes(line)).map((line) => `${kind} ${line}`))
      check('★ 네 뷰의 꼴이 데이터베이스 화면과 같다 — 편집기의 제목 · 글 · 링크 규칙이 새지 않는다', Object.values(looks.body).every((lines) => lines?.length > 3) && leaks.length === 0, JSON.stringify({ sizes: Object.values(looks.body).map((lines) => lines?.length ?? null), leaks: leaks.slice(0, 12) }))
      check('★ 네 뷰의 도구줄은 데이터베이스 화면의 것과 같은 단추다(달력 · 차트 · 지도까지)',same(tools.body, tools.screen) && ['db-cal-layout-button', 'db-filter-button', 'chart-settings', 'db-map-settings'].every((id, i) => Object.values(tools.body)[i].includes(id)), JSON.stringify(tools))
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watch })
      for (const one of pages) await api('POST', `/pages/${one}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
