import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, snap, textRun,
    typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('여러 카드 고르기 (MR-2 · F-04-03 · F-04-04 · F-04-05)')) { try {
    // 목록 · 보드 · 갤러리의 여러 행(정본 [보강 MR-2]) — 상자 · Shift 범위(보드는 열 안) · 모두 · 묶는 값을 한 번에 · 같은 행의 카드 둘 ·
    // 끌기와 섞이지 않는다 · 더하기 · 빼기 · 뷰를 바꾸면 비운다 · 볼 수만 있는 사람. 자기 데이터 · 자기 뷰(API). E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `카드 고르기 ${stamp}`, privateTop: true })).body.database
    const addProp = async (name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).body.property.id
    const stateProp = await addProp('상태', 'select')
    const tagProp = await addProp('태그', 'multi_select')
    const whoProp = await addProp('담당', 'select')
    const option = async (prop, name) => (await api('POST', `/data-sources/${db.dataSourceId}/properties/${prop}/options`, { name })).body.option.id
    const todo = await option(stateProp, '할 일')
    const doing = await option(stateProp, '진행')
    const finished = await option(stateProp, '끝')
    const red = await option(tagProp, '빨강')
    const blue = await option(tagProp, '파랑')
    const whoA = await option(whoProp, '갑')
    const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const addRow = async (title, state, tags) => (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
      { propertyId: stateProp, value: { type: 'select', select: { id: state } } },
      { propertyId: tagProp, value: { type: 'multi_select', multi_select: tags.map((id) => ({ id })) } },
    ] })).body.row.id
    const rowA = await addRow('가 카드', todo, [red])
    const rowB = await addRow('나 카드', todo, [blue])
    const rowC = await addRow('다 카드', todo, [])
    const rowD = await addRow('라 카드', doing, [red, blue])
    const rowE = await addRow('마 카드', doing, [])
    await api('PATCH', `/pages/${rowA}`, { cover: { type: 'gallery', gallery: 'gradient_2' } })
    await api('PATCH', `/pages/${rowD}`, { cover: { type: 'gallery', gallery: 'solid_blue' } })
    const addView = async (type, name, extra = {}) => (await api('POST', `/databases/${db.id}/views`, { type, name, ...extra })).body.view.id
    const gallery = await addView('gallery', '갤러리')
    await api('PATCH', `/views/${gallery}`, { gallery: { cover: 'page_cover' } })
    const board = await addView('board', '보드', { groupBy: { property_id: stateProp } })
    // 묶는 속성을 숨긴 보드 — "속성 바꾸기" 에는 그래도 오른다
    await api('PATCH', `/views/${board}/columns/${stateProp}`, { visible: false })
    const tagBoard = await addView('board', '태그 보드', { groupBy: { property_id: tagProp } })
    const list = await addView('list', '목록')

    const serverRow = async (id) => ((await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows ?? []).find((r) => r.id === id)
    const stateOf = async (id) => (await serverRow(id))?.properties?.[stateProp]?.select?.id ?? null
    const tagsOf = async (id) => ((await serverRow(id))?.properties?.[tagProp]?.multi_select ?? []).map((o) => o.id).join()
    const until = async (read, want, ms = 10000) => {
      let got
      for (let waited = 0; waited <= ms; waited += 250) {
        got = await read()
        if (got === want) return true
        await sleep(250)
      }
      return false
    }

    const BAR = '[data-testid="db-bulk-bar"]'
    const status = () => evaluate(`document.querySelector('[data-testid="db-bulk-status"]')?.textContent ?? ''`)
    const statusIs = (text, ms = 8000) => waitFor(`document.querySelector('[data-testid="db-bulk-status"]')?.textContent === ${JSON.stringify(text)}`, ms)
    const noBar = () => waitFor(`!document.querySelector('${BAR}')`, 5000)
    const card = (kind, id) => `[data-testid="db-${kind}-card"][data-row-id="${id}"]`
    const check_ = (kind, id) => `${card(kind, id)} [data-testid="db-card-check"]`
    const column = (key) => `[data-testid="db-board-column"][data-group-key="${key}"]`
    const columnCards = (key) => `[...document.querySelectorAll('${column(key)} [data-testid="db-board-card"]')].map((c) => c.dataset.rowId).join()`
    const columnCount = (key) => `document.querySelector('${column(key)} [data-testid="db-board-count"]')?.textContent`
    /** 상자가 켜진 카드의 행 — 겹친 카드는 겹쳐 나온다. */
    const picked = () => evaluate(`[...document.querySelectorAll('[data-testid="db-card-check"]')].filter((b) => b.checked).map((b) => b.closest('[data-row-id]').dataset.rowId).join()`)
    const open = async (viewId, ready) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${viewId}` })
      await waitFor(`!!document.querySelector(${JSON.stringify(ready)})`, 15000)
      return waitHydrated(ready)
    }
    const shiftClick = async (sel) => {
      const box = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, modifiers: 8 })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 })
      await sleep(100)
    }
    const escape = async () => {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
      await sleep(100)
    }
    const rectOf = (sel) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`)
    const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && buttons === 0 ? 'none' : 'left', buttons, clickCount: 1 })
    /** `from` 의 가운데를 눌러 열 `toKey` 의 아래쪽에 놓는다. */
    const drag = async (from, toKey) => {
      const f = await rectOf(from)
      const t = await rectOf(column(toKey))
      const [sx, sy, tx, ty] = [f.x + f.w / 2, f.y + f.h / 2, t.x + t.w / 2, t.y + t.h - 8]
      await mouse('mouseMoved', sx, sy, 0)
      await mouse('mousePressed', sx, sy, 1)
      for (let i = 1; i <= 12; i += 1) {
        await mouse('mouseMoved', sx + ((tx - sx) * i) / 12, sy + ((ty - sy) * i) / 12, 1)
        await sleep(16)
      }
      await mouse('mouseReleased', tx, ty, 0)
      await sleep(300)
    }
    const choose = async (propertyId) => {
      await clickSelector('[data-testid="db-bulk-edit"]')
      await waitFor(`!!document.querySelector('[data-testid="db-bulk-property"]')`, 8000)
      return evaluate(`(() => {
          const s = document.querySelector('[data-testid="db-bulk-property"]')
          if (![...s.options].some((o) => o.value === ${JSON.stringify(propertyId)})) return false
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(propertyId)})
          s.dispatchEvent(new Event('change', { bubbles: true }))
          return true
        })()`)
    }
    const pickOption = async (name) => {
      await waitFor(`document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('[data-testid="db-bulk-panel"]')`, 8000)
      await typeText(name)
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
      await sleep(200)
    }
    const dark = async (on) => send('Emulation.setEmulatedMedia', { features: on ? [{ name: 'prefers-color-scheme', value: 'dark' }] : [] })
    try {
      // ── 갤러리 ──
      check('전제 — 갤러리에 카드 다섯 · 카드마다 상자 · 막대는 없다',
        (await open(gallery, check_('gallery', rowA))) && (await evaluate(`document.querySelectorAll('[data-testid="db-card-check"]').length === 5 && !document.querySelector('${BAR}')`)))
      const here = await evaluate('location.href')
      await clickSelector(check_('gallery', rowB))
      check('★ 상자를 누르면 "1개 고름" — 카드는 열리지 않는다', (await statusIs('1개 고름')) && (await evaluate('location.href')) === here && (await picked()) === rowB,
        `${await status()} ${await evaluate('location.href')}`)
      const paint = (id) => evaluate(`(() => { const s = getComputedStyle(document.querySelector('${card('gallery', id)}')); return s.backgroundColor + ' ' + s.borderTopColor })()`)
      check('★ 고른 카드만 바탕 · 테두리가 다르다', (await paint(rowB)) !== (await paint(rowC)) && (await paint(rowC)) === (await paint(rowE)), `${await paint(rowB)} / ${await paint(rowC)}`)
      await snap('gallery.png')
      await shiftClick(check_('gallery', rowD))
      check('★ Shift+클릭 — 카드 차례의 범위(나 · 다 · 라)', (await statusIs('3개 고름')) && (await picked()) === [rowB, rowC, rowD].join(), await picked())
      await clickSelector('[data-testid="db-bulk-all"]')
      check('★ "불러온 5개 모두"', (await statusIs('5개 고름')) && (await evaluate(`!document.querySelector('[data-testid="db-bulk-all"]')`)), await status())
      await escape()
      check('★ Esc — 고름이 풀린다', (await noBar()) && (await picked()) === '')
      await clickSelector(check_('gallery', rowC))
      await clickSelector(check_('gallery', rowE))
      await statusIs('2개 고름')
      await clickSelector('[data-testid="db-bulk-trash"]')
      check('★ 휴지통 — 두 카드가 사라지고 되돌리기가 선다',
        (await waitFor(`document.querySelectorAll('[data-testid="db-gallery-card"]').length === 3 && !!document.querySelector('[data-testid="db-bulk-undo"]')`, 12000)) && (await serverRow(rowC)) === undefined,
        await status())
      await clickSelector('[data-testid="db-bulk-undo"]')
      check('★ 되돌리기 — 새로고침 없이 카드 다섯', (await waitFor(`document.querySelectorAll('[data-testid="db-gallery-card"]').length === 5`, 15000)) && (await serverRow(rowC)) !== undefined)
      await clickSelector(check_('gallery', rowA))
      await statusIs('1개 고름')
      await clickSelector(`${card('gallery', rowB)} [data-testid="db-gallery-open"]`)
      check('★ 골라 둔 채 다른 카드의 제목을 누르면 전처럼 열린다', await waitFor(`location.href.includes('${rowB}')`, 10000), String(await evaluate('location.href')))

      // ── 보드 ──
      await open(board, check_('board', rowA))
      await clickSelector(check_('board', rowA))
      await shiftClick(check_('board', rowC))
      check('★ 보드 — 열 안의 범위(가 · 나 · 다)', (await statusIs('3개 고름')) && (await picked()) === [rowA, rowB, rowC].join(), await picked())
      await clickSelector('[data-testid="db-bulk-clear"]')
      await clickSelector(check_('board', rowA))
      await shiftClick(check_('board', rowE))
      check('★ 보드 — 다른 열에서 Shift+클릭하면 그 카드 하나만 더한다', (await statusIs('2개 고름')) && (await picked()) === [rowA, rowE].join(), await picked())
      await clickSelector('[data-testid="db-bulk-clear"]')
      await clickSelector(`${column(todo)} [data-testid="db-board-column-menu"]`)
      await clickSelector('[data-testid="db-board-select-all"]')
      check('★ 열 머리 메뉴 — 이 열의 카드 모두', (await statusIs('3개 고름')) && (await picked()) === [rowA, rowB, rowC].join(), await picked())
      await clickSelector('[data-testid="db-bulk-clear"]')
      await clickSelector(check_('board', rowA))
      await clickSelector(check_('board', rowD))
      await statusIs('2개 고름')
      await snap('board.png')
      await dark(true)
      await snap('board-dark.png')
      await dark(false)
      await clickSelector('[data-testid="db-bulk-clear"]')

      // 상자에서 시작한 끌기는 카드를 옮기지 않는다
      await drag(check_('board', rowB), finished)
      check('★ 상자를 누른 채 끌어도 카드는 움직이지 않는다', (await stateOf(rowB)) === todo && (await evaluate(columnCards(finished))) === '', `${await stateOf(rowB)} ${await evaluate(columnCards(finished))}`)
      if ((await evaluate(`!!document.querySelector('${BAR} [data-testid="db-bulk-clear"]')`))) await clickSelector('[data-testid="db-bulk-clear"]')

      // 고른 채 다른 카드를 끌면 그 한 장만
      await clickSelector(check_('board', rowA))
      await clickSelector(check_('board', rowB))
      await statusIs('2개 고름')
      await drag(card('board', rowC), finished)
      check('★ 고른 채 다른 카드를 끌면 그 한 장만 옮겨진다 · 고름은 남는다',
        (await until(() => stateOf(rowC), finished)) && (await stateOf(rowA)) === todo && (await stateOf(rowB)) === todo && (await statusIs('2개 고름')),
        `${await stateOf(rowC)} ${await status()}`)

      // 묶는 속성(이 뷰에서 숨겼다)을 한 번에
      const offered = await choose(stateProp)
      check('★ 숨긴 묶는 속성도 "속성 바꾸기" 에 오른다', offered === true)
      await pickOption('진행')
      check('★ 묶는 값을 바꾸면 고른 카드가 새 열로 간다 · 열의 수가 맞다(새로고침 없이)',
        (await waitFor(`${columnCards(doing)}.includes('${rowA}') && ${columnCards(doing)}.includes('${rowB}') && ${columnCards(todo)} === '' && ${columnCount(doing)} === '4' && ${columnCount(todo)} === '0'`, 15000))
          && (await stateOf(rowA)) === doing && (await stateOf(rowB)) === doing,
        String(await evaluate(`JSON.stringify([${columnCards(todo)}, ${columnCards(doing)}, ${columnCount(todo)}, ${columnCount(doing)}])`)))

      // ── 다중 선택으로 묶은 보드 · 더하기 · 빼기 ──
      await open(tagBoard, check_('board', rowD))
      await clickSelector(`${column(red)} ${check_('board', rowD)}`)
      check('★ 같은 행이 두 열에 서면 두 카드가 함께 골라지고 수는 하나다', (await statusIs('1개 고름')) && (await picked()) === [rowD, rowD].join(), `${await status()} ${await picked()}`)
      await clickSelector('[data-testid="db-bulk-clear"]')
      await clickSelector(check_('board', rowB))
      await clickSelector(check_('board', rowC))
      await statusIs('2개 고름')
      await choose(tagProp)
      await pickOption('빨강')
      check('방식은 셋이고 처음 값은 바꾸기', await evaluate(`[...document.querySelectorAll('[data-testid^="db-bulk-mode-"]')].map((r) => r.checked).join() === 'true,false,false'`))
      await clickSelector('[data-testid="db-bulk-mode-add"]')
      await clickSelector('[data-testid="db-bulk-apply"]')
      check('★ 더하기 — 있던 값 뒤에 붙는다(서버)', (await until(() => tagsOf(rowB), [blue, red].join())) && (await until(() => tagsOf(rowC), red)), `${await tagsOf(rowB)} / ${await tagsOf(rowC)}`)
      check('바뀐 수를 말하고 고름은 남는다', (await waitFor(`(document.querySelector('[data-testid="db-bulk-notice"]')?.textContent ?? '').includes('2개의 “태그”에 더했습니다')`, 8000)) && (await statusIs('2개 고름')),
        String(await evaluate(`document.querySelector('[data-testid="db-bulk-notice"]')?.textContent`)))
      await waitFor(`${columnCards(red)}.includes('${rowC}')`, 15000)
      await choose(tagProp)
      await pickOption('빨강')
      await clickSelector('[data-testid="db-bulk-mode-remove"]')
      await clickSelector('[data-testid="db-bulk-apply"]')
      check('★ 빼기 — 고른 것만 빠진다(서버)', (await until(() => tagsOf(rowB), blue)) && (await until(() => tagsOf(rowC), '')), `${await tagsOf(rowB)} / ${await tagsOf(rowC)}`)
      check('빼면 그 열에서 카드가 빠진다', await waitFor(`!${columnCards(red)}.includes('${rowB}') && !${columnCards(red)}.includes('${rowC}')`, 15000), String(await evaluate(columnCards(red))))

      // ── 목록 ──
      const LIST = (id) => `tbody tr[data-row-id="${id}"] [data-testid="db-row-check"]`
      await open(list, LIST(rowA))
      await clickSelector(LIST(rowA))
      await shiftClick(LIST(rowC))
      check('★ 목록 — 상자 · Shift 범위', (await statusIs('3개 고름')) && (await evaluate(`document.querySelectorAll('tbody tr[data-picked]').length`)) === 3, await status())
      await snap('list.png')
      await escape()
      check('★ 목록 — Esc 로 푼다', await noBar())
      await clickSelector(LIST(rowA))
      await clickSelector('[data-testid="db-bulk-all"]')
      check('★ 목록 — "불러온 5개 모두"', await statusIs('5개 고름'), await status())

      // ── 뷰를 바꾸면 비운다 ──
      await clickSelector(`[data-testid="db-view-tab"][data-view-id="${gallery}"]`)
      check('★ 다른 뷰로 옮기면 고름이 비고 막대가 없다',
        (await waitFor(`!!document.querySelector('[data-testid="db-gallery"]') && !document.querySelector('${BAR}')`, 15000)) && (await picked()) === '', await status())

      // ── 가로줄 · 덩이 — 고름과 막대는 함께 ──
      await api('PATCH', `/rows/${rowE}`, { cells: [{ propertyId: whoProp, value: { type: 'select', select: { id: whoA } } }] })
      const lanes = await addView('board', '가로줄', { groupBy: { property_id: stateProp } })
      await api('PATCH', `/views/${lanes}`, { subGroupBy: { property_id: whoProp } })
      await open(lanes, check_('board', rowE))
      await clickSelector(check_('board', rowE))
      await clickSelector(check_('board', rowD))
      check('★ 하위 그룹 보드 — 두 가로줄에서 고르면 막대 하나에 2개', (await statusIs('2개 고름')) && (await evaluate(`document.querySelectorAll('${BAR}').length === 1 && document.querySelectorAll('[data-testid="db-lane"]').length >= 2`)), await status())
      const sections = await addView('gallery', '묶은 갤러리', { groupBy: { property_id: stateProp } })
      await open(sections, check_('gallery', rowD))
      await clickSelector(check_('gallery', rowD))
      await clickSelector(check_('gallery', rowC))
      check('★ 그룹 갤러리 — 두 덩이에서 고르면 막대 하나에 2개', (await statusIs('2개 고름')) && (await evaluate(`document.querySelectorAll('${BAR}').length === 1 && document.querySelectorAll('[data-testid="db-group"]').length >= 2`)), await status())

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`카드 보기 ${stamp % 100000}`), 'member')
      const granted = await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await browseAs(viewer.token)
      const bare = []
      for (const [viewId, ready] of [[gallery, card('gallery', rowA)], [board, card('board', rowA)], [list, `tbody tr[data-row-id="${rowA}"]`]]) {
        await open(viewId, ready)
        bare.push(await evaluate(`!!document.querySelector(${JSON.stringify(ready)}) && !document.querySelector('[data-testid="db-card-check"], [data-testid="db-row-check"], [data-testid="db-board-column-menu"]')`))
      }
      check('★ 볼 수만 있는 사람 — 갤러리 · 보드 · 목록에 상자도 열 메뉴도 없다', granted.status === 200 && bare.join() === 'true,true,true', `${granted.status} ${bare.join()}`)
    } finally {
      await browseAs(session)
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
