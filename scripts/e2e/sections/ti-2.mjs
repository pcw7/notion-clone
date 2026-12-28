import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, click, clickSelector, clickUntil, confirmMoveIfAsked, createUser, evaluate, joinAs, json, key, move,
    narrowMovePicker, photos, press, readBody, rect, release, saveBody, sectionIf, sectionThrew, send, snap, textRun, waitFor,
    waitHydrated, waitSteady, waitStill, workspaceId,
  } = e2e

  if (sectionIf('데이터베이스를 최상위 ↔ 페이지 밑으로 옮기기 (TI-2 · F-04-14)')) { try {
    // 정본 §3.5 [보강 TI-2]. 사이드바에서 데이터베이스 줄을 페이지 줄 가운데로 끌면(사람이 바뀌면 확인 창) 그 페이지 본문 끝에 링크 한 줄로 서고, ⋮⋮ 로
    // 펼친 뒤 최상위 줄 아래로 끌어내면 본문에서 사라진다. 데이터베이스 화면의 "옮기기" 창도 같은 일을 한다(주소는 그대로 · 머리 경로가 따라온다). 열어 둔
    // 본문은 남이 옮겨도 새로고침 없이 따라온다. 연결된 데이터베이스는 최상위로 나오지 못하고 까닭이 선다. 자기 데이터를 스스로 만든다(API) —
    // E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만 찍는다.
    const stamp = Date.now().toString(36)
    const mate = await joinAs(workspaceId, await createUser(`옮김 동료 ${stamp}`), 'member')
    const mateHeaders = { ...json, cookie: `nc_session=${mate.token}` }
    const pageOf = async (title, where = {}) => (await api('POST', '/pages', { title: `${title} ${stamp}`, ...where })).body.page.id
    const open = await pageOf('옮김 공용')
    const open2 = await pageOf('옮김 공용 둘')
    const secret = await pageOf('옮김 개인', { privateTop: true })
    await saveBody(secret, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('개인 글')], properties: {}, format: {}, children: [] }] })
    const db = (await api('POST', '/databases', { name: `옮길 표 ${stamp}` })).body.database
    const rowTitle = (await api('GET', `/data-sources/${db.dataSourceId}/properties`)).body.schema.properties.find((p) => p.type === 'title').id
    const rowId = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: rowTitle, value: { type: 'title', title: [textRun(`항목 하나 ${stamp}`)] } }] })).body.row.id
    const linked = (await api('POST', `/pages/${open}/databases`, { linkedDataSourceId: db.dataSourceId })).body.database

    const ROW = (id) => `[data-tree-id="${id}"]`
    const CONFIRM = '[data-testid="tree-move-preview"]'
    const childOf = (parent, child) => `!!document.querySelector('${ROW(parent)}')?.closest('li')?.querySelector(':scope > ul ${ROW(child)}')`
    const atTop = (id) => `!!document.querySelector('section[aria-label="워크스페이스 페이지"] ${ROW(id)}') && !document.querySelector('${ROW(id)}').closest('li').parentElement.closest('li')`
    const BLOCK = (id) => `.blk-editor [data-block-id="${id}"]`
    const shapeOf = (id) => `document.querySelector('${BLOCK(id)} .blk-database-ref')?.dataset.shape`
    const inBody = async (page, id) => (await readBody(page)).doc.blocks.find((b) => b.id === id)?.type ?? null
    const textOf = (sel) => evaluate(`document.querySelector('${sel}')?.textContent ?? null`)
    const openBody = async (page) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.querySelector('[data-frame="page"] .blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    }
    /** 이 탭을 새로 읽지 않았다는 표지 — 새로고침이면 사라진다. */
    const mark = () => evaluate(`window.__ti2Mark = '${stamp}'`)
    const marked = async () => (await evaluate(`window.__ti2Mark ?? null`)) === stamp
    /**
     * `fromId` 줄을 잡아 `toId` 줄의 세로 `frac` 자리까지 끈다 — 손은 떼지 않는다. 전체 판의 사이드바는 줄이 수백이라 두 줄이 한 화면에 없다: 잡은 뒤에
     * 놓을 줄을 화면 가운데로 굴리고 그 자리로 간다(자리는 움직일 때마다 다시 잰다 — 굴린 뒤의 줄을 본다).
     */
    const dragTo = async (fromId, toId, frac) => {
      await waitSteady(`${ROW(fromId)} a`)
      await evaluate(`document.querySelector('${ROW(fromId)}')?.scrollIntoView({ block: 'center' })`)
      await waitStill(ROW(fromId), 5000)
      const from = await rect(ROW(fromId))
      const at = { x: from.x + 60, y: from.y + from.h / 2 }
      await move(at.x, at.y)
      await sleep(300) // 줄에 올리면 끌기 처리를 미리 받는다(지연 로드 · SD-2 와 같다)
      await press(at.x, at.y)
      await move(at.x, at.y + 8, true)
      await waitFor(`!!document.querySelector('${ROW(fromId)}[data-dragging="true"]')`, 5000)
      await evaluate(`document.querySelector('${ROW(toId)}')?.scrollIntoView({ block: 'center' })`)
      let drop = at
      for (let i = 0; i < 10; i += 1) {
        const to = await rect(ROW(toId))
        if (to === null) break
        drop = { x: at.x, y: to.y + to.h * frac }
        await move(drop.x, drop.y + (i % 2), true)
        await sleep(30)
      }
      return drop
    }
    const inside = (id) => waitFor(`document.querySelector('${ROW(id)}')?.dataset.treeDrop === 'inside'`, 3000)
    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    const openMenu = async (id) => {
      await waitFor(`(() => { const e = document.querySelector('${BLOCK(id)}'); return !!e && e.getBoundingClientRect().width > 0 })()`, 10000)
      await evaluate(`document.querySelector('${BLOCK(id)}')?.scrollIntoView({ block: 'center' })`)
      const b = await rect(BLOCK(id))
      if (b === null) return false
      await move(b.x + Math.min(b.w / 2, 300), b.y + 10)
      await move(b.x + Math.min(b.w / 2, 300) + 3, b.y + 12)
      if (!(await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000))) return false
      const g = await rect('.blk-gutter-grip')
      await click(g.x + g.w / 2, g.y + g.h / 2)
      return waitFor(`!!document.querySelector('${MENU}')`, 5000)
    }
    const openPicker = async () => {
      await waitHydrated('[data-testid="move-open"]', 15000)
      return clickUntil('[data-testid="move-open"]', `!!document.querySelector('[data-testid="move-picker"]')`, 5, 3000)
    }
    const theme = await evaluate(`document.documentElement.dataset.theme ?? null`)
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── ① 끌어 개인 페이지 안으로 — 놓일 자리 · 확인 창(못 보게 되는 사람) · 취소 · 옮기기 → 열린 본문 끝에 링크 한 줄 ──
      await openBody(secret)
      check('전제 — 데이터베이스는 워크스페이스 최상위에 있다', (await waitSteady(`${ROW(db.id)} a`)) && (await evaluate(atTop(db.id))))
      await mark()
      let drop = await dragTo(db.id, secret, 0.5)
      const insideMark = await inside(secret)
      await snap('ti2-drag-inside-1280-light.png')
      await release(drop.x, drop.y)
      const asked = await waitFor(`!!document.querySelector('${CONFIRM}')`, 10000)
      const askText = (await textOf(CONFIRM)) ?? ''
      await snap('ti2-confirm-into-1280-light.png')
      check('★ 데이터베이스 줄을 페이지 줄 가운데로 끌면 안(줄 강조) → 놓으면 누가 못 보게 되는지 묻는다(데이터베이스라고 부른다)',
        insideMark && asked && askText.includes('이 데이터베이스를 볼 수 있는 사람이 바뀝니다') && askText.includes('못 보게 되는 사람'), JSON.stringify({ insideMark, asked, askText }))
      await clickSelector('[data-testid="tree-move-preview-cancel"]')
      check('취소하면 그대로다 — 최상위에 있고 본문에 서지 않는다',
        (await waitFor(`!document.querySelector('${CONFIRM}')`, 5000)) && (await evaluate(atTop(db.id))) && (await inBody(secret, db.id)) === null)
      drop = await dragTo(db.id, secret, 0.5)
      await inside(secret)
      await release(drop.x, drop.y)
      await waitFor(`!!document.querySelector('[data-testid="tree-move-preview-confirm"]')`, 10000)
      await clickSelector('[data-testid="tree-move-preview-confirm"]')
      const asLine = await waitFor(`${shapeOf(db.id)} === 'line'`, 15000)
      const nested = await waitFor(childOf(secret, db.id), 10000)
      check('★ 옮기면 열린 본문의 끝에 링크 한 줄로 서고(새로고침 없이) 사이드바는 그 페이지 아래다 · 서버의 본문도 데이터베이스 참조',
        asLine && nested && (await marked()) && (await inBody(secret, db.id)) === 'database'
          && (await evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id]')].at(-1)?.closest('[data-block-id="${db.id}"]') !== null`)),
        JSON.stringify({ asLine, nested, marked: await marked(), body: await inBody(secret, db.id) }))
      check('★ 비공개 페이지 밑으로 들어간 데이터베이스와 그 항목은 동료에게 닫힌다',
        (await api('GET', `/databases/${db.id}/screen`, undefined, mateHeaders)).status === 404 && (await api('GET', `/pages/${rowId}/page-ref-titles`, undefined, mateHeaders)).status === 404)

      // ── ② 펼친 표로 바꾸기 → 최상위 줄 아래로 끌어내기(새로 보는 사람) ──
      const menuUp = await openMenu(db.id)
      const item = await rect('[data-testid="block-menu-db-inline"]')
      if (item !== null) await click(item.x + item.w / 2, item.y + item.h / 2)
      const asTable = await waitFor(`${shapeOf(db.id)} === 'table' && document.querySelector('${BLOCK(db.id)} .blk-database-preview')?.dataset.state === 'ready'`, 15000)
      check('★ 들어온 자리에서 ⋮⋮ "펼친 표로 바꾸기" 가 된다 — 항목이 보인다',
        menuUp && asTable && ((await textOf(BLOCK(db.id))) ?? '').includes('항목 하나'), JSON.stringify({ menuUp, item: item !== null, asTable }))
      drop = await dragTo(db.id, open, 0.9)
      const lineAfter = await waitFor(`document.querySelector('${ROW(open)} [data-testid="tree-drop-line"]')?.dataset.zone === 'after'`, 3000)
      await snap('ti2-drag-after-1280-light.png')
      await release(drop.x, drop.y)
      await waitFor(`!!document.querySelector('${CONFIRM}')`, 10000)
      const outText = (await textOf(CONFIRM)) ?? ''
      await snap('ti2-confirm-out-1280-light.png')
      check('★ 최상위 줄 아래로 끌어내면 새로 보는 사람을 말하고 묻는다', lineAfter && outText.includes('이 데이터베이스를 볼 수 있는 사람이 바뀝니다') && outText.includes('새로 보는 사람'), JSON.stringify({ lineAfter, outText }))
      await clickSelector('[data-testid="tree-move-preview-confirm"]')
      const gone = await waitFor(`!document.querySelector('${BLOCK(db.id)}')`, 15000)
      const topAgain = await waitFor(atTop(db.id), 10000)
      check('★ 옮기면 열린 본문에서 사라지고(새로고침 없이) 최상위에 선다 · 동료가 다시 연다 · 본문의 글은 그대로',
        gone && topAgain && (await marked()) && (await inBody(secret, db.id)) === null && ((await textOf('.blk-editor')) ?? '').includes('개인 글')
          && (await api('GET', `/databases/${db.id}/screen`, undefined, mateHeaders)).status === 200,
        JSON.stringify({ gone, topAgain, marked: await marked(), body: await inBody(secret, db.id) }))

      // ── ③ 데이터베이스 줄에는 안이 없다 — 가운데에 놓아도 가로선뿐 ──
      // 0.4 — 페이지 줄이면 "안"인 자리(25~75%). 데이터베이스 줄은 위 절반이라 "앞"이다
      drop = await dragTo(open2, db.id, 0.4)
      const noInside = await waitFor(`document.querySelector('${ROW(db.id)} [data-testid="tree-drop-line"]')?.dataset.zone === 'before'`, 3000)
      const shownZone = await evaluate(`document.querySelector('${ROW(db.id)}')?.dataset.treeDrop ?? null`)
      await key('Escape')
      await release(drop.x, drop.y)
      check('데이터베이스 줄의 안에는 놓을 수 없다 — 가운데여도 위 · 아래의 가로선이다', noInside && shownZone === 'before', String(shownZone))

      // ── ④ 연결된 데이터베이스는 최상위로 나오지 못한다 — 까닭이 선다 ──
      await openBody(open)
      await evaluate(`document.querySelector('${ROW(open)}')?.scrollIntoView({ block: 'center' })`)
      if (!(await waitFor(childOf(open, linked.id), 3000))) await clickSelector(`${ROW(open)} button[aria-expanded="false"]`)
      await waitFor(childOf(open, linked.id), 5000)
      drop = await dragTo(linked.id, open2, 0.9)
      await release(drop.x, drop.y)
      const refused = await waitFor(`(document.querySelector('[data-testid="sidebar-note"]')?.textContent ?? '').includes('연결된 데이터베이스는 페이지 안에만')`, 10000)
      check('★ 연결된 데이터베이스를 최상위로 끌면 거부되고 까닭이 선다 — 본문에 그대로',
        refused && (await evaluate(childOf(open, linked.id))) && (await inBody(open, linked.id)) === 'database' && !(await evaluate(`!!document.querySelector('${CONFIRM}')`)), String(await textOf('[data-testid="sidebar-note"]')))

      // ── ⑤ 남이 옮겨도 열어 둔 본문이 따라온다 ──
      await waitFor(`!!document.querySelector('${BLOCK(linked.id)}')`, 10000)
      await mark()
      const mateIn = await api('POST', `/pages/${db.id}/move`, { targetParentId: open }, mateHeaders)
      const came = await waitFor(`${shapeOf(db.id)} === 'line'`, 15000)
      const mateOut = await api('POST', `/pages/${db.id}/move`, { targetParentId: open2 }, mateHeaders)
      const left = await waitFor(`!document.querySelector('${BLOCK(db.id)}')`, 15000)
      check('★ 동료가 옮기면 열어 둔 본문에 새로고침 없이 링크 한 줄이 섰다가 사라진다', mateIn.status === 200 && came && mateOut.status === 200 && left && (await marked()),
        JSON.stringify({ in: mateIn.status, came, out: mateOut.status, left, marked: await marked() }))

      // ── ⑥ "옮기기" 창 — 페이지 목적지 · 자기 항목은 없다 · 주소 그대로 · 머리 경로가 따라온다 ──
      const HEADER = 'nav[aria-label="상위 경로"]'
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`(document.querySelector('${HEADER}')?.textContent ?? '').includes(${JSON.stringify(`옮김 공용 둘 ${stamp}`)})`, 15000)
      const pickerUp = await openPicker()
      // 전체 판의 DB 는 페이지가 쌓여 첫 50개에 이 절의 것이 들지 않는다 — 이 절의 이름표로 좁힌다(자기 항목의 이름에도 이름표가 있어 "없다" 검사는 그대로 뜻이 있다)
      const narrowedTi2 = await narrowMovePicker(stamp)
      const TARGET = (id) => `[data-testid="move-to-page"][data-page-id="${id}"]`
      await waitFor(`!!document.querySelector('${TARGET(open)}')`, 5000)
      const listed = await evaluate(`JSON.stringify({ open: !!document.querySelector('${TARGET(open)}'), here: document.querySelector('${TARGET(open2)}')?.disabled ?? null, row: !!document.querySelector('${TARGET(rowId)}') })`)
      await snap('ti2-picker-1280-light.png')
      check('★ 데이터베이스 화면의 옮기기 창에 페이지가 선다 — 지금 페이지는 현재 위치 · 자기 항목의 페이지는 없다',
        pickerUp && listed === JSON.stringify({ open: true, here: true, row: false }), JSON.stringify({ listed, narrowedTi2 }))
      await clickSelector(TARGET(open))
      const trailIn = await waitFor(`!document.querySelector('[data-testid="move-picker"]') && (document.querySelector('${HEADER}')?.textContent ?? '').includes(${JSON.stringify(`옮김 공용 ${stamp}`)})`, 15000)
      check('★ 창에서 페이지로 옮기면(보는 사람이 같으면 묻지 않는다) 주소는 그대로고 머리 경로가 그 페이지로 바뀐다 · 본문에 선다',
        trailIn && (await evaluate('location.pathname')) === `/w/${workspaceId}/db/${db.id}` && (await inBody(open, db.id)) === 'database' && (await inBody(open2, db.id)) === null,
        JSON.stringify({ trailIn, header: await textOf(HEADER), path: await evaluate('location.pathname') }))
      await openPicker()
      await narrowMovePicker(stamp)
      await waitFor(`!!document.querySelector('[data-testid="move-to-workspace"]')`, 5000)
      await clickSelector('[data-testid="move-to-workspace"]')
      await confirmMoveIfAsked()
      const trailOut = await waitFor(`!document.querySelector('[data-testid="move-picker"]') && !(document.querySelector('${HEADER}')?.textContent ?? '').includes(${JSON.stringify(`옮김 공용 ${stamp}`)})`, 15000)
      check('★ 창에서 워크스페이스 최상위로 — 머리 경로에서 페이지가 빠지고 본문에서도 사라진다',
        trailOut && (await waitFor(atTop(db.id), 10000)) && (await inBody(open, db.id)) === null && (await evaluate('location.pathname')) === `/w/${workspaceId}/db/${db.id}`,
        JSON.stringify({ trailOut, header: await textOf(HEADER) }))

      // ── ⑦ 좁은 화면 — 창이 화면 안에 선다(단추 기준이면 왼쪽 절반이 화면 밖이었다) ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
      await openPicker()
      await waitFor(`!!document.querySelector('${TARGET(open)}')`, 5000)
      const box = JSON.parse((await evaluate(`(() => { const r = document.querySelector('[data-testid="move-picker"]')?.getBoundingClientRect(); return JSON.stringify(r ? { left: r.left, right: r.right, width: innerWidth } : null) })()`)) ?? 'null')
      check('★ 폭 390 — 데이터베이스 화면의 옮기기 창이 화면 안에 다 선다', box !== null && box.width === 390 && box.left >= 0 && box.right <= 390, JSON.stringify(box))
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── 사진 — 어두운 화면 · 폭 390 ──
      if (photos !== '') {
        for (const [name, width, dark] of [['1280-dark', 1280, true], ['390', 390, false]]) {
          await send('Emulation.setDeviceMetricsOverride', { width, height: width === 390 ? 800 : 900, deviceScaleFactor: 1, mobile: false })
          const paint = () => evaluate(`document.documentElement.dataset.theme = '${dark ? 'dark' : (theme ?? 'system')}'`)
          await openBody(secret)
          await paint()
          if (width === 390) await clickUntil('[data-testid="sidebar-drawer-toggle"]', `document.querySelector('${ROW(db.id)}')?.getBoundingClientRect().width > 0`, 5, 3000)
          const spot = await dragTo(db.id, secret, 0.5)
          await inside(secret)
          await snap(`ti2-drag-inside-${name}.png`)
          await release(spot.x, spot.y)
          await waitFor(`!!document.querySelector('${CONFIRM}')`, 10000)
          await snap(`ti2-confirm-into-${name}.png`)
          await clickSelector('[data-testid="tree-move-preview-cancel"]')
          await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
          await waitFor(`!!document.querySelector('[data-testid="move-open"]')`, 15000)
          await paint()
          await openPicker()
          await waitFor(`!!document.querySelector('${TARGET(open)}')`, 5000)
          await snap(`ti2-picker-${name}.png`)
        }
      }
    } finally {
      await release(5, 5).catch(() => undefined)
      await evaluate(`document.documentElement.dataset.theme = '${theme ?? 'system'}'`).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride')
      for (const one of [db.id, secret, open, open2]) await api('POST', `/pages/${one}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
