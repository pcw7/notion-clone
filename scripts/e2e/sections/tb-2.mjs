import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    afterFocusTimer, authed, BASE, check, click, evaluate, key, MOD, move, openTab, pagesUrl, readBody, saveBody, sectionIf, sectionThrew,
    send, snap, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('표 블록 — 행 · 열 색 (TB-2 · F-01-18)')) { try {
    // 손잡이 메뉴 · 블록 메뉴의 '표'로 행 · 열에 색 → 새로고침 · 겹친 칸 · 머리 줄 · 옮기면 따라감 · 기본 · 실행 취소 · 키보드 길 · 둘째 탭 ·
    // 게시 화면(밝은 · 어두운) · 대비 · 읽기 전용. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다. E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const theme = (value) => evaluate(`(() => { document.documentElement.dataset.theme = ${JSON.stringify(value)}; return true })()`)
    const tPage = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `표 색 ${stamp}` }) })).json()).page.id
    const tableId = randomUUID()
    const trow = (...cells) => ({ id: randomUUID(), type: 'table_row', title: [], properties: { cells: cells.map((c) => [textRun(c)]) }, format: {}, children: [] })
    await saveBody(tPage, { blocks: [
      { id: randomUUID(), type: 'paragraph', title: [textRun('표 위')], properties: {}, format: {}, children: [] },
      { id: tableId, type: 'table', title: [], properties: { has_column_header: true }, format: {}, children: [trow('머1', '머2', '머3'), trow('가1', '가2', '가3'), trow('나1', '나2', '나3')] },
    ] })
    const T = `[data-block-id="${tableId}"] .blk-table`
    const url = `${BASE}/w/${workspaceId}/${tPage}`
    const open = async () => {
      await send('Page.navigate', { url })
      await waitFor(`!!document.querySelector('${T} td') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitHydrated('[data-testid="page-lock-toggle"], section[aria-label="본문"]', 15000)
    }
    /** 표의 칸들 — `글 글자색/바탕색`(없으면 -). */
    const paintExpr = (sel = T) => `JSON.stringify([...document.querySelectorAll('${sel} tr')].map((tr) => [...tr.children].map((c) => c.textContent + ' ' + (c.getAttribute('data-cell-text') ?? '-') + '/' + (c.getAttribute('data-cell-bg') ?? '-'))))`
    const paint = async (sel = T) => JSON.parse(await evaluate(paintExpr(sel)))
    const painted = async (expected, sel = T, ms = 8000) => waitFor(`${paintExpr(sel)} === ${JSON.stringify(JSON.stringify(expected))}`, ms)
    const grid = (names, colors) => names.map((row, r) => row.map((name, c) => `${name} ${colors[r]?.[c] ?? '-/-'}`))
    const NAMES = [['머1', '머2', '머3'], ['가1', '가2', '가3'], ['나1', '나2', '나3']]
    const styleOf = (r, c, sel = T) => evaluate(`(() => { const el = document.querySelectorAll('${sel} tr')[${r}]?.children[${c}]
        const s = getComputedStyle(el); return { color: s.color, bg: s.backgroundColor, weight: s.fontWeight } })()`)
    const serverColors = async () => {
      const t = (await readBody(tPage)).doc.blocks.find((b) => b.id === tableId)
      return JSON.stringify({ columns: t.properties?.column_colors ?? null, rows: t.children.map((r) => r.properties?.row_color ?? null) })
    }
    const serverIs = async (columns, rows) => {
      const want = JSON.stringify({ columns, rows })
      let got = ''
      for (let i = 0; i < 60; i += 1) {
        got = await serverColors()
        if (got === want) return [true, got]
        await sleep(150)
      }
      return [false, got]
    }
    const rectOf = (expr) => evaluate(`(() => { const el = ${expr}; if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height } })()`)
    const cellRect = (r, c) => rectOf(`document.querySelectorAll('${T} tr')[${r}]?.children[${c}]`)
    const handleAt = async (axis, r, c) => {
      await evaluate(`document.querySelectorAll('${T} tr')[${r}]?.children[${c}]?.scrollIntoView({ block: 'center' })`)
      for (let i = 0; i < 12; i += 1) {
        const cell = await cellRect(r, c)
        await move(cell.x + (i % 2), cell.y)
        await sleep(80)
        const h = await rectOf(`document.querySelector('.blk-table-handle[data-axis="${axis}"]')`)
        if (h && (axis === 'row' ? Math.abs(h.y - cell.y) <= cell.h / 2 : Math.abs(h.x - cell.x) <= cell.w / 2)) return h
      }
      return null
    }
    /** 항목의 이름 — 색 견본('가')과 끝의 표시를 뺀다. */
    const LABEL = `(b) => { const c = b.cloneNode(true); c.querySelectorAll('[aria-hidden]').forEach((n) => n.remove()); return c.textContent.trim() }`
    const itemIn = (menu, label) => `[...document.querySelectorAll('[role="menu"][aria-label="${menu}"] > * > [role^="menuitem"], [role="menu"][aria-label="${menu}"] > [role^="menuitem"]')].find((b) => (${LABEL})(b) === ${JSON.stringify(label)})`
    /** 손잡이를 눌러 '행 메뉴' · '열 메뉴' 를 연다. */
    const openAxis = async (axis, r, c) => {
      const h = await handleAt(axis, r, c)
      if (h === null) return false
      await click(h.x, h.y)
      return waitFor(`!!document.querySelector('[role="menu"][aria-label="${axis === 'row' ? '행 메뉴' : '열 메뉴'}"]')`, 3000)
    }
    const clickItem = async (menu, label) => {
      if (!(await waitFor(`!!(${itemIn(menu, label)})`, 3000))) return false
      await evaluate(`(${itemIn(menu, label)}).scrollIntoView({ block: 'nearest' })`)
      const item = await rectOf(itemIn(menu, label))
      await click(item.x, item.y)
      return true
    }
    /** 손잡이 메뉴 → '색' → `label`. */
    const pick = async (axis, r, c, label) => {
      if (!(await openAxis(axis, r, c))) return false
      if (!(await clickItem(axis === 'row' ? '행 메뉴' : '열 메뉴', '색'))) return false
      return clickItem('색', label)
    }
    const checkedIn = (menu) => evaluate(`[...document.querySelectorAll('[role="menu"][aria-label="${menu}"] [aria-checked="true"]')].map(${LABEL}).join()`)
    const focused = () => evaluate(`!!document.activeElement?.classList.contains('ProseMirror')`)
    const placeCaret = async (r, c) => {
      for (let i = 0; i < 10; i += 1) {
        const cell = await cellRect(r, c)
        await click(cell.x + cell.w / 2 - 12, cell.y)
        if (await waitFor(`(() => { const cell = document.querySelectorAll('${T} tr')[${r}]?.children[${c}]; return !!cell && cell.contains(window.getSelection()?.anchorNode ?? null) && !!document.activeElement?.classList.contains('ProseMirror') })()`, 500)) {
          await afterFocusTimer()
          return true
        }
      }
      return false
    }
    const arrowTo = async (label) => {
      for (let i = 0; i < 40; i += 1) {
        if (await evaluate(`document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true && (${LABEL})(document.activeElement) === ${JSON.stringify(label)}`)) return true
        await key('ArrowDown')
        await sleep(30)
      }
      return false
    }

    await send('Page.bringToFront')
    await open()
    check('전제 — 색 없는 표', await painted(grid(NAMES, [])), JSON.stringify(await paint()))
    const headerBefore = await styleOf(0, 1)

    // 손잡이 메뉴 — 행
    check('전제 — 행 메뉴 → 색', (await openAxis('row', 1, 0)) && (await clickItem('행 메뉴', '색')) && (await waitFor(`!!document.querySelector('[role="menu"][aria-label="색"]')`, 3000)))
    check('★ 색 목록 — 19개 · 지금은 기본', (await evaluate(`document.querySelectorAll('[role="menu"][aria-label="색"] [role="menuitemradio"]').length`)) === 19 && (await checkedIn('색')) === '기본', await checkedIn('색'))
    await snap('row-color-menu-light.png')
    await theme('dark')
    await snap('row-color-menu-dark.png')
    await theme('light')
    check('전제 — 빨강 배경', await clickItem('색', '빨강 배경'))
    check('★ 행 색이 그 행의 칸에만 · 메뉴가 닫히고 포커스는 편집기', (await painted(grid(NAMES, [[], ['-/red_background', '-/red_background', '-/red_background']]))) && (await focused()) && !(await evaluate(`!!document.querySelector('[role="menu"]')`)), JSON.stringify(await paint()))
    check('★ 바탕이 실제로 칠해진다', (await styleOf(1, 0)).bg === 'rgb(252, 233, 231)', JSON.stringify(await styleOf(1, 0)))

    // 열 — 글자색. 겹친 칸은 둘 다 보인다
    check('전제 — 열 색 파랑', await pick('column', 0, 1, '파랑'))
    const both = grid(NAMES, [['-/-', 'blue/-'], ['-/red_background', 'blue/red_background', '-/red_background'], ['-/-', 'blue/-']])
    check('★ 겹친 칸 — 행의 바탕 · 열의 글자색', await painted(both), JSON.stringify(await paint()))
    const over = await styleOf(1, 1)
    check('★ 겹친 칸의 계산된 색', over.bg === 'rgb(252, 233, 231)' && over.color === 'rgb(72, 124, 165)', JSON.stringify(over))
    const [saved, got] = await serverIs([null, 'blue', null], [null, 'red_background', null])
    check('★ 서버 — column_colors · row_color', saved, got)
    check('전제 — 지금 색에 표시', (await openAxis('row', 1, 0)) && (await clickItem('행 메뉴', '색')) && (await checkedIn('색')) === '빨강 배경', await checkedIn('색'))
    await key('Escape')
    await key('Escape')

    await open()
    check('★ 새로고침 뒤에도 그대로', await painted(both), JSON.stringify(await paint()))

    // 머리 줄 — 회색 대신 색 · 굵기는 남는다
    check('전제 — 머리 줄에 노랑 배경', await pick('row', 0, 0, '노랑 배경'))
    await waitFor(`document.querySelectorAll('${T} tr')[0].children[0].getAttribute('data-cell-bg') === 'yellow_background'`, 5000)
    const header = await styleOf(0, 1)
    check('★ 머리 줄 — 회색 대신 색 · 굵기는 남는다', headerBefore.bg === 'rgb(247, 246, 243)' && header.bg === 'rgb(249, 243, 220)' && header.weight === '600', JSON.stringify({ headerBefore, header }))
    await snap('table-light.png')
    await theme('dark')
    const darkHeader = await styleOf(0, 1)
    check('★ 어두운 테마 — 블록 색과 같은 바탕', darkHeader.bg === 'rgb(80, 68, 37)', JSON.stringify(darkHeader))
    await snap('table-dark.png')
    await theme('light')

    // 옮기면 따라간다 — 행 · 열
    check('전제 — 행을 아래로', (await openAxis('row', 1, 0)) && (await clickItem('행 메뉴', '아래로 옮기기')))
    const [moved, movedGot] = await serverIs([null, 'blue', null], ['yellow_background', null, 'red_background'])
    check('★ 행을 옮기면 색이 따라간다', moved && (await painted(grid([NAMES[0], NAMES[2], NAMES[1]], [['-/yellow_background', 'blue/yellow_background', '-/yellow_background'], ['-/-', 'blue/-'], ['-/red_background', 'blue/red_background', '-/red_background']]))), `${movedGot} ${JSON.stringify(await paint())}`)
    check('전제 — 열을 오른쪽으로', (await openAxis('column', 0, 1)) && (await clickItem('열 메뉴', '오른쪽으로 옮기기')))
    const [colMoved, colGot] = await serverIs([null, null, 'blue'], ['yellow_background', null, 'red_background'])
    check('★ 열을 옮기면 색이 따라간다', colMoved && (await waitFor(`document.querySelectorAll('${T} tr')[1].children[2].getAttribute('data-cell-text') === 'blue' && !document.querySelectorAll('${T} tr')[1].children[1].hasAttribute('data-cell-text')`, 5000)), `${colGot} ${JSON.stringify(await paint())}`)

    // 기본으로 → 실행 취소
    check('전제 — 마지막 행을 기본으로', await pick('row', 2, 0, '기본'))
    const [cleared, clearedGot] = await serverIs([null, null, 'blue'], ['yellow_background', null, null])
    check('★ 기본 — 서버에 키가 없다 · 칸에 속성이 없다', cleared && (await waitFor(`!document.querySelectorAll('${T} tr')[2].children[0].hasAttribute('data-cell-bg')`, 5000)), clearedGot)
    await key('z', MOD)
    const [undone, undoneGot] = await serverIs([null, null, 'blue'], ['yellow_background', null, 'red_background'])
    check('★ 실행 취소 한 번에 돌아온다', undone && (await waitFor(`document.querySelectorAll('${T} tr')[2].children[0].getAttribute('data-cell-bg') === 'red_background'`, 5000)), undoneGot)

    // 키보드 길 — 블록 메뉴(Mod+/) → 표 → 열 색 → 색
    check('전제 — 캐럿을 첫 열 둘째 행에', await placeCaret(1, 0))
    await key('/', MOD)
    check('전제 — 블록 메뉴', await waitFor(`!!document.querySelector('.blk-menu [role="menuitem"]') && document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true`, 5000))
    check('전제 — 표 → 열 색', (await arrowTo('표')) && (await key('ArrowRight'), await sleep(100), await arrowTo('열 색')))
    await key('ArrowRight')
    check('★ 키보드 — 둘째 하위 메뉴가 열리고 첫 항목에 포커스', await waitFor(`!!document.querySelector('[role="menu"][aria-label="열 색"]') && document.activeElement?.closest('[role="menu"]')?.getAttribute('aria-label') === '열 색' && (${LABEL})(document.activeElement) === '기본'`, 3000))
    await snap('block-menu-column-color-light.png')
    await key('ArrowLeft')
    check('★ ← 로 한 단계 돌아온다', await waitFor(`!document.querySelector('[role="menu"][aria-label="열 색"]') && (${LABEL})(document.activeElement) === '열 색'`, 3000))
    await key('Enter')
    check('전제 — 초록 배경', await arrowTo('초록 배경'))
    await key('Enter')
    const [typed, typedGot] = await serverIs(['green_background', null, 'blue'], ['yellow_background', null, 'red_background'])
    check('★ 키보드로 열 색', typed, typedGot)
    check('★ 메뉴가 닫히고 포커스는 편집기 · 캐럿은 그 셀', (await waitFor(`!document.querySelector('[role="menu"]')`, 3000)) && (await focused()) && (await evaluate(`document.querySelectorAll('${T} tr')[1].children[0].contains(window.getSelection()?.anchorNode ?? null)`)))

    // 둘째 탭
    const other = await openTab(url)
    await other.waitFor(`!!document.querySelector('${T} td[data-cell-bg="green_background"]')`, 20000)
    await send('Page.bringToFront')
    check('전제 — 열 색 보라', await pick('column', 0, 1, '보라 배경'))
    await other.send('Page.bringToFront')
    check('★ 색이 둘째 탭에 닿는다', await other.waitFor(`document.querySelectorAll('${T} tr')[1]?.children[1]?.getAttribute('data-cell-bg') === 'purple_background'`, 20000))
    await other.close()
    await send('Page.bringToFront')
    // 게시 화면은 저장된 본문을 읽는다 — 둘째 탭에 닿은 것(소켓)과 저장은 따로라 저장을 기다린다
    const [purpleSaved, purpleGot] = await serverIs(['green_background', 'purple_background', 'blue'], ['yellow_background', null, 'red_background'])
    check('전제 — 보라까지 저장됐다', purpleSaved, purpleGot)

    // 게시 화면 — 밝은 · 어두운
    const publish = await (await fetch(`${pagesUrl}/${tPage}/publish`, { method: 'PUT', headers: authed })).json()
    check('전제 — 게시', !!publish.token, JSON.stringify(publish))
    await send('Page.navigate', { url: `${BASE}/p/${publish.token}` })
    await waitFor(`!!document.querySelector('.pub-table td')`, 15000)
    await theme('light')
    // 위에서 행 · 열을 옮겼다 — 행은 머 · 나 · 가, 열은 1 · 3 · 2
    const want = grid([NAMES[0], NAMES[2], NAMES[1]].map((row) => [row[0], row[2], row[1]]), [
      ['-/yellow_background', '-/yellow_background', 'blue/yellow_background'],
      ['-/green_background', '-/purple_background', 'blue/-'],
      ['-/red_background', '-/red_background', 'blue/red_background'],
    ])
    check('★ 게시 화면 — 같은 칸에 같은 색', await painted(want, '.pub-table'), JSON.stringify(await paint('.pub-table')))
    const pubHead = await styleOf(0, 0, '.pub-table')
    const pubOver = await styleOf(2, 2, '.pub-table')
    check('★ 게시 화면 — 머리 칸의 색 · 겹친 칸', pubHead.bg === 'rgb(249, 243, 220)' && pubOver.bg === 'rgb(252, 233, 231)' && pubOver.color === 'rgb(72, 124, 165)', JSON.stringify({ pubHead, pubOver }))
    await snap('public-light.png')
    await theme('dark')
    const pubDark = await styleOf(2, 2, '.pub-table')
    check('★ 게시 화면 어두운 테마', pubDark.bg === 'rgb(80, 44, 41)' && pubDark.color === 'rgb(94, 135, 201)', JSON.stringify(pubDark))
    await snap('public-dark.png')

    // 대비 — 색마다(게시 화면의 칸에 속성을 직접 준다). 글자색은 기본 바탕에서 · 바탕색은 기본 글자로.
    const COLORS9 = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red']
    const measure = () => evaluate(`(() => {
        const cell = document.querySelectorAll('.pub-table tr')[1].children[2]
        const rgb = (s) => (s.match(/[\\d.]+/g) ?? []).map(Number)
        const solid = (el) => { for (let n = el; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length === 3 || c[3] === 1) return c } return document.documentElement.dataset.theme === 'dark' ? [25, 25, 25] : [255, 255, 255] }
        const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0)
        const ratio = () => { const [hi, lo] = [lum(rgb(getComputedStyle(cell).color)), lum(solid(cell))].sort((x, y) => y - x); return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100 }
        const held = [cell.getAttribute('data-cell-text'), cell.getAttribute('data-cell-bg')]
        const out = { text: {}, bg: {} }
        for (const color of ${JSON.stringify(COLORS9)}) {
          cell.removeAttribute('data-cell-bg'); cell.setAttribute('data-cell-text', color); out.text[color] = ratio()
          cell.removeAttribute('data-cell-text'); cell.setAttribute('data-cell-bg', color + '_background'); out.bg[color] = ratio()
        }
        if (held[0]) cell.setAttribute('data-cell-text', held[0])
        cell.removeAttribute('data-cell-bg'); if (held[1]) cell.setAttribute('data-cell-bg', held[1])
        return out
      })()`)
    const dark = await measure()
    await theme('light')
    const light = await measure()
    console.log(`      대비(밝은) ${JSON.stringify(light)}`)
    console.log(`      대비(어두운) ${JSON.stringify(dark)}`)
    const low = (m) => Object.entries(m).filter(([, v]) => v < 4.5).map(([k, v]) => `${k} ${v}`).join()
    check('★ 대비 4.5:1 — 바탕색 아홉(밝은 · 어두운)', low(light.bg) === '' && low(dark.bg) === '', `${low(light.bg)} / ${low(dark.bg)}`)
    check('★ 대비 4.5:1 — 어두운 테마의 글자색 아홉', low(dark.text) === '', low(dark.text))
    await fetch(`${pagesUrl}/${tPage}/publish`, { method: 'DELETE', headers: authed })

    // 읽기 전용 — 색은 보이고 손잡이가 없다
    await open()
    const locked = await fetch(`${pagesUrl}/${tPage}/lock`, { method: 'PUT', headers: authed })
    check('전제 — 잠갔다', locked.ok && (await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 15000)), String(locked.status))
    const lockedCell = await cellRect(1, 0)
    await move(lockedCell.x, lockedCell.y)
    await sleep(250)
    check('★ 읽기 전용 — 색은 보이고 손잡이가 없다', (await evaluate(`!document.querySelector('.blk-table-handle')`)) && (await styleOf(1, 0)).bg === 'rgb(232, 241, 236)', JSON.stringify(await styleOf(1, 0)))
    await fetch(`${pagesUrl}/${tPage}/lock`, { method: 'DELETE', headers: authed })
    await fetch(`${pagesUrl}/${tPage}`, { method: 'DELETE', headers: authed })
    await sleep(300)
  } catch (thrown) { await sectionThrew(thrown) } }
}
