import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, clickSelector, createUser, evaluate, has, joinAs, key, pageErrors, saveBody, sectionIf,
    sectionThrew, send, session, snap, textRun, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('날짜 표시 형식 (DF-1 · F-04-12)')) { try {
    // 날짜 · 시간 형식(정본 [보강 DF-1]) — 뷰의 것. 머리 메뉴 · 속성 패널로 바꾸면 그 뷰의 칸 · 배지만 따른다. 편집 · 복사 · CSV 는 원래 값이고
    // 공개 화면의 상대 표기는 짧은 날짜다. 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const SEOUL = 'Asia/Seoul'
    const LA = 'America/Los_Angeles'
    // 지금 UTC 의 날과 날짜가 **다른** 시간대 — 오늘을 UTC 로 셈하면 여기서 드러난다
    const ODD = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago'
    const todayInZone = (zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const plusDays = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
    const parts = (day) => day.slice(0, 10).split('-').map(Number)
    const shortOf = (day) => { const [y, m, d] = parts(day); return `${y}. ${m}. ${d}.` }
    const fullOf = (day) => { const [y, m, d] = parts(day); return `${y}년 ${m}월 ${d}일` }
    const relOf = (day, zone) => {
      const diff = Math.round((Date.parse(`${day.slice(0, 10)}T00:00:00Z`) - Date.parse(`${todayInZone(zone)}T00:00:00Z`)) / 86400000)
      if (diff === 0) return '오늘'
      if (diff === 1) return '내일'
      if (diff === -1) return '어제'
      if (Math.abs(diff) <= 7) return diff > 0 ? `${diff}일 뒤` : `${-diff}일 전`
      return shortOf(day)
    }
    const k = todayInZone(SEOUL)
    const DAYS = [`${k}T15:21`, plusDays(k, 1), plusDays(k, 3), plusDays(k, -40)]

    const db = (await api('POST', '/databases', { name: `날짜 형식 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const addProp = async (name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).body.property.id
    const spanProp = await addProp('기간', 'date')
    const dayProp = await addProp('날', 'date')
    const madeProp = await addProp('만든 때', 'created_time')
    const sumProp = await addProp('값', 'number')
    await api('PATCH', `/data-sources/${db.dataSourceId}/properties/${sumProp}`, { numberFormat: 'won' })
    const stageProp = await addProp('단계', 'select')
    const doing = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stageProp}/options`, { name: '진행 중' })).body.option.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const ids = []
    for (const [i, day] of DAYS.entries()) {
      ids.push((await api('POST', `/views/${view}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(`${i}번 행`)] } },
        { propertyId: spanProp, value: { type: 'date', date: { start: k, end: plusDays(k, 9) } } },
        { propertyId: dayProp, value: { type: 'date', date: { start: day } } },
        { propertyId: sumProp, value: { type: 'number', number: 1200 } },
        { propertyId: stageProp, value: { type: 'select', select: { id: doing } } },
      ] })).body.row.id)
    }
    const other = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '다른 뷰' })).body.view

    const cellOf = (row, prop) => `tbody tr[data-row-id="${ids[row]}"] td[data-property-id="${prop}"]`
    const textJs = (row, prop) => `(document.querySelector(${JSON.stringify(cellOf(row, prop))})?.querySelector('[data-testid="db-date-text"], [data-testid="db-auto-time"], span.truncate')?.textContent ?? '')`
    const daysShown = () => evaluate(`JSON.stringify([${DAYS.map((_, i) => textJs(i, dayProp)).join(',')}])`)
    // 기대값은 볼 때마다 다시 셈한다 — 자정을 넘겨도 맞는다
    const daysAre = async (expected, ms = 12000) => {
      const until = Date.now() + ms
      for (;;) {
        if ((await daysShown()) === JSON.stringify(expected())) return true
        if (Date.now() > until) return false
        await sleep(100)
      }
    }
    const fullDays = () => [`${fullOf(k)} 15:21`, fullOf(DAYS[1]), fullOf(DAYS[2]), fullOf(DAYS[3])]
    const shortDays = (time = ' 15:21') => () => [`${shortOf(k)}${time}`, shortOf(DAYS[1]), shortOf(DAYS[2]), shortOf(DAYS[3])]
    const relDays = (zone) => () => [`${relOf(k, zone)} 오후 3:21`, relOf(DAYS[1], zone), relOf(DAYS[2], zone), shortOf(DAYS[3])]
    const titleOfCell = (row, prop) => evaluate(`document.querySelector(${JSON.stringify(cellOf(row, prop))})?.querySelector('[title]')?.getAttribute('title') ?? ''`)
    const appears = (sel) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, 12000)
    const gone = (sel) => waitFor(`!document.querySelector(${JSON.stringify(sel)})`, 8000)
    const focusedIs = (testId) => waitFor(`document.activeElement?.getAttribute('data-testid') === ${JSON.stringify(testId)}`, 8000)
    const focusedTestId = () => evaluate(`document.activeElement?.getAttribute('data-testid') ?? ''`)
    const textAt = (sel) => evaluate(`(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '(없다)').slice(0, 300)`)
    const badgesJs = (testId) => `[...document.querySelectorAll('[data-testid="${testId}"]')].map((c) => c.textContent).join(' | ')`
    const menuOf = (name) => `[data-testid="db-column-menu"][aria-label="${name} 속성 메뉴"]`
    const LIST = '[data-testid="db-date-format-list"]'
    const PANEL = '[data-testid="db-column-menu-panel"]'
    const INPUT = '[data-testid="db-cell-input"]'
    const openDateMenu = async (name) => {
      await waitSteady(menuOf(name))
      await clickSelector(menuOf(name))
      await appears('[data-testid="db-column-date-format"]')
      await clickSelector('[data-testid="db-column-date-format"]')
      return appears(LIST)
    }
    const pick = async (testId) => {
      await waitSteady(`[data-testid="${testId}"]`)
      await waitFor(`!document.querySelector('[data-testid="${testId}"]')?.hasAttribute('aria-disabled')`, 8000)
      await clickSelector(`[data-testid="${testId}"]`)
      return waitFor(`document.querySelector('[data-testid="${testId}"]')?.getAttribute('aria-checked') === 'true'`, 8000)
    }
    const openAt = async (target, ready) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${target}` })
      const ok = await appears(ready)
      const up = ok && (await waitSteady(ready))
      await sleep(80)
      return up
    }
    const openTable = (target = view) => openAt(target, cellOf(0, dayProp))
    const patchLook = (targetView, prop, look) => api('PATCH', `/views/${targetView}/columns/${prop}`, look)
    const setZone = (zone) => send('Emulation.setTimezoneOverride', { timezoneId: zone })
    const errorsBefore = pageErrors.length
    try {
      await setZone(SEOUL)
      check('전제 — 표에 네 행 · 형식을 고르기 전에는 전체 날짜',
        todayInZone(ODD) !== new Date().toISOString().slice(0, 10) && (await openTable()) && (await daysAre(fullDays)), `${ODD} ${await daysShown()}`)

      // ── 머리 메뉴 ──
      check('DF-1 · 날짜 속성의 메뉴에 "날짜 형식" — 두 묶음 · 지금 것에 포커스 · 보기는 오늘',
        (await openDateMenu('날')) && (await focusedIs('db-date-format-full'))
          && (await evaluate(`[...document.querySelectorAll('${LIST} [role="group"]')].map((g) => g.getAttribute('aria-label')).join() === '날짜 형식,시간 형식'
              && document.querySelector('[data-testid="db-date-format-relative"]')?.textContent.includes('오늘')
              && document.querySelector('[data-testid="db-date-format-full"]')?.textContent.includes(${JSON.stringify(fullOf(todayInZone(SEOUL)))})
              && document.querySelector('[data-testid="db-time-format-24_hour"]')?.getAttribute('aria-checked') === 'true'`)),
        `${await focusedTestId()} ${await textAt(LIST)}`)
      await key('End')
      const atEnd = await focusedIs('db-time-format-hidden')
      await key('ArrowDown')
      const wrapped = await focusedIs('db-date-format-full')
      await key('ArrowDown')
      check('★ 키보드 — 묶음을 건너 ↑↓ · End', atEnd && wrapped && (await focusedIs('db-date-format-short')), `${atEnd} ${wrapped} ${await focusedTestId()}`)
      const shortPicked = await pick('db-date-format-short')
      check('★ 짧은 형식 — 칸이 바뀌고 메뉴는 열린 채 · title 은 전체 날짜',
        shortPicked && (await daysAre(shortDays())) && (await has(LIST)) && (await titleOfCell(0, dayProp)) === `${fullOf(k)} 15:21`,
        `${await daysShown()} ${await titleOfCell(0, dayProp)}`)
      const twelvePicked = await pick('db-time-format-12_hour')
      check('★ 이어서 12시간 — 오후 3:21', twelvePicked && (await daysAre(shortDays(' 오후 3:21'))) && (await has(LIST)), await daysShown())
      await snap('df1_picker.png')
      await key('Escape')
      check('★ Esc 로 닫는다', await gone(PANEL), '')
      await openDateMenu('날')
      await clickSelector(cellOf(3, titleProp))
      check('★ 바깥을 누르면 닫힌다', await gone(PANEL), '')

      // ── 상대 ──
      await openDateMenu('날')
      await pick('db-date-format-relative')
      check('★ 상대 — 오늘 · 내일 · 3일 뒤 · 먼 날은 짧게', await daysAre(relDays(SEOUL)), await daysShown())
      await key('Escape')
      await openDateMenu('만든 때')
      await pick('db-date-format-relative')
      await pick('db-time-format-12_hour')
      const madeText = () => evaluate(textJs(0, madeProp))
      check('★ 만든 시각 열도 같은 형식 — 오늘 오전/오후',
        (await waitFor(`/^(오늘|어제) (오전|오후) \\d{1,2}:\\d\\d$/.test(${textJs(0, madeProp)})`, 10000))
          && /^\d{4}년 \d{1,2}월 \d{1,2}일 (오전|오후) \d{1,2}:\d\d$/.test(await titleOfCell(0, madeProp)),
        `${await madeText()} / ${await titleOfCell(0, madeProp)}`)
      await key('Escape')
      await gone(PANEL)
      await snap('df1_table_relative.png')
      check('★ 새로 열어도 남는다', (await openTable()) && (await daysAre(relDays(SEOUL))), await daysShown())
      check('★ 다른 뷰는 그대로', (await openTable(other.id)) && (await daysAre(fullDays)), await daysShown())

      // ── 시간대 — 서버가 옛 쿠키의 오늘로 그려도 화면은 보는 사람의 오늘 ──
      for (const zone of [LA, ODD, SEOUL]) {
        await setZone(zone)
        await openTable()
        const first = await daysAre(relDays(zone))
        const cookie = await waitFor(`document.cookie.includes(${JSON.stringify(`nc_tz=${encodeURIComponent(zone)}`)})`, 8000)
        await openTable()
        check(`★ ${zone} — 상대 표기가 그 시간대의 오늘 기준(처음 · 다시)`, first && cookie && (await daysAre(relDays(zone))), `${first} ${cookie} ${await daysShown()}`)
      }
      check('★ 하이드레이션 · 화면 오류가 없다', pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore).join(' | '))

      // ── 고치기는 전처럼 · 복사 · CSV 는 원래 값 ──
      await clickSelector(cellOf(1, dayProp))
      await waitFor(`document.activeElement === document.querySelector(${JSON.stringify(cellOf(1, dayProp))})`, 5000)
      await sleep(80)
      await key('Enter')
      await appears(INPUT)
      await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 5000)
      const editing = await evaluate(`(() => { const i = document.querySelector('${INPUT}'); return { type: i?.type, value: i?.value } })()`)
      const next = plusDays(k, 5)
      await evaluate(`(() => { const i = document.querySelector('${INPUT}')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(next)})
          i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
      await sleep(80)
      await key('Enter')
      const stored = async (row) => ((await api('GET', `/views/${view}/rows`)).body?.rows ?? []).find((r) => r.id === ids[row])?.properties[dayProp]?.date?.start ?? ''
      const shownNext = await waitFor(`${textJs(1, dayProp)} === ${JSON.stringify(relOf(next, SEOUL))}`, 10000)
      await sleep(400)
      check('★ 날짜 고르개(DE-1) — 글 칸은 ISO 날짜 · 저장하면 다시 상대 표기',
        editing.type === 'text' && editing.value === DAYS[1] && shownNext && (await stored(1)) === next,
        `${JSON.stringify(editing)} ${shownNext} ${await stored(1)}`)
      // 저장한 Enter 가 고른 칸을 아랫줄로 옮긴다 — 고른 칸을 다시 누르면 편집이 열리므로 다른 칸을 거쳐 온다
      await clickSelector(cellOf(3, titleProp))
      await waitFor(`document.activeElement === document.querySelector(${JSON.stringify(cellOf(3, titleProp))})`, 5000)
      await clickSelector(cellOf(2, dayProp))
      await waitFor(`document.activeElement === document.querySelector(${JSON.stringify(cellOf(2, dayProp))})`, 5000)
      const copyOnce = () => evaluate(`(() => {
          const dt = new DataTransfer()
          document.activeElement.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
          return dt.getData('text/plain')
        })()`)
      let copiedText = await copyOnce()
      for (let i = 0; i < 40 && copiedText === ''; i += 1) {
        await sleep(150)
        copiedText = await copyOnce()
      }
      check('★ 복사는 원래 값', copiedText === DAYS[2], JSON.stringify(copiedText))
      const zipRes = await fetch(`${BASE}/api/workspaces/${workspaceId}/export?root=${db.id}`, { headers: authed })
      const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-df1-export-'))
      try {
        const file = join(dir, 'export.zip')
        writeFileSync(file, Buffer.from(await zipRes.arrayBuffer()))
        const { findPython, runPythonJson } = await import(new URL('../../../src/lib/testing/external-tools.ts', import.meta.url).href)
        const python = findPython()
        const csv = python === null
          ? 'python 을 찾지 못했다'
          : runPythonJson(python, [
              'import sys, json, zipfile',
              'z = zipfile.ZipFile(sys.argv[1])',
              "print(json.dumps(''.join(z.read(n).decode('utf-8') for n in z.namelist() if n.endswith('.csv'))))",
            ].join('\n'), [file])
        check('★ CSV 는 원래 값', zipRes.status === 200 && csv.includes(DAYS[0]) && csv.includes(DAYS[2]) && !csv.includes('오늘') && !csv.includes('일 뒤') && !csv.includes('오후'), `${zipRes.status} ${csv}`)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }

      // ── 보드 — 머리가 없는 뷰는 속성 패널에서 ──
      const board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '보드', groupBy: { property_id: stageProp } })).body.view
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${board.id}` })
      check('전제 — 보드의 배지는 전체 날짜', await waitFor(`${badgesJs('db-board-badge')}.includes(${JSON.stringify(fullOf(DAYS[2]))})`, 20000), await evaluate(badgesJs('db-board-badge')))
      await waitSteady('[data-testid="db-properties-button"]')
      await clickSelector('[data-testid="db-properties-button"]')
      const PANEL_BUTTON = `[data-testid="db-property-date-format"][data-property-id="${dayProp}"]`
      await appears(PANEL_BUTTON)
      await waitSteady(PANEL_BUTTON)
      await clickSelector(PANEL_BUTTON)
      check('★ 속성 패널에서도 고른다', (await appears(LIST)) && (await focusedIs('db-date-format-full')), await focusedTestId())
      const boardShort = await pick('db-date-format-short')
      const boardRel = await pick('db-date-format-relative')
      check('★ 보드의 배지가 상대 표기 · 패널의 고르개는 열린 채',
        boardShort && boardRel && (await waitFor(`${badgesJs('db-board-badge')}.includes('3일 뒤')`, 15000)) && (await has(LIST)), await evaluate(badgesJs('db-board-badge')))
      // 패널을 닫아 배지가 보이게 하고 찍는다
      await key('Escape')
      await gone(LIST)
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('df1_board_dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })

      // ── 표의 속성 패널 — 서버가 새로 준 값이 표의 열 상태에 닿는다 ──
      await openTable(other.id)
      await waitSteady('[data-testid="db-properties-button"]')
      await clickSelector('[data-testid="db-properties-button"]')
      await appears(PANEL_BUTTON)
      await waitSteady(PANEL_BUTTON)
      await clickSelector(PANEL_BUTTON)
      await appears(LIST)
      await pick('db-date-format-day_month_year')
      const dmy = (day) => day.slice(0, 10).split('-').reverse().join('/')
      check('★ 표에서 속성 패널로 고른 것이 칸에 닿는다',
        await waitFor(`${textJs(2, dayProp)} === ${JSON.stringify(dmy(DAYS[2]))}`, 12000), await daysShown())

      // ── 목록 · 갤러리 · 캘린더 · 타임라인의 배지(숫자 형식 NF-1 의 캘린더 · 타임라인 배지도 여기서 본다) ──
      const listView = (await api('POST', `/databases/${db.id}/views`, { type: 'list', name: '목록' })).body.view
      const gallery = (await api('POST', `/databases/${db.id}/views`, { type: 'gallery', name: '갤러리' })).body.view
      const calendar = (await api('POST', `/databases/${db.id}/views`, { type: 'calendar', name: '달력' })).body.view
      const timeline = (await api('POST', `/databases/${db.id}/views`, { type: 'timeline', name: '시간축' })).body.view
      for (const target of [listView, gallery, calendar, timeline]) {
        await patchLook(target.id, dayProp, { dateFormat: 'year_month_day' })
      }
      const ymd = DAYS[2].replaceAll('-', '/')
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${listView.id}` })
      check('★ 목록도 형식대로', await waitFor(`(document.querySelector('main')?.textContent ?? '').includes(${JSON.stringify(ymd)})`, 20000), await textAt('main'))
      for (const [name, target, badge] of [['갤러리', gallery, 'db-gallery-badge'], ['캘린더', calendar, 'db-cal-badge'], ['타임라인', timeline, 'timeline-badge']]) {
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${target.id}` })
        check(`★ ${name} 카드의 배지 — 날짜 형식과 숫자 형식`,
          await waitFor(`${badgesJs(badge)}.includes(${JSON.stringify(ymd)}) && ${badgesJs(badge)}.includes('₩1,200')`, 20000), (await evaluate(badgesJs(badge))).slice(0, 300))
      }

      // ── 행 페이지는 늘 전체 날짜 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${ids[2]}` })
      check('★ 행 페이지의 속성은 전체 날짜', await waitFor(`(document.querySelector('[data-testid="row-properties"]')?.textContent ?? '').includes(${JSON.stringify(fullOf(DAYS[2]))})`, 20000), await textAt('[data-testid="row-properties"]'))

      // ── 본문 안의 표 ──
      const holder = (await api('POST', '/pages', { title: `날짜 형식 본문 ${stamp}`, privateTop: true })).body.page.id
      const inner = (await api('POST', `/pages/${holder}/databases`, { name: '본문 표' })).body.database
      const innerDay = (await api('POST', `/data-sources/${inner.dataSourceId}/properties`, { name: '날', type: 'date' })).body.property.id
      await patchLook(inner.defaultViewId, innerDay, { dateFormat: 'relative' })
      await api('POST', `/views/${inner.defaultViewId}/rows`, { cells: [{ propertyId: innerDay, value: { type: 'date', date: { start: plusDays(k, 1) } } }] })
      await saveBody(holder, { blocks: [{ id: inner.id, type: 'database', title: [], properties: {}, format: {}, children: [] }] })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${holder}` })
      const innerWord = relOf(plusDays(k, 1), SEOUL)
      check('★ 본문 안의 표도 상대 표기', await waitFor(`(() => { const t = [...document.querySelectorAll('.blk-database-preview, [data-testid="inline-db-view"]')].map((e) => e.textContent).join(' '); return t.includes(${JSON.stringify(innerWord)}) })()`, 20000),
        `${await textAt('.blk-database-preview')} / ${await textAt('[data-testid="inline-db-view"]')}`)
      await api('POST', `/pages/${holder}/trash`, {})

      // ── 공개 표 — 상대는 짧은 날짜 ──
      const token = (await api('PUT', `/pages/${db.id}/publish`)).body?.token
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      const publicJs = `(document.querySelector('[data-testid="public-table"]')?.textContent ?? '')`
      const publicOk = await waitFor(`${publicJs}.includes(${JSON.stringify(shortOf(DAYS[2]))})`, 20000)
      const publicText = await evaluate(publicJs)
      const publicTitles = await evaluate(`[...document.querySelectorAll('[data-testid="public-table"] span[title]')].map((e) => e.title).join(' | ')`)
      check('★ 공개 표 — 상대 표기는 짧은 날짜로 · title 은 전체 날짜',
        publicOk && publicText.includes(`${shortOf(k)} 오후 3:21`) && !publicText.includes('오늘') && !publicText.includes('일 뒤') && publicTitles.includes(fullOf(DAYS[2])),
        `${publicText.slice(0, 300)} / ${publicTitles.slice(0, 200)}`)
      await api('DELETE', `/pages/${db.id}/publish`)

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`날짜 보기 ${stamp % 100000}`), 'member')
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await browseAs(viewer.token)
      await openTable()
      const seen = await waitFor(`${textJs(2, dayProp)} === ${JSON.stringify(relOf(DAYS[2], SEOUL))}`, 10000)
      if (await has(menuOf('날'))) {
        await clickSelector(menuOf('날'))
        await appears('[role^="menuitem"]')
      }
      const inMenu = await has('[data-testid="db-column-date-format"]')
      await key('Escape')
      const hasPanelButton = await has('[data-testid="db-properties-button"]')
      if (hasPanelButton) {
        await clickSelector('[data-testid="db-properties-button"]')
        await sleep(500)
      }
      const inPanel = await has('[data-testid="db-property-date-format"]')
      const refused = (await api('PATCH', `/views/${view}/columns/${dayProp}`, { dateFormat: 'short' }, { ...authed, cookie: `nc_session=${viewer.token}` })).status
      check('★ 볼 수만 있는 사람 — 형식대로 보되 바꿀 길이 없다', seen && !inMenu && !inPanel && refused >= 400, `${seen} ${inMenu} ${inPanel} ${refused}`)
      check('★ 절 내내 화면 오류가 없다', pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore).join(' | '))
    } finally {
      await browseAs(session)
      await setZone('').catch(() => {})
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
