import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, snap,
    textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('표의 여러 행 선택 (MR-1 · F-04-02)')) { try {
    // 표의 여러 행(정본 [보강 MR-1]) — 고르기(하나 · Shift 범위 · 모두 · 키보드) · 속성 바꾸기(글 · 선택 · 체크박스) · 복제 · 휴지통과 되돌리기 ·
    // 남이 지운 행은 고름에서 빠진다 · 접은 그룹의 행은 범위에 들지 않는다 · 뷰를 바꾸면 비운다 · 볼 수만 있는 사람에게는 상자가 없다.
    // 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `여러 행 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const addProp = async (name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).body.property.id
    const statusProp = await addProp('상태', 'select')
    const memoProp = await addProp('메모', 'rich_text')
    const doneProp = await addProp('완료', 'checkbox')
    const option = async (name) => (await api('POST', `/data-sources/${db.dataSourceId}/properties/${statusProp}/options`, { name })).body.option.id
    const optTodo = await option('할 일')
    const optDoing = await option('진행')
    const optDone = await option('끝')
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const addRow = async (title, status) => (await api('POST', `/views/${view}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
      { propertyId: statusProp, value: { type: 'select', select: { id: status } } },
    ] })).body.row.id
    const rowA = await addRow('가 행', optTodo)
    const rowB = await addRow('나 행', optTodo)
    const rowC = await addRow('다 행', optDoing)
    const rowD = await addRow('라 행', optDone)
    await addRow('마 행', optDone)
    const serverIds = async () => ((await api('GET', `/views/${view}/rows`)).body?.rows ?? []).map((r) => r.id)
    const rowIds = `[...document.querySelectorAll('tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId)`
    const CELL = (id, prop) => `tbody tr[data-row-id="${id}"] td[data-property-id="${prop}"]`
    const CHECK = (id) => `tbody tr[data-row-id="${id}"] [data-testid="db-row-check"]`
    const ALL = '[data-testid="db-row-check-all"]'
    const BAR = '[data-testid="db-bulk-bar"]'
    const status = () => evaluate(`document.querySelector('[data-testid="db-bulk-status"]')?.textContent ?? ''`)
    const statusIs = (text, ms = 8000) => waitFor(`document.querySelector('[data-testid="db-bulk-status"]')?.textContent === ${JSON.stringify(text)}`, ms)
    const picked = () => evaluate(`[...document.querySelectorAll('tbody tr[data-row-id]')].filter((tr) => tr.querySelector('[data-testid="db-row-check"]')?.checked).map((tr) => tr.dataset.rowId)`)
    const cellText = (id, prop) => evaluate(`document.querySelector(${JSON.stringify(CELL(id, prop))})?.textContent ?? ''`)
    const open = async (viewId = view, count = 5) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${viewId}` })
      await waitFor(`${rowIds}.length >= ${count} && !!document.querySelector(${JSON.stringify(CHECK(rowA))})`, 15000)
      return waitHydrated(CHECK(rowA))
    }
    const keyPress = async (key, code, vk, modifiers = 0) => {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
    }
    const shiftClick = async (sel) => {
      const box = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, modifiers: 8 })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 })
      await sleep(100)
    }
    const choose = async (propertyId) => {
      await clickSelector('[data-testid="db-bulk-edit"]')
      await waitFor(`!!document.querySelector('[data-testid="db-bulk-property"]')`, 8000)
      await evaluate(`(() => {
          const s = document.querySelector('[data-testid="db-bulk-property"]')
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(propertyId)})
          s.dispatchEvent(new Event('change', { bubbles: true }))
          return true
        })()`)
    }
    try {
      check('전제 — 표에 행 다섯 · 행마다 체크 상자', (await open()) && (await evaluate(`document.querySelectorAll('[data-testid="db-row-check"]').length`)) === 5, JSON.stringify(await evaluate(rowIds)))
      check('아무것도 고르지 않으면 막대가 없다', !(await evaluate(`!!document.querySelector('${BAR}')`)))

      // ── 고르기 ──
      const tableTop = () => evaluate(`document.querySelector('tbody tr[data-row-id]').getBoundingClientRect().top`)
      const topBefore = await tableTop()
      await clickSelector(CHECK(rowB))
      check('★ 하나 — 체크 상자를 누르면 막대가 "1개 고름" 이라고 말하고 표가 밀리지 않는다',
        (await statusIs('1개 고름')) && (await waitFor(`!!document.querySelector('${BAR} [role="toolbar"][aria-label="고른 행"]')`, 8000)) && (await tableTop()) === topBefore,
        `${await status()} ${topBefore} ${await tableTop()}`)
      check('일부만 고르면 머리글 상자는 중간 상태다', await evaluate(`document.querySelector('${ALL}').indeterminate === true && !document.querySelector('${ALL}').checked`))
      await shiftClick(CHECK(rowD))
      check('★ Shift+클릭 — 보이는 차례의 범위(나 · 다 · 라)', (await statusIs('3개 고름')) && (await picked()).join() === [rowB, rowC, rowD].join(), `${await status()} ${JSON.stringify(await picked())}`)
      await clickSelector(ALL)
      check('★ 머리글 상자 — 모두 고른다', (await statusIs('5개 고름')) && (await picked()).length === 5, await status())
      await snap('selected-light.png')
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('selected-dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await sleep(300)
      check('★ 폭 390 — 막대가 화면 밖으로 넘치지 않는다',
        await evaluate(`(() => { const r = document.querySelector('${BAR}').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5 })()`),
        String(await evaluate(`JSON.stringify(document.querySelector('${BAR}').getBoundingClientRect()) + ' / ' + innerWidth`)))
      await snap('selected-390.png')
      await send('Emulation.clearDeviceMetricsOverride')
      await clickSelector('[data-testid="db-bulk-clear"]')
      check('"고름 풀기" — 막대가 사라지고 상자가 모두 비었다', (await waitFor(`!document.querySelector('${BAR}')`, 5000)) && (await picked()).length === 0)

      // 키보드 — 메모 칸을 고르고 Shift+Space · Esc
      await clickSelector(CELL(rowA, memoProp))
      await waitFor(`document.activeElement === document.querySelector(${JSON.stringify(CELL(rowA, memoProp))})`, 5000)
      await keyPress(' ', 'Space', 32, 8)
      check('★ 키보드 — 칸을 고른 채 Shift+Space 로 그 행을 고른다(칸은 편집으로 열리지 않는다)',
        (await statusIs('1개 고름')) && (await picked()).join() === rowA && !(await evaluate(`!!document.querySelector('td[data-editing]')`)), `${await status()} ${JSON.stringify(await picked())}`)
      await keyPress('Escape', 'Escape', 27)
      check('★ Esc 는 고른 행부터 푼다 — 칸 선택은 그대로',
        (await waitFor(`!document.querySelector('${BAR}')`, 5000)) && (await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(CELL(rowA, memoProp))})`)),
        await status())

      // ── 속성 바꾸기 — 글 · 선택 · 체크박스 ──
      await clickSelector(CHECK(rowA))
      await clickSelector(CHECK(rowB))
      await choose(memoProp)
      await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-bulk-input'`, 5000)
      await typeText('한꺼번에')
      await snap('set-panel.png')
      await clickSelector('[data-testid="db-bulk-apply"]')
      check('★ 글 — 고른 두 행의 메모가 바뀌고 다른 행은 그대로 · 고름은 남는다',
        (await waitFor(`(document.querySelector(${JSON.stringify(CELL(rowB, memoProp))})?.textContent ?? '').includes('한꺼번에')`, 10000))
          && (await cellText(rowA, memoProp)).includes('한꺼번에') && !(await cellText(rowC, memoProp)).includes('한꺼번에') && (await statusIs('2개 고름')),
        `${await cellText(rowA, memoProp)} ${await status()}`)
      check('바꿨다고 알린다', await waitFor(`(document.querySelector('[data-testid="db-bulk-notice"]')?.textContent ?? '').includes('2개의 “메모”')`, 5000),
        String(await evaluate(`document.querySelector('[data-testid="db-bulk-notice"]')?.textContent`)))
      await choose(statusProp)
      await waitFor(`document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('[data-testid="db-bulk-panel"]')`, 8000)
      await typeText('끝')
      await keyPress('Enter', 'Enter', 13)
      check('★ 선택 — 옵션을 고르면 두 행에 쓴다',
        (await waitFor(`[${JSON.stringify(CELL(rowA, statusProp))}, ${JSON.stringify(CELL(rowB, statusProp))}].every((s) => (document.querySelector(s)?.textContent ?? '').includes('끝'))`, 10000))
          && (await cellText(rowC, statusProp)).includes('진행'),
        `${await cellText(rowA, statusProp)} ${await cellText(rowB, statusProp)}`)
      await choose(doneProp)
      await waitFor(`!!document.querySelector('[data-testid="db-bulk-check"]')`, 5000)
      await clickSelector('[data-testid="db-bulk-check"]')
      // 체크박스 칸은 글리프다(`role="img"`) — 선 것만 ✓ 를 갖는다
      const boxOn = (id) => `(document.querySelector(${JSON.stringify(CELL(id, doneProp))})?.querySelector('[role="img"]')?.textContent === '✓')`
      check('★ 체크박스 — 두 행에 체크가 선다 · 다른 행은 그대로',
        await waitFor(`${boxOn(rowA)} && ${boxOn(rowB)} && !${boxOn(rowC)}`, 10000),
        String(await evaluate(`document.querySelector(${JSON.stringify(CELL(rowA, doneProp))})?.innerHTML`)))
      await open()
      check('새로고침해도 세 값이 그대로다(서버에 썼다)',
        (await cellText(rowA, memoProp)).includes('한꺼번에') && (await cellText(rowB, statusProp)).includes('끝') && (await evaluate(boxOn(rowB))))

      // ── 복제 ──
      await clickSelector(CHECK(rowA))
      await shiftClick(CHECK(rowB))
      await clickSelector('[data-testid="db-bulk-duplicate"]')
      check('★ 복제 — 두 행이 늘고 사본이 각 원본 바로 뒤에 선다 · 고름은 풀린다',
        (await waitFor(`${rowIds}.length === 7`, 12000)) && (await statusIs('2개를 복제했습니다.')) && (await picked()).length === 0,
        `${await status()} ${JSON.stringify(await evaluate(rowIds))}`)
      const afterCopy = await evaluate(rowIds)
      check('화면의 차례가 서버와 같다', afterCopy[0] === rowA && afterCopy[2] === rowB && (await serverIds()).join() === afterCopy.join(), JSON.stringify([afterCopy, await serverIds()]))

      // ── 휴지통 · 되돌리기 ──
      const copyA = afterCopy[1]
      const copyB = afterCopy[3]
      await clickSelector(CHECK(copyA))
      await clickSelector(CHECK(copyB))
      await clickSelector('[data-testid="db-bulk-trash"]')
      check('★ 휴지통 — 고른 두 행이 사라지고 "2개를 휴지통으로" 와 되돌리기가 선다',
        (await waitFor(`${rowIds}.length === 5 && !!document.querySelector('[data-testid="db-bulk-undo"]')`, 12000)) && (await status()).includes('2개를 휴지통으로')
          && !(await serverIds()).includes(copyA),
        `${await status()} ${JSON.stringify(await evaluate(rowIds))}`)
      await snap('trashed-undo.png')
      await clickSelector('[data-testid="db-bulk-undo"]')
      check('★ 되돌리기 — 한 번에 둘 다 제자리로',
        (await waitFor(`${rowIds}.join() === ${JSON.stringify(afterCopy.join())}`, 15000)) && (await serverIds()).join() === afterCopy.join() && (await statusIs('2개를 되살렸습니다.')),
        `${await status()} ${JSON.stringify(await evaluate(rowIds))}`)

      // ── 남이 지운 행은 고름에서 빠진다 ──
      await open(view, 7)
      await clickSelector(CHECK(rowC))
      await clickSelector(CHECK(rowD))
      await statusIs('2개 고름')
      const gone = await api('DELETE', `/rows/${rowC}`)
      check('★ 고른 행을 다른 곳에서 지우면 고름에서 빠진다',
        gone.status === 200 && (await waitFor(`!${rowIds}.includes(${JSON.stringify(rowC)})`, 20000)) && (await statusIs('1개 고름')) && (await picked()).join() === rowD,
        `${await status()} ${JSON.stringify(await picked())}`)
      await clickSelector('[data-testid="db-bulk-clear"]')
      await api('DELETE', `/rows/${copyA}`)
      await api('DELETE', `/rows/${copyB}`)

      // ── 뷰를 바꾸면 비운다 ──
      const second = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '둘째 표' })).body.view
      await open(view, 4)
      await clickSelector(CHECK(rowA))
      await statusIs('1개 고름')
      await clickSelector(`[data-testid="db-view-tab"][data-view-id="${second.id}"]`)
      check('★ 다른 뷰 탭으로 옮기면 고름이 비고 막대가 없다',
        (await waitFor(`location.search.includes(${JSON.stringify(second.id)}) && !document.querySelector('${BAR}')`, 15000))
          && (await waitFor(`${rowIds}.length === 4`, 10000)) && (await picked()).length === 0,
        `${await status()} ${await evaluate('location.search')}`)

      // ── 접은 그룹의 행은 범위에 들지 않는다 ──
      const grouped = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '묶은 표', groupBy: { property_id: statusProp } })).body.view
      // 지금 값: 할 일 0 · 끝 4(가 · 나 · 라 · 마) — 다 행을 지웠으므로 하나 새로 만들어 가운데 그룹에 둔다
      const rowF = await addRow('바 행', optDoing)
      await api('PATCH', `/rows/${rowA}`, { cells: [{ propertyId: statusProp, value: { type: 'select', select: { id: optTodo } } }] })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${grouped.id}` })
      await waitFor(`${rowIds}.length === 5`, 15000)
      await waitHydrated(CHECK(rowF))
      const shown = await evaluate(rowIds)
      const TOGGLE = `[data-testid="db-group"]:has(tr[data-row-id="${rowF}"]) [data-testid="db-group-toggle"]`
      await clickUntil(TOGGLE, `[...document.querySelectorAll('[data-testid="db-group"]')].some((g) => g.dataset.collapsed === 'true')`)
      await clickSelector(CHECK(shown[0]))
      await shiftClick(CHECK(shown[shown.length - 1]))
      check('★ 그룹 — 범위는 그룹을 건너가되 접은 그룹의 행은 들지 않는다(막대는 하나)',
        shown[0] === rowA && shown[1] === rowF && (await statusIs('4개 고름')) && !(await picked()).includes(rowF) && (await evaluate(`document.querySelectorAll('${BAR}').length`)) === 1,
        `${await status()} ${JSON.stringify([shown, await picked()])}`)
      await clickSelector('[data-testid="db-bulk-clear"]')

      // ── 한 페이지에 표가 둘 — 고름은 한 표에만 있다(막대가 화면 아래 한 자리다) ──
      const host = (await api('POST', '/pages', { title: `여러 행 두 표 ${stamp}`, privateTop: true })).body.page.id
      const inlineRows = []
      for (const name of ['첫 표', '둘째 표']) {
        const inline = (await api('POST', `/pages/${host}/databases`, { name: `${name} ${stamp}` })).body.database
        const row = (await api('POST', `/views/${inline.defaultViewId}/rows`, { cells: [] })).body.row.id
        inlineRows.push(row)
      }
      const [one, two] = inlineRows
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
      const bothUp = await waitFor(`!!document.querySelector(${JSON.stringify(CHECK(one))}) && !!document.querySelector(${JSON.stringify(CHECK(two))})`, 20000)
      await waitHydrated(CHECK(one))
      await clickSelector(CHECK(one))
      const firstPicked = await waitFor(`document.querySelector(${JSON.stringify(CHECK(one))})?.checked && !!document.querySelector('${BAR}')`, 8000)
      await waitHydrated(CHECK(two))
      await clickSelector(CHECK(two))
      check('★ 한 페이지의 두 표 — 다른 표에서 고르면 앞의 고름이 풀리고 막대는 하나다',
        bothUp && firstPicked && (await waitFor(`document.querySelector(${JSON.stringify(CHECK(two))})?.checked && !document.querySelector(${JSON.stringify(CHECK(one))})?.checked
            && document.querySelectorAll('${BAR}').length === 1
            && document.querySelector('${BAR} [data-testid="db-bulk-status"]')?.textContent === '1개 고름'`, 8000)),
        JSON.stringify({ bothUp, firstPicked, picked: await picked(), bars: await evaluate(`document.querySelectorAll('${BAR}').length`), status: await status() }))

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`여러 행 보기 ${stamp % 100000}`), 'member')
      const granted = await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await browseAs(viewer.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      await waitFor(`${rowIds}.length >= 4`, 15000)
      await waitHydrated('tbody tr[data-row-id] [data-testid="db-row-menu-trigger"]')
      check('★ 볼 수만 있는 사람 — 행에도 머리글에도 체크 상자가 없다',
        granted.status === 200 && (await evaluate(`!document.querySelector('[data-testid="db-row-check"]') && !document.querySelector('${ALL}')`)), String(granted.status))
    } finally {
      await browseAs(session)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      // 이 절이 만든 개인 데이터베이스를 치운다(FX-8)
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
