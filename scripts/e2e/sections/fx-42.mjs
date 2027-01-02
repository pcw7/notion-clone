import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickCaret, evaluate, key, MOD, openTab, readBody, saveBody, sectionIf, sectionThrew, send, SHIFT,
    textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('되돌린 뒤의 캐럿 (FX-42)')) { try {
    // 정본 [보강 FX-42]. 편집 → 되돌리기(다시 하기) → 곧바로 친 글자가 **서버의 그 블록**에 들어가는가. 편집마다 새 페이지 — 스스로 데이터를
    // 만든다(E2E_ONLY 로 홀로 돈다).
    const stamp = Date.now().toString(36)
    const blk = (text) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
    const ROW = (id) => `.blk-editor [data-block-id="${id}"]`
    const open = async (page, first) => {
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('${ROW(first)}')`, 20000)
      await waitHydrated(ROW(first))
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await sleep(400)
    }
    /** 새 페이지에 문단 넷(과 표)을 담아 연다. */
    const fresh = async (title) => {
      const page = (await api('POST', '/pages', { title: `FX-42 ${title} ${stamp}` })).body.page.id
      const p = ['첫째 문단', '둘째', '셋째 문단이다', '넷째 문단 끝'].map(blk)
      const trow = (...cells) => ({ id: randomUUID(), type: 'table_row', title: [], properties: { cells: cells.map((c) => [textRun(c)]) }, format: {}, children: [] })
      const table = { id: randomUUID(), type: 'table', title: [], properties: {}, format: {}, children: [trow('가1', '나1'), trow('가2', '나2'), trow('가3', '나3')] }
      await saveBody(page, { blocks: [...p, table] })
      await open(page, p[3].id)
      return { page, p, table: table.id }
    }
    /** 화면의 문단 — `글(자식…)`. 표는 뺀다. */
    const SHAPE = `(() => { const walk = (group) => [...group.children].filter((c) => !c.querySelector(':scope > * .blk-table, :scope > .blk-table')).map((c) => {
        const kids = c.querySelector(':scope > .blk-group')
        const text = c.firstElementChild.textContent
        return kids ? text + '(' + walk(kids) + ')' : text }).join(' / ')
      const root = document.querySelector('.blk-editor > .blk-group'); return root ? walk(root) : null })()`
    const becomes = (expected) => waitFor(`${SHAPE} === ${JSON.stringify(expected)}`, 5000)
    const grid = (id) => `JSON.stringify([...document.querySelectorAll('${ROW(id)} .blk-table tr')].map((tr) => [...tr.children].map((td) => td.textContent).join(' ')))`
    const gridIs = (id, rows) => waitFor(`${grid(id)} === ${JSON.stringify(JSON.stringify(rows))}`, 5000)
    /** 서버에 저장된 문단의 모양 · 표의 칸. */
    const server = async (page) => {
      const text = (runs) => (runs ?? []).map((r) => r.plain_text ?? '').join('')
      const walk = (list) => list.filter((b) => b.type !== 'table').map((b) =>
        b.children?.length ? `${text(b.title)}(${walk(b.children)})` : text(b.title)).join(' / ')
      const blocks = (await readBody(page)).doc.blocks
      const table = blocks.find((b) => b.type === 'table')
      return { shape: walk(blocks), grid: (table?.children ?? []).map((r) => (r.properties?.cells ?? []).map(text).join(' ')) }
    }
    const serverBecomes = async (page, pick, expected) => {
      let got = null
      for (let i = 0; i < 80; i += 1) {
        got = JSON.stringify(pick(await server(page)))
        if (got === JSON.stringify(expected)) return [true, got]
        await sleep(150)
      }
      return [false, got]
    }
    const typedIs = async (name, page, expected) => {
      const [ok, got] = await serverBecomes(page, (s) => s.shape, expected)
      check(name, ok, got)
    }
    /** 블록의 글을 눌러 `offset` 글자 뒤에 캐럿을 둔다. */
    const caretIn = async (id, offset) => {
      const at = await evaluate(`(() => { const row = document.querySelector('${ROW(id)}'); row.scrollIntoView({ block: 'center' })
        const r = row.firstElementChild.getBoundingClientRect(); return { x: r.x + Math.min(30, r.width / 2), y: r.y + r.height / 2 } })()`)
      await clickCaret(at.x, at.y, `document.querySelector('${ROW(id)}')`)
      await key('Home')
      for (let i = 0; i < offset; i += 1) await key('ArrowRight')
      await sleep(100)
    }
    /** 편집 앞에서 되돌리기 한 칸을 끊는다(UndoManager 는 500ms 안의 편집을 묶는다). */
    const gap = () => sleep(700)
    const undo = () => key('z', MOD)
    const redo = () => key('z', MOD | SHIFT)

    const BEFORE = '첫째 문단 / 둘째 / 셋째 문단이다 / 넷째 문단 끝'
    const TYPED = '첫째 문단 / 둘째 / 셋째 가문단이다 / 넷째 문단 끝'

    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── 위로 옮기기 ──
      const MOVED = '첫째 문단 / 셋째 문단이다 / 둘째 / 넷째 문단 끝'
      let { page, p } = await fresh('옮기기')
      await caretIn(p[2].id, 3)
      await gap()
      await key('ArrowUp', MOD | SHIFT)
      check('전제 — 셋째를 위로 옮겼다', await becomes(MOVED))
      await gap()
      await undo()
      await typeText('가')
      await typedIs('★ 옮기기를 되돌리고 친 글자가 셋째 문단의 그 자리에', page, TYPED)
      await gap()
      await undo() // 친 글자
      await caretIn(p[2].id, 3)
      await gap()
      await key('ArrowUp', MOD | SHIFT)
      await becomes(MOVED)
      await gap()
      await undo()
      check('전제 — 다시 되돌렸다', await becomes(BEFORE))
      await caretIn(p[0].id, 1)
      await redo()
      await typeText('가')
      await typedIs('★ 캐럿을 딴 데 두고 다시 하기 — 글자는 옮긴 셋째 문단의 그 자리에', page, '첫째 문단 / 셋째 가문단이다 / 둘째 / 넷째 문단 끝')

      // ── 들여쓰기 ──
      ;({ page, p } = await fresh('들여쓰기'))
      const NESTED = '첫째 문단 / 둘째(셋째 문단이다) / 넷째 문단 끝'
      await caretIn(p[2].id, 3)
      await gap()
      await key('Tab')
      check('전제 — 셋째를 들여썼다', await becomes(NESTED))
      await gap()
      await undo()
      check('전제 — 되돌렸다', await becomes(BEFORE))
      await typeText('가')
      await typedIs('★ 들여쓰기를 되돌리고 친 글자가 셋째 문단의 그 자리에', page, TYPED)
      await gap()
      await undo()
      await caretIn(p[2].id, 3)
      await gap()
      await key('Tab')
      await becomes(NESTED)
      await gap()
      await undo()
      await becomes(BEFORE)
      await redo()
      await typeText('가')
      await typedIs('★ 들여쓰기를 다시 하고 친 글자도 셋째 문단의 그 자리에', page, '첫째 문단 / 둘째(셋째 가문단이다) / 넷째 문단 끝')

      // ── 표의 행 옮기기 ──
      let table
      ;({ page, table } = await fresh('표'))
      const ROWS = ['가1 나1', '가2 나2', '가3 나3']
      const ROWS_MOVED = ['가1 나1', '가3 나3', '가2 나2']
      const cellCaret = async () => {
        const at = await evaluate(`(() => { const td = document.querySelectorAll('${ROW(table)} .blk-table tr')[2].children[1]; td.scrollIntoView({ block: 'center' })
          const r = td.getBoundingClientRect(); return { x: r.x + r.width - 12, y: r.y + r.height / 2 } })()`)
        await clickCaret(at.x, at.y, `document.querySelectorAll('${ROW(table)} .blk-table tr')[2].children[1]`)
        await key('Home')
        await key('ArrowRight')
        await sleep(100)
      }
      const focused = `document.activeElement?.getAttribute('role')?.startsWith('menuitem') === true`
      const arrowTo = async (label) => {
        for (let i = 0; i < 40; i += 1) {
          if (await evaluate(`${focused} && document.activeElement.textContent.trim().startsWith(${JSON.stringify(label)})`)) return true
          await key('ArrowDown')
          await sleep(30)
        }
        return false
      }
      const moveRowUp = async () => {
        await key('/', MOD)
        await waitFor(focused, 5000)
        await arrowTo('표')
        await key('ArrowRight')
        await sleep(100)
        await arrowTo('행을 위로 옮기기')
        await key('Enter')
        const moved = await gridIs(table, ROWS_MOVED)
        await waitFor(`document.activeElement?.classList.contains('ProseMirror') === true`, 3000)
        return moved
      }
      await cellCaret()
      await gap()
      check('전제 — 셋째 행을 위로 옮겼다', await moveRowUp())
      await gap()
      await undo()
      check('전제 — 행 옮기기를 되돌렸다', await gridIs(table, ROWS))
      await typeText('가')
      let [ok, got] = await serverBecomes(page, (s) => s.grid, ['가1 나1', '가2 나2', '가3 나가3'])
      check('★ 표의 행 옮기기를 되돌리고 친 글자가 그 칸의 그 자리에', ok, got)
      await gap()
      await undo()
      await cellCaret()
      await gap()
      await moveRowUp()
      await gap()
      await undo()
      await gridIs(table, ROWS)
      await redo()
      await typeText('가')
      ;[ok, got] = await serverBecomes(page, (s) => s.grid, ['가1 나1', '가3 나가3', '가2 나2'])
      check('★ 행 옮기기를 다시 하고 친 글자도 옮긴 칸의 그 자리에', ok, got)

      // ── 되돌린 뒤의 남의 편집 ──
      // 라이브러리가 남긴 선택이 얹히는 것은 남의 커서 알림 없이 글만 먼저 올 때라 여기서는 가르지 못한다(가르는 것은 `undo-caret.test.ts` ④)
      ;({ page, p } = await fresh('남의 편집'))
      await caretIn(p[2].id, 3)
      await gap()
      await typeText('나')
      await key('Home')
      await gap()
      const other = await openTab(`${BASE}/w/${workspaceId}/${page}`)
      await other.waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true' && (document.querySelector('${ROW(p[2].id)}')?.textContent ?? '').includes('나')`, 20000)
      await send('Page.bringToFront')
      await sleep(200)
      await undo()
      check('전제 — 친 글자를 되돌렸다', await becomes(BEFORE))
      // 남의 편집 — 둘째 탭이 넷째 문단 끝에 친다
      await other.send('Page.bringToFront')
      await other.evaluate(`(() => { const editor = document.querySelector('.blk-editor'); editor.focus()
        const text = document.querySelector('${ROW(p[3].id)}').firstElementChild; const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
        let last = null; while (walker.nextNode()) last = walker.currentNode
        window.getSelection().collapse(last, last.length) })()`)
      await sleep(300)
      await other.send('Input.insertText', { text: '남' })
      await send('Page.bringToFront')
      check('전제 — 남의 글자가 왔다', await waitFor(`(document.querySelector('${ROW(p[3].id)}')?.textContent ?? '').includes('남')`, 10000))
      await typeText('다')
      await typedIs('★ 되돌린 뒤 남의 편집이 와도 캐럿은 그대로다 — 블록 앞에 친다', page, '첫째 문단 / 둘째 / 다셋째 문단이다 / 넷째 문단 끝남')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
