import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, clickSelector, evaluate, key, MOD, move, press, readBody, rect, release, saveBody, sectionIf, sectionThrew,
    send, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('단축키 — 토글 모두 · 표 채우기 (KS-2 · F-12-01)')) { try {
    // 정본 §3.1 [보강 KS-2]. Mod+Alt+T — 하나라도 닫혀 있으면 모두 열고 모두 열려 있으면 모두 닫는다(접힘은 화면 상태라 서버 본문은 그대로) ·
    // 칸 선택에서 Mod+D(아래로) · Mod+R(오른쪽으로) 채우기 · 칸 선택이 아니면 Mod+D 는 블록 복제. 스스로 데이터를 만든다.
    const stamp = Date.now()
    const pageId = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `단축키 KS-2 ${stamp}` }) })).json()).page.id
    const id = () => randomUUID()
    const para = (bid, text, children = []) => ({ id: bid, type: 'paragraph', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children })
    const toggleBlock = (bid, text, children) => ({ id: bid, type: 'toggle', title: [textRun(text)], properties: {}, format: {}, children })
    const tableRow = (...cells) => ({ id: id(), type: 'table_row', title: [], properties: { cells: cells.map((c) => (c === '' ? [] : [textRun(c)])) }, format: {}, children: [] })
    const ks = { a: id(), b: id(), inner: id(), tbl: id(), dup: id(), tail: id() }
    const blocks = [
      toggleBlock(ks.a, '토글 가', [para(id(), '가의 자식'), toggleBlock(ks.inner, '안쪽 토글', [para(id(), '안쪽 자식')])]),
      toggleBlock(ks.b, '토글 나', [para(id(), '나의 자식')]),
      { id: ks.tbl, type: 'table', title: [], properties: {}, format: {}, children: [tableRow('가', '나', '다'), tableRow('라', '마', '바'), tableRow('사', '아', '자')] },
      para(ks.dup, '복제할 줄'),
      para(ks.tail, '끝'),
    ]
    await saveBody(pageId, { blocks })
    const chord = async (name, code, vk, modifiers) => {
      const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const ALT = 1
    const modAltT = () => chord('t', 'KeyT', 84, MOD | ALT)
    const modD = () => chord('d', 'KeyD', 68, MOD)
    const modR = () => chord('r', 'KeyR', 82, MOD)
    const collapsedIds = () => evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id][data-collapsed="true"]')].map((e) => e.getAttribute('data-block-id')).sort()`)
    const toggles = [ks.a, ks.inner, ks.b]
    const waitCollapsed = async (expected) => {
      for (let i = 0; i < 30; i += 1) {
        if (JSON.stringify(await collapsedIds()) === JSON.stringify([...expected].sort())) return true
        await sleep(100)
      }
      return false
    }

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
    await waitHydrated('.ProseMirror', 20000)
    await waitFor(`!!document.querySelector('[data-block-id="${ks.tail}"] p') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    const focusTail = async () => {
      for (let i = 0; i < 20; i += 1) {
        await clickSelector(`[data-block-id="${ks.tail}"] p`)
        if (await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${ks.tail}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 500)) return true
      }
      return false
    }
    check('전제 — 끝 줄에 캐럿이 서 있고 토글은 모두 열려 있다', (await focusTail()) && (await collapsedIds()).length === 0)
    const bodyBefore = JSON.stringify((await readBody(pageId)).doc.blocks.map((b) => b.id))

    // ① 섞임 — 토글 가만 접는다(화살표) → Mod+Alt+T → 하나라도 닫혀 있으니 모두 열린다(열려 있던 나 · 안쪽이 닫히지 않는다)
    await clickSelector(`[data-block-id="${ks.a}"] .blk-toggle-arrow`)
    check('전제 — 토글 가만 접혔다', await waitFor(`document.querySelector('[data-block-id="${ks.a}"]')?.getAttribute('data-collapsed') === 'true'`, 3000), JSON.stringify(await collapsedIds()))
    await focusTail()
    await modAltT()
    check('★ Mod+Alt+T — 섞여 있으면(하나라도 닫힘) 모두 열린다(뒤집지 않는다)',
      await waitFor(`document.querySelectorAll('.blk-editor [data-block-id][data-collapsed="true"]').length === 0`, 3000), JSON.stringify(await collapsedIds()))
    await modAltT()
    check('★ Mod+Alt+T — 모두 열려 있으면 모두 닫는다(중첩 토글까지)',
      await waitCollapsed(toggles), JSON.stringify(await collapsedIds()))
    check('화살표도 따라온다(aria-expanded=false)', await evaluate(`[...document.querySelectorAll('.blk-toggle-arrow')].every((a) => a.getAttribute('aria-expanded') === 'false')`))
    await modAltT()
    check('★ 한 번 더 — 다시 모두 열린다', await waitFor(`document.querySelectorAll('.blk-editor [data-block-id][data-collapsed="true"]').length === 0`, 3000))
    await sleep(600)
    check('★ 서버 본문은 그대로다 — 접힘은 화면 상태(문서에 쓰지 않는다)',
      JSON.stringify((await readBody(pageId)).doc.blocks.map((b) => b.id)) === bodyBefore)

    // ② 표 채우기 — 첫 칸에서 (3행 × 2열)까지 끌어 칸 선택 → Mod+D → 첫 행의 값이 아래로
    const CELL = (r, c) => `[data-block-id="${ks.tbl}"] .blk-table tr:nth-child(${r}) td:nth-child(${c})`
    const grid = () => evaluate(`[...document.querySelectorAll('[data-block-id="${ks.tbl}"] .blk-table tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()).join(','))`)
    const dragCells = async (from, to) => {
      const a = await rect(CELL(...from))
      const b = await rect(CELL(...to))
      const [ax, ay] = [a.x + a.w / 2, a.y + a.h / 2]
      const [bx, by] = [b.x + b.w / 2, b.y + b.h / 2]
      await click(ax, ay) // 먼저 그 칸에 캐럿 — 끌기가 칸 사이에서 시작한다
      await sleep(300)
      await move(ax, ay)
      await press(ax, ay)
      for (let i = 1; i <= 8; i += 1) {
        await move(ax + ((bx - ax) * i) / 8, ay + ((by - ay) * i) / 8, true)
        await sleep(30)
      }
      await release(bx, by)
      return waitFor(`document.querySelectorAll('[data-block-id="${ks.tbl}"] td.selectedCell').length >= 2`, 3000)
    }
    check('전제 — 표는 가나다 · 라마바 · 사아자', JSON.stringify(await grid()) === JSON.stringify(['가,나,다', '라,마,바', '사,아,자']), JSON.stringify(await grid()))
    check('전제 — 칸을 끌어 앞 두 열 · 세 행을 골랐다', await dragCells([1, 1], [3, 2]))
    await modD()
    check('★ Mod+D(칸 선택) — 고른 사각의 첫 행 값이 아래로 채워진다(사각 밖은 그대로)',
      await waitFor(`JSON.stringify([...document.querySelectorAll('[data-block-id="${ks.tbl}"] .blk-table tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()).join(','))) === ${JSON.stringify(JSON.stringify(['가,나,다', '가,나,바', '가,나,자']))}`, 5000),
      JSON.stringify(await grid()))
    check('블록이 복제되지 않았다 — 표는 하나', (await evaluate(`document.querySelectorAll('.blk-editor .blk-table').length`)) === 1)
    const serverGrid = async () => JSON.stringify((await readBody(pageId)).doc.blocks.find((b) => b.type === 'table').children.map((r) => r.properties.cells.map((c) => c.map((x) => x.plain_text ?? '').join('')).join(',')))
    let got = ''
    for (let i = 0; i < 40 && got !== JSON.stringify(['가,나,다', '가,나,바', '가,나,자']); i += 1) {
      await sleep(150)
      got = await serverGrid()
    }
    check('서버 — 채운 값이 저장됐다', got === JSON.stringify(['가,나,다', '가,나,바', '가,나,자']), got)

    // Mod+R — 아래 두 행의 첫 열 값(앞 단계의 채우기로 둘 다 `가`)이 오른쪽으로
    check('전제 — 아래 두 행 · 세 열을 골랐다', await dragCells([2, 1], [3, 3]))
    await modR()
    check('★ Mod+R(칸 선택) — 고른 사각의 첫 열 값이 오른쪽으로 채워진다',
      await waitFor(`JSON.stringify([...document.querySelectorAll('[data-block-id="${ks.tbl}"] .blk-table tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()).join(','))) === ${JSON.stringify(JSON.stringify(['가,나,다', '가,가,가', '가,가,가']))}`, 5000),
      JSON.stringify(await grid()))

    // ③ 칸 선택이 아니면 Mod+D 는 블록 복제 — Esc 로 줄을 고르고 Mod+D
    await clickSelector(`[data-block-id="${ks.dup}"] p`)
    await waitFor(`document.querySelector('[data-block-id="${ks.dup}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 3000)
    await key('Escape')
    await waitFor(`!!document.querySelector('.blk-selected')`, 3000)
    await modD()
    check('★ 칸 선택이 아니면 Mod+D 는 블록 복제다 — 같은 글의 줄이 둘',
      await waitFor(`[...document.querySelectorAll('.blk-editor [data-block-id] > p')].filter((p) => p.textContent === '복제할 줄').length === 2`, 5000),
      await evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id] > p')].filter((p) => p.textContent === '복제할 줄').length`))
    check('복제는 표를 건드리지 않았다', JSON.stringify(await grid()) === JSON.stringify(['가,나,다', '가,가,가', '가,가,가']), JSON.stringify(await grid()))
  } catch (thrown) { await sectionThrew(thrown) } }
}
