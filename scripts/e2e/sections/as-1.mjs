import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, evaluate, key, move, press, rect, release, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('데이터베이스 끌기의 가장자리 자동 스크롤 (AS-1 · F-04-03)')) { try {
    // 데이터베이스의 끌기도 포인터 이벤트로 만든 것이라 브라우저 DnD 의 자동 스크롤이 없었다 — 화면 밖 열 · 행으로는 한 번에 못 끌었다. 끄는 동안 포인터를
    // 가장자리에 멈춰 두면 저절로 굴러야 한다(공용 루프 `drag-autoscroll.ts`). ★ 보드 — 열이 화면 밖까지 있는 보드에서 카드를 오른쪽 가장자리에 대면 보드가
    // 굴러가고, 처음에 안 보이던 열에 놓으면 서버에 그 열로 저장된다(굴린 만큼 좌표를 옮겨 판정 — 안 옮기면 엉뚱한 열) · 가장자리를 떠나면 멈춘다 · Esc 로
    // 취소하면 멈추고 자리가 그대로다 · 놓은 뒤에는 더 굴지 않는다. ★ 표 — 행 60개인 표에서 첫 행을 아래 가장자리에 대면 페이지가 굴러가고 놓은 자리(화면의
    // 줄)와 저장된 순서가 같다. 열 머리 끌기는 표의 가로 상자를 굴린다. 스스로 데이터를 만든다(API).
    const stamp = Date.now()
    const mkDb = async (name) => {
      const db = (await api('POST', '/databases', { name })).body.database
      const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      return { db, view: db.defaultViewId, ds: db.dataSourceId, titleProp }
    }
    const titleCell = (d, title) => ({ propertyId: d.titleProp, value: { type: 'title', title: [textRun(title)] } })
    const until = async (fn, ms = 10000) => {
      const end = Date.now() + ms
      while (Date.now() < end) {
        if (await fn()) return true
        await sleep(100)
      }
      return false
    }
    /** 값이 멈출 때까지(300ms 동안 그대로) 기다린다 — 끝에 닿았다는 뜻 */
    const settleOf = async (read) => {
      let last = -1
      let same = 0
      for (let i = 0; i < 100 && same < 6; i += 1) {
        const now = await read()
        same = now === last ? same + 1 : 0
        last = now
        await sleep(50)
      }
      return last
    }
    const ramp = async (x0, y0, x1, y1) => {
      for (let i = 1; i <= 8; i += 1) {
        await move(x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8, true)
        await sleep(16)
      }
    }
    const W = 1000
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: W, height: 600, deviceScaleFactor: 1, mobile: false })

      // ── 보드 ──
      const b = await mkDb(`AS-1 보드 ${stamp}`)
      const status = (await api('POST', `/data-sources/${b.ds}/properties`, { name: '상태', type: 'select' })).body.property.id
      const opts = []
      for (let i = 1; i <= 12; i += 1) opts.push((await api('POST', `/data-sources/${b.ds}/properties/${status}/options`, { name: `열 ${i}` })).body.option.id)
      const mkCard = async (title, opt) =>
        (await api('POST', `/views/${b.view}/rows`, { cells: [titleCell(b, title), { propertyId: status, value: { type: 'select', select: { id: opt } } }] })).body.row.id
      const c1 = await mkCard('카드 1', opts[0])
      const c2 = await mkCard('카드 2', opts[0])
      const boardView = (await api('POST', `/databases/${b.db.id}/views`, { type: 'board', groupBy: { property_id: status } })).body.view.id
      const statusOf = async (rowId) => ((await api('GET', `/views/${b.view}/rows`)).body.rows.find((r) => r.id === rowId)?.properties[status]?.select?.id) ?? null
      const BOARD = '[data-testid="db-board"]'
      const COL = (key) => `[data-testid="db-board-column"][data-group-key="${key}"]`
      const boardLeft = () => evaluate(`document.querySelector('${BOARD}').scrollLeft`)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${b.db.id}?v=${boardView}` })
      check('전제 — 열 12개 · 마지막 열은 처음에 화면 밖(오른쪽)', (await waitFor(`!!document.querySelector('${COL(opts[11])}') && !!document.querySelector('[data-row-id="${c2}"]')`, 15000))
        && (await evaluate(`document.querySelector('${COL(opts[11])}').getBoundingClientRect().left > innerWidth`)), JSON.stringify(await rect(COL(opts[11]))))

      // 하이드레이션 전에 누르면 끌기가 시작되지 않고 Chrome 의 글자 선택이 대신 보드를 굴린다(빌드 직후 첫 판에서 네 번 다 그랬다)
      await waitHydrated(`${BOARD} [data-row-id="${c1}"]`)
      const box = await rect(BOARD)
      const edgeX = Math.min(box.x + box.w, W) - 4
      const centerX = box.x + 200
      const r1 = await rect(`${BOARD} [data-row-id="${c1}"]`)
      const sx = r1.x + r1.w / 2
      const sy = r1.y + r1.h / 2
      await move(sx, sy)
      await press(sx, sy)
      await ramp(sx, sy, edgeX, sy)
      const grew = await waitFor(`document.querySelector('${BOARD}').scrollLeft > 300`, 5000)
      // 가장자리를 떠나면 멈춘다 — 가운데로 옮기고 300ms 씩 두 번 읽어 같다 · 다시 가장자리에 대면 이어서 굴러간다
      await ramp(edgeX, sy, centerX, sy)
      await sleep(250)
      const left1 = await boardLeft()
      await sleep(400)
      const left2 = await boardLeft()
      await ramp(centerX, sy, edgeX, sy)
      const resumed = await waitFor(`document.querySelector('${BOARD}').scrollLeft > ${left2} + 150`, 5000)
      const endLeft = await settleOf(boardLeft)
      const atEnd = await evaluate(`(() => { const b = document.querySelector('${BOARD}'); return b.scrollLeft + b.clientWidth >= b.scrollWidth - 2 })()`)
      // 글자 선택이 굴린 것과 가른다 — 우리 끌기가 켜져 있어야 한다
      const dragOn = await evaluate(`!!document.querySelector('[data-row-id="${c1}"][data-dragging]')`)
      check('★ 카드를 오른쪽 가장자리에 대고 있으면 보드가 저절로 가로로 굴러간다 · 끝에 닿으면 멈춘다', dragOn && grew && resumed && atEnd && endLeft > 300, JSON.stringify({ dragOn, grew, resumed, atEnd, endLeft }))
      check('★ 가장자리를 떠나 가운데로 가면 멈춘다(굴러간 값이 그대로)', left1 === left2 && left2 > 300, JSON.stringify({ left1, left2 }))

      // 처음에 안 보이던 마지막 열 위로 — 그 열에 자리 표시가 선다(굴린 만큼 좌표를 옮겨 판정한다) · 놓으면 서버에 그 열로
      const last = await rect(COL(opts[11]))
      const tx = last.x + last.w / 2
      await ramp(edgeX, sy, tx, sy)
      const marked = await waitFor(`!!document.querySelector('${COL(opts[11])}[data-drop-target] [data-testid="db-board-drop"]')`, 3000)
      await release(tx, sy)
      const afterRelease = await boardLeft()
      await sleep(1000)
      check('★ 굴러가 처음에 안 보이던 마지막 열에 놓으면 그 열로 옮겨진다(서버 기준) · 놓은 뒤에는 더 굴지 않는다',
        marked && (await until(async () => (await statusOf(c1)) === opts[11])) && (await boardLeft()) === afterRelease,
        JSON.stringify({ marked, tx, endLeft, status: (await statusOf(c1)) === opts[11], afterRelease, now: await boardLeft() }))

      // Esc — 가장자리에서 굴러가는 도중에 취소하면 멈추고 카드는 제자리(서버도 그대로)
      await evaluate(`document.querySelector('${BOARD}').scrollLeft = 0`)
      await sleep(200)
      const r2 = await rect(`${BOARD} [data-row-id="${c2}"]`)
      const sx2 = r2.x + r2.w / 2
      const sy2 = r2.y + r2.h / 2
      await move(sx2, sy2)
      await press(sx2, sy2)
      await ramp(sx2, sy2, edgeX, sy2)
      const grew2 = await waitFor(`document.querySelector('${BOARD}').scrollLeft > 300`, 5000)
      await key('Escape')
      await sleep(150)
      const esc1 = await boardLeft()
      await sleep(500)
      const esc2 = await boardLeft()
      await release(edgeX, sy2)
      await sleep(600)
      check('★ Esc 로 취소하면 굴러가기가 멈추고 · 자리 표시가 없고 · 카드는 제자리다(서버도 그대로)',
        grew2 && esc1 === esc2 && !(await evaluate(`!!document.querySelector('[data-testid="db-board-drop"]')`)) && (await statusOf(c2)) === opts[0],
        JSON.stringify({ grew2, esc1, esc2, status: (await statusOf(c2)) === opts[0] }))

      // ── 표 ── 행 60개 — 첫 행을 아래 가장자리로
      const t = await mkDb(`AS-1 표 ${stamp}`)
      const ids = []
      for (let i = 1; i <= 60; i += 1) ids.push((await api('POST', `/views/${t.view}/rows`, { cells: [titleCell(t, `행 ${String(i).padStart(2, '0')}`)] })).body.row.id)
      const PAGE = `(() => { for (let n = document.querySelector('[data-testid="db-table-scroll"]').parentElement; n; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n } return document.scrollingElement })()`
      const pageTop = () => evaluate(`(${PAGE}).scrollTop`)
      const GRIP = (id) => `tbody tr[data-row-id="${id}"] [data-testid="db-row-grip"]`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${t.db.id}?v=${t.view}` })
      const rendered = await waitFor(`document.querySelectorAll('tbody tr[data-row-id]').length >= 50 && !!document.querySelector('${GRIP(ids[0])}')`, 15000)
      const shown = await evaluate(`[...document.querySelectorAll('tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId)`)
      check('전제 — 표가 50행 넘게 그려지고 페이지가 세로로 넘친다', rendered && (await evaluate(`(() => { const s = ${PAGE}; return s.scrollHeight > s.clientHeight + 300 })()`)), JSON.stringify({ rows: shown.length, top: await pageTop() }))

      await waitHydrated(GRIP(ids[0]))
      const edge = await evaluate(`(() => { const s = ${PAGE}; const r = s === document.scrollingElement ? { bottom: innerHeight } : s.getBoundingClientRect(); return Math.min(r.bottom, innerHeight) - 3 })()`)
      const g0 = await rect(GRIP(ids[0]))
      const gx = g0.x + g0.w / 2
      const gy = g0.y + g0.h / 2
      await move(gx, gy)
      await press(gx, gy)
      await ramp(gx, gy, gx, edge)
      const rowsGrew = await waitFor(`(${PAGE}).scrollTop > 200`, 5000)
      const tableEnd = await settleOf(pageTop)
      const tableAtEnd = await evaluate(`(() => { const s = ${PAGE}; return s.scrollTop + s.clientHeight >= s.scrollHeight - 2 })()`)
      check('★ 첫 행을 아래 가장자리에 대고 있으면 페이지가 저절로 굴러간다 · 끝에 닿으면 멈춘다', rowsGrew && tableAtEnd && tableEnd > 200, JSON.stringify({ rowsGrew, tableAtEnd, tableEnd }))
      // 포인터는 가장자리에 가만히 있다 — 표시 줄이 서 있다면 지금 화면 안이어야 한다(처음 자리에 남으면 위로 밀려 나간다). 끝까지 구르면 포인터는
      // 받은 마지막 행의 아래이고, 아직 안 받은 행이 있으면 그 자리엔 놓을 수 없어 줄이 없다(null — 맞다)
      const heldLine = await evaluate(`document.querySelector('[data-testid="db-row-drop-line"]')?.getBoundingClientRect().top ?? null`)
      check('★ 포인터를 가만히 두어도 굴러간 만큼 표시 줄이 따라온다(지금 화면 안)', heldLine === null || (heldLine > 0 && heldLine <= edge + 3), JSON.stringify({ heldLine, edge, tableEnd }))
      const targetId = shown[shown.length - 6]
      const tr = await rect(`tbody tr[data-row-id="${targetId}"]`)
      const toY = tr.y + 3
      await ramp(gx, edge, gx, toY)
      const lineUp = await waitFor(`!!document.querySelector('[data-testid="db-row-drop-line"]')`, 3000)
      const lineGap = await evaluate(`(() => { const l = document.querySelector('[data-testid="db-row-drop-line"]'); const t = document.querySelector('tbody tr[data-row-id="${targetId}"]'); return l && t ? Math.abs(l.getBoundingClientRect().top - t.getBoundingClientRect().top) : 999 })()`)
      await release(gx, toY)
      const topAfter = await pageTop()
      await sleep(1000)
      const serverIds = async () => (await api('GET', `/views/${t.view}/rows`)).body.rows.map((r) => r.id)
      const placed = await until(async () => { const s = await serverIds(); const i = s.indexOf(ids[0]); return i > 0 && s[i + 1] === targetId })
      check('★ 굴러 내려가 화면 밖이던 행의 앞에 놓으면 화면의 표시 줄(그 행의 윗선)과 저장된 순서가 같다 · 놓은 뒤에는 더 굴지 않는다',
        lineUp && lineGap <= 4 && placed && (await pageTop()) === topAfter, JSON.stringify({ lineUp, lineGap, placed, topAfter, now: await pageTop() }))

      // ── 열 머리 끌기 — 표의 가로 상자 ──
      const w = await mkDb(`AS-1 열 ${stamp}`)
      const cols = []
      for (let i = 1; i <= 12; i += 1) cols.push((await api('POST', `/data-sources/${w.ds}/properties`, { name: `열 ${i}`, type: 'rich_text' })).body.property.id)
      await api('POST', `/views/${w.view}/rows`, { cells: [titleCell(w, '행')] })
      const SCROLL = '[data-testid="db-table-scroll"]'
      const TH = (id) => `th[data-property-id="${id}"]`
      const tableLeft = () => evaluate(`document.querySelector('${SCROLL}').scrollLeft`)
      const headOrder = () => evaluate(`[...document.querySelectorAll('thead th[data-property-id]')].map((t) => t.dataset.propertyId)`)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${w.db.id}?v=${w.view}` })
      check('전제 — 표가 가로로 넘치고 마지막 열은 처음에 화면 밖', (await waitFor(`!!document.querySelector('${TH(cols[11])}') && !!document.querySelector('${TH(cols[0])} [data-testid="db-column-grab"]')`, 15000))
        && (await evaluate(`document.querySelector('${TH(cols[11])}').getBoundingClientRect().left > innerWidth`)), JSON.stringify(await rect(TH(cols[11]))))
      await waitHydrated(`${TH(cols[0])} [data-testid="db-column-grab"]`)
      const sbox = await rect(SCROLL)
      const sEdge = Math.min(sbox.x + sbox.w, W) - 4
      const grab = await rect(`${TH(cols[0])} [data-testid="db-column-grab"]`)
      const hx = grab.x + grab.w / 2
      const hy = grab.y + grab.h / 2
      await move(hx, hy)
      await press(hx, hy)
      await ramp(hx, hy, sEdge, hy)
      const colGrew = await waitFor(`document.querySelector('${SCROLL}').scrollLeft > 300`, 5000)
      await ramp(sEdge, hy, sbox.x + 300, hy)
      await sleep(250)
      const cl1 = await tableLeft()
      await sleep(400)
      const cl2 = await tableLeft()
      await ramp(sbox.x + 300, hy, sEdge, hy)
      await settleOf(tableLeft)
      const lastTh = await rect(TH(cols[11]))
      const lx = lastTh.x + lastTh.w - 12
      await ramp(sEdge, hy, lx, hy)
      const colMark = await waitFor(`document.querySelector('${TH(cols[11])}')?.dataset.colDrop === 'after'`, 3000)
      await release(lx, hy)
      const colAfter = await tableLeft()
      await sleep(1000)
      const orderNow = await headOrder()
      check('★ 열 머리를 가로 가장자리에 대면 표가 굴러가고 · 떠나면 멈추고 · 처음에 안 보이던 마지막 열 뒤에 놓으면 그 자리가 된다 · 놓은 뒤에는 더 굴지 않는다',
        colGrew && cl1 === cl2 && colMark && orderNow[orderNow.length - 1] === cols[0] && (await tableLeft()) === colAfter,
        JSON.stringify({ colGrew, cl1, cl2, colMark, last: orderNow[orderNow.length - 1] === cols[0], colAfter, now: await tableLeft() }))
      await send('Page.reload', {})
      await waitFor(`!!document.querySelector('${TH(cols[0])}')`, 15000)
      const orderServer = await headOrder()
      check('★ 서버 기준 — 옮긴 열이 맨 끝이다', orderServer[orderServer.length - 1] === cols[0], JSON.stringify(orderServer.slice(-2)))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
