import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    afterFocusTimer, authed, BASE, check, click, evaluate, key, MOD, move, pagesUrl, paragraphOf, press, readBody, rect, release, saveBody,
    sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('심플 표의 열 폭 (TW-1 · F-01-18)')) { try {
    // 심플 표의 첫 열 경계를 끌면 그 열 폭이 바뀌고(놓을 때 한 번 · 표 블록의 `column_widths`) 새로고침 뒤에도 같다 · 실행 취소 한 번에
    // 돌아온다 · 열을 넣으면 폭이 자기 열을 따라간다 · 읽기 전용(잠금)에는 손잡이가 없다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const tPage = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `열 폭 ${stamp}` }) })).json()).page.id
    const ids = { above: randomUUID(), table: randomUUID(), below: randomUUID() }
    const trow = (...cells) => ({ id: randomUUID(), type: 'table_row', title: [], properties: { cells: cells.map((c) => [textRun(c)]) }, format: {}, children: [] })
    await saveBody(tPage, { blocks: [
      paragraphOf(ids.above, '표 위'),
      { id: ids.table, type: 'table', title: [], properties: {}, format: {}, children: [trow('가1', '나1', '다1'), trow('가2', '나2', '다2')] },
      paragraphOf(ids.below, '표 아래'),
    ] })
    const CELLS = `[data-block-id="${ids.table}"] .blk-table tr:first-child td`
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${tPage}` })
      await waitFor(`!!document.querySelector('${CELLS}') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitHydrated('[data-testid="page-lock-toggle"], section[aria-label="본문"]', 15000)
    }
    /** 첫 행 셀의 가로 폭들(px · 반올림). */
    const colWidths = () => evaluate(`[...document.querySelectorAll('${CELLS}')].map((c) => Math.round(c.getBoundingClientRect().width))`)
    const serverWidths = async () => {
      const t = (await readBody(tPage)).doc.blocks.find((b) => b.type === 'table')
      return t?.properties?.column_widths ?? null
    }
    const serverIs = async (test) => {
      let got = null
      for (let i = 0; i < 60; i += 1) {
        got = await serverWidths()
        if (test(got)) return [true, got]
        await sleep(150)
      }
      return [false, got]
    }
    /** `index` 열의 오른쪽 경계를 `dx` 만큼 끈다(놓을 때까지 8걸음). */
    const dragBoundary = async (index, dx) => {
      const r = await evaluate(`(() => {
          const c = document.querySelectorAll('${CELLS}')[${index}]
          const b = c.getBoundingClientRect()
          return { x: b.right, y: b.top + b.height / 2 }
        })()`)
      await move(r.x - 40, r.y)
      await move(r.x, r.y)
      const hovered = await waitFor(`document.querySelector('[data-block-id="${ids.table}"] .blk-table')?.getAttribute('data-resize') === 'hover'`, 2000)
      await press(r.x, r.y)
      for (let i = 1; i <= 8; i += 1) {
        await move(r.x + (dx * i) / 8, r.y, true)
        await sleep(16)
      }
      await release(r.x + dx, r.y)
      return hovered
    }

    await open()
    const before = await colWidths()
    check('전제 — 폭이 없는 표는 지금의 자동 배치(colgroup 없음)', before.length === 3 && (await evaluate(`!document.querySelector('[data-block-id="${ids.table}"] .blk-table colgroup > col')`)), JSON.stringify(before))

    const hovered = await dragBoundary(0, 70)
    check('전제 — 열 경계 위에서 손잡이(커서)가 선다', hovered)
    const after = await colWidths()
    check('★ 첫 열 경계를 끌면 그 열 폭이 바뀐다(끄는 만큼 · 나머지는 그대로)', Math.abs(after[0] - (before[0] + 70)) <= 2 && Math.abs(after[1] - before[1]) <= 2 && Math.abs(after[2] - before[2]) <= 2, JSON.stringify({ before, after }))
    check('★ 폭을 가진 표는 colgroup(열마다 col)이 선다', await evaluate(`document.querySelectorAll('[data-block-id="${ids.table}"] .blk-table colgroup > col').length === 3 && document.querySelector('[data-block-id="${ids.table}"] .blk-table').getAttribute('data-column-widths') === 'true'`))
    const [saved, savedGot] = await serverIs((w) => Array.isArray(w) && w.length === 3 && typeof w[0] === 'number' && Math.abs(w[0] - after[0]) <= 2)
    check('★ 서버 — 표의 column_widths · 첫 열이 끈 폭(정수 px)', saved && Number.isInteger(savedGot[0]), JSON.stringify(savedGot))
    const widthsAfterFirst = savedGot

    await open()
    const reloaded = await colWidths()
    check('★ 새로고침 뒤에도 같다(서버 저장)', Math.abs(reloaded[0] - after[0]) <= 2 && Math.abs(reloaded[1] - after[1]) <= 2, JSON.stringify({ after, reloaded }))

    // 실행 취소 한 번 — 이번 판에서 끈 둘째 열이 한 번에 돌아온다(첫 열은 그대로)
    const beforeSecond = await colWidths()
    await dragBoundary(1, 50)
    const afterSecond = await colWidths()
    check('둘째 열 경계도 끈다', Math.abs(afterSecond[1] - (beforeSecond[1] + 50)) <= 2 && Math.abs(afterSecond[0] - beforeSecond[0]) <= 2, JSON.stringify({ beforeSecond, afterSecond }))
    await serverIs((w) => Array.isArray(w) && typeof w[1] === 'number' && Math.abs(w[1] - afterSecond[1]) <= 2)
    const cell = await rect(`${CELLS}:nth-child(3)`)
    let inCell = false
    for (let i = 0; i < 10 && !inCell; i += 1) {
      await click(cell.x + 6, cell.y + cell.h / 2)
      inCell = await waitFor(`(() => { const c = document.querySelectorAll('${CELLS}')[2]; return !!c && c.contains(window.getSelection()?.anchorNode ?? null) })()`, 500)
    }
    await afterFocusTimer()
    await key('z', MOD)
    const undone = await waitFor(`(() => { const w = [...document.querySelectorAll('${CELLS}')].map((c) => Math.round(c.getBoundingClientRect().width)); return Math.abs(w[1] - ${beforeSecond[1]}) <= 2 && Math.abs(w[0] - ${beforeSecond[0]}) <= 2 })()`, 5000)
    check('★ 실행 취소 한 번에 둘째 열 폭이 돌아온다(첫 열은 그대로)', undone, JSON.stringify(await colWidths()))
    const [undoneSaved, undoneGot] = await serverIs((w) => Array.isArray(w) && Math.abs(w[0] - widthsAfterFirst[0]) <= 2 && (w[1] === widthsAfterFirst[1] || w[1] === null || Math.abs(w[1] - beforeSecond[1]) <= 2))
    check('서버 — 취소한 폭이 저장된다', undoneSaved, JSON.stringify(undoneGot))

    // 열 넣기 — 첫 열 위의 열 손잡이 → '왼쪽에 열 넣기' : 넣은 열은 기본 폭 · 첫 열의 폭은 둘째 자리로 따라간다
    const widthsBeforeInsert = await colWidths()
    const first = await rect(`${CELLS}:nth-child(1)`)
    let handle = null
    for (let i = 0; i < 6 && handle === null; i += 1) {
      await move(first.x + first.w / 2, first.y + first.h / 2)
      await sleep(120)
      handle = await evaluate(`(() => {
          const h = document.querySelector('.blk-table-handle[data-axis="column"]')
          if (!h) return null
          const b = h.getBoundingClientRect()
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
        })()`)
    }
    check('전제 — 첫 열 위에 열 손잡이가 선다', handle !== null)
    if (handle) {
      await click(handle.x, handle.y)
      await waitFor(`!!document.querySelector('[role="menu"][aria-label="열 메뉴"]')`, 3000)
      const item = await evaluate(`(() => {
          const el = [...document.querySelectorAll('[role="menu"][aria-label="열 메뉴"] [role="menuitem"]')].find((b) => b.textContent.trim().startsWith('왼쪽에 열 넣기'))
          if (!el) return null
          const b = el.getBoundingClientRect()
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
        })()`)
      if (item) await click(item.x, item.y)
    }
    check('열이 넷이 된다', await waitFor(`document.querySelectorAll('${CELLS}').length === 4`, 5000))
    const grown = await colWidths()
    check('★ 열을 넣으면 앞 열의 폭이 그 열을 따라간다(첫 열 폭이 둘째 자리로 · 넣은 열은 기본 폭)',
      Math.abs(grown[1] - widthsBeforeInsert[0]) <= 2 && Math.abs(grown[0] - 120) <= 3, JSON.stringify({ widthsBeforeInsert, grown }))
    const [grownSaved, grownGot] = await serverIs((w) => Array.isArray(w) && w.length === 4 && w[0] === null && typeof w[1] === 'number')
    check('★ 서버 — 폭 배열이 열 수(4)에 맞고 넣은 자리(앞)는 null', grownSaved, JSON.stringify(grownGot))

    // 읽기 전용 — 잠그면 열 경계에 손잡이가 없고 끌어도 폭이 그대로다
    const locked = await fetch(`${pagesUrl}/${tPage}/lock`, { method: 'PUT', headers: authed })
    check('전제 — 잠갔고 열어 둔 편집기가 읽기 전용이 됐다', locked.ok && (await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 15000)), String(locked.status))
    const lockedBefore = await colWidths()
    const edge = await evaluate(`(() => {
        const c = document.querySelectorAll('${CELLS}')[1]
        const b = c.getBoundingClientRect()
        return { x: b.right, y: b.top + b.height / 2 }
      })()`)
    await move(edge.x - 30, edge.y)
    await move(edge.x, edge.y)
    await sleep(200)
    check('★ 읽기 전용 — 열 경계에 손잡이(커서)가 없다', await evaluate(`!document.querySelector('[data-block-id="${ids.table}"] .blk-table')?.hasAttribute('data-resize')`))
    await press(edge.x, edge.y)
    for (let i = 1; i <= 4; i += 1) await move(edge.x + 15 * i, edge.y, true)
    await release(edge.x + 60, edge.y)
    await sleep(400)
    check('★ 읽기 전용 — 끌어도 폭이 그대로다', JSON.stringify(await colWidths()) === JSON.stringify(lockedBefore), JSON.stringify({ lockedBefore, now: await colWidths() }))
    await fetch(`${pagesUrl}/${tPage}/lock`, { method: 'DELETE', headers: authed })
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
