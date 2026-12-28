import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, has, joinAs, key, pageErrors, pressEnter, sectionIf,
    sectionThrew, send, session, snap, textRun, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('날짜 고르개 (DE-1 · F-03-06)')) { try {
    // 날짜 칸의 고르개(정본 [보강 DE-1]) — 달력 · 글로 치기 · 끝 날짜 · 시각 · 시간대. 고르는 동안은 초안이고 닫을 때 한 번 저장한다. 표 · 목록 ·
    // 행 페이지 · 카드 팝오버가 같은 칸이다. 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `DE-1 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const due = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '마감', type: 'date' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const make = async (name, date) =>
      (await api('POST', `/views/${view}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(name)] } },
        ...(date === null ? [] : [{ propertyId: due, value: { type: 'date', date } }]),
      ] })).body.row.id
    const A = await make('가', { start: '2026-10-05' })
    const B = await make('나', null)
    const C = await make('다', null)
    const D = await make('라', null)
    const E = await make('마', { start: '2026-10-07' })

    const cell = (row, prop = due) => `tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
    const PICKER = '[data-testid="db-date-picker"]'
    const INPUT = `${PICKER} [data-testid="db-cell-input"]`
    const P = (id) => `${PICKER} [data-testid="${id}"]`
    const DAY = (day) => `${PICKER} [data-day="${day}"]`
    const textAt = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? '(없다)'`)
    const appears = (sel) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, 12000)
    const closed = () => waitFor(`!document.querySelector('${PICKER}')`, 8000)
    const focused = (sel) => waitFor(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`, 8000)
    const stored = async (row) => ((await api('GET', `/views/${view}/rows`)).body?.rows ?? []).find((r) => r.id === row)?.properties?.[due]?.date ?? null
    const until = async (read, want, ms = 10000) => {
      for (const end = Date.now() + ms; ; await sleep(200)) {
        const value = await read()
        if (want(value)) return { ok: true, value }
        if (Date.now() > end) return { ok: false, value }
      }
    }
    const isStored = async (row, want) => {
      const same = (v) => JSON.stringify([v?.start, v?.end ?? null, v?.time_zone ?? null]) === JSON.stringify([want?.start, want?.end ?? null, want?.time_zone ?? null])
      const got = await until(() => stored(row), (v) => (want === null ? v === null : same(v)))
      return { ok: got.ok, why: JSON.stringify(got.value) }
    }
    // 화면이 보낸 셀 쓰기를 센다 — 새로 연 화면마다 다시 건다
    const countWrites = () => evaluate(`(() => { window.__writes = []; if (window.__counting) return true; window.__counting = true
        const real = window.fetch; window.fetch = (u, o) => { if (o?.method === 'PATCH' && String(u?.url ?? u).includes('/rows/')) window.__writes.push(String(o.body)); return real(u, o) }; return true })()`)
    const writes = () => evaluate(`window.__writes.length`)
    const open = async (row, prop = due) => {
      await waitSteady(cell(row, prop))
      await clickSelector(cell(row, prop))
      if (!(await waitFor(`!!document.querySelector('${PICKER}')`, 700))) await clickSelector(cell(row, prop))
      return (await appears(INPUT)) && (await focused(INPUT))
    }
    const insert = (text) => send('Input.insertText', { text })
    const setInput = (sel, text) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
    const errorsBefore = pageErrors.length
    const openTable = async (target = view) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${target}` })
      const ok = (await appears(cell(A))) && (await waitSteady(cell(A)))
      await countWrites()
      return ok
    }
    try {
      await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Seoul' })
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
      const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
      check('전제 — 표가 선다', await openTable())

      // ── 날 하나 = 클릭 두 번 ──
      check('DE-1 · 날짜 칸을 누르면 고르개 — 글 칸에 포커스 · 지금 값이 모두 골라져 있다',
        (await open(A)) && (await evaluate(`(() => { const i = document.activeElement; return i.value === '2026-10-05' && i.selectionStart === 0 && i.selectionEnd === i.value.length })()`)),
        await textAt(PICKER))
      await clickSelector(DAY('2026-10-20'))
      let saved = await isStored(A, { start: '2026-10-20' })
      check('★ 달력의 날 하나 — 저장하고 닫는다 · 쓰기 1번 · 포커스는 그 칸', (await closed()) && saved.ok && (await writes()) === 1 && (await focused(cell(A))), `${saved.why} ${await writes()}`)

      // ── 범위 · 시각 · 시간대 — 다 고르는 동안 쓰기 0번, 닫을 때 1번 ──
      await countWrites()
      await open(A)
      await clickSelector(P('db-date-end'))
      await clickSelector(DAY('2026-10-12'))
      check('★ 끝을 켜고 시작보다 앞을 누르면 서로 바꾼다 — 열린 채 · 아직 쓰지 않는다',
        (await waitFor(`document.querySelector('${INPUT}')?.value === '2026-10-12 → 2026-10-20'`, 4000)) && (await writes()) === 0
          && (await evaluate(`(() => { const at = (d) => document.querySelector('${DAY('X')}'.replace('X', d)); return at('2026-10-12').dataset.span === 'start' && at('2026-10-15').dataset.span === 'between' && at('2026-10-20').dataset.span === 'end' &&at('2026-10-15').getAttribute('aria-selected') === 'true' })()`)),
        await evaluate(`document.querySelector('${INPUT}')?.value`))
      await clickSelector(P('db-date-end'))
      const offValue = await evaluate(`document.querySelector('${INPUT}')?.value`)
      await clickSelector(P('db-date-end'))
      check('★ 끝을 껐다 켜면 아까 끝이 돌아온다', offValue === '2026-10-12' && (await evaluate(`document.querySelector('${INPUT}')?.value`)) === '2026-10-12 → 2026-10-20', offValue)
      await clickSelector(P('db-date-time'))
      await appears(P('db-date-time-start'))
      await setInput(P('db-date-time-start'), '09:00')
      await setInput(P('db-date-time-end'), '17:30')
      const seoulZone = await textAt(P('db-date-zone'))
      const paint = await evaluate(`['2026-10-12', '2026-10-15', '2026-10-20'].map((d) => getComputedStyle(document.querySelector('${DAY('X')}'.replace('X', d))).backgroundColor)`)
      check('★ 범위의 두 끝은 사이의 날과 다른 진한 바탕 — 다른 CSS 가 덮지 않는다', paint[0] === paint[2] && paint[0] !== paint[1], JSON.stringify(paint))
      await snap('de1_range_light.png')
      await clickSelector(P('db-date-zone'))
      await appears(P('db-date-zone-search'))
      await focused(P('db-date-zone-search'))
      await insert('new york')
      await appears(`${PICKER} [data-zone="America/New_York"]`)
      await clickSelector(`${PICKER} [data-zone="America/New_York"]`)
      check('★ 시간대를 고르면 적힌 시각은 그대로 · 열린 채 · 아직 쓰지 않는다',
        seoulZone.includes('Asia/Seoul') && (await waitFor(`document.querySelector('${P('db-date-zone')}')?.textContent.includes('America/New_York')`, 4000))
          && (await evaluate(`document.querySelector('${INPUT}')?.value`)) === '2026-10-12 09:00 → 2026-10-20 17:30' && (await writes()) === 0,
        `${seoulZone} / ${await textAt(P('db-date-zone'))} ${await writes()}`)
      await clickSelector(cell(A, titleProp))
      const ranged = { start: '2026-10-12T09:00:00-04:00', end: '2026-10-20T17:30:00-04:00', time_zone: 'America/New_York' }
      saved = await isStored(A, ranged)
      check('★ 바깥을 누르면 한 번 저장 — 오프셋과 시간대를 적는다 · 끝 · 시각을 다 고르는 동안 쓰기 1번',
        (await closed()) && saved.ok && (await writes()) === 1, `${saved.why} ${await writes()}`)

      // ── 시각 켜기 → 서버에 오프셋과 시간대 · Enter 는 아랫줄로 ──
      await countWrites()
      await open(B)
      await clickSelector(P('db-date-time'))
      await appears(P('db-date-time-start'))
      await clickSelector(P('db-date-next'))
      await clickSelector(P('db-date-prev'))
      const thisMonth = await textAt(P('db-date-month'))
      await clickSelector(DAY(`${today.slice(0, 8)}15`))
      await setInput(P('db-date-time-start'), '15:00')
      await clickSelector(INPUT)
      await focused(INPUT)
      await key('Enter')
      saved = await isStored(B, { start: `${today.slice(0, 8)}15T15:00:00+09:00`, time_zone: 'Asia/Seoul' })
      check('★ 시각을 켜고 저장하면 그 날의 오프셋과 시간대가 남는다 · Enter 는 아랫줄로',
        (await closed()) && saved.ok && (await writes()) === 1 && (await focused(cell(C))), `${thisMonth} ${saved.why} ${await writes()}`)

      // ── 리마인더 메뉴가 분 단위로 ──
      const bell = `${cell(B)} [data-testid="db-reminder-bell"]`
      await appears(bell)
      await evaluate(`document.querySelector('${bell}').click()`)
      await appears('[data-testid="db-reminder-option"]')
      const leads = await evaluate(`[...document.querySelectorAll('[data-testid="db-reminder-option"]')].map((b) => b.textContent.trim())`)
      check('★ 시각을 넣으면 리마인더의 선택지가 시각 기준이 된다', leads.length > 0 && leads.every((l) => !l.includes('오전 9시')) && leads.some((l) => l.includes('분')), JSON.stringify(leads))
      await key('Escape')

      // ── 글로 치기 ──
      await openTable()
      await open(C)
      await insert('내일 오후 3시')
      check('★ 치는 글의 뜻을 아래에 적는다', await waitFor(`document.querySelector('${P('db-date-meaning')}')?.textContent.includes('오후 3:00')`, 4000), await textAt(P('db-date-meaning')))
      await snap('de1_typing.png')
      await key('Enter')
      saved = await isStored(C, { start: `${tomorrow}T15:00:00+09:00`, time_zone: 'Asia/Seoul' })
      check('★ "내일 오후 3시" + Enter', (await closed()) && saved.ok, saved.why)
      await open(C)
      await insert('10/15 ~ 10/20')
      await key('Enter')
      saved = await isStored(C, { start: `${today.slice(0, 4)}-10-15`, end: `${today.slice(0, 4)}-10-20` })
      check('★ "10/15 ~ 10/20" — 범위 · 시각은 빠진다', (await closed()) && saved.ok, saved.why)

      await countWrites()
      await open(C)
      await insert('언젠가')
      const unread = await waitFor(`document.querySelector('${P('db-date-meaning')}')?.textContent === '날짜로 읽을 수 없습니다'`, 4000)
      const quiet = !(await has(P('db-date-error')))
      await key('Enter')
      check('★ 못 읽는 글 — 치는 중엔 안내만, Enter 는 까닭을 말하고 머문다 · 쓰지 않는다',
        unread && quiet && (await appears(P('db-date-error'))) && (await has(PICKER)) && (await writes()) === 0, `${unread} ${quiet} ${await textAt(PICKER)}`)
      await key('Escape')
      check('★ Esc 첫 갈래 — 치다 만 글만 버리고 머문다',
        await waitFor(`document.querySelector('${INPUT}')?.value === '${today.slice(0, 4)}-10-15 → ${today.slice(0, 4)}-10-20' && !document.querySelector('${P('db-date-error')}')`, 4000), await textAt(PICKER))
      await key('Escape')
      check('★ 아무것도 고르지 않았으면 그냥 닫힌다 — 쓰기 0번', (await closed()) && (await writes()) === 0 && (await focused(cell(C))), String(await writes()))

      // ── 틀린 값은 바깥을 눌러도 머문다 ──
      await open(C)
      await insert('10/20 ~ 10/15')
      await clickSelector(cell(C, titleProp))
      const stayed = (await has(PICKER)) && (await focused(INPUT))
      await evaluate(`document.activeElement.blur()`)
      await sleep(300)
      check('★ 끝이 시작보다 앞 — 옆 칸을 눌러도 · 포커스를 잃어도 머문다 · 쓰지 않는다', stayed && (await has(PICKER)) && (await focused(INPUT)) && (await writes()) === 0, `${stayed} ${await writes()}`)
      await key('Escape')
      await key('Escape')
      await closed()

      // ── Esc 둘째 갈래 — 고른 것은 저장 ──
      await countWrites()
      await open(D)
      await clickSelector(P('db-date-end'))
      for (let i = 0; i < 24 && !(await has(DAY('2026-10-05'))); i += 1) await clickSelector(P(today < '2026-10' ? 'db-date-next' : 'db-date-prev'))
      await clickSelector(DAY('2026-10-05'))
      await clickSelector(DAY('2026-10-09'))
      await key('Escape')
      saved = await isStored(D, { start: '2026-10-05', end: '2026-10-09' })
      check('★ Esc — 달력으로 고른 범위는 저장하고 닫는다 · 쓰기 1번', (await closed()) && saved.ok && (await writes()) === 1, `${saved.why} ${await writes()}`)

      // ── 비우기 ──
      await countWrites()
      await open(D)
      await clickSelector(P('db-date-clear'))
      saved = await isStored(D, null)
      check('★ 비우기', (await closed()) && saved.ok && (await writes()) === 1, `${saved.why} ${await writes()}`)

      // ── 키보드만으로 ──
      await openTable()
      await evaluate(`document.querySelector('${cell(E)}').focus()`)
      await pressEnter()
      await appears(INPUT)
      await focused(INPUT)
      const at = (day) => waitFor(`document.activeElement?.dataset?.day === '${day}'`, 4000)
      await key('ArrowDown')
      const onValue = await at('2026-10-07')
      await key('ArrowRight')
      const right = await at('2026-10-08')
      await key('ArrowDown')
      const down = await at('2026-10-15')
      await key('PageDown')
      const paged = await at('2026-11-15')
      await key('End')
      const ended = await at('2026-11-21')
      const tabStops = await evaluate(`document.querySelectorAll('${PICKER} [role="grid"] [tabindex="0"]').length`)
      const named = await evaluate(`document.activeElement.getAttribute('aria-label')`)
      check('★ ↓ 로 달력 · 화살표 · PageDown · End — 격자는 Tab 자리 하나 · 날의 이름은 전체 날짜',
        onValue && right && down && paged && ended && tabStops === 1 && named === '2026년 11월 21일 토요일', `${onValue} ${right} ${down} ${paged} ${ended} ${tabStops} ${named}`)
      await pressEnter()
      saved = await isStored(E, { start: '2026-11-21' })
      check('★ Enter 로 고르면 저장하고 칸으로', (await closed()) && saved.ok && (await focused(cell(E))), saved.why)
      await pressEnter()
      await appears(INPUT)
      await focused(INPUT)
      await key('Tab')
      const inside = await evaluate(`!!document.activeElement?.closest('${PICKER}') && document.activeElement !== document.querySelector('${INPUT}')`)
      await key('Tab', 8)
      await focused(INPUT)
      await key('Tab', 8)
      check('★ Tab 은 팝오버 안을 돌고, 처음에서 Shift+Tab 으로 나가면 옆 칸', inside && (await closed()) && (await focused(cell(E, titleProp))), String(inside))

      // ── 새로고침 뒤 — 적힌 벽시계 그대로 · 여닫기만으로는 쓰지 않는다 ──
      await openTable()
      await open(A)
      const reopened = await evaluate(`[document.querySelector('${INPUT}').value, document.querySelector('${P('db-date-zone')}')?.textContent]`)
      await key('Escape')
      await closed()
      check('★ 새로고침 뒤 같은 값 · 시간대 — 여닫기만 하면 쓰기 0번',
        reopened[0] === '2026-10-12 09:00 → 2026-10-20 17:30' && String(reopened[1]).includes('America/New_York') && (await writes()) === 0, `${JSON.stringify(reopened)} ${await writes()}`)

      // 어두운 화면 — 층의 글자색은 열 때 칸에서 물려받으므로 테마를 먼저 바꾸고 연다
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await open(A)
      await snap('de1_range_dark.png')
      await key('Escape')
      await closed()
      await send('Emulation.setEmulatedMedia', { features: [] })

      // ── 좁은 화면 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 1, mobile: false })
      await openTable()
      await evaluate(`document.querySelector('${cell(A)}').scrollIntoView({ block: 'center', inline: 'nearest' })`)
      await evaluate(`document.querySelector('${cell(A)}').focus()`)
      await pressEnter()
      await appears(INPUT)
      await sleep(200)
      const box = await evaluate(`(() => { const r = document.querySelector('${PICKER}').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: document.documentElement.clientWidth, h: document.documentElement.clientHeight } })()`)
      check('★ 390px — 팝오버가 화면 안에 있다', box.left >= 0 && box.right <= box.w && box.top >= 0 && box.bottom <= box.h, JSON.stringify(box))
      await snap('de1_390.png')
      await key('Escape')
      await send('Emulation.clearDeviceMetricsOverride')

      // ── 목록 · 행 페이지 · 카드 팝오버 ──
      const list = (await api('POST', `/databases/${db.id}/views`, { type: 'list', name: '목록' })).body.view
      await openTable(list.id)
      check('전제 — 목록에도 날짜 칸이 있다', await has(cell(E)))
      await open(E)
      await clickSelector(DAY('2026-11-02'))
      saved = await isStored(E, { start: '2026-11-02' })
      check('★ 목록에서도 고른다', (await closed()) && saved.ok, saved.why)

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${E}` })
      const record = `td[data-property-id="${due}"]`
      await appears(record)
      await waitSteady(record)
      await clickSelector(record)
      if (!(await waitFor(`!!document.querySelector('${PICKER}')`, 700))) await clickSelector(record)
      await appears(INPUT)
      await clickSelector(DAY('2026-11-03'))
      saved = await isStored(E, { start: '2026-11-03' })
      check('★ 행 페이지의 속성에서도 고른다', (await closed()) && saved.ok, saved.why)

      const gallery = (await api('POST', `/databases/${db.id}/views`, { type: 'gallery', name: '갤러리' })).body.view
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${gallery.id}` })
      const card = `[data-testid="db-gallery-card"][data-row-id="${E}"]`
      await appears(card)
      await waitSteady(card)
      const over = await evaluate(`(() => { const r = document.querySelector('${card}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: over.x, y: over.y })
      const POP = '[data-testid="db-card-edit-popover"]'
      await clickUntil(`${card} [data-testid="db-card-edit"]`, `!!document.querySelector('${POP} td[data-property-id="${due}"]')`)
      const inPop = `${POP} td[data-property-id="${due}"]`
      await waitSteady(inPop)
      await clickSelector(inPop)
      if (!(await waitFor(`!!document.querySelector('${PICKER}')`, 700))) await clickSelector(inPop)
      await appears(INPUT)
      await clickSelector(P('db-date-end'))
      await clickSelector(DAY('2026-11-06'))
      const keptOpen = (await has(POP)) && (await has(PICKER))
      await key('Escape')
      saved = await isStored(E, { start: '2026-11-03', end: '2026-11-06' })
      check('★ 카드의 팝오버에서도 — 고르는 동안 열린 채 · Esc 는 고르개만 닫고 저장한다',
        keptOpen && (await closed()) && saved.ok && (await has(POP)), `${keptOpen} ${saved.why}`)
      check('★ 화면 오류가 없다', pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore).join(' | '))

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`DE-1 보기 ${stamp % 100000}`), 'member')
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      try {
        await browseAs(viewer.token)
        await openTable()
        await clickSelector(cell(A))
        await sleep(100)
        await clickSelector(cell(A))
        await key('Enter')
        await sleep(500)
        check('★ 볼 수만 있으면 열리지 않는다', (await has(cell(A))) && !(await has(PICKER)), await textAt(cell(A)))
      } finally {
        await browseAs(session)
      }
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await send('Emulation.setTimezoneOverride', { timezoneId: '' }).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
