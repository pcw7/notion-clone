import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, key, MOD, move, press, release, sectionIf,
    sectionThrew, send, session, SHIFT, snap, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('표의 칸 복사 · 붙여넣기 (CB-1 · F-03-16)')) { try {
    // 표의 칸 범위(정본 [보강 CB-1]) — 엑셀에서 온 글 붙여넣기 · 모자란 행 · 되돌리기(단추 · Mod+Z) · Shift+화살표 · 끌기 · Shift+누르기 · Esc ·
    // 범위 비우기 · 복사해 다른 곳에 · 남의 화면 · 볼 수만 있는 사람. 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    // 클립보드는 `DataTransfer` 를 든 `ClipboardEvent` 를 고른 칸에 보낸다(헤드리스에는 시스템 클립보드가 없다).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `칸 붙여넣기 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const addProp = async (name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).body.property.id
    const numProp = await addProp('수', 'number')
    const selProp = await addProp('분류', 'select')
    const memoProp = await addProp('메모', 'rich_text')
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    for (const name of ['가 행', '나 행', '다 행']) {
      await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(name)] } }] })
    }
    const serverRows = async () => (await api('GET', `/views/${view}/rows`)).body?.rows ?? []
    const serverNumbers = async () => (await serverRows()).map((r) => r.properties[numProp]?.number ?? null)
    const [rowA, rowB, rowC] = (await serverRows()).map((r) => r.id)
    const domRows = `[...document.querySelectorAll('tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId)`
    const CELL = (id, prop) => `tbody tr[data-row-id="${id}"] td[data-property-id="${prop}"]`
    const textOf = (id, prop) => `(document.querySelector(${JSON.stringify(CELL(id, prop))})?.textContent ?? '')`
    const LINE = '[data-testid="db-paste-text"]'
    const lineIs = (text) => waitFor(`document.querySelector('${LINE}')?.textContent === ${JSON.stringify(text)}`, 12000)
    const line = () => evaluate(`document.querySelector('${LINE}')?.textContent ?? ''`)
    const announced = () => evaluate(`document.querySelector('[data-testid="db-cells-status"]')?.textContent ?? ''`)
    const announces = (text) => waitFor(`document.querySelector('[data-testid="db-cells-status"]')?.textContent === ${JSON.stringify(text)}`, 5000)
    const ranged = () => evaluate(`document.querySelectorAll('td[data-range]').length`)
    const rangeIs = (n) => waitFor(`document.querySelectorAll('td[data-range]').length === ${n}`, 5000)
    const focused = (id, prop) => `document.activeElement === document.querySelector(${JSON.stringify(CELL(id, prop))})`
    /** 그 칸을 고른다 — 이미 고른 칸을 다시 누르면 편집이 열리므로 그때는 두고 간다. */
    const select = async (id, prop) => {
      if (!(await evaluate(focused(id, prop)))) await clickSelector(CELL(id, prop))
      const ok = await waitFor(focused(id, prop), 5000)
      await sleep(80)
      return ok
    }
    const clip = (type, data = {}) => evaluate(`(() => {
        const dt = new DataTransfer()
        for (const [k, v] of Object.entries(${JSON.stringify(data)})) dt.setData(k, v)
        const e = new ClipboardEvent('${type}', { clipboardData: dt, bubbles: true, cancelable: true })
        document.activeElement.dispatchEvent(e)
        return { prevented: e.defaultPrevented, plain: dt.getData('text/plain'), html: dt.getData('text/html'), ours: dt.getData('application/x-notion-cells+json') }
      })()`)
    /** 복사의 몸은 늦게 받는 조각이다 — 우리 형식이 실릴 때까지 다시. */
    const copied = async () => {
      let got = await clip('copy')
      for (let i = 0; i < 40 && got.ours === ''; i += 1) {
        await sleep(150)
        got = await clip('copy')
      }
      return got
    }
    const center = (sel) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    const shiftClick = async (sel) => {
      const at = await center(sel)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, modifiers: SHIFT })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1, modifiers: SHIFT })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1, modifiers: SHIFT })
      await sleep(100)
    }
    const open = async (count = 3) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      await waitFor(`${domRows}.length >= ${count} && !!document.querySelector(${JSON.stringify(CELL(rowA, numProp))})`, 15000)
      const up = await waitHydrated(CELL(rowA, numProp))
      await sleep(80)
      return up
    }
    try {
      check('전제 — 표에 행 셋', await open(), JSON.stringify(await evaluate(domRows)))

      // ── 엑셀에서 온 글 붙여넣기 — 모자란 행 · 읽지 못한 값 ──
      const excel = '1,200\t가\t메모 1\r\n50%\t나\t"줄\n바꿈"\r\n3\t다\t메모 3\r\n글자\t라\t메모 4\r\n'
      await select(rowA, numProp)
      await clip('paste', { 'text/plain': excel })
      check('★ 붙여넣기 — 결과 줄이 붙인 칸 · 새 행 · 읽지 못한 값을 말한다',
        await lineIs('11칸을 붙였습니다 · 새 행 1개 · 읽지 못한 값 1칸'), await line())
      check('★ 모자란 행은 새로 만든다 — 쉼표 · % 를 수로 읽고 · 없는 선택 옵션은 만든다',
        (await waitFor(`${domRows}.length === 4 && ${textOf(rowA, selProp)}.includes('가') && ${textOf(rowC, memoProp)}.includes('메모 3')`, 10000))
          && (await serverNumbers()).join() === '1200,0.5,3,',
        `${JSON.stringify(await serverNumbers())} ${JSON.stringify(await evaluate(domRows))}`)
      await snap('pasted-line.png')
      await clickSelector('[data-testid="db-paste-undo"]')
      check('★ 되돌리기 단추 — 값이 돌아가고 만든 행은 사라진다',
        (await lineIs('되돌렸습니다')) && (await waitFor(`${domRows}.length === 3 && !${textOf(rowA, selProp)}.includes('가')`, 10000))
          && (await serverNumbers()).join() === ',,',
        `${await line()} ${JSON.stringify(await serverNumbers())}`)

      await select(rowA, numProp)
      await clip('paste', { 'text/plain': '7\n8' })
      await lineIs('2칸을 붙였습니다')
      await select(rowA, numProp)
      await key('z', MOD)
      check('★ Mod+Z — 결과 줄이 서 있는 동안 붙인 것을 되돌린다',
        (await lineIs('되돌렸습니다')) && (await serverNumbers()).join() === ',,', `${await line()} ${JSON.stringify(await serverNumbers())}`)

      // ── 범위 — 키보드 · 끌기 · Shift+누르기 · Esc ──
      await select(rowA, numProp)
      await clip('paste', { 'text/plain': '10\t가\n20\t나\n30\t다' })
      await lineIs('6칸을 붙였습니다')
      await select(rowA, numProp)
      await key('ArrowDown', SHIFT)
      await key('ArrowRight', SHIFT)
      check('★ Shift+화살표 — 2행 2열 · aria-selected 와 읽어 주기',
        (await rangeIs(4)) && (await announces('2행 2열을 골랐습니다')) && (await evaluate(`[...document.querySelectorAll('td[data-range]')].every((td) => td.getAttribute('aria-selected') === 'true')`))
          && (await evaluate(`document.querySelector('[data-testid="db-table"]').getAttribute('aria-multiselectable') === 'true'`)),
        `${await ranged()} ${await announced()}`)
      await key('Escape')
      check('★ Esc — 범위는 끝 칸 하나로 접히고 칸 선택은 남는다', (await rangeIs(0)) && (await evaluate(focused(rowB, selProp))), String(await ranged()))

      const from = await center(CELL(rowA, numProp))
      const to = await center(CELL(rowC, memoProp))
      await move(from.x, from.y)
      await press(from.x, from.y)
      await move((from.x + to.x) / 2, (from.y + to.y) / 2, true)
      await move(to.x, to.y, true)
      await release(to.x, to.y)
      check('★ 끌기 — 3행 3열 · 글자는 선택되지 않는다 · 편집이 열리지 않는다',
        (await rangeIs(9)) && (await announces('3행 3열을 골랐습니다')) && (await evaluate(`String(window.getSelection()) === '' && !document.querySelector('td[data-editing]')`)),
        `${await ranged()} ${await announced()}`)
      await snap('range-light.png')
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('range-dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })

      await key('Escape')
      await rangeIs(0)
      await select(rowA, titleProp)
      await shiftClick(CELL(rowB, selProp))
      check('★ Shift+누르기 — 고른 칸에서 누른 칸까지', await rangeIs(6), String(await ranged()))
      await key('ArrowDown')
      check('Shift 없는 화살표는 범위를 버린다', await rangeIs(0), String(await ranged()))

      // ── 범위 비우기 ──
      await select(rowA, numProp)
      await key('ArrowDown', SHIFT)
      await key('ArrowRight', SHIFT)
      await rangeIs(4)
      await key('Delete')
      check('★ Delete — 범위의 칸을 모두 비우고 되돌리기가 선다',
        (await lineIs('4칸을 비웠습니다')) && (await serverNumbers()).join() === ',,30' && (await evaluate(`!!document.querySelector('[data-testid="db-paste-undo"]')`)),
        `${await line()} ${JSON.stringify(await serverNumbers())}`)
      await clickSelector('[data-testid="db-paste-undo"]')
      check('비운 것을 되돌린다', (await lineIs('되돌렸습니다')) && (await serverNumbers()).join() === '10,20,30', JSON.stringify(await serverNumbers()))

      // ── 복사해 다른 곳에 ──
      await key('Escape')
      await select(rowA, numProp)
      await key('ArrowRight', SHIFT)
      await rangeIs(2)
      const got = await copied()
      check('★ 복사 — 글(TSV) · 표(HTML) · 우리 형식 셋을 싣고 브라우저의 복사를 막는다',
        got.prevented && got.plain === '10\t가' && got.html.includes('<table>') && got.ours.includes(numProp), JSON.stringify(got).slice(0, 300))
      await key('Escape')
      await select(rowC, numProp)
      await clip('paste', { 'text/plain': got.plain, 'text/html': got.html, 'application/x-notion-cells+json': got.ours })
      check('★ 다른 칸에 붙인다', (await lineIs('2칸을 붙였습니다')) && (await serverNumbers()).join() === '10,20,10', `${await line()} ${JSON.stringify(await serverNumbers())}`)
      await select(rowA, numProp)
      await key('ArrowDown', SHIFT)
      await key('ArrowDown', SHIFT)
      await rangeIs(3)
      await clip('paste', { 'text/plain': '5' })
      check('★ 한 칸을 범위에 — 모두 그 값', (await lineIs('3칸을 붙였습니다')) && (await serverNumbers()).join() === '5,5,5', `${await line()} ${JSON.stringify(await serverNumbers())}`)

      // ── 남의 화면 ──
      const other = await joinAs(workspaceId, await createUser(`칸 함께 ${stamp % 100000}`), 'member')
      const granted = await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: other.userId }, level: 'edit' })
      const theirs = await api('POST', `/data-sources/${db.dataSourceId}/cells`, { op: 'paste', viewId: view, rows: [{ rowId: rowB, cells: [{ propertyId: memoProp, text: '남이 붙임' }] }], creates: [] },
        { ...authed, cookie: `nc_session=${other.token}` })
      check('★ 다른 사람이 붙인 것이 이 화면에 온다',
        granted.status === 200 && theirs.status === 200 && (await waitFor(`${textOf(rowB, memoProp)}.includes('남이 붙임')`, 20000)), `${granted.status} ${theirs.status}`)

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`칸 보기 ${stamp % 100000}`), 'member')
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await browseAs(viewer.token)
      await open()
      await select(rowA, numProp)
      await key('ArrowDown', SHIFT)
      await rangeIs(2)
      const seen = await copied()
      check('★ 볼 수만 있는 사람도 복사한다', seen.plain === '5\n5', JSON.stringify(seen.plain))
      await clip('paste', { 'text/plain': '99' })
      check('★ 볼 수만 있으면 붙이지 않고 말한다', (await lineIs('이 표를 고칠 권한이 없습니다.')) && (await serverNumbers()).join() === '5,5,5', `${await line()} ${JSON.stringify(await serverNumbers())}`)
      await snap('viewer.png')
      const cut = await clip('cut')
      check('잘라내기는 복사만 하고 말한다', cut.plain === '5\n5' && (await lineIs('이 표를 고칠 권한이 없어 복사만 했습니다.')) && (await serverNumbers()).join() === '5,5,5', `${cut.plain} ${await line()}`)
    } finally {
      await browseAs(session)
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
