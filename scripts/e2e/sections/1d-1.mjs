import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    afterFocusTimer, authed, BASE, check, click, clickSelector, evaluate, key, readBody, rect, saveBody, sectionIf, sectionThrew, send,
    textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('심플 테이블 (Phase 2 1d-1 · F-01-18)')) { try {
    // 빈 줄에서 `/표` → 그 줄이 3열 × 2행의 표가 되고 캐럿은 첫 셀. Tab 으로 셀을 건너며 쓰고, 마지막 셀의 Tab 은 행을 더한다. 마지막
    // 행의 Enter 는 표를 나가 그 뒤의 새 문단으로. 셀 맨 앞의 Backspace 는 아무것도 바꾸지 않는다. 서버에는 표 → 행(셀) 이 선다.
    const stamp = Date.now()
    const tPage = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
      method: 'POST', headers: authed, body: JSON.stringify({ title: `심플 테이블 ${stamp}` }),
    })).json()).page.id
    const ids = { above: randomUUID(), line: randomUUID(), below: randomUUID() }
    const para = (id, text) => ({ id, type: 'paragraph', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    await saveBody(tPage, { blocks: [para(ids.above, '표 위'), para(ids.line, ''), para(ids.below, '표 아래')] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${tPage}` })
    await waitFor(`!!document.querySelector('[data-block-id="${ids.below}"] p') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    let focused = false
    for (let i = 0; i < 20 && !focused; i += 1) {
      await clickSelector(`[data-block-id="${ids.line}"] p`)
      focused = await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${ids.line}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 500)
    }
    check('전제 — 빈 줄에 캐럿이 섰다', focused)
    const tableText = (b) => (b.title ?? []).map((r) => r.plain_text ?? '').join('')
    const serverShape = async () => {
      const walk = (blocks) => blocks.map((b) => (b.type === 'table'
        ? ['table', (b.children ?? []).map((r) => (r.properties?.cells ?? []).map((c) => c.map((run) => run.plain_text ?? '').join('')))]
        : tableText(b)))
      return JSON.stringify(walk((await readBody(tPage)).doc.blocks))
    }
    const serverIs = async (expected) => {
      let got = null
      for (let i = 0; i < 60; i += 1) {
        got = await serverShape()
        if (got === JSON.stringify(expected)) return [true, got]
        await sleep(150)
      }
      return [false, got]
    }
    const CELLS = `[data-block-id="${ids.line}"] .blk-table td`
    const caretCell = () => evaluate(`(() => {
        const cells = [...document.querySelectorAll('${CELLS}')]
        const at = window.getSelection()?.anchorNode
        return cells.findIndex((c) => c.contains(at ?? null))
      })()`)

    await typeText('/')
    await typeText('표')
    await waitFor(`!!document.querySelector('[role="listbox"][aria-label="블록 삽입"]')`, 3000)
    await key('Enter')
    check('★ /표 — 그 줄이 3열 × 2행의 표가 되고 캐럿은 첫 셀',
      (await waitFor(`document.querySelectorAll('${CELLS}').length === 6 && document.querySelectorAll('[data-block-id="${ids.line}"] .blk-table tr').length === 2`, 5000))
        && (await caretCell()) === 0,
      String(await caretCell()))

    await typeText('가1')
    await key('Tab')
    await typeText('나1')
    await key('Tab')
    await typeText('다1')
    await key('Tab')
    check('Tab — 행의 끝에서 다음 행의 첫 셀로', (await caretCell()) === 3, String(await caretCell()))
    await typeText('가2')
    const [typed, typedGot] = await serverIs(['표 위', ['table', [['가1', '나1', '다1'], ['가2', '', '']]], '표 아래'])
    check('★ 서버 — 표 → 행 둘 · 셀마다 쓴 글자', typed, typedGot)

    await key('Tab')
    await key('Tab')
    await key('Tab')
    check('★ 마지막 셀의 Tab — 행이 더해지고 그 첫 셀로',
      (await waitFor(`document.querySelectorAll('[data-block-id="${ids.line}"] .blk-table tr').length === 3`, 3000)) && (await caretCell()) === 6,
      String(await caretCell()))
    await typeText('가3')
    await key('Enter')
    check('★ 마지막 행의 Enter — 표를 나가 그 뒤의 새 줄로(셀 밖)', (await caretCell()) === -1, String(await caretCell()))
    await typeText('표 뒤')
    const [exited, exitedGot] = await serverIs(['표 위', ['table', [['가1', '나1', '다1'], ['가2', '', ''], ['가3', '', '']]], '표 뒤', '표 아래'])
    check('서버 — 셋째 행 · 표 뒤의 새 문단', exited, exitedGot)

    // 셀 맨 앞의 Backspace — 아무것도 바꾸지 않는다(셀 · 블록을 합치지 않는다). 누르기 전의 서버 모양과 견준다 — 앞 장면의 결과에
    // 기대지 않는다(화면 반사실이 Enter 와 이 키를 한 판에서 가른다).
    const beforeBackspace = await serverShape()
    const second = await rect(`${CELLS}:nth-child(2)`)
    let inSecond = false
    for (let i = 0; i < 10 && !inSecond; i += 1) {
      await click(second.x + 4, second.y + second.h / 2)
      inSecond = await waitFor(`(() => { const s = window.getSelection(); const cell = document.querySelectorAll('${CELLS}')[1]; return !!cell && cell.contains(s?.anchorNode ?? null) })()`, 500)
    }
    // 캐럿이 둘째 셀의 어디인가 — 셀 글자 안의 자리(앞 0 · 끝 = 글자 수). 둘째 셀 밖이면 null
    const offsetInSecond = `(() => {
        const s = window.getSelection()
        const cell = document.querySelectorAll('${CELLS}')[1]
        if (!s || !s.isCollapsed || !cell || !cell.contains(s.anchorNode)) return null
        const r = document.createRange()
        r.selectNodeContents(cell)
        r.setEnd(s.anchorNode, s.anchorOffset)
        return r.toString().length
      })()`
    // 클릭의 늦은 선택 쓰기가 돈 뒤에 키를 친다 — ProseMirror 의 마우스 업은 `setTimeout(0)` 으로 자기 선택(누른 자리 · 셀 맨 앞)을 DOM 에
    // 다시 쓰고(`MouseDown.done` 의 `delayedSelectionSync`), Chrome 은 입력 사건을 타이머보다 먼저 돌린다. 부하 아래에서 End 가 그 타이머보다
    // 먼저 돌면 끝에 섰던 캐럿이 셀 맨 앞으로 돌아가고 ← 둘이 앞 셀 끝으로 넘어가 Backspace 둘이 `가1` 을 지웠다(#390 의 영향 판 · 지연
    // 400ms · CPU 4배에서 네 판 중 셋 — 그 사이 웹소켓 프레임은 없었다 · HANDOFF §3.3-485). 포커스 타이머와 같은 처방(`afterFocusTimer`) — 이것과
    // 아래의 "끝에 섰다 · 맨 앞에 섰다" 확인으로 13판 중 하나로 줄었다. 남은 것은 끝에 선 것을 본 뒤에 되돌아갔다 — 전체 판에서 40~50%
    // (#392 · §7). End · ← 는 브라우저가 DOM 의 캐럿만 옮기고, ProseMirror 는 그 `selectionchange` 에서야 자기 상태로 읽는다. 읽기 전에
    // 편집기가 갱신되면 상태의 옛 선택(클릭한 셀 맨 앞)을 DOM 에 다시 쓴다 — 그러면 ← 둘이 앞 셀 끝으로 넘어가 Backspace 둘이 `가1` 을
    // 지운다(실패 값 "End 1번 · 맨 앞 false" 와 지워진 두 글자가 이 순서와 맞는다). 그래서 키마다 그 선택 바뀜이 알려지기를 기다린다 —
    // 일회용 리스너는 키 직전에 걸리고 편집기의 리스너는 편집기를 만들 때 걸렸으므로, 이것이 불렸으면 편집기는 이미 읽었다.
    await afterFocusTimer()
    const keyRead = async (name) => {
      await evaluate(`window.__caretRead = false; document.addEventListener('selectionchange', () => { window.__caretRead = true }, { once: true })`)
      await key(name)
      return waitFor('window.__caretRead === true', 1500)
    }
    let ends = 0
    const read = []
    for (; ends < 6 && (await evaluate(offsetInSecond)) !== 2; ends += 1) {
      read.push(await keyRead('End'))
      await waitFor(`${offsetInSecond} === 2`, 700)
    }
    read.push(await keyRead('ArrowLeft'))
    read.push(await keyRead('ArrowLeft'))
    const atStart = await waitFor(`${offsetInSecond} === 0`, 3000)
    await key('Backspace')
    await key('Backspace')
    let afterBackspace = beforeBackspace
    for (let i = 0; i < 20 && afterBackspace === beforeBackspace; i += 1) {
      await sleep(150)
      afterBackspace = await serverShape()
    }
    check('★ 셀 맨 앞의 Backspace 는 아무것도 바꾸지 않는다', inSecond && atStart && afterBackspace === beforeBackspace,
      `End ${ends}번 · 읽힘 ${JSON.stringify(read)} · 셀 맨 앞 ${atStart} · ${beforeBackspace} → ${afterBackspace}`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${tPage}` })
    check('다시 열어도 표 — 3행 × 3열 · 쓴 글자',
      await waitFor(`(() => {
          const rows = [...document.querySelectorAll('[data-block-id="${ids.line}"] .blk-table tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent))
          return JSON.stringify(rows) === JSON.stringify([['가1', '나1', '다1'], ['가2', '', ''], ['가3', '', '']])
        })()`, 15000), await evaluate(`JSON.stringify([...document.querySelectorAll('[data-block-id="${ids.line}"] .blk-table tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerHTML))) + ' | ' + (document.querySelector('[data-block-id="${ids.line}"]')?.outerHTML.slice(0, 300) ?? '(없음)')`))
    await sleep(1000)
  } catch (thrown) { await sectionThrew(thrown) } }
}
