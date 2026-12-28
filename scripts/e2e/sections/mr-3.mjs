import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, sectionIf, sectionThrew, send, snap, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('고른 것을 함께 끌기 (MR-3 · F-04-01 · F-04-02 · F-04-03)')) { try {
    // 고른 행 · 카드를 함께 끈다(정본 [보강 MR-3]) — 흩어진 것이 화면의 차례대로 모임 · "3개" 배지 · 고름 유지 · Esc · 고르지 않은 행은 한 행만 ·
    // 갤러리 · 보드 열 옮기기 · 그룹 표의 덩이 옮기기 · 다중 선택 보드의 "끈 열" 규칙 · 하위 항목 트리는 한 행. 자기 데이터 · 자기 뷰(API).
    // E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const makeDb = async (name) => {
      const db = (await api('POST', '/databases', { name: `${name} ${stamp}`, privateTop: true })).body.database
      const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const addProp = async (label, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: label, type })).body.property.id
      const option = async (prop, label) => (await api('POST', `/data-sources/${db.dataSourceId}/properties/${prop}/options`, { name: label })).body.option.id
      const addRow = async (title, cells = [], extra = {}) => (await api('POST', `/views/${db.defaultViewId}/rows`, {
        cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }, ...cells], ...extra,
      })).body.row.id
      const addView = async (type, label, extra = {}) => (await api('POST', `/databases/${db.id}/views`, { type, name: label, ...extra })).body.view.id
      const rowsOf = async (viewId) => (await api('GET', `/views/${viewId}/rows`)).body?.rows ?? []
      return { db, addProp, option, addRow, addView, rowsOf }
    }
    const one = (prop, id) => ({ propertyId: prop, value: { type: 'select', select: { id } } })
    const many = (prop, ids) => ({ propertyId: prop, value: { type: 'multi_select', multi_select: ids.map((id) => ({ id })) } })
    const until = async (read, want, ms = 10000) => {
      let got
      for (let waited = 0; waited <= ms; waited += 250) {
        got = await read()
        if (got === want) return true
        await sleep(250)
      }
      return false
    }
    const status = () => evaluate(`document.querySelector('[data-testid="db-bulk-status"]')?.textContent ?? ''`)
    const statusIs = (text, ms = 8000) => waitFor(`document.querySelector('[data-testid="db-bulk-status"]')?.textContent === ${JSON.stringify(text)}`, ms)
    const rectOf = (sel) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`)
    const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && buttons === 0 ? 'none' : 'left', buttons, clickCount: 1 })
    /** 끄는 중의 우리 상태 — 흐린 것의 수 · 배지 글 · 놓을 자리 표시. */
    const dragState = () => evaluate(`(() => {
        const faded = new Set([...document.querySelectorAll('[data-multi-drag]')].map((e) => e.dataset.rowId))
        return {
          faded: faded.size,
          badge: document.querySelector('[data-testid="db-drag-count"]')?.textContent ?? '',
          line: !!document.querySelector('[data-testid="db-row-drop-line"], [data-testid="db-gallery-drop-mark"], [data-testid="db-board-column"][data-drop-target]'),
        }
      })()`)
    /** `from` 의 가운데를 눌러 `at` 까지 끈다 — 놓지 않는다. 돌려준 `drop` 이 놓는다. */
    const lift = async (from, at) => {
      await evaluate(`document.querySelector(${JSON.stringify(from)}).scrollIntoView({ block: 'nearest' })`)
      const f = await rectOf(from)
      const [sx, sy] = [f.x + f.w / 2, f.y + f.h / 2]
      await mouse('mouseMoved', sx, sy, 0)
      await mouse('mousePressed', sx, sy, 1)
      const [tx, ty] = await at(sx, sy)
      for (let i = 1; i <= 12; i += 1) {
        await mouse('mouseMoved', sx + ((tx - sx) * i) / 12, sy + ((ty - sy) * i) / 12, 1)
        await sleep(16)
      }
      await sleep(200) // 배지는 늦게 받는 조각이 띄운다
      return async () => {
        await mouse('mouseReleased', tx, ty, 0)
        await sleep(300)
      }
    }
    const escape = async () => {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
      await sleep(100)
    }
    const open = async (dbId, viewId, ready) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}?v=${viewId}` })
      await waitFor(`!!document.querySelector(${JSON.stringify(ready)})`, 15000)
      return waitHydrated(ready)
    }
    const gone = () => evaluate(`!document.querySelector('[data-multi-drag], [data-testid="db-drag-count"]')`)
    const made = []
    try {
      // ── 표 ──
      const t = await makeDb('함께 끌기 표')
      made.push(t.db.id)
      const ids = {}
      for (const name of ['가', '나', '다', '라', '마', '바']) ids[name] = await t.addRow(name)
      const tableView = t.db.defaultViewId
      const tr = (id) => `tbody tr[data-row-id="${id}"]`
      const grip = (id) => `${tr(id)} [data-testid="db-row-grip"]`
      const check_ = (id) => `${tr(id)} [data-testid="db-row-check"]`
      const onScreen = () => evaluate(`[...document.querySelectorAll('tbody tr[data-row-id]')].map((r) => r.dataset.rowId).join()`)
      const names = (list) => list.map((name) => ids[name]).join()
      const stored = async () => (await t.rowsOf(tableView)).map((r) => r.title).join('')
      /** 행 `id` 의 위쪽 1/8 — 그 행 앞(하위 항목 트리는 위 1/4 부터 "안"). */
      const above = (id) => async (sx) => { const r = await rectOf(tr(id)); return [sx, r.y + r.h / 8] }
      await open(t.db.id, tableView, grip(ids['가']))
      for (const name of ['바', '나', '라']) await clickSelector(check_(ids[name]))
      check('전제 — 표에서 흩어진 셋을 골랐다', await statusIs('3개 고름'), await status())

      let drop = await lift(grip(ids['라']), above(ids['가']))
      let state = await dragState()
      check('★ 끄는 동안 — 셋이 흐리고 "3개" 배지 · 놓을 자리의 선', state.faded === 3 && state.badge === '3개' && state.line, JSON.stringify(state))
      await snap('table-drag.png')
      await escape()
      state = await dragState()
      await drop()
      check('★ Esc — 끌기만 그만둔다(차례 그대로 · 고름 남음 · 표시 걷힘)',
        state.faded === 0 && state.badge === '' && (await statusIs('3개 고름')) && (await stored()) === '가나다라마바', `${JSON.stringify(state)} ${await stored()} ${await status()}`)

      drop = await lift(grip(ids['라']), above(ids['가']))
      await drop()
      const gathered = names(['나', '라', '바', '가', '다', '마'])
      check('★ 놓으면 화면의 차례(나 · 라 · 바)로 붙어 선다', (await until(onScreen, gathered)) && (await gone()), await onScreen())
      check('★ 고름은 남는다', (await statusIs('3개 고름')), await status())
      check('★ 서버의 차례 — 새로 읽어도 같다', (await until(stored, '나라바가다마')), await stored())
      await open(t.db.id, tableView, grip(ids['가']))
      check('★ 새로 연 화면의 차례', (await until(onScreen, gathered)), await onScreen())

      for (const name of ['나', '라']) await clickSelector(check_(ids[name]))
      await statusIs('2개 고름')
      drop = await lift(grip(ids['마']), above(ids['나']))
      state = await dragState()
      check('★ 고르지 않은 행을 끌면 배지 · 흐림이 없다', state.faded === 0 && state.badge === '', JSON.stringify(state))
      await drop()
      check('★ 그 한 행만 옮겨지고 고름은 그대로', (await until(stored, '마나라바가다')) && (await statusIs('2개 고름')), `${await stored()} ${await status()}`)

      // ── 갤러리 ──
      const gallery = await t.addView('gallery', '갤러리')
      const card = (kind, id) => `[data-testid="db-${kind}-card"][data-row-id="${id}"]`
      const cardCheck = (kind, id) => `${card(kind, id)} [data-testid="db-card-check"]`
      const galleryOrder = () => evaluate(`[...document.querySelectorAll('[data-testid="db-gallery-card"]')].map((c) => c.dataset.rowId).join()`)
      await open(t.db.id, gallery, cardCheck('gallery', ids['가']))
      const before = (await t.rowsOf(gallery)).map((r) => r.id)
      const picks = [before[1], before[3], before[5]]
      for (const id of picks) await clickSelector(cardCheck('gallery', id))
      await statusIs('3개 고름')
      drop = await lift(`${card('gallery', picks[2])} [data-testid="db-gallery-grip"]`, async () => {
        const r = await rectOf(card('gallery', before[0]))
        return [r.x + r.w / 8, r.y + r.h / 2]
      })
      state = await dragState()
      check('★ 갤러리 — 끄는 동안 셋이 흐리고 "3개" · 놓을 자리 표시', state.faded === 3 && state.badge === '3개' && state.line, JSON.stringify(state))
      await drop()
      const wanted = [...picks, before[0], before[2], before[4]].join()
      check('★ 갤러리 — 셋이 맨 앞에 차례대로 · 고름 남음', (await until(galleryOrder, wanted)) && (await statusIs('3개 고름')), `${await galleryOrder()} / ${wanted}`)
      check('★ 갤러리 — 서버의 차례', (await until(async () => (await t.rowsOf(gallery)).map((r) => r.id).join(), wanted)))

      // ── 보드 ──
      const b = await makeDb('함께 끌기 보드')
      made.push(b.db.id)
      const state_ = await b.addProp('상태', 'select')
      const todo = await b.option(state_, '할 일')
      const doing = await b.option(state_, '진행')
      const done = await b.option(state_, '끝')
      const c = {}
      for (const [name, at] of [['가', todo], ['나', todo], ['다', todo], ['라', doing], ['마', doing], ['바', done]]) c[name] = await b.addRow(name, [one(state_, at)])
      const board = await b.addView('board', '보드', { groupBy: { property_id: state_ } })
      const column = (key) => `[data-testid="db-board-column"][data-group-key="${key}"]`
      const columnCards = (key) => evaluate(`[...document.querySelectorAll('${column(key)} [data-testid="db-board-card"]')].map((e) => e.dataset.rowId).join()`)
      const counts = () => evaluate(`['${todo}','${doing}','${done}'].map((k) => document.querySelector('[data-testid="db-board-column"][data-group-key="' + k + '"] [data-testid="db-board-count"]')?.textContent).join()`)
      const statesNow = async () => {
        const rows = await b.rowsOf(b.db.defaultViewId)
        return ['가', '나', '다', '라', '마', '바'].map((name) => {
          const id = rows.find((r) => r.id === c[name])?.properties?.[state_]?.select?.id
          return id === todo ? '1' : id === doing ? '2' : id === done ? '3' : '?'
        }).join('')
      }
      /** 열의 아래쪽 — 맨 끝에 놓는다. */
      const bottom = (key) => async () => { const r = await rectOf(column(key)); return [r.x + r.w / 2, r.y + r.h - 8] }
      await open(b.db.id, board, cardCheck('board', c['가']))
      for (const name of ['마', '가', '다']) await clickSelector(cardCheck('board', c[name]))
      check('전제 — 보드의 두 열에서 셋을 골랐다', await statusIs('3개 고름'), await status())
      drop = await lift(card('board', c['가']), bottom(done))
      state = await dragState()
      check('★ 보드 — 끄는 동안 셋이 흐리고 "3개" · 놓을 열 표시', state.faded === 3 && state.badge === '3개' && state.line, JSON.stringify(state))
      await snap('board-drag.png')
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('board-drag-dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })
      await escape()
      await drop()
      check('★ 보드 — Esc 로 그만두면 그대로 · 고름 남음', (await gone()) && (await statusIs('3개 고름')) && (await statesNow()) === '111223' && (await counts()) === '3,2,1',
        `${await statesNow()} ${await counts()} ${await status()}`)
      drop = await lift(card('board', c['가']), bottom(done))
      await drop()
      const moved = [c['바'], c['가'], c['다'], c['마']].join()
      check('★ 보드 — 두 열의 셋이 한 열에 화면의 차례로', (await until(() => columnCards(done), moved)), await columnCards(done))
      check('★ 보드 — 열의 수 · 고름 남음', (await until(counts, '1,1,4')) && (await statusIs('3개 고름')), `${await counts()} ${await status()}`)
      check('★ 보드 — 서버의 값', (await until(statesNow, '313233')), await statesNow())

      // ── 그룹 표 — 두 덩이에서 셋째 덩이로 ──
      const grouped = await b.addView('table', '묶은 표', { groupBy: { property_id: state_ } })
      const groupRows = (key) => evaluate(`[...document.querySelectorAll('[data-testid="db-group"][data-group-key="${key}"] tbody tr[data-row-id]')].map((e) => e.dataset.rowId).join()`)
      await open(b.db.id, grouped, grip(c['라']))
      for (const name of ['나', '라']) await clickSelector(check_(c[name]))
      await statusIs('2개 고름')
      drop = await lift(grip(c['나']), above(c['바']))
      state = await dragState()
      check('★ 그룹 표 — 끄는 동안 두 덩이의 둘이 흐리고 "2개"', state.faded === 2 && state.badge === '2개', JSON.stringify(state))
      await drop()
      // 앞의 보드에서 '끝' 에 넷(가 · 다 · 마 · 바)이 갔다 — '나' · '라' 가 '바' 바로 앞에 붙어 선다
      const intoDone = [c['나'], c['라'], c['바']].join()
      check('★ 그룹 표 — 두 덩이의 둘이 놓은 덩이의 그 자리로', (await until(async () => (await groupRows(done)).includes(intoDone), true)) && (await statusIs('2개 고름')),
        `${await groupRows(done)} / ${intoDone} ${await status()}`)
      check('★ 그룹 표 — 서버의 값', (await until(statesNow, '333333')), await statesNow())

      // ── 하위 그룹 보드 — 두 가로줄의 셋을 다른 가로줄의 다른 열로(두 축을 한 번에) ──
      const w = await makeDb('함께 끌기 가로줄')
      made.push(w.db.id)
      const step = await w.addProp('단계', 'select')
      const [ready, going] = [await w.option(step, '준비'), await w.option(step, '진행')]
      const team = await w.addProp('팀', 'select')
      const [north, south] = [await w.option(team, '북'), await w.option(team, '남')]
      const g = {}
      for (const [name, s0, t0] of [['가', ready, north], ['나', ready, north], ['다', going, north], ['라', ready, south], ['마', going, south]])
        g[name] = await w.addRow(name, [one(step, s0), one(team, t0)])
      const laneBoard = await w.addView('board', '가로줄 보드', { groupBy: { property_id: step } })
      await api('PATCH', `/views/${laneBoard}`, { subGroupBy: { property_id: team } })
      const lane = (key) => `[data-testid="db-lane"][data-lane-key="${key}"]`
      const cell = (laneKey, key) => `${lane(laneKey)} ${column(key)}`
      const cellCards = (laneKey, key) => evaluate(`[...document.querySelectorAll('${cell(laneKey, key)} [data-testid="db-board-card"]')].map((e) => e.dataset.rowId).join()`)
      /** 행마다 단계(준·진) + 팀(북·남). */
      const placesNow = async () => {
        const rows = await w.rowsOf(w.db.defaultViewId)
        return ['가', '나', '다', '라', '마'].map((name) => {
          const row = rows.find((r) => r.id === g[name])?.properties ?? {}
          return (row[step]?.select?.id === ready ? '준' : row[step]?.select?.id === going ? '진' : '?') + (row[team]?.select?.id === north ? '북' : row[team]?.select?.id === south ? '남' : '?')
        }).join()
      }
      const laneCheck = (laneKey, id) => `${lane(laneKey)} ${card('board', id)} [data-testid="db-card-check"]`
      await open(w.db.id, laneBoard, laneCheck(north, g['가']))
      for (const [laneKey, name] of [[north, '가'], [north, '다'], [south, '라']]) await clickSelector(laneCheck(laneKey, g[name]))
      check('전제 — 하위 그룹 보드의 두 가로줄에서 셋을 골랐다', await statusIs('3개 고름'), await status())
      drop = await lift(`${lane(north)} ${card('board', g['가'])}`, async () => {
        const at = await rectOf(cell(south, going))
        return [at.x + at.w / 2, at.y + at.h - 8]
      })
      state = await dragState()
      check('★ 하위 그룹 보드 — 두 가로줄의 셋이 흐리고 "3개"', state.faded === 3 && state.badge === '3개', JSON.stringify(state))
      await drop()
      check('★ 하위 그룹 보드 — 서버의 두 축(이미 남이던 "라" 는 단계만 · "다" 는 팀만)', (await until(placesNow, '진남,준북,진남,진남,진남')), await placesNow())
      const landed = [g['마'], g['가'], g['다'], g['라']].join()
      check('★ 하위 그룹 보드 — 화면의 그 칸에 차례대로 · 옛 칸에서 빠진다',
        (await until(() => cellCards(south, going), landed)) && (await until(() => cellCards(north, ready), g['나'])) && (await until(() => cellCards(north, going), '')),
        `${await cellCards(south, going)} / ${landed}`)

      // ── 거절되면 — 잠긴 행이 하나라도 섞이면 아무것도 안 바뀌고 까닭을 말한다 ──
      await open(b.db.id, board, cardCheck('board', c['가']))
      await clickSelector(cardCheck('board', c['가']))
      await clickSelector(cardCheck('board', c['나']))
      await statusIs('2개 고름')
      const [heldServer, heldScreen] = [await statesNow(), await columnCards(done)]
      const lockedRow = await api('PUT', `/pages/${c['나']}/lock`)
      drop = await lift(card('board', c['가']), bottom(doing))
      await drop()
      const said = await waitFor(`!!document.querySelector('[data-testid="db-error"], [data-testid="db-notice"]')`, 10000)
      const reason = await evaluate(`document.querySelector('[data-testid="db-error"], [data-testid="db-notice"]')?.textContent ?? ''`)
      check('★ 잠긴 카드가 섞이면 — 까닭을 말하고 서버는 하나도 안 바뀐다', lockedRow.status < 300 && said && /잠/.test(reason) && (await statesNow()) === heldServer,
        `${lockedRow.status} "${reason}" ${await statesNow()} / ${heldServer}`)
      check('★ 잠긴 카드가 섞이면 — 화면도 옮기기 전으로 돌아온다', (await until(() => columnCards(done), heldScreen)) && (await columnCards(doing)) === '',
        `${await columnCards(done)} / ${heldScreen} · ${await columnCards(doing)}`)
      await api('DELETE', `/pages/${c['나']}/lock`)

      // ── 보기의 조건 밖으로 — 빠진 수를 한 번 말한다 ──
      await api('PATCH', `/views/${board}`, { filter: { property_id: state_, operator: 'equals', value: done } })
      await open(b.db.id, board, cardCheck('board', c['가']))
      await clickSelector(cardCheck('board', c['가']))
      await clickSelector(cardCheck('board', c['나']))
      await statusIs('2개 고름')
      drop = await lift(card('board', c['가']), bottom(doing))
      await drop()
      check('★ 조건 밖으로 옮기면 — "2개는 …" 을 말하고 카드가 빠진다',
        (await waitFor(`(document.querySelector('[data-testid="db-notice"]')?.textContent ?? '').startsWith('2개는 이 보기의 조건에')`, 10000))
          && (await waitFor(`!document.querySelector('${card('board', c['가'])}') && !document.querySelector('${card('board', c['나'])}')`, 10000)),
        await evaluate(`document.querySelector('[data-testid="db-notice"], [data-testid="db-error"]')?.textContent ?? ''`))

      // ── 다중 선택 보드 — 끈 열의 값만 뗀다 ──
      const m = await makeDb('함께 끌기 태그')
      made.push(m.db.id)
      const tag = await m.addProp('태그', 'multi_select')
      const red = await m.option(tag, '빨강')
      const blue = await m.option(tag, '파랑')
      const green = await m.option(tag, '초록')
      const x = await m.addRow('하나', [many(tag, [red])])
      const y = await m.addRow('둘', [many(tag, [red, blue])])
      const z = await m.addRow('셋', [many(tag, [blue])])
      const tagBoard = await m.addView('board', '태그 보드', { groupBy: { property_id: tag } })
      const tagsNow = async () => {
        const rows = await m.rowsOf(m.db.defaultViewId)
        const label = (id) => (id === red ? '빨' : id === blue ? '파' : id === green ? '초' : '?')
        return [x, y, z].map((id) => (rows.find((r) => r.id === id)?.properties?.[tag]?.multi_select ?? []).map((o) => label(o.id)).sort().join('')).join()
      }
      const inColumn = (key, id) => `${column(key)} ${card('board', id)}`
      await open(m.db.id, tagBoard, `${inColumn(red, x)} [data-testid="db-card-check"]`)
      await clickSelector(`${inColumn(red, x)} [data-testid="db-card-check"]`)
      await clickSelector(`${inColumn(red, y)} [data-testid="db-card-check"]`)
      await clickSelector(`${inColumn(blue, z)} [data-testid="db-card-check"]`)
      await statusIs('3개 고름')
      drop = await lift(inColumn(red, y), bottom(green))
      await drop()
      const sorted = (list) => list.map((s) => [...s].sort().join('')).join()
      const expected = sorted(['초', '파초', '파초'])
      check('★ 다중 선택 — 끈 열(빨강)의 값은 떼고 더하기 · 끈 열에 없던 행은 더하기만', (await until(tagsNow, expected)), `${await tagsNow()} / ${expected}`)
      check('★ 다중 선택 — 화면의 초록 열에 셋', (await waitFor(`document.querySelectorAll('${column(green)} [data-testid="db-board-card"]').length === 3`, 10000))
        && (await waitFor(`!document.querySelector('${inColumn(red, x)}') && !!document.querySelector('${inColumn(blue, z)}')`, 10000)))

      // ── 하위 항목 트리 — 한 행만 ──
      const s = await makeDb('함께 끌기 트리')
      made.push(s.db.id)
      const p = await s.addRow('위')
      const q = await s.addRow('가운데')
      const r = await s.addRow('아래')
      await api('POST', `/data-sources/${s.db.dataSourceId}/sub-items`)
      await s.addRow('자식', [], { parent: p })
      const treeView = s.db.defaultViewId
      const topOrder = async () => (await s.rowsOf(treeView)).map((row) => row.title).join()
      await open(s.db.id, treeView, grip(r))
      await clickSelector(check_(q))
      await clickSelector(check_(r))
      await statusIs('2개 고름')
      drop = await lift(grip(r), above(p))
      state = await dragState()
      check('★ 하위 항목 트리 — 고른 것이 둘이어도 배지가 없다', state.faded === 0 && state.badge === '', JSON.stringify(state))
      await drop()
      check('★ 하위 항목 트리 — 끈 한 행만 옮겨진다', (await until(topOrder, '아래,위,가운데')) && (await statusIs('2개 고름')), `${await topOrder()} ${await status()}`)
    } finally {
      await mouse('mouseReleased', 1, 1, 0).catch(() => {})
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
