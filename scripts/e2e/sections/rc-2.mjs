import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, key, move, openTab, press, rect, release, sectionIf,
    sectionThrew, send, session, snap, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('조건부 색 — 보드 · 캘린더 · 타임라인 · 공개 (RC-2 · F-03-16)')) { try {
    // 뷰마다 맞는 카드 · 막대만 → 새로 열어도 처음부터 → 보드에서 끌면 색이 바뀜(자리 그대로) → 둘째 탭이 고친 값 → 규칙의 "칠할 곳"은 표에서만 →
    // 달력의 날짜 옮기기 · 여러 주 막대 · "+N" → 타임라인의 막대와 왼쪽 줄 → 공개 화면(로그인 없이) → 볼 수만 있는 사람 → 390px (정본 §3.6 [보강 RC-1] ⑦~).
    // 사진은 E2E_PHOTOS 가 주어졌을 때만.
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const { randomUUID } = await import('node:crypto')
    const stamp = Date.now()
    const bothThemes = async (name) => {
      await snap(`${name}-light.png`)
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap(`${name}-dark.png`)
      await send('Emulation.setEmulatedMedia', { features: [] })
    }
    const made = []
    const viewer = await joinAs(workspaceId, await createUser(`색2 보기 ${stamp % 100000}`), 'member')
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      const db = (await api('POST', '/databases', { name: `조건부 색 둘 ${stamp}`, privateTop: true })).body.database
      made.push(db.id)
      const ds = `/data-sources/${db.dataSourceId}`
      const add = async (name, type) => (await api('POST', `${ds}/properties`, { name, type })).body.property.id
      const stateProp = await add('상태', 'select')
      const countProp = await add('수량', 'number')
      const calProp = await add('달력일', 'date')
      const lineProp = await add('기간', 'date')
      const memoProp = await add('숨긴속성이름', 'rich_text')
      const option = async (name, color) => (await api('POST', `${ds}/properties/${stateProp}/options`, { name, color })).body.option.id
      const doing = await option('진행', 'purple')
      const todo = await option('할 일', 'gray')
      const table = db.defaultViewId
      const titleProp = (await api('GET', `/views/${table}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
      const addRow = async (name, state, count, cal, line) =>
        (await api('POST', `/views/${table}/rows`, { cells: [
          { propertyId: titleProp, value: { type: 'title', title: [textRun(name)] } },
          { propertyId: stateProp, value: { type: 'select', select: { id: state } } },
          { propertyId: countProp, value: { type: 'number', number: count } },
          { propertyId: calProp, value: { type: 'date', date: cal } },
          ...(line === null ? [] : [{ propertyId: lineProp, value: { type: 'date', date: line } }]),
        ] })).body.row.id
      const a = await addRow('가 진행', doing, 10, { start: '2026-03-10' }, { start: day(-1), end: day(1) })
      const b = await addRow('나 할일', todo, 1, { start: '2026-03-11' }, { start: day(0), end: day(2) })
      const c = await addRow('다 수량', todo, 10, { start: '2026-03-12' }, { start: day(1) })
      const d = await addRow('라 할일', todo, 1, { start: '2026-03-13' }, { start: day(-2) })
      const m = await addRow('마 여러 주', doing, 1, { start: '2026-03-09', end: '2026-03-27' }, { start: day(-3), end: day(3) })
      const crowd = []
      for (let i = 1; i <= 5; i += 1) crowd.push(await addRow(`붐빔${i}`, doing, 1, { start: '2026-03-05' }, null))

      const RED = 'red_background'
      const GREEN = 'green_background'
      const rule = (condition, color, apply = 'row') => ({ id: randomUUID(), condition, color, apply })
      const rules = [
        rule({ property_id: stateProp, operator: 'equals', value: doing }, RED),
        rule({ property_id: countProp, operator: 'greater_than', value: 5 }, 'blue_background', 'property'),
        rule({ property_id: calProp, operator: 'after', value: '2026-03-20' }, GREEN),
        rule({ property_id: memoProp, operator: 'contains', value: 'ZZ비밀조건' }, 'pink_background'),
      ]
      const makeView = async (type, name, extra) => {
        const id = (await api('POST', `/databases/${db.id}/views`, { type, name, ...(type === 'board' ? { groupBy: { property_id: stateProp } } : {}) })).body.view.id
        const patched = await api('PATCH', `/views/${id}`, { ...extra, rowColors: rules })
        await api('PATCH', `/views/${id}/columns/${memoProp}`, { visible: false })
        return { id, status: patched.status }
      }
      const boardView = await makeView('board', '보드', {})
      const calView = await makeView('calendar', '달력', { calendar: { date_property_id: calProp } })
      const lineView = await makeView('timeline', '시간축', { timeline: { date_property_id: lineProp, color_by: stateProp } })
      const listView = await makeView('list', '목록', {})
      const tablePatched = await api('PATCH', `/views/${table}`, { rowColors: rules })
      await api('PATCH', `/views/${table}/columns/${memoProp}`, { visible: false })
      check('전제 — 뷰마다 규칙이 저장된다', [boardView, calView, lineView, listView].every((v) => v.status === 200) && tablePatched.status === 200,
        JSON.stringify([boardView, calView, lineView, listView, tablePatched.status]))

      const URL_OF = (v, extra = '') => `${BASE}/w/${workspaceId}/db/${db.id}?v=${v}${extra}`
      const open = async (url, ready) => {
        await send('Page.navigate', { url })
        const ok = await waitFor(`!!document.querySelector(${JSON.stringify(ready)})`, 20000)
        await waitHydrated(ready, 15000)
        return ok
      }
      /** 그 종류의 칸들의 색 — 없으면 '' · 여러 조각이면 모두 같아야 그 색, 아니면 '섞임' */
      const colorsJs = (testid, ids) => `${JSON.stringify(ids)}.map((id) => { const s = [...new Set([...document.querySelectorAll('[data-testid="${testid}"][data-row-id="' + id + '"]')].map((e) => e.getAttribute('data-row-color') ?? ''))]; return s.length === 1 ? s[0] : s.length === 0 ? '없음' : '섞임' })`
      const colorsOf = (testid, ids) => evaluate(colorsJs(testid, ids))
      const colorsAre = (testid, ids, expected, ms = 10000) => waitFor(`JSON.stringify(${colorsJs(testid, ids)}) === ${JSON.stringify(JSON.stringify(expected))}`, ms)
      const bgOf = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e ? getComputedStyle(e).backgroundColor : null })()`)
      const askedCount = () => evaluate(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/row-colors')).length`)
      const serverRules = async (v) => (await api('GET', `/views/${v}`)).body.view.rowColors ?? []
      const dragPointer = async (from, to) => {
        const sx = from.x + from.w / 2
        const sy = from.y + from.h / 2
        await move(sx, sy)
        await press(sx, sy)
        for (let i = 1; i <= 10; i += 1) {
          await move(sx + ((to.x - sx) * i) / 10, sy + ((to.y - sy) * i) / 10, true)
          await sleep(16)
        }
        await release(to.x, to.y)
        await sleep(80)
      }

      // ═ 보드 ═
      const CARD = (id) => `[data-testid="db-board-card"][data-row-id="${id}"]`
      const COL = (key) => `[data-testid="db-board-column"][data-group-key="${key}"]`
      const inColumn = (key, id) => evaluate(`!!document.querySelector('${COL(key)} [data-row-id="${id}"]')`)
      const html = await (await fetch(URL_OF(boardView.id), { headers: authed })).text()
      check('★ 보드 — 서버가 그린 HTML 에 이미 색이 있다', (html.match(/data-row-color="red_background"/g) ?? []).length === 7, String((html.match(/data-row-color=/g) ?? []).length))
      await open(URL_OF(boardView.id), CARD(a))
      check('★ 보드 — 맞는 카드만 칠해진다(칸 규칙 "수량 > 5" 는 보드에서 칠하지 않는다)', await colorsAre('db-board-card', [a, b, c, d, m], [RED, '', '', '', RED]),
        JSON.stringify(await colorsOf('db-board-card', [a, b, c, d, m])))
      await sleep(800)
      check('★ 보드 — 새로 연 화면은 색을 다시 묻지 않는다', (await askedCount()) === 0, String(await askedCount()))
      const painted = await bgOf(CARD(a))
      check('보드 — 칠한 카드의 바탕이 칠하지 않은 카드와 다르다', painted !== (await bgOf(CARD(b))), JSON.stringify([painted, await bgOf(CARD(b))]))
      await bothThemes('rc2-board')
      await evaluate(`document.querySelector('${CARD(a)} [data-card-check]')?.click()`)
      check('★ 고른 카드는 색 위에 덧칠과 파란 테두리가 보인다',
        await waitFor(`(() => { const s = getComputedStyle(document.querySelector('${CARD(a)}')); return s.backgroundImage !== 'none' && s.borderTopColor !== getComputedStyle(document.querySelector('${CARD(m)}')).borderTopColor })()`, 5000),
        String(await evaluate(`getComputedStyle(document.querySelector('${CARD(a)}')).backgroundImage`)))
      await snap('rc2-board-picked.png')
      await evaluate(`document.querySelector('${CARD(a)} [data-card-check]')?.click()`)

      // 끌기 — 할 일의 나를 진행 열로
      const target = await rect(COL(doing))
      await dragPointer(await rect(CARD(b)), { x: target.x + target.w / 2, y: target.y + target.h - 8, w: 0, h: 0 })
      check('★ 카드를 다른 열로 끌면 서버 답 뒤에 색이 바뀐다', (await colorsAre('db-board-card', [b], [RED], 15000)) && (await inColumn(doing, b)),
        JSON.stringify([await colorsOf('db-board-card', [b]), await inColumn(doing, b), await askedCount()]))
      await sleep(1500)
      check('★ 옮긴 카드는 제자리에 남는다(옛 열로 돌아가지 않는다)', (await inColumn(doing, b)) && !(await inColumn(todo, b)) && (await colorsAre('db-board-card', [b], [RED], 2000)))

      // 둘째 탭이 고친 값
      const tab = await openTab(URL_OF(boardView.id))
      await tab.waitFor(`location.pathname.includes('/db/') && !!document.querySelector('${CARD(d)}')`, 20000)
      const patched = await tab.evaluate(`fetch('/api/workspaces/${workspaceId}/rows/${d}', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify({ cells: [{ propertyId: stateProp, value: { type: 'select', select: { id: doing } } }] }))} }).then((r) => r.status)`)
      await tab.close()
      await send('Page.bringToFront')
      check('★ 둘째 탭이 고친 카드도 색이 바뀐다', patched === 200 && (await colorsAre('db-board-card', [d], [RED], 20000)) && (await inColumn(doing, d)),
        JSON.stringify([patched, await colorsOf('db-board-card', [d])]))
      for (const id of [b, d]) await api('PATCH', `/rows/${id}`, { cells: [{ propertyId: stateProp, value: { type: 'select', select: { id: todo } } }] })

      // 설정 — 칸 규칙은 이 뷰에서 칠하지 않는다
      await open(URL_OF(boardView.id), CARD(a))
      const PANEL = '[data-testid="db-row-color-panel"]'
      const RULE = (n) => `${PANEL} li[aria-label="${n}번 규칙"]`
      await clickSelector('[data-testid="db-row-color-button"]')
      await waitFor(`!!document.querySelector('${PANEL}')`, 10000)
      check('★ 보드의 설정 — "칠할 곳" 고르개가 없고 칸 규칙에 안내가 선다',
        (await evaluate(`!document.querySelector('${PANEL} select[aria-label$="칠할 곳"]')`)) &&
        (await evaluate(`document.querySelector('${RULE(2)} [data-testid="db-row-color-note"]')?.textContent.includes('이 뷰에서는 칠하지 않습니다 — 표에서만 됩니다') === true`)),
        String(await evaluate(`document.querySelector('${RULE(2)}')?.textContent`)))
      await snap('rc2-board-panel.png')
      await clickSelector(`${RULE(2)} [data-color="orange_background"]`)
      let saved = []
      for (let i = 0; i < 60; i += 1) {
        saved = await serverRules(boardView.id)
        if (saved[1]?.color === 'orange_background') break
        await sleep(100)
      }
      check('★ 그 규칙을 바꾸면 "행 전체" 로 저장하고 칠한다', saved[1]?.apply === 'row' && (await colorsAre('db-board-card', [c], ['orange_background'], 10000)),
        JSON.stringify([saved[1], await colorsOf('db-board-card', [c])]))
      await key('Escape')
      await api('PATCH', `/views/${boardView.id}`, { rowColors: rules })

      // ═ 캘린더 ═
      const EVENT = (id) => `[data-testid="db-cal-event"][data-row-id="${id}"]`
      await open(URL_OF(calView.id, '&m=2026-03'), EVENT(a))
      check('★ 달력 — 맞는 막대만 칠해진다 · 여러 주 막대는 조각 모두 같은 색', await colorsAre('db-cal-event', [a, b, c, d, m], [RED, '', '', '', RED]),
        JSON.stringify(await colorsOf('db-cal-event', [a, b, c, d, m])))
      check('전제 — 여러 주 막대는 조각이 셋 이상', (await evaluate(`document.querySelectorAll('${EVENT(m)}').length`)) >= 3)
      await sleep(800)
      check('★ 달력 — 새로 연 화면은 색을 다시 묻지 않는다', (await askedCount()) === 0, String(await askedCount()))
      await clickSelector('[data-testid="db-cal-more"]')
      await waitFor(`!!document.querySelector('[data-testid="db-cal-day-list"]')`, 5000)
      check('★ "+N" 목록의 줄도 칠한다',
        await evaluate(`(() => { const items = [...document.querySelectorAll('[data-testid="db-cal-day-item"]')]; return items.length >= 3 && items.every((e) => e.getAttribute('data-row-color') === '${RED}' && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)') })()`),
        String(await evaluate(`document.querySelector('[data-testid="db-cal-day-list"]')?.innerHTML.slice(0, 200)`)))
      await snap('rc2-calendar-light.png')
      await key('Escape')
      // 띄운 목록은 열 때의 글자 색을 옮겨 쥔다(`AnchoredLayer`) — 어둡게는 테마를 바꾼 뒤에 다시 연다
      const themeBefore = await evaluate(`document.documentElement.dataset.theme ?? 'system'`)
      await evaluate(`document.documentElement.dataset.theme = 'dark'`)
      await clickSelector('[data-testid="db-cal-more"]')
      await waitFor(`!!document.querySelector('[data-testid="db-cal-day-list"]')`, 5000)
      const listContrast = await evaluate(`(() => {
          const c = document.createElement('canvas'); c.width = c.height = 1
          const g = c.getContext('2d', { willReadFrequently: true })
          const lum = (color) => {
            g.clearRect(0, 0, 1, 1); g.fillStyle = color; g.fillRect(0, 0, 1, 1)
            const [r, gr, b] = [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4)))
            return 0.2126 * r + 0.7152 * gr + 0.0722 * b
          }
          return Math.min(...[...document.querySelectorAll('[data-testid="db-cal-day-item"]')].map((e) => {
            const [hi, lo] = [lum(getComputedStyle(e).color), lum(getComputedStyle(e).backgroundColor)].sort((x, y) => y - x)
            return (hi + 0.05) / (lo + 0.05)
          }))
        })()`)
      check('★ 어둡게 — "+N" 목록의 글이 칠 위에서 4.5:1 이상', listContrast >= 4.5, String(listContrast))
      await snap('rc2-calendar-dark.png')
      await key('Escape')
      await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(themeBefore)}`)
      const cell = await rect('[data-testid="db-cal-day"][data-day="2026-03-24"]')
      await dragPointer(await rect(EVENT(b)), { x: cell.x + cell.w / 2, y: cell.y + cell.h - 6, w: 0, h: 0 })
      check('★ 달력에서 날짜를 옮기면 서버 답 뒤에 색이 바뀐다', await colorsAre('db-cal-event', [b], [GREEN], 15000),
        JSON.stringify([await colorsOf('db-cal-event', [b]), await askedCount()]))
      await sleep(1200)
      check('★ 옮긴 막대는 새 날짜에 남는다', (await (async () => {
        const rows = (await api('GET', `/views/${calView.id}/calendar?from=2026-03-01&to=2026-04-11`)).body?.rows ?? []
        return rows.find((r) => r.id === b)?.properties?.[calProp]?.date?.start === '2026-03-24'
      })()) && (await colorsAre('db-cal-event', [b], [GREEN], 2000)))
      await snap('rc2-calendar-moved.png')

      // ═ 타임라인 ═
      const BAR = (id) => `[data-testid="timeline-bar"][data-row-id="${id}"]`
      await open(URL_OF(lineView.id), BAR(a))
      check('★ 타임라인 — 맞는 막대만 칠해진다', await colorsAre('timeline-bar', [a, b, c, d, m], [RED, GREEN, '', '', RED]),
        JSON.stringify(await colorsOf('timeline-bar', [a, b, c, d, m])))
      check('★ 타임라인 — 왼쪽 표의 줄도 같은 색', await colorsAre('timeline-table-row', [a, b, c, d, m], [RED, GREEN, '', '', RED], 3000),
        JSON.stringify(await colorsOf('timeline-table-row', [a, b, c, d, m])))
      const barStyle = await evaluate(`(() => { const s = getComputedStyle(document.querySelector('${BAR(a)}')); const p = getComputedStyle(document.querySelector('${BAR(c)}')); return { a: [s.backgroundColor, s.borderTopColor, s.borderTopWidth, s.color], c: [p.backgroundColor, p.color] } })()`)
      check('★ 칠한 막대는 조건부 색이 바탕이고 막대 색(color_by)은 2px 테두리로 남는다',
        barStyle.a[1] === 'rgb(157, 104, 211)' && barStyle.a[2] === '2px' && barStyle.a[0] !== barStyle.c[0] && barStyle.a[3] !== 'rgb(255, 255, 255)', JSON.stringify(barStyle))
      const barText = await evaluate(`(() => {
          const lum = (c) => { const [r, g, b] = c.match(/[\\d.]+/g).map(Number).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
          const s = getComputedStyle(document.querySelector('${BAR(a)}')); const [x, y] = [lum(s.color), lum(s.backgroundColor)]
          return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
        })()`)
      check('★ 칠한 막대의 글자는 바탕 위에서 4.5:1 이상(막대 색의 글자 색이 번지지 않는다)', barText >= 4.5, String(barText))
      await bothThemes('rc2-timeline')

      // ═ 볼 수만 있는 사람 ═
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await browseAs(viewer.token)
      await open(URL_OF(boardView.id), CARD(a))
      check('★ 볼 수만 있는 사람 — 색은 보이고 색 단추는 없다',
        (await colorsAre('db-board-card', [a, b, c], [RED, GREEN, ''], 8000)) && !(await evaluate(`!!document.querySelector('[data-testid="db-row-color-button"]')`)),
        JSON.stringify(await colorsOf('db-board-card', [a, b, c])))
      await browseAs(session)

      // ═ 본문 안 · 붙인 뷰 — 화면 묶음에 색이 실린다 ═
      const bundles = []
      for (const v of [boardView.id, calView.id, lineView.id]) bundles.push(JSON.stringify((await api('GET', `/databases/${db.id}/screen?v=${v}&m=2026-03`)).body))
      check('본문 안의 보드 · 달력 · 타임라인에도 색이 간다(화면 묶음)', bundles.every((s) => s.includes('"red_background"') && s.includes('"rowColors"')),
        JSON.stringify(bundles.map((s) => s.includes('"red_background"'))))

      // ═ 공개 화면 ═
      const token = (await api('PUT', `/pages/${db.id}/publish`)).body?.token
      const publicUrl = (v, extra = '') => `${BASE}/p/${token}?v=${v}${extra}`
      const secrets = ['ZZ비밀조건', '숨긴속성이름', memoProp, 'row_colors', ...rules.map((r) => r.id)]
      const views = [
        ['table', publicUrl(table)], ['list', publicUrl(listView.id)], ['board', publicUrl(boardView.id)],
        ['calendar', publicUrl(calView.id, '&m=2026-03')], ['timeline', publicUrl(lineView.id)],
      ]
      const leaked = []
      const plain = []
      for (const [kind, url] of views) {
        const text = await (await fetch(url)).text()
        if (!text.includes('data-row-color="red_background"')) plain.push(kind)
        for (const secret of secrets) if (text.includes(secret)) leaked.push(`${kind}:${secret}`)
      }
      check('★ 공개 화면(로그인 없이) — 다섯 모양 모두 색이 있다', plain.length === 0, JSON.stringify(plain))
      // 막대의 바탕은 왼쪽 줄과 같은 색 · 칠하지 않은 막대는 막대 색(color_by) — 밝은 · 어두운 화면 모두. 테마는 `<html data-theme>` 로
      // 건다 — 앞 절이 계정의 테마를 정해 두면 미디어 흉내가 먹지 않는다
      const publicBars = []
      for (const theme of ['light', 'dark']) {
        await send('Page.navigate', { url: publicUrl(lineView.id) })
        await waitFor(`document.querySelectorAll('[data-testid="public-timeline-bar"]').length >= 5`, 15000)
        await evaluate(`document.documentElement.dataset.theme = '${theme}'`)
        publicBars.push(await evaluate(`(() => {
            const bg = (e) => getComputedStyle(e).backgroundColor
            const bar = (id) => document.querySelector('[data-testid="public-timeline-bar"][data-row-id="' + id + '"]')
            return { painted: bg(bar('${a}')), label: bg(bar('${a}').closest('.pub-tl-row').querySelector('.pub-tl-label')), plain: bg(bar('${c}')) }
          })()`))
      }
      check('★ 공개 타임라인 — 칠한 막대는 왼쪽 줄과 같은 색 · 나머지는 막대 색(밝은 · 어두운 화면)',
        publicBars.every((x) => x.painted === x.label && x.plain === 'rgb(142, 139, 134)') && publicBars[0].painted !== publicBars[1].painted, JSON.stringify(publicBars))
      check('★ 공개 답에 규칙 · 조건의 값 · 숨긴 속성의 이름이 없다', leaked.length === 0, JSON.stringify(leaked))
      await send('Network.deleteCookies', { name: 'nc_session', domain: 'localhost', path: '/' })
      for (const [kind, url] of views) {
        await send('Page.navigate', { url })
        await waitFor(`!!document.querySelector('[data-testid="public-table"] [data-row-color]')`, 20000)
        await bothThemes(`rc2-public-${kind}`)
      }
      await send('Page.navigate', { url: publicUrl(table) })
      check('★ 공개 표 — 칸 색은 수량 칸에', await waitFor(`(() => { const td = document.querySelector('tr[data-row-id="${c}"] td[data-cell-color="blue_background"]'); return !!td && getComputedStyle(td).backgroundColor !== 'rgba(0, 0, 0, 0)' })()`, 10000))
      await browseAs(session)

      // ═ 390px ═
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      for (const [kind, v, ready, extra] of [['board', boardView.id, CARD(a), ''], ['calendar', calView.id, EVENT(a), '&m=2026-03'], ['timeline', lineView.id, BAR(a), '']]) {
        await open(URL_OF(v, extra), ready)
        await clickSelector('[data-testid="db-row-color-button"]')
        await waitFor(`!!document.querySelector('${PANEL}')`, 10000)
        await sleep(300)
        const narrow = await evaluate(`(() => { const r = document.querySelector('${PANEL}').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), innerWidth, document.documentElement.scrollWidth] })()`)
        check(`★ 390px ${kind} — 색 패널이 화면 안이고 페이지가 가로로 넘치지 않는다`, narrow[0] >= 0 && narrow[1] <= narrow[2] && narrow[3] <= narrow[2] && narrow[1] - narrow[0] >= 260, JSON.stringify(narrow))
        await key('Escape')
        await bothThemes(`rc2-390-${kind}`)
      }
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session)
      for (const id of made) {
        await api('DELETE', `/pages/${id}/publish`).catch(() => undefined)
        await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
      }
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
