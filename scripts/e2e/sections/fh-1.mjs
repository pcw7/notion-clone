import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, createUser, evaluate, joinAs, key, MOD, sectionIf, sectionThrew, send, session, SHIFT, snap, textRun,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('칸 채우기 손잡이 (FH-1 · F-03-16)')) { try {
    // 채우기 손잡이와 Mod+D(정본 [보강 FH-1]) — 손잡이의 자리 · 끌어 아래 · 위로 채우기 · 무늬 되풀이 · 되돌아옴 · Esc · 되돌리기 · 계산 칸 ·
    // 고정 열과 가로 굴림 · 저절로 굴림 · 그룹 표 · 볼 수만 있는 사람. 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `칸 채우기 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const addProp = async (name, type, more = {}) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type, ...more })).body.property.id
    const textProp = await addProp('글', 'rich_text')
    const numProp = await addProp('수', 'number')
    const selProp = await addProp('선택', 'select')
    const multiProp = await addProp('여럿', 'multi_select')
    const dateProp = await addProp('날짜', 'date')
    const boxProp = await addProp('확인', 'checkbox')
    const calcProp = await addProp('셈', 'formula', { expression: 'prop("수") * 2' })
    const option = async (prop, name) => (await api('POST', `/data-sources/${db.dataSourceId}/properties/${prop}/options`, { name })).body.option.id
    const optA = await option(selProp, '가')
    const optB = await option(selProp, '나')
    const tagX = await option(multiProp, 'x')
    const tagY = await option(multiProp, 'y')
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const WRITABLE = [textProp, numProp, selProp, multiProp, dateProp, boxProp]
    const setWidth = (prop, width) => api('PATCH', `/views/${view}/columns/${prop}`, { width })
    await setWidth(titleProp, 180)
    for (const prop of [...WRITABLE, calcProp]) await setWidth(prop, 120)
    for (let i = 1; i <= 6; i += 1) {
      const more = i === 1 ? [
        { propertyId: textProp, value: { type: 'rich_text', rich_text: [{ ...textRun('굵게'), annotations: { ...textRun('').annotations, bold: true } }, textRun(' 글')] } },
        { propertyId: numProp, value: { type: 'number', number: 7 } },
        { propertyId: selProp, value: { type: 'select', select: { id: optA } } },
        { propertyId: multiProp, value: { type: 'multi_select', multi_select: [{ id: tagX }, { id: tagY }] } },
        { propertyId: dateProp, value: { type: 'date', date: { start: '2026-03-01' } } },
        { propertyId: boxProp, value: { type: 'checkbox', checkbox: true } },
      ] : []
      await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(`${i} 행`)] } }, ...more] })
    }
    const serverRows = async () => (await api('GET', `/views/${view}/rows`)).body?.rows ?? []
    const ids = (await serverRows()).map((r) => r.id)
    const byId = async () => new Map((await serverRows()).map((r) => [r.id, r]))
    const numbers = async () => { const rows = await byId(); return ids.map((id) => rows.get(id)?.properties[numProp]?.number ?? null) }
    const setNumbers = async (values) => {
      for (const [i, value] of values.entries()) await api('PATCH', `/rows/${ids[i]}`, { cells: [{ propertyId: numProp, value: { type: 'number', number: value } }] })
    }
    const CELL = (i, prop) => `tbody tr[data-row-id="${ids[i]}"] td[data-property-id="${prop}"]`
    const HANDLE = '[data-testid="db-fill-handle"]'
    const PREVIEW = '[data-testid="db-fill-preview"]'
    const LINE = '[data-testid="db-paste-text"]'
    const lineIs = (text) => waitFor(`document.querySelector('${LINE}')?.textContent === ${JSON.stringify(text)}`, 12000)
    const line = () => evaluate(`document.querySelector('${LINE}')?.textContent ?? ''`)
    const said = () => evaluate(`document.querySelector('[data-testid="db-cells-status"]')?.textContent ?? ''`)
    const ranged = () => evaluate(`document.querySelectorAll('td[data-range]').length`)
    const editing = () => evaluate(`!!document.querySelector('td[data-editing]')`)
    const previewRows = () => evaluate(`document.querySelector('${PREVIEW}')?.dataset.rows ?? null`)
    const handles = () => evaluate(`document.querySelectorAll('${HANDLE}').length`)
    const focused = (i, prop) => `document.activeElement === document.querySelector(${JSON.stringify(CELL(i, prop))})`
    /** 그 칸 하나를 고른다(범위가 있었으면 풀린다). 이미 고른 칸을 다시 누르면 편집이 열리므로 그때는 두고 간다. */
    const select = async (i, prop) => {
      if ((await ranged()) === 0 && (await evaluate(focused(i, prop)))) return waitFor(`!!document.querySelector('${HANDLE}')`, 3000)
      if (await evaluate(focused(i, prop))) await key('Escape')
      else await clickSelector(CELL(i, prop))
      const ok = await waitFor(focused(i, prop), 5000)
      await sleep(80)
      return ok
    }
    const center = (sel) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    const mouse = (type, at, more = {}) => send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', ...more })
    /** 손잡이를 잡는다 — 없으면 false. */
    const grab = async () => {
      if (!(await waitFor(`!!document.querySelector('${HANDLE}')`, 8000))) return false
      const at = await center(HANDLE)
      await mouse('mouseMoved', at, { button: 'none' })
      await mouse('mousePressed', at, { buttons: 1, clickCount: 1 })
      return true
    }
    const moveTo = async (at) => {
      await mouse('mouseMoved', at, { buttons: 1 })
      await sleep(60)
    }
    const release = async (at) => {
      await mouse('mouseReleased', at, { buttons: 0, clickCount: 1 })
      await sleep(150)
    }
    const fillTo = async (i, prop) => {
      if (!(await grab())) return false
      const at = await center(CELL(i, prop))
      await moveTo(at)
      await release(at)
      return true
    }
    const shiftClick = async (sel) => {
      const at = await center(sel)
      await mouse('mouseMoved', at, { button: 'none', modifiers: SHIFT })
      await mouse('mousePressed', at, { buttons: 1, clickCount: 1, modifiers: SHIFT })
      await mouse('mouseReleased', at, { buttons: 0, clickCount: 1, modifiers: SHIFT })
      await sleep(100)
    }
    /** 손잡이의 가운데가 그 칸의 오른쪽 아래 모서리이고, 거기서 맨 위에 손잡이가 있는가. */
    const corner = (i, prop) => evaluate(`(() => {
        const cell = document.querySelector(${JSON.stringify(CELL(i, prop))})
        const handle = cell?.querySelector('${HANDLE}')
        if (!handle) return { none: true }
        const c = cell.getBoundingClientRect(), h = handle.getBoundingClientRect()
        const x = h.x + h.width / 2, y = h.y + h.height / 2
        return { dx: x - c.right, dy: y - c.bottom, w: h.width, top: document.elementFromPoint(x, y) === handle }
      })()`)
    const atCorner = (m) => !m.none && m.w === 8 && Math.abs(m.dx) <= 5 && Math.abs(m.dy) <= 2 && m.top
    const open = async (count = 6) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      await waitFor(`document.querySelectorAll('tbody tr[data-row-id]').length >= ${count}`, 15000)
      const up = await waitHydrated(CELL(0, numProp))
      await sleep(150)
      return up
    }
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })
      await open()

      // ── 손잡이 ──
      await select(0, numProp)
      await waitFor(`!!document.querySelector('${HANDLE}')`, 8000)
      check('★ 칸을 고르면 오른쪽 아래 모서리에 손잡이가 선다', (await handles()) === 1 && atCorner(await corner(0, numProp)), JSON.stringify(await corner(0, numProp)))
      await snap('handle.png')
      await grab()
      await release(await center(HANDLE))
      await sleep(300)
      check('★ 손잡이를 눌렀다 떼도 편집이 열리지 않고 아무것도 쓰지 않는다',
        !(await editing()) && (await evaluate(focused(0, numProp))) && (await numbers()).join() === '7,,,,,' && (await line()) === '', `${await editing()} ${await line()}`)
      await select(0, calcProp)
      await sleep(200)
      check('★ 수식 칸에는 서지 않는다', (await handles()) === 0, String(await handles()))
      await shiftClick(CELL(0, boxProp))
      check('쓸 수 있는 열이 하나라도 든 범위에는 선다(범위의 오른쪽 아래)', (await waitFor(`!!document.querySelector('${HANDLE}')`, 3000)) && atCorner(await corner(0, calcProp)), JSON.stringify(await corner(0, calcProp)))

      // ── 한 행의 값을 아래로 ──
      await select(0, textProp)
      await shiftClick(CELL(0, boxProp))
      await grab()
      await moveTo(await center(CELL(5, numProp)))
      check('★ 끄는 동안 채울 자리가 점선으로 선다', (await previewRows()) === '1-5'
        && (await evaluate(`getComputedStyle(document.querySelector('${PREVIEW}')).borderTopStyle === 'dashed'`)), String(await previewRows()))
      await snap('dragging.png')
      await release(await center(CELL(5, numProp)))
      check('★ 놓으면 채운다 — 결과 줄', await lineIs('30개 칸을 채웠습니다'), await line())
      const filled = await byId()
      const same = (prop) => ids.slice(1).every((id) => JSON.stringify(filled.get(id)?.properties[prop]) === JSON.stringify(filled.get(ids[0])?.properties[prop]))
      check('★ 서버의 값이 모두 같다 — 글 · 수 · 선택 · 다중 선택 · 날짜 · 체크', WRITABLE.every(same), JSON.stringify(WRITABLE.map(same)))
      check('★ 선택은 같은 옵션 id · 글은 서식째(굵게)',
        filled.get(ids[5]).properties[selProp].select.id === optA && filled.get(ids[5]).properties[textProp].rich_text[0].annotations.bold === true,
        JSON.stringify(filled.get(ids[5]).properties[textProp]))
      check('★ 채운 뒤 원래 범위 + 채운 자리가 골라져 있고 읽어 주는 줄도 같다',
        (await ranged()) === 36 && (await said()) === '30개 칸을 채웠습니다' && (await evaluate(`!document.querySelector('${PREVIEW}')`)), `${await ranged()} ${await said()}`)
      check('채운 범위의 오른쪽 아래에 손잡이', (await waitFor(`!!document.querySelector('${HANDLE}')`, 5000)) && atCorner(await corner(5, boxProp)), JSON.stringify(await corner(5, boxProp)))
      check('마지막 행의 손잡이가 표의 틀에 세로 스크롤을 만들지 않는다',
        await evaluate(`(() => { const f = document.querySelector('[data-testid="db-table-scroll"]'); f.scrollTop = 50; const moved = f.scrollTop; f.scrollTop = 0; return moved === 0 })()`),
        String(await evaluate(`(() => { const f = document.querySelector('[data-testid="db-table-scroll"]'); return f.scrollHeight + '/' + f.clientHeight })()`)))
      await key('z', MOD)
      check('★ Mod+Z — 채운 것을 되돌린다', (await lineIs('되돌렸습니다')) && (await numbers()).join() === '7,,,,,', `${await line()} ${await numbers()}`)

      // ── 두 행의 무늬 ──
      await setNumbers([1, 2, null, null, null, null])
      await open()
      await select(0, numProp)
      await shiftClick(CELL(1, numProp))
      await fillTo(4, textProp)
      check('★ 두 행의 무늬가 차례로 되풀이된다 · 옆 열로 끌어도 열은 늘지 않는다',
        (await lineIs('3개 칸을 채웠습니다')) && (await numbers()).join() === '1,2,1,2,1,' && (await byId()).get(ids[2]).properties[textProp]?.rich_text?.length !== 2,
        `${await line()} ${await numbers()}`)

      // ── 위로 ──
      await setNumbers([null, null, null, null, 5, 6])
      await open()
      await select(4, numProp)
      await shiftClick(CELL(5, numProp))
      await fillTo(0, numProp)
      check('★ 위로 끌면 마지막 행부터 거꾸로 되풀이한다', (await lineIs('4개 칸을 채웠습니다')) && (await numbers()).join() === '5,6,5,6,5,6', `${await line()} ${await numbers()}`)

      // ── 되돌아옴 · Esc ──
      await setNumbers([1, 2, 3, 4, 5, 6])
      await open()
      await select(0, numProp)
      await shiftClick(CELL(2, numProp))
      await grab()
      await moveTo(await center(CELL(4, numProp)))
      const wentOut = await previewRows()
      await moveTo(await center(CELL(1, numProp)))
      const cameBack = await previewRows()
      await release(await center(CELL(1, numProp)))
      await sleep(600)
      check('★ 처음 범위 안으로 되돌아오면 아무것도 하지 않는다(줄여서 지우지 않는다)',
        wentOut === '3-4' && cameBack === null && (await numbers()).join() === '1,2,3,4,5,6' && (await line()) === '' && (await ranged()) === 3,
        `${wentOut} ${cameBack} ${await numbers()} ${await line()} ${await ranged()}`)
      await grab()
      await moveTo(await center(CELL(5, numProp)))
      const before = await previewRows()
      await key('Escape')
      await sleep(100)
      const after = await previewRows()
      await release(await center(CELL(5, numProp)))
      await sleep(600)
      check('★ Esc 는 끌기를 그만둔다 — 쓰지 않고 범위는 남는다',
        before === '3-5' && after === null && (await numbers()).join() === '1,2,3,4,5,6' && (await ranged()) === 3, `${before} ${after} ${await numbers()} ${await ranged()}`)

      // ── 서버의 거절 ──
      await evaluate(`(() => { const real = window.fetch; window.fetch = (u, o) => (String(u?.url ?? u).endsWith('/cells')
          ? Promise.resolve(new Response(JSON.stringify({ error: 'locked' }), { status: 403, headers: { 'content-type': 'application/json' } })) : real(u, o)); window.__realFetch = real })()`)
      await fillTo(5, numProp)
      const refused = await waitFor(`document.querySelectorAll('td[data-range]').length === 3 && !!document.querySelector('${HANDLE}')`, 5000)
      await evaluate(`(() => { window.fetch = window.__realFetch })()`)
      check('★ 서버가 거절하면 범위가 원래대로 돌아오고 값은 그대로다',
        refused && (await numbers()).join() === '1,2,3,4,5,6' && atCorner(await corner(2, numProp)), `${await ranged()} ${await numbers()} ${JSON.stringify(await corner(2, numProp))}`)

      // ── Mod+D ──
      await key('d', MOD)
      check('★ 두 행 이상의 범위에서 Mod+D — 첫 행의 값으로 아래를 채운다',
        (await lineIs('2개 칸을 채웠습니다')) && (await numbers()).join() === '1,1,1,4,5,6' && (await serverRows()).length === 6 && (await ranged()) === 3,
        `${await line()} ${await numbers()}`)
      await select(3, numProp)
      await key('d', MOD)
      check('★ 한 행에서 Mod+D 는 전과 같이 행 복제다',
        (await waitFor(`document.querySelectorAll('tbody tr[data-row-id]').length === 7`, 10000)) && (await serverRows()).length === 7, String((await serverRows()).length))
      for (const row of await serverRows()) if (!ids.includes(row.id)) await api('POST', `/pages/${row.id}/trash`, {})

      // ── 고정 열 · 가로 굴림 ──
      await setWidth(textProp, 500)
      await setWidth(numProp, 500)
      await setWidth(selProp, 500)
      await api('PATCH', `/views/${view}`, { frozenUptoPropertyId: titleProp })
      await open()
      const scrollTo = async (x) => {
        await evaluate(`document.querySelector('[data-testid="db-table-scroll"]').scrollLeft = ${x}`)
        await sleep(150)
        return evaluate(`document.querySelector('[data-testid="db-table-scroll"]').scrollLeft`)
      }
      await select(0, numProp)
      await waitFor(`!!document.querySelector('${HANDLE}')`, 8000)
      const scrolled = await scrollTo(300)
      check('★ 가로로 굴린 뒤에도 손잡이가 칸 모서리에 있다', scrolled === 300 && atCorner(await corner(0, numProp)), `${scrolled} ${JSON.stringify(await corner(0, numProp))}`)
      await scrollTo(0)
      await select(0, titleProp)
      await waitFor(`!!document.querySelector('${CELL(0, titleProp)} ${HANDLE}')`, 8000)
      await scrollTo(300)
      check('★ 고정 열의 손잡이는 굴려도 칸 모서리에 있고 옆 칸에 덮이지 않는다', atCorner(await corner(0, titleProp)), JSON.stringify(await corner(0, titleProp)))
      await fillTo(2, titleProp)
      await lineIs('2개 칸을 채웠습니다')
      const titles = (await serverRows()).map((r) => r.title).join()
      check('★ 굴린 표의 고정 열에서도 끌어 채운다', titles === '1 행,1 행,1 행,4 행,5 행,6 행', titles)
      await scrollTo(0)
      await select(0, textProp)
      await waitFor(`!!document.querySelector('${CELL(0, textProp)} ${HANDLE}')`, 8000)
      // 글 칸의 오른쪽 모서리가 고정 열의 가운데쯤에 온다
      await scrollTo(580)
      const under = await evaluate(`(() => { const e = document.querySelector('${CELL(0, textProp)} ${HANDLE}'); const h = e.getBoundingClientRect()
          // 행의 경계가 아니라 손잡이의 위쪽 절반 — 그 줄의 고정 칸 위다
          const top = document.elementFromPoint(h.x + 4, h.y + 2), fixed = document.querySelector('${CELL(0, titleProp)}').getBoundingClientRect()
          return { inside: h.x + 4 > fixed.left && h.x + 4 < fixed.right, handle: top === e, on: top?.closest('td')?.dataset.propertyId ?? top?.tagName } })()`)
      check('고정 열 밑으로 굴러 들어간 칸의 손잡이는 고정 열을 덮지 않는다', under.inside && !under.handle && under.on === titleProp, JSON.stringify(under))
      await api('PATCH', `/views/${view}`, { frozenUptoPropertyId: null })
      for (const prop of [textProp, numProp, selProp]) await setWidth(prop, 120)

      // ── 저절로 구름 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 330, deviceScaleFactor: 1, mobile: false })
      await open()
      await select(0, numProp)
      await grab()
      const lastTop = () => evaluate(`document.querySelector(${JSON.stringify(CELL(5, numProp))}).getBoundingClientRect().bottom`)
      const low = await lastTop()
      const edge = { x: (await center(HANDLE)).x, y: 327 }
      await moveTo(edge)
      const rolled = await waitFor(`document.querySelector('${PREVIEW}')?.dataset.rows === '1-5'`, 8000)
      check('★ 화면 아래 끝에 가까우면 저절로 굴러 끝 행까지 잡힌다', low > 330 && rolled && (await lastTop()) < low, `${low} ${await previewRows()} ${await lastTop()}`)
      await key('Escape')
      await release(edge)
      await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── 그룹 표 — 그 그룹의 안에서만 ──
      for (const [i, id] of ids.entries()) await api('PATCH', `/rows/${id}`, { cells: [{ propertyId: selProp, value: { type: 'select', select: { id: i < 3 ? optA : optB } } }] })
      await setNumbers([9, 2, 3, 4, 5, 6])
      await api('PATCH', `/views/${view}`, { groupBy: { property_id: selProp } })
      await open()
      await select(0, numProp)
      await fillTo(4, numProp)
      check('★ 그룹 표는 그 그룹의 행에만 채운다', (await lineIs('2개 칸을 채웠습니다')) && (await numbers()).join() === '9,9,9,4,5,6', `${await line()} ${await numbers()}`)
      await api('PATCH', `/views/${view}`, { groupBy: null })

      // ── 어두운 테마 ──
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await open()
      await select(1, numProp)
      await shiftClick(CELL(3, selProp))
      await waitFor(`!!document.querySelector('${HANDLE}')`, 8000)
      await snap('dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`채움 보기 ${stamp % 100000}`), 'member')
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await send('Network.setCookie', { name: 'nc_session', value: viewer.token, domain: 'localhost', path: '/', httpOnly: true })
      await open()
      await select(0, numProp)
      await key('ArrowDown', SHIFT)
      await waitFor(`document.querySelectorAll('td[data-range]').length === 2`, 5000)
      await sleep(600)
      check('★ 볼 수만 있는 사람에게는 손잡이가 서지 않는다', (await ranged()) === 2 && (await handles()) === 0, `${await ranged()} ${await handles()}`)
    } finally {
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
