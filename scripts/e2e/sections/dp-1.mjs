import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, clickUntil, createUser, ctx, evaluate, has, joinAs, key, move, para, press, rect, release,
    saveBody, sectionIf, sectionThrew, send, session, snap, textRun, titlePropertyOf, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('캘린더 · 타임라인에서 속성 보고 고치기 (DP-1 · F-04-06 · F-04-07)')) { try {
    // 보드 · 갤러리 카드의 연필(EC-1)과 같은 훅 · 같은 팝오버를 캘린더 카드(오른쪽 위)와 타임라인(왼쪽 표의 제목 칸)에 단다. 타임라인의 막대에는 뷰의 보이는 속성이
    // 배지로 선다(막대 안 · 좁으면 오른쪽 글 뒤) — 창을 옮겨 새로 읽은 행의 사람 이름 · 관계 제목도 선다. 정본 §3.6 [보강 DP-1]. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const until = async (read, ok, ms = 10000) => {
      let value = null
      for (let t = 0; t < ms; t += 200) {
        value = await read()
        if (ok(value)) return { ok: true, value }
        await sleep(200)
      }
      return { ok: false, value }
    }
    const ymd = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const today = new Date()
    const dayOf = (offset) => ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset))
    const month = ymd(today).slice(0, 7)
    const textOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`)
    const setValue = (sel, text) => evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(sel)})
        if (!el) return false
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(text)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return el.value === ${JSON.stringify(text)}
      })()`)
    const dragFrom = async (sx, sy, tx, ty) => {
      await move(sx, sy)
      await press(sx, sy)
      for (let i = 1; i <= 12; i += 1) {
        await move(sx + ((tx - sx) * i) / 12, sy + ((ty - sy) * i) / 12, true)
        await sleep(16)
      }
      await release(tx, ty)
    }

    // 개인 데이터베이스로 — 볼 수만 있는 사람을 만들 수 있다
    const db = (await api('POST', '/databases', { name: `DP-1 ${stamp}`, privateTop: true })).body.database
    const target = (await api('POST', '/databases', { name: `DP-1 대상 ${stamp}`, privateTop: true })).body.database
    const ds = db.dataSourceId
    const titleProp = await titlePropertyOf(db)
    const addProp = async (name, type) => (await api('POST', `/data-sources/${ds}/properties`, { name, type })).body.property.id
    const due = await addProp('마감', 'date')
    const status = await addProp('상태', 'select')
    const qty = await addProp('수량', 'number')
    const who = await addProp('담당', 'people')
    const rel = (await api('POST', `/data-sources/${ds}/relations`, { name: '관계', targetDataSourceId: target.dataSourceId })).body.property.id
    const opt = {}
    for (const name of ['대기', '진행', '완료']) opt[name] = (await api('POST', `/data-sources/${ds}/properties/${status}/options`, { name })).body.option.id
    const alpha = (await api('POST', `/views/${target.defaultViewId}/rows`, { cells: [{ propertyId: await titlePropertyOf(target), value: { type: 'title', title: [textRun('알파')] } }] })).body.row.id
    const myName = (await api('GET', `/people?ids=${ctx.userId}`)).body?.names?.[ctx.userId] ?? ''
    const cell = {
      due: (start, end) => ({ propertyId: due, value: { type: 'date', date: end ? { start, end } : { start } } }),
      status: (name) => ({ propertyId: status, value: { type: 'select', select: { id: opt[name] } } }),
      qty: (n) => ({ propertyId: qty, value: { type: 'number', number: n } }),
      who: () => ({ propertyId: who, value: { type: 'people', people: [{ id: ctx.userId }] } }),
    }
    const mk = async (title, cells) =>
      (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }, ...cells] })).body.row.id
    const K1 = await mk('달력 가', [cell.due(`${month}-10`), cell.status('대기'), cell.qty(3)])
    const K2 = await mk('이름이 아주아주 길어서 카드 한 칸에는 다 들어가지 않는 달력 나', [cell.due(`${month}-12`), cell.status('진행')])
    // 타임라인 — 처음 창(오늘 -28 ~ +83일)의 둘 · 다음 창(+84 ~ +195일)의 하나. 처음 창의 행에는 사람 · 관계가 없다(다음 창의 이름이 훅에서 오는지 가른다)
    const T1 = await mk('막대 하나', [cell.due(dayOf(-1), dayOf(8)), cell.status('진행'), cell.qty(4)])
    const T2 = await mk('막대 둘', [cell.due(dayOf(20)), cell.status('대기')])
    const T3 = await mk('먼 막대', [cell.due(dayOf(130)), cell.status('완료'), cell.qty(9), cell.who()])
    await api('POST', `/rows/${T3}/relations/${rel}`, { add: [alpha] })
    const calView = (await api('POST', `/databases/${db.id}/views`, { type: 'calendar', name: '달' })).body.view.id
    const lineView = (await api('POST', `/databases/${db.id}/views`, { type: 'timeline', name: '시간축' })).body.view.id
    check('전제 — 속성 · 관계 · 행 · 캘린더 · 타임라인 뷰를 만든다', [due, status, qty, who, rel, alpha, K1, K2, T1, T2, T3, calView, lineView].every((x) => typeof x === 'string'))

    const serverRow = async (id) => ((await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows ?? []).find((r) => r.id === id) ?? null
    const serverCell = async (id, p) => (await serverRow(id))?.properties?.[p] ?? null
    const dateOnServer = async (id) => {
      const date = (await serverCell(id, due))?.date
      return date ? `${date.start}~${date.end ?? ''}` : null
    }
    const POP = '[data-testid="db-card-edit-popover"]'
    const PENCIL = '[data-testid="db-card-edit"]'
    const CELLP = (p) => `${POP} td[data-property-id="${p}"]`
    const popCols = () => evaluate(`[...document.querySelectorAll('${POP} td[data-property-id]')].map((td) => td.dataset.propertyId)`)
    const editCell = async (p) => {
      await clickUntil(CELLP(p), `document.querySelector('${CELLP(p)}')?.contains(document.activeElement) === true`)
      await key('Enter')
    }
    const typeNumber = async (p, n) => {
      await editCell(p)
      await waitFor(`!!document.querySelector('${CELLP(p)} input')`, 4000)
      await evaluate(`document.querySelector('${CELLP(p)} input')?.select()`)
      await typeText(String(n))
      await key('Enter')
    }
    const closePopover = async () => {
      for (let i = 0; i < 3 && (await has(POP)); i += 1) {
        await key('Escape')
        await waitFor(`!document.querySelector('${POP}')`, 1500)
      }
      return !(await has(POP))
    }
    const hoverCenter = async (sel) => {
      const box = await rect(sel)
      await move(box.x + box.w / 2, box.y + box.h / 2)
      return box
    }

    // ══ 캘린더 ══
    const EVENT = (id) => `[data-testid="db-cal-event"][data-row-id="${id}"]`
    const CAL_LINES = (id) => `${EVENT(id)} [data-testid="db-cal-event-line"]`
    const calUrl = `${BASE}/w/${workspaceId}/db/${db.id}?v=${calView}&m=${month}`
    await send('Page.navigate', { url: calUrl })
    await waitFor(`!!document.querySelector('${EVENT(K1)}') && !!document.querySelector('${EVENT(K2)}')`, 15000)
    await waitHydrated(`${EVENT(K1)} ${PENCIL}`)
    await waitHydrated(EVENT(K1))

    // 연필은 카드를 가리지 않는다 — 올리기 전 · 올린 뒤의 카드 높이가 같고 제목 끝이 연필 앞에서 끝난다
    const longBefore = await rect(EVENT(K2))
    await hoverCenter(EVENT(K2))
    await sleep(150)
    const longAfter = await rect(EVENT(K2))
    const clash = await evaluate(`(() => { const t = document.querySelector('${EVENT(K2)} [data-testid="db-cal-event-title"]')?.getBoundingClientRect(); const p = document.querySelector('${EVENT(K2)} ${PENCIL}')?.getBoundingClientRect()
        return t && p ? { titleRight: t.right, pencilLeft: p.left, pencilRight: p.right, barRight: document.querySelector('${EVENT(K2)}').getBoundingClientRect().right } : null })()`)
    check('★ 캘린더 카드의 연필 — 카드의 오른쪽 위에 서고 올려도 카드 높이가 그대로다 · 제목은 연필 앞에서 끝난다 · 끝을 늘이는 손잡이 안쪽이다',
      longBefore !== null && longAfter !== null && longBefore.h === longAfter.h && clash !== null && clash.titleRight <= clash.pencilLeft + 0.5 && clash.pencilRight <= clash.barRight - 6 + 0.5,
      JSON.stringify({ longBefore, longAfter, clash }))
    await hoverCenter(EVENT(K1))
    await snap('dp1-cal-hover-1280.png')

    await clickUntil(`${EVENT(K1)} ${PENCIL}`, `!!document.querySelector('${POP}')`)
    const cols = await popCols()
    check('★ 캘린더 카드의 연필이 팝오버를 연다 — 보이는 속성이(값이 빈 것까지 · 제목만 빼고 · 뷰 순서로) 서고 카드는 행을 열지 않는다',
      JSON.stringify(cols) === JSON.stringify([due, status, qty, who, rel]) && !(await evaluate('location.search')).includes('peek=') && (await evaluate('location.pathname')).includes(`/db/${db.id}`),
      JSON.stringify({ cols, search: await evaluate('location.search') }))
    await snap('dp1-cal-pop-1280.png')

    // 상태 · 숫자를 고치면 카드와 서버가 바뀐다
    await editCell(status)
    await waitFor(`!!document.querySelector('[data-testid="db-select-editor"] [data-testid="db-option"][data-option-id="${opt['진행']}"]')`, 8000)
    await clickSelector(`[data-testid="db-select-editor"] [data-testid="db-option"][data-option-id="${opt['진행']}"]`)
    await typeNumber(qty, 77)
    const cardText = () => evaluate(`[...document.querySelectorAll('${CAL_LINES(K1)}')].map((l) => l.textContent.trim()).join('|')`)
    const shownOk = await waitFor(`(() => { const t = [...document.querySelectorAll('${CAL_LINES(K1)}')].map((l) => l.textContent.trim()).join('|'); return t.includes('진행') && t.includes('77') })()`, 8000)
    const savedOk = await until(() => serverRow(K1), (row) => row?.properties?.[status]?.select?.id === opt['진행'] && row?.properties?.[qty]?.number === 77)
    check('★ 캘린더 카드의 연필로 상태 · 숫자를 고치면 카드와 서버가 바뀐다 — 팝오버는 열려 있다', shownOk && savedOk.ok && (await has(POP)),
      JSON.stringify({ card: await cardText(), server: [savedOk.value?.properties?.[status], savedOk.value?.properties?.[qty]] }))

    // 날짜를 고쳐 다른 칸으로 가도 팝오버가 남는다
    const dayCellOf = (day) => `[data-testid="db-cal-day"][data-day="${day}"]`
    const dayOfBar = () => evaluate(`(() => { const b = document.querySelector('${EVENT(K1)}')?.getBoundingClientRect(); if (!b) return null
        const d = [...document.querySelectorAll('[data-testid="db-cal-day"]')].find((e) => { const r = e.getBoundingClientRect(); return r.left - 1 <= b.left && b.left < r.right && r.top <= b.top && b.top < r.bottom })
        return d?.dataset.day ?? null })()`)
    const wasOn = await dayOfBar()
    await editCell(due)
    const DATE_INPUT = '[data-testid="db-date-picker"] [data-testid="db-cell-input"]'
    await waitFor(`!!document.querySelector('${DATE_INPUT}')`, 5000)
    const set = await setValue(DATE_INPUT, `${month}-17`)
    await key('Enter')
    const movedOk = await waitFor(`(() => { const b = document.querySelector('${EVENT(K1)}')?.getBoundingClientRect(); const c = document.querySelector('${dayCellOf(`${month}-17`)}')?.getBoundingClientRect()
        return !!b && !!c && c.left - 1 <= b.left && b.left < c.right && c.top <= b.top && b.top < c.bottom })()`, 8000)
    const dateSaved = await until(() => dateOnServer(K1), (value) => value === `${month}-17~`)
    check('★ 팝오버에서 날짜를 고치면 카드가 다른 칸(10일 → 17일)으로 가고 서버에 저장된다 — 팝오버는 닫히지 않고 그 행의 것이다',
      set && wasOn === `${month}-10` && movedOk && dateSaved.ok && (await has(POP)) && (await evaluate(`document.querySelector('${POP}')?.dataset.rowIdEditing`)) === K1,
      JSON.stringify({ set, wasOn, now: await dayOfBar(), server: dateSaved.value, pop: await has(POP) }))
    check('Esc 로 팝오버를 닫는다 — 포커스는 그 카드로 돌아온다', (await closePopover()) && (await waitFor(`document.activeElement?.closest('[data-testid="db-cal-event"]')?.dataset.rowId === '${K1}'`, 4000)),
      JSON.stringify({ active: await evaluate(`document.activeElement?.tagName + ' ' + (document.activeElement?.closest('[data-row-id]')?.dataset.rowId ?? '')`) }))

    // 막대를 끌면 여전히 날짜가 바뀐다 — 연필 옆에서도
    const bar0 = await rect(EVENT(K1))
    const cell24 = await rect(dayCellOf(`${month}-24`))
    await dragFrom(bar0.x + bar0.w / 2, bar0.y + bar0.h - 4, cell24.x + cell24.w / 2, cell24.y + cell24.h / 2)
    const dragged = await until(() => dateOnServer(K1), (value) => value === `${month}-24~`)
    check('★ 캘린더 막대를 끌면 여전히 날짜가 바뀐다(17일 → 24일)', dragged.ok && !(await has(POP)), JSON.stringify({ server: dragged.value }))

    // ══ 타임라인 ══
    const lineUrl = `${BASE}/w/${workspaceId}/db/${db.id}?v=${lineView}`
    const BAR = (id) => `[data-testid="timeline-bar"][data-row-id="${id}"]`
    const TROW = (id) => `[data-testid="timeline-row"][data-row-id="${id}"]`
    const TABLE_ROW = (id) => `[data-testid="timeline-table-row"][data-row-id="${id}"]`
    const badgesOf = (id) => evaluate(`JSON.stringify([...document.querySelectorAll('${TROW(id)} [data-testid="timeline-badge"]')].map((b) => b.textContent.trim()))`).then((s) => JSON.parse(s))
    await send('Page.navigate', { url: lineUrl })
    await waitFor(`!!document.querySelector('${BAR(T1)}') && !!document.querySelector('${BAR(T2)}')`, 15000)
    await waitHydrated(BAR(T1))
    await waitHydrated(`${TABLE_ROW(T1)} ${PENCIL}`)
    const one = await until(() => badgesOf(T1), (b) => b.length === 2)
    const two = await until(() => badgesOf(T2), (b) => b.length === 1)
    const inside = await evaluate(`(() => { const bar = document.querySelector('${BAR(T1)}'); const badge = bar?.querySelector('[data-testid="timeline-badge"]'); return !!bar && !!badge && bar.contains(badge) })()`)
    const outside = await evaluate(`(() => { const label = document.querySelector('${TROW(T2)} [data-testid="timeline-bar-label"]'); const bar = document.querySelector('${BAR(T2)}')
        return !!label && !!bar && !bar.contains(label) && label.textContent.includes('막대 둘') && label.textContent.includes('대기') })()`)
    check('★ 타임라인 막대에 보이는 속성이 선다 — 넓은 막대는 안에(제목 뒤) · 좁은 막대는 오른쪽 글 뒤에 · 제목 · 막대의 날짜 속성은 빼고 빈 값은 없다(뷰 순서)',
      one.ok && JSON.stringify(one.value) === JSON.stringify(['진행', '4']) && two.ok && JSON.stringify(two.value) === JSON.stringify(['대기']) && inside && outside,
      JSON.stringify({ one: one.value, two: two.value, inside, outside }))
    const sizes = await evaluate(`JSON.stringify({ rows: [...document.querySelectorAll('[data-testid="timeline-row"]')].map((r) => r.getBoundingClientRect().height),
        bars: [...document.querySelectorAll('[data-testid="timeline-bar"]')].map((b) => b.getBoundingClientRect().height),
        table: [...document.querySelectorAll('[data-testid="timeline-table-row"]')].map((r) => r.getBoundingClientRect().height),
        scroll: (() => { const s = document.querySelector('[data-testid="timeline-scroll"]'); return s.scrollWidth <= s.firstElementChild.getBoundingClientRect().width + 1 })(),
        clip: (() => { const bar = document.querySelector('${BAR(T1)}').getBoundingClientRect(); return [...document.querySelectorAll('${BAR(T1)} [data-testid="timeline-badge"]')].every((b) => b.getBoundingClientRect().right <= bar.right + 0.5) })() })`).then((s) => JSON.parse(s))
    check('★ 줄 높이(32px) · 막대 높이(20px)는 그대로이고 배지는 막대 안에서 잘린다 · 오른쪽 글이 시간축을 늘이지 않는다',
      sizes.rows.length >= 2 && sizes.rows.every((h) => h === 32) && sizes.bars.every((h) => h === 20) && sizes.table.every((h) => h === 32) && sizes.scroll && sizes.clip, JSON.stringify(sizes))
    const plate = await evaluate(`(() => { const alpha = (c) => { const m = c.match(/[\\d.]+(?=\\)$)/); return c.includes('/') || c.startsWith('rgba') ? Number(m?.[0] ?? 0) : 1 }; return [...document.querySelectorAll('${BAR(T1)} [data-testid="timeline-badge"]')].map((b) => ({ bg: getComputedStyle(b).backgroundColor, a: alpha(getComputedStyle(b).backgroundColor) })) })()`)
    check('막대 안의 배지는 막대 색 위에서 읽히게 제 바탕을 깐다', plate.length > 0 && plate.every((b) => b.a >= 0.8 && !b.bg.startsWith('rgba(0, 0, 0, 0')), JSON.stringify(plate))
    await snap('dp1-timeline-1280.png')

    // 다음 기간으로 옮겨도 사람 이름 · 관계 제목이 선다(처음 창에는 둘 다 없었다)
    const from0 = await evaluate(`document.querySelector('[data-testid="db-timeline"]')?.dataset.from`)
    await clickUntil('[data-testid="timeline-next"]', `document.querySelector('[data-testid="db-timeline"]')?.dataset.from !== ${JSON.stringify(from0)}`)
    await waitFor(`document.querySelector('[data-testid="db-timeline"]')?.dataset.loading === 'false' && !!document.querySelector('${BAR(T3)}')`, 15000)
    const far = await until(() => evaluate(`document.querySelector('${TROW(T3)} [data-testid="timeline-bar-label"]')?.textContent ?? document.querySelector('${BAR(T3)}')?.textContent ?? ''`),
      (text) => text.includes('완료') && text.includes('9') && text.includes('알파') && (myName === '' || text.includes(myName)))
    check('★ 타임라인을 다음 기간으로 옮겨도 새로 읽은 행의 사람 이름 · 관계 제목이 선다', far.ok, JSON.stringify({ text: far.value, myName }))

    // 연필로 고친다 — 왼쪽 표의 제목 칸
    await waitHydrated(`${TABLE_ROW(T3)} ${PENCIL}`)
    await hoverCenter(TABLE_ROW(T3))
    await clickUntil(`${TABLE_ROW(T3)} ${PENCIL}`, `!!document.querySelector('${POP}')`)
    await typeNumber(qty, 55)
    const shown55 = await waitFor(`(document.querySelector('${TROW(T3)}')?.textContent ?? '').includes('55')`, 8000)
    const saved55 = await until(() => serverCell(T3, qty), (value) => value?.number === 55)
    check('★ 타임라인의 연필로 숫자를 고치면 막대의 배지와 서버가 바뀐다 — 팝오버는 막대가 아니라 표의 줄 곁에 선다', shown55 && saved55.ok && (await has(POP)),
      JSON.stringify({ row: await textOf(TROW(T3)), server: saved55.value }))
    await closePopover()

    // 막대를 끌면 여전히 날짜가 바뀐다
    await clickUntil('[data-testid="timeline-prev"]', `document.querySelector('[data-testid="db-timeline"]')?.dataset.from === ${JSON.stringify(from0)}`)
    await waitFor(`document.querySelector('[data-testid="db-timeline"]')?.dataset.loading === 'false' && !!document.querySelector('${BAR(T1)}')`, 15000)
    await waitHydrated(BAR(T1))
    const t1Box = await rect(BAR(T1))
    await dragFrom(t1Box.x + t1Box.w / 2, t1Box.y + t1Box.h / 2, t1Box.x + t1Box.w / 2 + 28, t1Box.y + t1Box.h / 2)
    const t1Moved = await until(() => dateOnServer(T1), (value) => value === `${dayOf(1)}~${dayOf(10)}`)
    check('★ 타임라인 막대를 끌면(배지가 선 막대도) 여전히 날짜가 바뀐다(둘째 날 만큼 +2일)', t1Moved.ok && !(await has(POP)), JSON.stringify({ server: t1Moved.value, want: `${dayOf(1)}~${dayOf(10)}` }))

    // 속성 패널에서 숨기면 막대에서 사라진다 · 나머지는 그대로
    await api('PATCH', `/views/${lineView}/columns/${status}`, { visible: false })
    await send('Page.navigate', { url: lineUrl })
    await waitFor(`!!document.querySelector('${BAR(T1)}')`, 15000)
    const hidden = await until(() => badgesOf(T1), (b) => b.length === 1)
    check('★ 속성을 숨기면 막대에서 빠진다(상태 숨김 → 수량만 남는다)', hidden.ok && JSON.stringify(hidden.value) === JSON.stringify(['4']) && !(await textOf(TROW(T2))).includes('대기'), JSON.stringify({ t1: hidden.value, t2: await textOf(TROW(T2)) }))
    await api('PATCH', `/views/${lineView}/columns/${status}`, { visible: true })

    // 속성을 하나도 안 보이면 막대는 지금과 같다 — 배지가 없고 연필도 없다(제목만 보이는 뷰)
    for (const p of [status, qty, who, rel, due]) await api('PATCH', `/views/${lineView}/columns/${p}`, { visible: false })
    await send('Page.navigate', { url: lineUrl })
    await waitFor(`!!document.querySelector('${BAR(T1)}')`, 15000)
    await sleep(400)
    check('보이는 속성이 하나도 없으면 막대는 지금과 똑같다 — 배지도 연필도 없다', (await badgesOf(T1)).length === 0 && !(await has(`${TABLE_ROW(T1)} ${PENCIL}`)),
      JSON.stringify({ badges: await badgesOf(T1), pencil: await has(`${TABLE_ROW(T1)} ${PENCIL}`) }))
    for (const p of [status, qty, who, rel, due]) await api('PATCH', `/views/${lineView}/columns/${p}`, { visible: true })

    // ══ 사진 390 ══
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: lineUrl })
      await waitFor(`!!document.querySelector('${BAR(T1)}')`, 15000)
      await snap('dp1-timeline-390.png')
      await send('Page.navigate', { url: calUrl })
      await waitFor(`!!document.querySelector('${EVENT(K1)}')`, 15000)
      await snap('dp1-cal-390.png')
      // 폰의 한 칸(80px 미만)에서는 연필이 서지 않는다 — 제목 자리를 다 먹는다(누르면 행이 열린다)
      const narrow = await evaluate(`(() => { const card = document.querySelector('${EVENT(K1)}'); const pencil = card?.querySelector('${PENCIL}'); return { w: card?.getBoundingClientRect().width ?? 0, shown: !!pencil && pencil.offsetParent !== null && pencil.getClientRects().length > 0 } })()`)
      check('좁은 카드(폭 390 의 한 칸)에는 연필이 서지 않는다', narrow.w > 0 && narrow.w < 80 && !narrow.shown, JSON.stringify(narrow))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }

    // ══ 볼 수만 있는 사람 — 연필이 없다 ══
    const viewer = await joinAs(workspaceId, await createUser(`속성 보기 ${stamp % 100000}`), 'member')
    const granted = await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
    try {
      await browseAs(viewer.token)
      await send('Page.navigate', { url: calUrl })
      await waitFor(`!!document.querySelector('${EVENT(K1)}')`, 15000)
      const calPencil = await has(`${EVENT(K1)} ${PENCIL}`)
      await send('Page.navigate', { url: lineUrl })
      await waitFor(`!!document.querySelector('${BAR(T1)}')`, 15000)
      await sleep(400)
      const linePencil = await has(`${TABLE_ROW(T1)} ${PENCIL}`)
      check('★ 볼 수만 있는 사람의 캘린더 카드 · 타임라인 줄에는 연필이 없다 — 막대의 속성 배지는 읽을 수 있다', granted.status === 200 && !calPencil && !linePencil && (await badgesOf(T1)).length === 2,
        JSON.stringify({ granted: granted.status, calPencil, linePencil, badges: await badgesOf(T1) }))
    } finally {
      await browseAs(session)
    }

    // ══ 본문 안 ══
    const pages = []
    try {
      const page = (await api('POST', '/pages', { title: `DP-1 본문 ${stamp}`, privateTop: true })).body.page.id
      pages.push(page)
      const inl = (await api('POST', `/pages/${page}/databases`, { name: `본문 ${stamp}` })).body.database
      const inlTitle = await titlePropertyOf(inl)
      const inlDue = (await api('POST', `/data-sources/${inl.dataSourceId}/properties`, { name: '마감', type: 'date' })).body.property.id
      const inlQty = (await api('POST', `/data-sources/${inl.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
      const inlRow = (await api('POST', `/views/${inl.defaultViewId}/rows`, { cells: [
        { propertyId: inlTitle, value: { type: 'title', title: [textRun('본문 행')] } },
        { propertyId: inlDue, value: { type: 'date', date: { start: dayOf(0), end: dayOf(2) } } },
        { propertyId: inlQty, value: { type: 'number', number: 5 } },
      ] })).body.row.id
      const inlCal = (await api('POST', `/databases/${inl.id}/views`, { type: 'calendar', name: '달력' })).body.view.id
      const inlLine = (await api('POST', `/databases/${inl.id}/views`, { type: 'timeline', name: '시간축' })).body.view.id
      await saveBody(page, { blocks: [para('앞 글'), { id: inl.id, type: 'database', title: [], properties: {}, format: {}, children: [] }, para('뒤 글')] })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      const BOX = `[data-block-id="${inl.id}"] .blk-database-preview`
      const chosen = () => evaluate(`document.querySelector('[data-block-id="${inl.id}"]')?.classList.contains('blk-selected') === true`)
      const TAB = (view) => `${BOX} [data-testid="db-view-tab"][data-view-id="${view}"]`
      await waitFor(`!!document.querySelector('${TAB(inlCal)}')`, 20000)

      // 본문 안의 캘린더
      await clickUntil(TAB(inlCal), `!!document.querySelector('${BOX} [data-testid="db-calendar"]')`)
      const INL_EVENT = `${BOX} [data-testid="db-cal-event"][data-row-id="${inlRow}"]`
      await waitFor(`!!document.querySelector('${INL_EVENT}')`, 20000)
      await waitHydrated(`${INL_EVENT} ${PENCIL}`)
      await hoverCenter(INL_EVENT)
      await clickUntil(`${INL_EVENT} ${PENCIL}`, `!!document.querySelector('${POP}')`)
      const inlCell = (p) => `${POP} td[data-property-id="${p}"]`
      await clickUntil(inlCell(inlQty), `document.querySelector('${inlCell(inlQty)}')?.contains(document.activeElement) === true`)
      await key('Enter')
      await waitFor(`!!document.querySelector('${inlCell(inlQty)} input')`, 4000)
      await evaluate(`document.querySelector('${inlCell(inlQty)} input')?.select()`)
      await typeText('66')
      await key('Enter')
      const inlShown = await waitFor(`(document.querySelector('${INL_EVENT}')?.textContent ?? '').includes('66')`, 8000)
      const inlSaved = await until(async () => ((await api('GET', `/views/${inl.defaultViewId}/rows`)).body?.rows ?? []).find((r) => r.id === inlRow)?.properties?.[inlQty]?.number, (n) => n === 66)
      await snap('dp1-inline-cal-pop-1280.png')
      await key('Escape')
      const inlClosed = await waitFor(`!document.querySelector('${POP}')`, 4000)
      check('★ 본문 안의 캘린더에서 연필로 고치고 Esc 를 눌러도 팝오버만 닫히고 블록은 골라지지 않는다 — 카드와 서버가 바뀐다',
        inlShown && inlSaved.ok && inlClosed && !(await chosen()), JSON.stringify({ inlShown, saved: inlSaved.value, inlClosed, chosen: await chosen() }))

      // 본문 안의 타임라인
      await clickUntil(TAB(inlLine), `!!document.querySelector('${BOX} [data-testid="db-timeline"]')`)
      const INL_BAR = `${BOX} [data-testid="timeline-bar"][data-row-id="${inlRow}"]`
      await waitFor(`!!document.querySelector('${INL_BAR}')`, 20000)
      const inlBadge = await until(() => evaluate(`document.querySelector('${BOX} [data-testid="timeline-row"][data-row-id="${inlRow}"]')?.textContent ?? ''`), (text) => text.includes('66'))
      const INL_TROW = `${BOX} [data-testid="timeline-table-row"][data-row-id="${inlRow}"]`
      await waitHydrated(`${INL_TROW} ${PENCIL}`)
      await hoverCenter(INL_TROW)
      await snap('dp1-inline-timeline-1280.png')
      await clickUntil(`${INL_TROW} ${PENCIL}`, `!!document.querySelector('${POP}')`)
      const inlOpened = await has(POP)
      await key('Escape')
      const inlClosed2 = await waitFor(`!document.querySelector('${POP}')`, 4000)
      check('★ 본문 안의 타임라인 — 막대에 속성 배지가 서고 연필이 팝오버를 연다 · Esc 는 팝오버만 닫고 블록은 골라지지 않는다',
        inlBadge.ok && inlOpened && inlClosed2 && !(await chosen()), JSON.stringify({ bar: inlBadge.value, inlOpened, inlClosed2, chosen: await chosen() }))
    } finally {
      for (const one of pages) await api('POST', `/pages/${one}/trash`, {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
      await api('POST', `/pages/${target.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
