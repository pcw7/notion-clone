import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    afterFocusTimer, authed, BASE, check, click, evaluate, key, MOD, move, openTab, pagesUrl, paragraphOf, press, readBody, release,
    saveBody, sectionIf, sectionThrew, send, SHIFT, snap, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('표 블록 — 행 · 열 옮기기 (TB-1 · F-01-18)')) { try {
    // 손잡이를 끌어 행 · 열을 옮긴다(놓을 때 한 번) · 누르기만 하면 메뉴 · Esc 로 그만둔다 · 메뉴(손잡이 · 블록 메뉴의 '표')로도 옮긴다 ·
    // 복제 · 내용 지우기 · 페이지 폭에 맞추기 · 넓은 표의 자동 굴림 · 실행 취소 · 둘째 탭 · 제안 모드 · 읽기 전용 · 390px. 자기 데이터를
    // 스스로 만든다 — E2E_ONLY 로 홀로 돈다. E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const tPage = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `표 옮기기 ${stamp}` }) })).json()).page.id
    const ids = { above: randomUUID(), table: randomUUID(), wide: randomUUID(), below: randomUUID() }
    const trow = (...cells) => ({ id: randomUUID(), type: 'table_row', title: [], properties: { cells: cells.map((c) => (c === '' ? [] : [textRun(c)])) }, format: {}, children: [] })
    const rows = [trow('가1', '나1', '다1'), trow('가2', '나2', '다2'), trow('가3', '나3', '다3')]
    const rowId = { '1': rows[0].id, '2': rows[1].id, '3': rows[2].id }
    const wideRows = [trow(...Array.from({ length: 10 }, (_, i) => `넓${i + 1}`)), trow(...Array.from({ length: 10 }, (_, i) => `칸${i + 1}`))]
    const tableBlock = (id, list, properties) => ({ id, type: 'table', title: [], properties, format: {}, children: list })
    const pageDoc = () => ({ blocks: [
      paragraphOf(ids.above, '표 위'),
      tableBlock(ids.table, rows, { has_column_header: true, column_widths: [100, 160, 220] }),
      tableBlock(ids.wide, wideRows, { column_widths: Array.from({ length: 10 }, () => 200) }),
      paragraphOf(ids.below, '표 아래'),
    ] })
    await saveBody(tPage, pageDoc())

    const T = `[data-block-id="${ids.table}"] .blk-table`
    const W = `[data-block-id="${ids.wide}"] .blk-table`
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${tPage}` })
      await waitFor(`!!document.querySelector('${W} td') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitHydrated('[data-testid="page-lock-toggle"], section[aria-label="본문"]', 15000)
    }
    const grid = (sel = T) => evaluate(`[...document.querySelectorAll('${sel} tr')].map((tr) => [...tr.children].map((td) => td.textContent).join(' '))`)
    const gridIs = async (expected, sel = T, ms = 5000) => {
      const want = JSON.stringify(expected)
      return waitFor(`JSON.stringify([...document.querySelectorAll('${sel} tr')].map((tr) => [...tr.children].map((td) => td.textContent).join(' '))) === ${JSON.stringify(want)}`, ms)
    }
    const serverTable = async (id = ids.table) => {
      const t = (await readBody(tPage)).doc.blocks.find((b) => b.id === id)
      return t && {
        grid: (t.children ?? []).map((r) => (r.properties?.cells ?? []).map((c) => c.map((run) => run.plain_text ?? '').join('')).join(' ')),
        rows: (t.children ?? []).map((r) => r.id),
        widths: t.properties?.column_widths ?? null,
      }
    }
    const serverIs = async (test, id = ids.table) => {
      let got = null
      for (let i = 0; i < 60; i += 1) {
        got = await serverTable(id)
        if (got && test(got)) return [true, JSON.stringify(got)]
        await sleep(150)
      }
      return [false, JSON.stringify(got)]
    }
    const cellRect = (r, c, sel = T) => evaluate(`(() => {
        const el = document.querySelectorAll('${sel} tr')[${r}]?.children[${c}]
        if (!el) return null
        const b = el.getBoundingClientRect()
        return { x: b.x, y: b.y, w: b.width, h: b.height }
      })()`)
    /** (r, c) 셀에 포인터를 올리고 그 `axis` 손잡이의 가운데를 돌려준다. */
    const handleAt = async (axis, r, c, sel = T) => {
      await evaluate(`document.querySelectorAll('${sel} tr')[${r}]?.children[${c}]?.scrollIntoView({ block: 'center', inline: 'nearest' })`)
      for (let i = 0; i < 12; i += 1) {
        const cell = await cellRect(r, c, sel)
        await move(cell.x + cell.w / 2 + (i % 2), cell.y + cell.h / 2)
        await sleep(80)
        const h = await evaluate(`(() => { const e = document.querySelector('.blk-table-handle[data-axis="${axis}"]'); if (!e) return null
            const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
        if (h && (axis === 'row' ? Math.abs(h.y - (cell.y + cell.h / 2)) <= cell.h / 2 : Math.abs(h.x - (cell.x + cell.w / 2)) <= cell.w / 2)) return h
      }
      return null
    }
    const glide = async (from, to, steps = 8) => {
      for (let i = 1; i <= steps; i += 1) {
        await move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, true)
        await sleep(16)
      }
    }
    /** 손잡이를 잡아 `target(손잡이)` 까지 끈다(놓지 않는다). */
    const drag = async (axis, r, c, target, sel = T) => {
      const h = await handleAt(axis, r, c, sel)
      if (h === null) throw new Error(`손잡이가 없다: ${axis} ${r},${c}`)
      await move(h.x, h.y)
      await press(h.x, h.y)
      const to = await target(h)
      await glide(h, to)
      await sleep(60)
      return to
    }
    const bottomOf = (r, sel = T) => async (h) => { const c = await cellRect(r, 0, sel); return { x: h.x, y: c.y + c.h - 4 } }
    const topOf = (r, sel = T) => async (h) => { const c = await cellRect(r, 0, sel); return { x: h.x, y: c.y + 4 } }
    const rightOf = (c, sel = T) => async (h) => { const cell = await cellRect(0, c, sel); return { x: cell.x + cell.w - 6, y: h.y } }
    const dropLine = () => evaluate(`(() => { const e = document.querySelector('.blk-table-drop'); if (!e) return null; const b = e.getBoundingClientRect()
        return { x: b.x, y: b.y, w: b.width, h: b.height, axis: e.getAttribute('data-axis') } })()`)
    const said = (message) => waitFor(`[...document.querySelectorAll('.blk-table-live')].some((e) => e.textContent.replace(/\\u00a0/g, '') === ${JSON.stringify(message)})`, 3000)
    const menuOpen = (label) => evaluate(`!!document.querySelector('[role="menu"][aria-label="${label}"]')`)
    /** 손잡이 메뉴의 항목을 누른다. */
    const axisItem = async (axis, r, c, label, sel = T) => {
      const h = await handleAt(axis, r, c, sel)
      if (h === null) return false
      await click(h.x, h.y)
      const name = axis === 'row' ? '행 메뉴' : '열 메뉴'
      if (!(await waitFor(`!!document.querySelector('[role="menu"][aria-label="${name}"]')`, 3000))) return false
      const item = await evaluate(`(() => { const el = [...document.querySelectorAll('[role="menu"][aria-label="${name}"] [role="menuitem"]')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})
          if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
      if (!item) return false
      await click(item.x, item.y)
      return true
    }
    const caretCell = (sel = T) => evaluate(`(() => { const at = window.getSelection()?.anchorNode ?? null
        return [...document.querySelectorAll('${sel} td')].find((c) => c.contains(at))?.textContent ?? null })()`)
    const placeCaret = async (r, c, sel = T) => {
      await evaluate(`document.querySelectorAll('${sel} tr')[${r}]?.children[${c}]?.scrollIntoView({ block: 'center', inline: 'nearest' })`)
      for (let i = 0; i < 10; i += 1) {
        const cell = await cellRect(r, c, sel)
        await click(cell.x + cell.w - 12, cell.y + cell.h / 2)
        if (await waitFor(`(() => { const cell = document.querySelectorAll('${sel} tr')[${r}]?.children[${c}]; return !!cell && cell.contains(window.getSelection()?.anchorNode ?? null) && !!document.activeElement?.classList.contains('ProseMirror') })()`, 500)) {
          await afterFocusTimer()
          return true
        }
      }
      return false
    }
    /** 지금 열린 메뉴에서 ↓ 로 `label` 까지. */
    const arrowTo = async (label) => {
      for (let i = 0; i < 40; i += 1) {
        if (await evaluate(`document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true && document.activeElement.textContent.trim().startsWith(${JSON.stringify(label)})`)) return true
        await key('ArrowDown')
        await sleep(30)
      }
      return false
    }
    /** 캐럿이 있는 표에서 블록 메뉴(Mod+/) → '표' → `label` 을 키보드로. */
    const blockMenuPick = async (label) => {
      await key('/', MOD)
      if (!(await waitFor(`!!document.querySelector('.blk-menu [role="menuitem"]') && document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true`, 5000))) return false
      if (!(await arrowTo('표'))) return false
      await key('ArrowRight')
      await sleep(100)
      if (!(await arrowTo(label))) return false
      await key('Enter')
      return true
    }

    await open()
    check('전제 — 표 셋 행 · 세 열', await gridIs(['가1 나1 다1', '가2 나2 다2', '가3 나3 다3']), JSON.stringify(await grid()))

    // 행 끌기 — 첫 행을 맨 아래로
    await drag('row', 0, 0, bottomOf(2))
    const line = await dropLine()
    check('★ 끄는 동안 — 놓을 자리에 가로 파란 선 · 끄는 행은 덮개', line !== null && line.axis === 'row' && line.h <= 4 && line.w > 300 && (await evaluate(`!!document.querySelector('.blk-table-dim')`)), JSON.stringify(line))
    check('★ 끄는 동안 문서를 건드리지 않는다', (await grid())[0] === '가1 나1 다1', JSON.stringify(await grid()))
    await snap('drag-row-light.png')
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await snap('drag-row-dark.png')
    await send('Emulation.setEmulatedMedia', { features: [] })
    const end = await cellRect(2, 0)
    const hx = (await dropLine()).x + 5
    await release(hx, end.y + end.h - 4)
    check('★ 행을 끌어 놓으면 옮겨진다', await gridIs(['가2 나2 다2', '가3 나3 다3', '가1 나1 다1']), JSON.stringify(await grid()))
    check('★ 알림 — 3번째 행으로 옮겼습니다', await said('3번째 행으로 옮겼습니다'))
    check('★ 끌기는 메뉴를 열지 않는다 · 선 · 덮개가 치워진다', !(await menuOpen('행 메뉴')) && (await evaluate(`!document.querySelector('.blk-table-drop') && !document.querySelector('.blk-table-dim')`)))
    const [moved, movedGot] = await serverIs((t) => t.rows.join() === [rowId['2'], rowId['3'], rowId['1']].join())
    check('★ 서버 — 행의 차례 · 행 id 그대로', moved, movedGot)

    // 제자리 · 바로 옆 경계
    await drag('row', 0, 0, async (h) => { const c = await cellRect(1, 0); return { x: h.x, y: c.y + 3 } })
    check('★ 바로 옆 경계 — 선이 없다', (await dropLine()) === null && (await evaluate(`!!document.querySelector('.blk-table-dim')`)), JSON.stringify(await dropLine()))
    const near = await cellRect(1, 0)
    await release(near.x, near.y + 3)
    await sleep(300)
    check('★ 바로 옆 경계에 놓으면 아무것도 바뀌지 않는다', (await grid())[0] === '가2 나2 다2', JSON.stringify(await grid()))

    // 열 끌기 — 첫 열을 맨 오른쪽으로(폭이 따라간다)
    const colTo = await drag('column', 0, 0, rightOf(2))
    const vline = await dropLine()
    check('★ 열 — 놓을 자리에 세로 선', vline !== null && vline.axis === 'column' && vline.w <= 4 && vline.h > 60, JSON.stringify(vline))
    await snap('drag-column-light.png')
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await snap('drag-column-dark.png')
    await send('Emulation.setEmulatedMedia', { features: [] })
    await release(colTo.x, colTo.y)
    check('★ 열을 끌어 놓으면 모든 행에서 옮겨진다', await gridIs(['나2 다2 가2', '나3 다3 가3', '나1 다1 가1']), JSON.stringify(await grid()))
    check('★ 알림 — 3번째 열로 옮겼습니다', await said('3번째 열로 옮겼습니다'))
    const [colSaved, colGot] = await serverIs((t) => t.grid[0] === '나2 다2 가2' && JSON.stringify(t.widths) === '[160,220,100]')
    check('★ 서버 — 열 폭이 따라간다', colSaved, colGot)

    await open()
    check('★ 새로고침 뒤에도 그대로', await gridIs(['나2 다2 가2', '나3 다3 가3', '나1 다1 가1']), JSON.stringify(await grid()))

    // 누르기만(5px 안) — 메뉴
    const still = await handleAt('row', 0, 0)
    await move(still.x, still.y)
    await press(still.x, still.y)
    await move(still.x + 2, still.y + 3, true)
    await release(still.x + 2, still.y + 3)
    check('★ 5px 안 넘게 누르면 메뉴', await waitFor(`!!document.querySelector('[role="menu"][aria-label="행 메뉴"]')`, 3000))
    await snap('row-menu-light.png')
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await snap('row-menu-dark.png')
    await send('Emulation.setEmulatedMedia', { features: [] })
    await key('Escape')
    await waitFor(`!document.querySelector('[role="menu"][aria-label="행 메뉴"]')`, 3000)

    // Esc 로 그만두기
    const escTo = await drag('row', 0, 0, bottomOf(2))
    await key('Escape')
    check('★ Esc — 선 · 덮개가 사라진다', await waitFor(`!document.querySelector('.blk-table-drop') && !document.querySelector('.blk-table-dim')`, 3000))
    await release(escTo.x, escTo.y)
    await sleep(300)
    check('★ Esc 로 그만두면 아무것도 바뀌지 않고 메뉴도 없다', (await grid())[0] === '나2 다2 가2' && !(await menuOpen('행 메뉴')), JSON.stringify(await grid()))

    // 실행 취소 한 번
    const upTo = await drag('row', 2, 0, topOf(0))
    await release(upTo.x, upTo.y)
    check('전제 — 셋째 행을 맨 위로', await gridIs(['나1 다1 가1', '나2 다2 가2', '나3 다3 가3']), JSON.stringify(await grid()))
    check('전제 — 캐럿을 셀에', await placeCaret(1, 1))
    await key('z', MOD)
    check('★ 실행 취소 한 번에 원래 차례', await gridIs(['나2 다2 가2', '나3 다3 가3', '나1 다1 가1']), JSON.stringify(await grid()))

    // 손잡이 메뉴로 옮기기와 포커스
    check('★ 행 메뉴 → 아래로 옮기기', (await axisItem('row', 0, 0, '아래로 옮기기')) && (await gridIs(['나3 다3 가3', '나2 다2 가2', '나1 다1 가1'])), JSON.stringify(await grid()))
    check('★ 메뉴 뒤 포커스는 편집기 · 알림', (await waitFor(`document.activeElement?.classList.contains('ProseMirror') === true`, 2000)) && (await said('2번째 행으로 옮겼습니다')))
    check('열 메뉴 → 오른쪽으로 옮기기', (await axisItem('column', 0, 0, '오른쪽으로 옮기기')) && (await gridIs(['다3 나3 가3', '다2 나2 가2', '다1 나1 가1'])), JSON.stringify(await grid()))

    // 블록 메뉴의 '표' — 키보드만으로 · 캐럿이 옮긴 셀을 따라간다
    check('전제 — 캐럿을 첫 행 둘째 셀에', await placeCaret(0, 1))
    check('★ Mod+/ → 표 → 행을 아래로 옮기기(키보드)', (await blockMenuPick('행을 아래로 옮기기')) && (await gridIs(['다2 나2 가2', '다3 나3 가3', '다1 나1 가1'])), JSON.stringify(await grid()))
    check('★ 캐럿은 옮긴 셀 안에 · 포커스는 편집기', (await waitFor(`(() => { const at = window.getSelection()?.anchorNode ?? null; const cell = document.querySelectorAll('${T} tr')[1]?.children[1]
        return !!cell && cell.contains(at) && document.activeElement?.classList.contains('ProseMirror') === true })()`, 3000)), String(await caretCell()))
    check('★ 알림 — 블록 메뉴의 옮기기도', await said('2번째 행으로 옮겼습니다'))
    await key('/', MOD)
    await waitFor(`document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true`, 5000)
    await arrowTo('표')
    await key('ArrowRight')
    await sleep(150)
    await snap('block-menu-light.png')
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await snap('block-menu-dark.png')
    await send('Emulation.setEmulatedMedia', { features: [] })
    check('★ 다시 열어도 셀을 기억한다 — 위로 · 왼쪽으로가 켜져 있다', await evaluate(`['행을 위로 옮기기', '열을 왼쪽으로 옮기기'].every((l) => [...document.querySelectorAll('.blk-submenu [role^="menuitem"]')].some((b) => b.textContent.trim() === l && b.getAttribute('aria-disabled') !== 'true'))`))
    await key('Escape')
    await key('Escape')
    await sleep(200)

    // 복제 · 내용 지우기
    check('★ 행 복제 — 바로 아래에', (await axisItem('row', 0, 0, '행 복제')) && (await gridIs(['다2 나2 가2', '다2 나2 가2', '다3 나3 가3', '다1 나1 가1'])), JSON.stringify(await grid()))
    const [dup, dupGot] = await serverIs((t) => t.rows.length === 4 && new Set(t.rows).size === 4)
    check('★ 서버 — 사본 행은 새 id', dup, dupGot)
    check('★ 내용 지우기 — 그 행의 글만', (await axisItem('row', 1, 0, '내용 지우기')) && (await gridIs(['다2 나2 가2', '  ', '다3 나3 가3', '다1 나1 가1'])), JSON.stringify(await grid()))
    check('★ 열 복제 — 오른쪽에 · 폭도', (await axisItem('column', 0, 0, '열 복제')) && (await gridIs(['다2 다2 나2 가2', '   ', '다3 다3 나3 가3', '다1 다1 나1 가1'])), JSON.stringify(await grid()))
    const [dupCol, dupColGot] = await serverIs((t) => JSON.stringify(t.widths) === '[220,220,160,100]')
    check('서버 — 복제한 열의 폭', dupCol, dupColGot)
    check('열 내용 지우기', (await axisItem('column', 0, 1, '내용 지우기')) && (await gridIs(['다2  나2 가2', '   ', '다3  나3 가3', '다1  나1 가1'])), JSON.stringify(await grid()))

    // 페이지 폭에 맞추기
    check('전제 — 캐럿을 셀에', await placeCaret(0, 0))
    const measureFit = () => evaluate(`(() => { const w = document.querySelector('${T}'); const s = getComputedStyle(w); return { wrap: w.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), over: w.scrollWidth - w.clientWidth, table: Math.round(w.querySelector('table').getBoundingClientRect().width) } })()`)
    const narrow = await measureFit()
    check('전제 — 맞추기 전에는 본문 폭과 다르다', Math.abs(narrow.table - narrow.wrap) > 5, JSON.stringify(narrow))
    check('블록 메뉴 → 페이지 폭에 맞추기', await blockMenuPick('페이지 폭에 맞추기'))
    const fitted = await waitFor(`(() => { const w = document.querySelector('${T}'); const s = getComputedStyle(w); return Math.abs(w.querySelector('table').getBoundingClientRect().width - (w.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight))) <= 1 })()`, 5000)
    const after = await measureFit()
    check('★ 표의 폭이 본문 폭과 같고 가로로 넘치지 않는다', fitted && after.over <= 0, JSON.stringify(after))
    // 열 폭의 합 = 본문 폭 − 겹친 바깥 테두리 1px
    const [fit, fitGot] = await serverIs((t) => Array.isArray(t.widths) && t.widths.length === 4 && t.widths.reduce((a, b) => a + b, 0) === after.wrap - 1)
    check('★ 서버 — 열 폭의 합이 본문 폭(px) · 비율 유지', fit && JSON.parse(fitGot).widths[0] > JSON.parse(fitGot).widths[3], `${fitGot} / ${after.wrap}`)
    await snap('fit-light.png')

    // 넓은 표 — 가장자리에서 저절로 굴린다
    const wrapBox = () => evaluate(`(() => { const w = document.querySelector('${W}'); const b = w.getBoundingClientRect(); return { left: b.left, right: b.right, scroll: w.scrollLeft, max: w.scrollWidth - w.clientWidth } })()`)
    await evaluate(`document.querySelector('${W}').scrollLeft = 0`)
    // 손잡이 · 막대가 보이는 표 안에만 선다 — 화면 밖의 표 끝에 두면 페이지가 가로로 구른다(전부터 있던 것)
    const pageOver = () => evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`)
    await handleAt('column', 0, 0, W)
    const hiddenEnd = await evaluate(`({ add: !!document.querySelector('[aria-label="열 더하기"]'), row: !!document.querySelector('[aria-label="행 더하기"]') })`)
    check('★ 넓은 표에 올려도 페이지가 가로로 구르지 않는다 · 끝이 안 보이면 "열 더하기"가 없다', (await pageOver()) <= 0 && !hiddenEnd.add && hiddenEnd.row, JSON.stringify({ over: await pageOver(), ...hiddenEnd }))
    await evaluate(`(() => { const w = document.querySelector('${W}'); w.scrollLeft = w.scrollWidth })()`)
    const endHandle = await handleAt('row', 0, 9, W)
    const endBox = await wrapBox()
    check('★ 끝까지 굴리면 "열 더하기"가 나오고 행 손잡이는 보이는 가장자리에 있다',
      (await evaluate(`!!document.querySelector('[aria-label="열 더하기"]')`)) && endHandle.x >= endBox.left && endHandle.x <= endBox.left + 24 && (await pageOver()) <= 0, JSON.stringify({ x: endHandle.x, ...endBox, over: await pageOver() }))
    await evaluate(`document.querySelector('${W}').scrollLeft = 0`)
    const edgeTo = await drag('column', 0, 0, async (h) => { const w = await wrapBox(); return { x: w.right - 10, y: h.y } }, W)
    const scrolled = await waitFor(`(() => { const w = document.querySelector('${W}'); return w.scrollLeft >= w.scrollWidth - w.clientWidth - 1 })()`, 30000)
    check('★ 가장자리에 머물면 표가 끝까지 저절로 구른다', scrolled, JSON.stringify(await wrapBox()))
    await snap('wide-drag-light.png')
    await release(edgeTo.x, edgeTo.y)
    const wideWant = ['넓2 넓3 넓4 넓5 넓6 넓7 넓8 넓9 넓10 넓1', '칸2 칸3 칸4 칸5 칸6 칸7 칸8 칸9 칸10 칸1']
    check('★ 첫 열이 맨 끝으로', await gridIs(wideWant, W), JSON.stringify(await grid(W)))

    // 끄는 동안 동료가 끌던 행을 지우면 그만둔다
    await evaluate(`document.querySelector('${T}').scrollLeft = 0`)
    const before = await serverTable()
    const goneTo = await drag('row', 2, 0, topOf(0))
    const current = (await readBody(tPage)).doc
    current.blocks.find((b) => b.id === ids.table).children.splice(2, 1)
    await saveBody(tPage, current)
    check('★ 끌던 행이 사라지면 그만둔다(선 · 덮개가 사라진다)', await waitFor(`document.querySelectorAll('${T} tr').length === 3 && !document.querySelector('.blk-table-drop') && !document.querySelector('.blk-table-dim')`, 10000), JSON.stringify(await grid()))
    await release(goneTo.x, goneTo.y)
    await sleep(400)
    const [gone, goneGot] = await serverIs((t) => t.rows.join() === before.rows.filter((_, i) => i !== 2).join())
    check('★ 놓아도 아무것도 옮기지 않는다', gone, goneGot)

    // 둘째 탭
    const url = `${BASE}/w/${workspaceId}/${tPage}`
    const other = await openTab(url)
    const otherGrid = () => other.evaluate(`JSON.stringify([...document.querySelectorAll('${T} tr')].map((tr) => [...tr.children].map((td) => td.textContent).join(' ')))`)
    await other.waitFor(`!!document.querySelector('${T} td')`, 20000)
    await send('Page.bringToFront')
    const tabTo = await drag('row', 0, 0, bottomOf(2))
    await release(tabTo.x, tabTo.y)
    await sleep(200)
    const mine = JSON.stringify(await grid())
    await other.send('Page.bringToFront')
    check('★ 옮긴 차례가 둘째 탭에 닿는다', await other.waitFor(`JSON.stringify([...document.querySelectorAll('${T} tr')].map((tr) => [...tr.children].map((td) => td.textContent).join(' '))) === ${JSON.stringify(mine)}`, 20000), `${mine} / ${await otherGrid()}`)
    await other.close()

    // 제안 모드 — 행 넣기 · 지우기와 같이 막는다
    check('전제 — 캐럿을 셀에', await placeCaret(0, 0))
    await key('s', MOD | SHIFT | 1)
    check('전제 — 제안 모드', await waitFor(`document.querySelector('.blk-editor')?.getAttribute('data-suggesting') === 'true'`, 3000))
    const held = JSON.stringify(await grid())
    const sugTo = await drag('row', 0, 0, bottomOf(2))
    await release(sugTo.x, sugTo.y)
    await sleep(400)
    check('★ 제안 모드에서는 끌어 놓아도 바뀌지 않는다', JSON.stringify(await grid()) === held, `${held} / ${JSON.stringify(await grid())}`)
    await placeCaret(0, 0)
    await key('s', MOD | SHIFT | 1)
    await waitFor(`document.querySelector('.blk-editor')?.getAttribute('data-suggesting') !== 'true'`, 3000)

    // 390px
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
    await open()
    const narrowBefore = await grid()
    const smallTo = await drag('row', 0, 0, bottomOf(2))
    const smallLine = await dropLine()
    check('★ 폭 390 — 선이 화면 안', smallLine !== null && smallLine.x >= 0 && smallLine.x + smallLine.w <= 390.5, JSON.stringify(smallLine))
    await snap('drag-390.png')
    await release(smallTo.x, smallTo.y)
    check('★ 폭 390 — 끌어 옮긴다', await gridIs([narrowBefore[1], narrowBefore[2], narrowBefore[0]]), JSON.stringify(await grid()))
    await send('Emulation.clearDeviceMetricsOverride')

    // 읽기 전용 — 손잡이가 없다
    await open()
    const locked = await fetch(`${pagesUrl}/${tPage}/lock`, { method: 'PUT', headers: authed })
    check('전제 — 잠갔다', locked.ok && (await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 15000)), String(locked.status))
    await evaluate(`document.querySelector('${T}').scrollIntoView({ block: 'center' })`)
    const lockedCell = await cellRect(1, 0)
    await move(lockedCell.x + lockedCell.w / 2, lockedCell.y + lockedCell.h / 2)
    await sleep(250)
    check('★ 읽기 전용 — 손잡이가 없다', await evaluate(`!document.querySelector('.blk-table-handle')`))
    await fetch(`${pagesUrl}/${tPage}/lock`, { method: 'DELETE', headers: authed })
    await sleep(500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
