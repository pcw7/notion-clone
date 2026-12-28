import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, key, openTab, rect, sectionIf, sectionThrew, send, session,
    snap, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('행 사이에 새 행 (IR-1 · F-04-02)')) { try {
    // 행 메뉴의 "위에 · 아래에 행 추가"(정본 §3.5 [보강 IR-1]) — 그 자리에 그려지고 제목이 편집된다 · 새로고침해도 같은 자리 · 둘째 탭이 따라온다 ·
    // 키보드(Shift+F10) · 거절되면 까닭과 포커스 · 묶인 표 · 펴진 하위 항목 트리 · 목록 · 정렬이 걸리면 · 볼 수만 있으면 항목이 없다 · 390px.
    // 사진은 E2E_PHOTOS 폴더가 주어졌을 때만. 자기 데이터를 만든다.
    const stamp = Date.now()
    const made = []
    const newDb = async (name) => {
      const db = (await api('POST', '/databases', { name: `${name} ${stamp}`, privateTop: true })).body.database
      made.push(db.id)
      const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const addRow = async (title, cells = []) => (await api('POST', `/views/${db.defaultViewId}/rows`, {
        cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }, ...cells],
      })).body.row.id
      return { db, view: db.defaultViewId, titleProp, addRow }
    }
    const ROWS = `[...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')]`
    // "제목:깊이" 를 화면의 차례로
    const shownExpr = `${ROWS}.map((tr) => (tr.querySelector('[data-testid="db-row-title"]')?.textContent ?? '') + ':' + (tr.dataset.depth ?? '-')).join(' ')`
    const shown = () => evaluate(shownExpr)
    const shownIs = (expected, ms = 12000) => waitFor(`${shownExpr} === ${JSON.stringify(expected)} && !document.querySelector('[data-testid="db-table"][aria-busy]')`, ms)
    const GRIP = (id) => `tbody tr[data-row-id="${id}"] [data-testid="db-row-grip"]`
    const MENU = '[data-testid="db-row-menu"]'
    const ITEM = (side) => `[data-testid="db-row-menu-insert-${side}"]`
    const menuItems = () => evaluate(`[...document.querySelectorAll('${MENU} [role="menuitem"]')].map((e) => e.dataset.testid.replace('db-row-menu-', '')).join(' ')`)
    const activeName = () => evaluate(`(document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? '') + '@' + (document.activeElement?.closest('tr')?.dataset.rowId ?? '')`)
    // 지금 편집 중인 제목 칸의 행 — 없으면 ''
    const editingRow = () => evaluate(`document.activeElement?.matches('[data-testid="db-cell-input"]') ? (document.activeElement.closest('tr')?.dataset.rowId ?? '') : ''`)
    const open = async (dbId, view, firstRow) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}?v=${view}` })
      await waitFor(`!!document.querySelector(${JSON.stringify(GRIP(firstRow))})`, 20000)
      return waitHydrated(GRIP(firstRow), 20000)
    }
    /** 손잡이로 메뉴를 열고 그 항목을 누른다 → 새 행의 제목 편집이 선 행 id('' 면 서지 않았다). */
    const insert = async (anchor, side) => {
      const before = await evaluate(`${ROWS}.map((tr) => tr.dataset.rowId)`)
      await clickSelector(GRIP(anchor))
      await waitFor(`!!document.querySelector(${JSON.stringify(ITEM(side))})`, 8000)
      await waitHydrated(ITEM(side))
      await clickSelector(ITEM(side))
      await waitFor(`${ROWS}.length === ${before.length + 1} && document.activeElement?.matches('[data-testid="db-cell-input"]')`, 12000)
      const id = await editingRow()
      return before.includes(id) ? '' : id
    }
    const rightClick = async (sel) => {
      const box = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'right', buttons: 2, clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'right', buttons: 0, clickCount: 1 })
    }
    const keyPress = async (name, code, vk, modifiers = 0) => {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
    }
    // 메뉴가 서지 않았을 때 왜인지 — 그 칸이 있는가 · 그 점의 맨 위 요소 · 지금 포커스
    const why = async (sel) => JSON.stringify({ menu: await menuItems(), active: await activeName(), at: await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return '칸 없음'
        const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { y: Math.round(r.y), h: innerHeight, top: (top?.outerHTML ?? '').slice(0, 120), rows: ${ROWS}.length } })()`) })
    const nameRow = async (title) => {
      await typeText(title)
      await key('Enter')
    }

    try {
      // ── 평평한 표 ──
      const flat = await newDb('행 사이')
      const [ga, na, da] = [await flat.addRow('가'), await flat.addRow('나'), await flat.addRow('다')]
      const serverOrder = async () => ((await api('GET', `/views/${flat.view}/rows`)).body?.rows ?? []).map((r) => r.id)
      check('전제 — 표에 행 셋', (await open(flat.db.id, flat.view, da)) && (await shownIs('가:- 나:- 다:-')), await shown())
      const tab = await openTab(`${BASE}/w/${workspaceId}/db/${flat.db.id}?v=${flat.view}`)
      let tabReady = false
      try {
        tabReady = await tab.waitFor(`${shownExpr} === '가:- 나:- 다:-'`, 20000)
        await send('Page.bringToFront')
        await sleep(1500) // 둘째 탭의 실시간 구독이 서야 뒤의 변경이 간다

        await clickSelector(GRIP(na))
        await waitFor(`!!document.querySelector(${JSON.stringify(ITEM('above'))})`, 8000)
        check('★ 행 메뉴 — "복제" 바로 위에 위에 · 아래에 행 추가', (await menuItems()) === 'open peek insert-above insert-below duplicate copy-link trash', await menuItems())
        await snap('ir1-menu.png')
        await keyPress('Escape', 'Escape', 27)

        const above = await insert(na, 'above')
        await snap('ir1-editing.png')
        check('★ "위에 행 추가" — 나의 위에 서고 그 제목 칸이 편집 상태다', above !== '' && (await evaluate(`${ROWS}.map((tr) => tr.dataset.rowId)`)).join() === [ga, above, na, da].join(),
          JSON.stringify([above, await shown(), await activeName()]))
        await nameRow('위')
        const below = await insert(na, 'below')
        await nameRow('아래')
        check('★ "아래에 행 추가" — 나의 아래에 선다', below !== '' && (await shownIs('가:- 위:- 나:- 아래:- 다:-')), await shown())
        const order = [ga, above, na, below, da].join()
        check('서버의 차례가 화면과 같다', (await serverOrder()).join() === order, JSON.stringify(await serverOrder()))
        check('★ 둘째 탭이 새로고침 없이 같은 자리로 따라온다', tabReady && (await tab.waitFor(`${shownExpr} === '가:- 위:- 나:- 아래:- 다:-'`, 20000)),
          JSON.stringify([tabReady, await tab.evaluate(shownExpr)]))
      } finally {
        await tab.close?.()
        await send('Page.bringToFront')
      }
      await send('Page.reload', {})
      check('★ 새로고침해도 같은 자리', await shownIs('가:- 위:- 나:- 아래:- 다:-', 20000), await shown())

      // 키보드만 — 칸을 고르고 Shift+F10 → ↓ 로 "아래에 행 추가" → Enter
      await waitHydrated(GRIP(da), 20000)
      const TITLE = (id) => `tbody tr[data-row-id="${id}"] td[data-property-id="${flat.titleProp}"]`
      await clickSelector(TITLE(ga))
      await keyPress('F10', 'F10', 121, 8)
      const menuUp = await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-row-menu-open'`, 8000)
      for (let i = 0; i < 6; i += 1) {
        if (await evaluate(`document.activeElement?.getAttribute('data-testid') === 'db-row-menu-insert-below'`)) break
        await keyPress('ArrowDown', 'ArrowDown', 40)
      }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
      await waitFor(`${ROWS}.length === 6 && document.activeElement?.matches('[data-testid="db-cell-input"]')`, 12000)
      const keyed = await editingRow()
      await nameRow('키')
      check('★ 키보드만 — Shift+F10 → "아래에 행 추가" → 새 행의 제목을 바로 친다', menuUp && keyed !== '' && (await shownIs('가:- 키:- 위:- 나:- 아래:- 다:-')),
        JSON.stringify([menuUp, keyed, await shown(), await activeName()]))

      // 거절 — 까닭을 말하고 포커스는 손잡이로
      await evaluate(`(() => { window.__ir1 ??= window.fetch; window.fetch = (u, o) => (o?.method === 'POST' && String(u).endsWith('/rows'))
          ? Promise.resolve(new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { 'content-type': 'application/json' } }))
          : window.__ir1(u, o) })()`)
      await clickSelector(GRIP(na))
      await waitFor(`!!document.querySelector(${JSON.stringify(ITEM('above'))})`, 8000)
      await clickSelector(ITEM('above'))
      const told = await waitFor(`(document.querySelector('[data-testid="db-error"]')?.textContent ?? '') !== ''`, 8000)
      check('★ 거절되면 까닭을 말하고 행은 늘지 않으며 포커스는 손잡이에 남는다',
        told && (await evaluate(`${ROWS}.length`)) === 6 && (await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(GRIP(na))})`)),
        JSON.stringify([told, await evaluate(`document.querySelector('[data-testid="db-error"]')?.textContent ?? null`), await activeName()]))
      await evaluate(`window.fetch = window.__ir1`)

      // 390px — 메뉴가 화면 안에 서고 넣어진다
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await open(flat.db.id, flat.view, da)
        await rightClick(TITLE(da))
        await waitFor(`!!document.querySelector(${JSON.stringify(ITEM('below'))})`, 8000)
        const box = await rect(MENU)
        await clickSelector(ITEM('below'))
        const added = await waitFor(`${ROWS}.length === 7 && document.activeElement?.matches('[data-testid="db-cell-input"]')`, 12000)
        check('390px — 메뉴가 화면 안에 서고 "아래에 행 추가" 가 된다', box !== null && box.x >= 0 && box.x + box.w <= 390.5 && added, JSON.stringify({ box, added }))
        await key('Escape')
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }

      // ── 목록 ──
      const list = (await api('POST', `/databases/${flat.db.id}/views`, { type: 'list', name: '목록' })).body.view.id
      await open(flat.db.id, list, da)
      const listBefore = await evaluate(`${ROWS}.map((tr) => tr.dataset.rowId)`)
      const inList = await insert(da, 'above')
      const listExpected = [...listBefore.slice(0, listBefore.indexOf(da)), inList, ...listBefore.slice(listBefore.indexOf(da))].join()
      await key('Escape')
      await send('Page.reload', {})
      check('★ 목록 뷰 — "위에 행 추가" 가 그 자리에 서고 새로고침해도 같다',
        inList !== '' && (await waitFor(`${ROWS}.map((tr) => tr.dataset.rowId).join() === ${JSON.stringify(listExpected)}`, 20000)),
        JSON.stringify([inList, listExpected, await evaluate(`${ROWS}.map((tr) => tr.dataset.rowId).join()`)]))

      // ── 정렬이 걸리면 항목이 없다 ──
      await api('PATCH', `/views/${flat.view}`, { sorts: [{ property_id: flat.titleProp, direction: 'asc' }] })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${flat.db.id}?v=${flat.view}` })
      await waitFor(`${ROWS}.length >= 6 && !document.querySelector('[data-testid="db-row-grip"]')`, 20000)
      await waitHydrated(TITLE(da), 20000)
      await rightClick(TITLE(da))
      await waitFor(`!!document.querySelector('${MENU} [role="menuitem"]')`, 8000)
      await waitFor(`document.querySelectorAll('${MENU} [role="menuitem"]').length >= 4`, 8000)
      check('★ 정렬이 걸린 표의 행 메뉴에는 위에 · 아래에 행 추가가 없다(복제는 있다)', (await menuItems()) === 'open peek duplicate copy-link trash', await why(TITLE(da)))
      await keyPress('Escape', 'Escape', 27)
      await api('PATCH', `/views/${flat.view}`, { sorts: [] })

      // ── 요청의 모양 ──
      const count = (await serverOrder()).length
      const refused = []
      for (const body of [{ place: { rowId: 'x', side: 'above' } }, { place: { rowId: da, side: 'left' } }, { place: null }, { place: { rowId: da, side: 'above' }, parent: ga }]) {
        refused.push((await api('POST', `/views/${flat.view}/rows`, body)).status)
      }
      check('자리의 모양이 틀리거나 부모와 함께 오면 400 이고 행이 생기지 않는다', refused.join() === '400,400,400,400' && (await serverOrder()).length === count, JSON.stringify(refused))

      // ── 본문 안의 표 ──
      const page = (await api('POST', '/pages', { title: `행 사이 본문 ${stamp}`, privateTop: true })).body.page.id
      made.push(page)
      const inline = (await api('POST', `/pages/${page}/databases`, { name: `본문 표 ${stamp}` })).body.database
      const inlineTitle = (await api('GET', `/views/${inline.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const inlineRow = async (title) => (await api('POST', `/views/${inline.defaultViewId}/rows`, { cells: [{ propertyId: inlineTitle, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
      const [i1, i2] = [await inlineRow('하나'), await inlineRow('둘')]
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitHydrated(GRIP(i2), 20000)
      const inBody = await insert(i2, 'above')
      await nameRow('사이')
      const drawn = await shownIs('하나:- 사이:- 둘:-')
      await send('Page.reload', {})
      check('★ 본문 안의 표에서도 그 자리에 서고 제목을 바로 치며 새로고침해도 같다', inBody !== '' && drawn && (await shownIs('하나:- 사이:- 둘:-', 20000)),
        JSON.stringify([inBody, drawn, await shown(), i1]))

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`행 사이 보기 ${stamp % 100000}`), 'member')
      await api('POST', `/pages/${flat.db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      try {
        await browseAs(viewer.token)
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${flat.db.id}?v=${flat.view}` })
        await waitFor(`!!document.querySelector(${JSON.stringify(TITLE(da))})`, 20000)
        await waitHydrated(TITLE(da), 20000)
        await rightClick(TITLE(da))
        await waitFor(`document.querySelectorAll('${MENU} [role="menuitem"]').length >= 2`, 8000)
        check('★ 볼 수만 있는 사람 — 위에 · 아래에 행 추가가 없다', (await menuItems()) === 'open peek copy-link', await why(TITLE(da)))
      } finally {
        await browseAs(session)
      }

      // ── 묶인 표 ──
      const grouped = await newDb('행 사이 묶음')
      const kind = (await api('POST', `/data-sources/${grouped.db.dataSourceId}/properties`, { name: '종류', type: 'select' })).body.property.id
      const option = async (name) => (await api('POST', `/data-sources/${grouped.db.dataSourceId}/properties/${kind}/options`, { name })).body.option.id
      const [x, y] = [await option('가군'), await option('나군')]
      const of = (id) => [{ propertyId: kind, value: { type: 'select', select: { id } } }]
      const [g1, g2, h1] = [await grouped.addRow('a', of(x)), await grouped.addRow('b', of(x)), await grouped.addRow('z', of(y))]
      await api('PATCH', `/views/${grouped.view}`, { groupBy: { property_id: kind } })
      const groupsExpr = `[...document.querySelectorAll('[data-testid="db-group"]')].map((g) => [...g.querySelectorAll('tbody tr[data-row-id]')].map((tr) => tr.querySelector('[data-testid="db-row-title"]')?.textContent ?? '').join('')).filter((s) => s !== '').join('|')`
      await open(grouped.db.id, grouped.view, h1)
      await clickSelector(GRIP(g2))
      await waitFor(`!!document.querySelector(${JSON.stringify(ITEM('above'))})`, 8000)
      await clickSelector(ITEM('above'))
      await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 12000)
      await nameRow('n')
      const inGroup = await waitFor(`${groupsExpr} === 'anb|z'`, 12000)
      await send('Page.reload', {})
      check('★ 묶인 표 — 그 그룹 안의 그 자리에 서고(그룹의 값) 새로고침해도 같다', inGroup && (await waitFor(`${groupsExpr} === 'anb|z'`, 20000)),
        JSON.stringify([inGroup, await evaluate(groupsExpr), g1]))

      // ── 하위 항목 트리 ──
      const tree = await newDb('행 사이 하위')
      const parent = await tree.addRow('부')
      const next = await tree.addRow('끝')
      const sub = (await api('POST', `/data-sources/${tree.db.dataSourceId}/sub-items`)).body
      const child = async (title) => {
        const id = (await api('POST', `/views/${tree.view}/rows`, { parent, cells: [{ propertyId: tree.titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
        return id
      }
      const [c1, c2] = [await child('자1'), await child('자2')]
      const TOGGLE = `tr[data-row-id="${parent}"] [data-testid="db-subitem-toggle"]`
      const unfold = async () => {
        await waitHydrated(TOGGLE, 20000)
        if (!(await evaluate(`!!document.querySelector(${JSON.stringify(GRIP(c2))})`))) await clickSelector(TOGGLE)
        return waitFor(`!!document.querySelector(${JSON.stringify(GRIP(c2))})`, 12000)
      }
      await open(tree.db.id, tree.view, next)
      check('전제 — 트리가 펴졌다', (await unfold()) && (await shownIs('부:0 자1:1 자2:1 끝:0')), await shown())
      const afterTree = await insert(parent, 'below')
      await nameRow('뒤')
      check('★ 펴진 부모의 "아래" 는 자손 뒤의 같은 단계', afterTree !== '' && (await shownIs('부:0 자1:1 자2:1 뒤:0 끝:0')), await shown())
      const inner = await insert(c2, 'above')
      await nameRow('사이')
      check('★ 하위 항목의 "위" 는 같은 부모의 하위 항목', inner !== '' && (await shownIs('부:0 자1:1 사이:1 자2:1 뒤:0 끝:0')), await shown())
      const stored = (await api('GET', `/rows/${inner}/relations/${sub.parentPropertyId}`)).body
      check('★ 서버에서도 부모가 그 행이다', stored?.items?.[0]?.id === parent, JSON.stringify([stored?.items, c1]))
      await send('Page.reload', {})
      check('★ 새로고침하고 다시 펴도 같은 자리', (await waitFor(`!!document.querySelector(${JSON.stringify(GRIP(next))})`, 20000)) && (await unfold()) && (await shownIs('부:0 자1:1 사이:1 자2:1 뒤:0 끝:0')), await shown())
    } finally {
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
