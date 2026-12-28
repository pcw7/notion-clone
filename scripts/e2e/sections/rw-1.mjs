import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, textRun,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('행 메뉴 (RW-1)')) { try {
    // 표 · 목록 · 보드 · 갤러리의 행 메뉴(정본 [보강 RW-1]) — 표: 행 앞 ⋮⋮ → 복제(원본 바로 뒤) · 오른쪽 클릭 → 휴지통으로(사라지고 새로고침해도 없다 · 되돌리기) ·
    // 링크 복사(클립보드 쓰기 호출 · 거부되면 알린다) · 키보드(Shift+F10 → Esc 로 칸으로 돌아온다) · 열린 동안 그 행이 지워지면 닫힌다(ⓓ) ·
    // 보드: 카드 메뉴에 옮기기와 복제가 함께 · 갤러리: ··· → 휴지통으로 · 볼 수만 있는 사람에게는 복제 · 휴지통이 없다. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `행 메뉴 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const statusProp = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '상태', type: 'select' })).body.property.id
    const todo = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${statusProp}/options`, { name: '할 일' })).body.option.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const addRow = async (title) => (await api('POST', `/views/${view}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
      { propertyId: statusProp, value: { type: 'select', select: { id: todo } } },
    ] })).body.row.id
    const rowA = await addRow('가 행')
    const rowB = await addRow('나 행')
    const rowC = await addRow('다 행')
    const serverIds = async (viewId = view) => ((await api('GET', `/views/${viewId}/rows`)).body?.rows ?? []).map((r) => r.id)
    const rowIds = `[...document.querySelectorAll('tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId)`
    const TITLE = (id) => `tbody tr[data-row-id="${id}"] td[data-property-id="${titleProp}"]`
    const GRIP = (id) => `tbody tr[data-row-id="${id}"] [data-testid="db-row-grip"]`
    const MENU = '[data-testid="db-row-menu"]'
    const menuItems = () => evaluate(`[...document.querySelectorAll('${MENU} [role="menuitem"]')].map((e) => e.dataset.testid).join(' ')`)
    const activeId = () => evaluate(`document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.getAttribute('data-cell') ?? ''`)
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      await waitFor(`${rowIds}.length >= 3 && !!document.querySelector(${JSON.stringify(TITLE(rowA))})`, 15000)
      return waitHydrated(TITLE(rowA))
    }
    const rightClick = async (sel) => {
      const box = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'right', buttons: 2, clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'right', buttons: 0, clickCount: 1 })
      return box
    }
    const keyPress = async (key, code, vk, modifiers = 0) => {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
    }
    const fakeClipboard = (mode) => evaluate(`(() => {
        window.__copied = null
        ${mode === 'ok' ? '' : 'document.execCommand = () => false'}
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => ${mode === 'ok' ? '{ window.__copied = t; return Promise.resolve() }' : 'Promise.reject(new Error("denied"))'} } })
        return true
      })()`)

    // ── 표 ──
    check('전제 — 표에 행 셋', await open(), JSON.stringify(await evaluate(rowIds)))
    // ⋮⋮ → 메뉴: 항목 일곱(위 · 아래에 행 추가는 IR-1) · 첫 항목에 포커스 · role
    await clickSelector(GRIP(rowB))
    check('★ 표 — 행 앞 ⋮⋮ 를 누르면 메뉴가 서고 항목이 열기 · 사이드 피크 · 위 · 아래에 행 추가 · 복제 · 링크 복사 · 휴지통 순이다',
      (await waitFor(`!!document.querySelector('${MENU}[role="menu"]')`, 8000)) && (await waitFor(`document.querySelectorAll('${MENU} [role="menuitem"]').length === 7`, 8000))
        && (await menuItems()) === 'db-row-menu-open db-row-menu-peek db-row-menu-insert-above db-row-menu-insert-below db-row-menu-duplicate db-row-menu-copy-link db-row-menu-trash', await menuItems())
    check('열면 첫 항목에 포커스가 있다 · ↓ 로 다음 항목으로 간다',
      (await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-row-menu-open'`, 3000))
        && (await (async () => { await keyPress('ArrowDown', 'ArrowDown', 40); return waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-row-menu-peek'`, 3000) })()),
      await activeId())
    // Esc → 닫히고 포커스가 연 단추로
    await keyPress('Escape', 'Escape', 27)
    check('★ Esc 는 메뉴를 닫고 포커스를 연 ⋮⋮ 단추로 돌려준다',
      (await waitFor(`!document.querySelector('${MENU}')`, 3000)) && (await waitFor(`document.activeElement === document.querySelector(${JSON.stringify(GRIP(rowB))})`, 3000)),
      await activeId())

    // 복제 — 사본이 원본 바로 뒤
    await clickSelector(GRIP(rowB))
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-duplicate"]')`, 8000)
    await clickSelector('[data-testid="db-row-menu-duplicate"]')
    check('★ 표 — 메뉴의 "복제" → 사본이 원본(나) 바로 뒤에 선다', await waitFor(`${rowIds}.length === 4`, 10000), JSON.stringify(await evaluate(rowIds)))
    const ids = await evaluate(rowIds)
    const copyId = ids[2]
    check('사본은 새 행이고 서버의 차례와 같다 · 메뉴는 닫혔다',
      ids[0] === rowA && ids[1] === rowB && ids[3] === rowC && copyId !== rowB && (await serverIds()).join() === ids.join() && !(await evaluate(`!!document.querySelector('${MENU}')`)),
      JSON.stringify([ids, await serverIds()]))

    // 오른쪽 클릭 → 휴지통으로
    await rightClick(TITLE(rowC))
    check('★ 표 — 행의 오른쪽 클릭이 같은 메뉴를 연다 · 칸이 편집으로 열리지 않았다',
      (await waitFor(`!!document.querySelector('${MENU}')`, 8000)) && !(await evaluate(`!!document.querySelector('td[data-editing]')`)), await menuItems())
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-trash"]')`, 5000)
    await clickSelector('[data-testid="db-row-menu-trash"]')
    check('★ 표 — "휴지통으로" → 행이 사라지고 서버에도 없다 · "되돌리기" 안내가 선다',
      (await waitFor(`${rowIds}.length === 3 && !${rowIds}.includes(${JSON.stringify(rowC)})`, 10000)) && !(await serverIds()).includes(rowC)
        && (await waitFor(`!!document.querySelector('[data-testid="db-row-undo"]')`, 5000)),
      JSON.stringify([await evaluate(rowIds), await serverIds()]))
    await open()
    check('새로고침해도 지운 행이 없다', !(await evaluate(rowIds)).includes(rowC), JSON.stringify(await evaluate(rowIds)))
    // 되돌리기 — 지우고 곧바로
    await rightClick(TITLE(rowA))
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-trash"]')`, 8000)
    await clickSelector('[data-testid="db-row-menu-trash"]')
    await waitFor(`!!document.querySelector('[data-testid="db-row-undo"]')`, 8000)
    await clickSelector('[data-testid="db-row-undo"]')
    check('★ 표 — "되돌리기" → 행이 제자리(맨 앞)로 돌아오고 서버에도 있다 · 안내가 사라진다',
      (await waitFor(`${rowIds}[0] === ${JSON.stringify(rowA)}`, 12000)) && (await serverIds()).includes(rowA) && !(await evaluate(`!!document.querySelector('[data-testid="db-row-trashed"]')`)),
      JSON.stringify([await evaluate(rowIds), await serverIds()]))

    // 링크 복사 — 클립보드 쓰기 호출
    await fakeClipboard('ok')
    await clickSelector(GRIP(rowB))
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-copy-link"]')`, 8000)
    await clickSelector('[data-testid="db-row-menu-copy-link"]')
    check('★ 링크 복사 — 클립보드에 그 행 페이지의 주소를 썼다 · 복사했다고 알린다',
      (await waitFor(`window.__copied === ${JSON.stringify(`${BASE}/w/${workspaceId}/${rowB}`)}`, 5000)) && (await waitFor(`(document.querySelector('[data-testid="db-notice"]')?.textContent ?? '').includes('복사했습니다')`, 5000)),
      String(await evaluate('window.__copied')))
    // 거부되면 조용히 넘어가지 않는다
    await fakeClipboard('deny')
    await clickSelector(GRIP(rowB))
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-copy-link"]')`, 8000)
    await clickSelector('[data-testid="db-row-menu-copy-link"]')
    check('★ 클립보드가 거부되면 오류로 알린다(조용히 넘어가지 않는다)',
      await waitFor(`(document.querySelector('[data-testid="db-error"]')?.textContent ?? '').includes('복사하지 못했습니다')`, 5000),
      String(await evaluate(`document.querySelector('[data-testid="db-error"]')?.textContent`)))

    // 열기 · 사이드 피크로 열기
    await clickSelector(GRIP(rowB))
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-peek"]')`, 8000)
    await clickSelector('[data-testid="db-row-menu-peek"]')
    check('★ 사이드 피크로 열기 → 데이터베이스 화면의 ?peek= 이고 피크 패널이 선다',
      (await waitFor(`location.search.includes('peek=${rowB}') && !!document.querySelector('[data-testid="row-peek"]')`, 15000)), String(await evaluate('location.href')))
    await open()
    await clickSelector(GRIP(rowB))
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-open"]')`, 8000)
    await clickSelector('[data-testid="db-row-menu-open"]')
    check('열기 → 행 페이지(전체 페이지)로 간다', await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}/${rowB}`)}`, 15000), String(await evaluate('location.pathname')))

    // 키보드 — 칸을 고르고 Shift+F10 → 메뉴 → Esc → 포커스가 그 칸으로
    await open()
    await clickSelector(TITLE(rowA))
    await keyPress('F10', 'F10', 121, 8)
    check('★ 키보드 — 칸을 고르고 Shift+F10 → 행 메뉴가 서고 첫 항목에 포커스',
      (await waitFor(`!!document.querySelector('${MENU}')`, 8000)) && (await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-row-menu-open'`, 4000)), await activeId())
    await sleep(900)
    check('키로 연 메뉴가 뒤따르는 contextmenu 사건으로 두 번 서지 않는다', (await evaluate(`document.querySelectorAll('${MENU}').length`)) === 1)
    await keyPress('Escape', 'Escape', 27)
    check('★ Esc → 닫히고 포커스가 그 칸으로 돌아온다(선택도 그대로)',
      (await waitFor(`!document.querySelector('${MENU}')`, 3000)) && (await waitFor(`document.activeElement === document.querySelector(${JSON.stringify(TITLE(rowA))})`, 3000)), await activeId())
    await keyPress('ContextMenu', 'ContextMenu', 93)
    check('메뉴 키로도 열린다', await waitFor(`!!document.querySelector('${MENU}')`, 8000))
    await keyPress('Escape', 'Escape', 27)
    await waitFor(`!document.querySelector('${MENU}')`, 3000)

    // ⓓ 열려 있는 동안 그 행이 서버 델타로 사라지면 닫힌다
    await clickSelector(GRIP(rowB))
    await waitFor(`!!document.querySelector('${MENU}')`, 8000)
    const gone = await api('DELETE', `/rows/${rowB}`)
    check('★ 메뉴가 열린 동안 그 행이 (다른 사람에게) 지워지면 메뉴가 닫힌다 · 행도 사라진다',
      gone.status === 200 && (await waitFor(`!document.querySelector('${MENU}') && !${rowIds}.includes(${JSON.stringify(rowB)})`, 20000)), JSON.stringify(await evaluate(rowIds)))

    // ── 보드 ──
    const board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '보드' })).body.view
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${board.id}` })
    const CARD_MENU = (id) => `[data-testid="db-board-card"][data-row-id="${id}"] [data-testid="db-card-move"]`
    const cardIds = `[...document.querySelectorAll('[data-testid="db-board-card"]')].map((c) => c.dataset.rowId)`
    // 남은 카드: 가 행(맨 앞) · 나 행의 사본(위에서 지운 것은 나 행 · 다 행)
    await waitFor(`${cardIds}.length === 2`, 15000)
    await waitHydrated(CARD_MENU(rowA))
    await clickUntil(CARD_MENU(rowA), `!!document.querySelector('${MENU}')`)
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-duplicate"]')`, 8000)
    check('★ 보드 — 카드 메뉴에 옮기기(같은 열 · 다른 열)와 행 메뉴(열기 · 복제 · 링크 복사 · 휴지통)가 함께 있다',
      (await evaluate(`!!document.querySelector('[data-testid="db-card-move-menu"]')`)) && (await evaluate(`document.querySelectorAll('${MENU} [role="menuitem"]').length`)) >= 4
        && (await menuItems()).includes('db-card-move-down') && (await menuItems()).includes('db-row-menu-duplicate') && (await menuItems()).includes('db-row-menu-trash'),
      await menuItems())
    await clickSelector('[data-testid="db-row-menu-duplicate"]')
    check('★ 보드 — 복제 → 사본 카드가 같은 열의 원본(가) 바로 뒤에 선다',
      await waitFor(`(() => { const ids = ${cardIds}; return ids.length === 3 && ids[0] === ${JSON.stringify(rowA)} && ids[2] === ${JSON.stringify(copyId)} })()`, 10000),
      JSON.stringify(await evaluate(cardIds)))
    const boardCopy = (await evaluate(cardIds))[1]
    check('사본은 서버에도 있고 서버의 차례도 같다(원본 · 사본 · 나 행의 사본)',
      boardCopy !== rowA && boardCopy !== copyId && (await serverIds()).join() === [rowA, boardCopy, copyId].join(), JSON.stringify(await serverIds()))

    // ── 갤러리 ──
    const gallery = (await api('POST', `/databases/${db.id}/views`, { type: 'gallery', name: '갤러리' })).body.view
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${gallery.id}` })
    const galleryIds = `[...document.querySelectorAll('[data-testid="db-gallery-card"]')].map((c) => c.dataset.rowId)`
    const GMENU = (id) => `[data-testid="db-gallery-card"][data-row-id="${id}"] [data-testid="db-gallery-menu"]`
    await waitFor(`${galleryIds}.length === 3`, 15000)
    await waitHydrated(GMENU(rowA))
    await clickUntil(GMENU(rowA), `!!document.querySelector('${MENU}')`)
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-trash"]')`, 8000)
    await clickSelector('[data-testid="db-row-menu-trash"]')
    check('★ 갤러리 — ··· → 휴지통으로 → 카드가 사라지고 서버에도 없다',
      (await waitFor(`${galleryIds}.length === 2 && !${galleryIds}.includes(${JSON.stringify(rowA)})`, 10000)) && !(await serverIds()).includes(rowA), JSON.stringify([await evaluate(galleryIds), await serverIds()]))

    // ── 볼 수만 있는 사람 ──
    const viewer = await joinAs(workspaceId, await createUser(`행 메뉴 보기 ${stamp % 100000}`), 'member')
    const granted = await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
    try {
      await browseAs(viewer.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      const anyRow = (await serverIds())[0] ?? rowC
      await waitFor(`${rowIds}.length >= 1`, 15000)
      const TRIGGER = `tbody tr[data-row-id] [data-testid="db-row-menu-trigger"]`
      await waitHydrated(TRIGGER)
      await clickUntil(TRIGGER, `!!document.querySelector('${MENU}')`)
      await waitFor(`document.querySelectorAll('${MENU} [role="menuitem"]').length >= 2`, 8000)
      check('★ 볼 수만 있는 사람의 표 메뉴에는 복제 · 휴지통이 없다(열기 · 사이드 피크 · 링크 복사만)',
        granted.status === 200 && (await menuItems()) === 'db-row-menu-open db-row-menu-peek db-row-menu-copy-link', `${granted.status} ${await menuItems()} ${anyRow}`)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${board.id}` })
      await waitFor(`${cardIds}.length >= 1`, 15000)
      const firstCardMenu = `[data-testid="db-board-card"] [data-testid="db-card-move"]`
      await waitHydrated(firstCardMenu)
      await clickUntil(firstCardMenu, `!!document.querySelector('${MENU}')`)
      await waitFor(`document.querySelectorAll('${MENU} [role="menuitem"]').length >= 2`, 8000)
      check('볼 수만 있는 사람의 보드 카드 메뉴에도 복제 · 휴지통이 없다', !(await menuItems()).includes('db-row-menu-duplicate') && !(await menuItems()).includes('db-row-menu-trash'), await menuItems())
    } finally {
      await browseAs(session)
      // 이 절이 만든 개인 데이터베이스를 치운다 — 뒤 절이 개인 섹션이 비었다고 기대할 수 있다(FX-8).
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
