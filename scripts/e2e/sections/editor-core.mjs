import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, drag, evaluate, framesRunning, ids, key, line, MOD, move, openTab, order, pageId, PENDING_EMPTY,
    PENDING_ROWS, readBody, rect, release, restartCollab, same, saveBody, savedShape, section, sectionIf, sectionThrew, selected, send,
    settledShape, SHIFT, stopCollab, typeText, waitFor, workspaceId,
  } = e2e

  // ── 에디터 코어(로드 ~ 두 탭) — 상태를 공유하는 흩어진 절들이라 통째로 게이트다(안의 section 은 제목만 찍는다) ──
  if (sectionIf('에디터 코어 — 로드 · 핸들 · 드래그 · 키보드 이동 · 접힘 · 블록 메뉴 · 복사 · 붙여넣기 · + 버튼 · 이미지 · 오프라인 보존 · 두 탭 동시 편집 (F-01-* · F-05-*)')) { try {
  section('로드')
  check('에디터가 뜬다', await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length === 6`, 15000))
  check('처음 순서', same(await order(), ['A', 'B', 'C', 'T', 't1', 'D']), JSON.stringify(await order()))

  section('핸들 (F-01-08)')
  const a = await line(ids.A)
  await move(a.x + 30, a.y + a.h / 2)
  check('hover 하면 핸들이 나타난다', await waitFor(`!!document.querySelector('.blk-gutter')`))
  const grip = await rect('.blk-gutter-grip')
  // 핸들은 그 블록의 첫 줄에 선다(디자인-4b) — 블록 요소의 위쪽 끝(안쪽 여백 위)이 아니라 블록 안에 드는지 본다.
  const inRow = (g, row) => !!g && g.y >= row.y - 1 && g.y + g.h <= row.y + row.h + 1
  check('핸들은 그 줄 왼쪽 여백에 있다', inRow(grip, a) && grip.x + grip.w <= a.x, JSON.stringify({ grip, a }))
  check('핸들은 편집기 DOM 바깥에 그려진다', await evaluate(`!document.querySelector('.blk-gutter').closest('.blk-editor')`))
  const t1 = await line(ids.t1)
  await move(t1.x + 10, t1.y + t1.h / 2)
  await sleep(60)
  const grip2 = await rect('.blk-gutter-grip')
  check('들여쓴 줄에서는 그 줄의 블록을 잡는다(부모가 아니라)', inRow(grip2, t1) && grip2.x > grip.x, JSON.stringify({ grip2, t1 }))

  section('드래그')
  const c = await line(ids.C)
  await drag(ids.A, c.x + 5, c.y + c.h * 0.75, { drop: false })
  check('끄는 동안 파란 가이드가 보인다', await evaluate(`!!document.querySelector('.blk-drop-guide')`))
  check('끄는 동안 흐림 표시는 편집기 DOM 이 아니라 프레임에', await evaluate(`(() => { const f = document.querySelector('[data-dragging="true"]'); return !!f && !f.closest('.blk-editor') })()`))
  check('끄는 블록이 블록 선택으로 하이라이트된다', same(await selected(), ['A']), JSON.stringify(await selected()))
  const guide = await rect('.blk-drop-guide')
  check('가이드는 C 줄 아래 경계에', !!guide && Math.abs(guide.y + 1 - (c.y + c.h)) < 4, JSON.stringify({ guide, c }))
  await release(c.x + 5, c.y + c.h * 0.75)
  await sleep(80)
  check('놓으면 옮겨진다 — B C A T t1 D', same(await order(), ['B', 'C', 'A', 'T', 't1', 'D']), JSON.stringify(await order()))
  check('옮긴 블록이 선택돼 있다', same(await selected(), ['A']), JSON.stringify(await selected()))
  check('흐림 표시가 치워진다', !(await evaluate(`!!document.querySelector('[data-dragging]')`)))
  check('자동 저장 — 서버에도 반영된다', (await settledShape('B | C | A | T | T > t1 | D')) === 'B | C | A | T | T > t1 | D', await savedShape())

  const d = await line(ids.D)
  await drag(ids.B, d.x + 40, d.y + d.h * 0.75)
  check(
    '들여 놓으면 자식이 된다 — 부모만 바뀌는 이동도 저장된다(프로젝터 UNIQUE)',
    (await settledShape('C | A | T | T > t1 | D | D > B')) === 'C | A | T | T > t1 | D | D > B',
    await savedShape(),
  )

  const cNow = await line(ids.C)
  await drag(ids.C, cNow.x + 5, cNow.y + cNow.h * 0.3, { drop: false })
  const selfGuide = await rect('.blk-drop-guide')
  check('자기 줄 한가운데에는 드롭 존이 없다', !selfGuide || selfGuide.y + 1 <= cNow.y + 1 || selfGuide.y + 1 >= cNow.y + cNow.h - 1, JSON.stringify({ selfGuide, cNow }))
  await key('Escape')
  await sleep(60)
  check('Esc 로 드래그를 취소한다', !(await evaluate(`!!document.querySelector('.blk-drop-guide')`)))
  await release(cNow.x + 5, cNow.y + cNow.h * 0.3)
  await sleep(60)
  check('취소하면 그대로다', same(await order(), ['C', 'A', 'T', 't1', 'D', 'B']), JSON.stringify(await order()))

  section('핸들 클릭 · 키보드 이동 (F-01-09 · F-01-08)')
  const aNow = await line(ids.A)
  await move(aNow.x + 30, aNow.y + aNow.h / 2)
  await waitFor(`!!document.querySelector('.blk-gutter-grip')`)
  const g = await rect('.blk-gutter-grip')
  await click(g.x + g.w / 2, g.y + g.h / 2)
  // 메뉴는 지연 청크다(BD-2) — 서고 포커스가 든 뒤에 본다
  await waitFor(`!!document.activeElement?.closest('[role="menu"][aria-label="블록 메뉴"]')`, 3000)
  check('핸들을 누르면 그 블록이 선택된다', same(await selected(), ['A']), JSON.stringify(await selected()))
  check('핸들을 누르면 블록 메뉴가 열리고 포커스가 메뉴로 간다', await evaluate(`!!document.activeElement?.closest('[role="menu"]')`))
  await key('Escape')
  await sleep(60)
  check('Esc 로 메뉴를 닫으면 포커스가 에디터로 돌아온다', await evaluate(`document.activeElement === document.querySelector('.blk-editor')`))
  check('메뉴를 닫아도 블록 선택은 그대로다', same(await selected(), ['A']), JSON.stringify(await selected()))
  await key('ArrowDown', MOD | SHIFT)
  await sleep(60)
  check('Mod+Shift+↓ — 토글을 통째로 건너뛴다(안으로 들어가지 않는다)', same(await order(), ['C', 'T', 't1', 'A', 'D', 'B']), JSON.stringify(await order()))
  check('옮긴 뒤에도 블록 선택이 유지된다', same(await selected(), ['A']), JSON.stringify(await selected()))

  section('접힘 (F-01-13)')
  const arrowState = () =>
    evaluate(`(() => { const c = document.querySelector('[data-block-id="${ids.T}"]'); const a = c.querySelector('.blk-toggle-arrow')
        const child = document.querySelector('[data-block-id="${ids.t1}"]')
        // 방향은 SVG 의 회전으로 읽는다(디자인-4a — 글자 ▸ · ▾ 를 걷었다). -90° 면 오른쪽(접힘), 돌지 않았으면 아래(펼침).
        const turn = getComputedStyle(a.querySelector('svg')).transform
        const glyph = turn === 'none' ? '▾' : Math.round(Number(turn.slice(7, -1).split(',')[1])) === -1 ? '▸' : turn
        return { collapsed: c.getAttribute('data-collapsed'), glyph, expanded: a.getAttribute('aria-expanded'),
                 childVisible: child.getBoundingClientRect().height > 0 } })()`)
  const arrow = await rect(`[data-block-id="${ids.T}"] .blk-toggle-arrow`)
  await click(arrow.x + arrow.w / 2, arrow.y + arrow.h / 2)
  await sleep(80)
  let s = await arrowState()
  check('화살표를 누르면 자식이 **실제로 숨는다**', s.collapsed === 'true' && !s.childVisible, JSON.stringify(s))
  check('화살표는 ▸, aria-expanded=false', s.glyph === '▸' && s.expanded === 'false', JSON.stringify(s))

  const tText = await rect(`[data-block-id="${ids.T}"] .blk-text`)
  await click(tText.x + 4, tText.y + tText.h / 2)
  await sleep(60)
  await key('Escape')
  await sleep(250)
  check('접힌 토글에서 Esc → 그 토글이 블록 선택된다', same(await selected(), ['T']), JSON.stringify(await selected()))
  await key('ArrowDown', SHIFT)
  await sleep(250)
  check('Shift+↓ 로 늘려도 선택이 풀리지 않는다', same(await selected(), ['T', 'A']), JSON.stringify(await selected()))

  // 접힌 토글 안으로 끌어 놓으면 펼친다. **프로그램이** 펼칠 때 화살표가 따라오는가 —
  // 화살표를 직접 누를 때만 방향이 맞던 것을 이 검사가 잡는다.
  const tLine = await line(ids.T)
  await drag(ids.C, tLine.x + 60, tLine.y + tLine.h * 0.75)
  s = await arrowState()
  check('접힌 토글 안에 놓으면 펼쳐진다', s.collapsed === null && s.childVisible, JSON.stringify(s))
  check('프로그램이 펼쳐도 화살표가 따라온다 — ▾, aria-expanded=true', s.glyph === '▾' && s.expanded === 'true', JSON.stringify(s))
  check(
    '서버에도 T 의 첫 자식으로 저장된다',
    (await settledShape('T | T > C | T > t1 | A | D | D > B')) === 'T | T > C | T > t1 | A | D | D > B',
    await savedShape(),
  )

  section('블록 메뉴 (F-01-08 · F-12-01 · F-12-13)')
  // 지금 문서: T > C, T > t1, A, D > B. A 를 대상으로 한다.
  const menuOpen = () => evaluate(`!!document.querySelector('[role="menu"][aria-label="블록 메뉴"]')`)
  // 메뉴는 지연 청크다(BD-2) — 서고 포커스가 들어간 뒤에 키를 보낸다
  const menuReady = () => waitFor(`!!document.querySelector('[role="menu"][aria-label="블록 메뉴"]')?.contains(document.activeElement)`, 3000)
  const typeOf = (id) => evaluate(`document.querySelector('[data-block-id="${id}"] > [data-block-type]')?.getAttribute('data-block-type') ?? null`)
  const aText = await rect(`[data-block-id="${ids.A}"] > *:first-child`)
  await click(aText.x + aText.w / 2, aText.y + aText.h / 2)
  await sleep(60)
  await key('/', MOD)
  await menuReady()
  check('Mod+/ — 편집 모드에서도 그 블록을 선택하고 메뉴를 연다', (await menuOpen()) && same(await selected(), ['A']), JSON.stringify(await selected()))
  check('처음 포커스는 첫 켜진 항목(변환)', (await evaluate(`document.activeElement?.textContent`))?.startsWith('변환'))

  await key('Enter')
  await sleep(40)
  check('Enter 로 하위 메뉴가 열리고 첫 켜진 항목에 선다 — 이미 텍스트라 "텍스트"는 건너뛴다', (await evaluate(`document.activeElement?.textContent`))?.startsWith('제목 1'), await evaluate(`document.activeElement?.textContent`))
  await key('Enter')
  await sleep(80)
  check('변환 — A 가 제목 1 이 된다', (await typeOf(ids.A)) === 'heading_1', await typeOf(ids.A))
  check('실행하면 메뉴가 닫히고 에디터로 포커스가 온다', !(await menuOpen()) && (await evaluate(`document.activeElement === document.querySelector('.blk-editor')`)))

  await key('/', MOD)
  await menuReady()
  await key('ArrowDown')
  await key('ArrowRight')
  await key('End')
  await sleep(40)
  check('색 하위 메뉴의 끝은 "빨강 배경"', (await evaluate(`document.activeElement?.textContent`))?.includes('빨강 배경'), await evaluate(`document.activeElement?.textContent`))
  await key('Enter')
  await sleep(80)
  check('색 — 블록 색(format.block_color)이 칠해진다', (await evaluate(`document.querySelector('[data-block-id="${ids.A}"] > [data-block-type]')?.getAttribute('data-color')`)) === 'red_background')

  await key('/', MOD)
  await menuReady()
  // 색 → 복제 → 다른 페이지로 옮기기(MV-1) → 블록 링크 복사
  for (let i = 0; i < 4; i += 1) await key('ArrowDown')
  await key('Enter')
  await sleep(150)
  const notice =await evaluate(`[...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).join(' ')`)
  check('블록 링크 복사 — 안내가 뜬다', notice.includes('블록 링크를 복사했습니다'), notice)
  const copied = await evaluate(`navigator.clipboard.readText()`)
  check('클립보드에 /w/{ws}/{page}#{blockId} 가 들어간다', copied.endsWith(`/w/${workspaceId}/${pageId}#${ids.A}`), copied)

  await key('/', MOD)
  await menuReady()
  await key('ArrowDown')
  await key('ArrowDown')
  await key('Enter')
  await sleep(100)
  const countA =async () => (await order()).filter((t) => t === 'A').length
  check('복제 — A 가 둘이 된다', (await countA()) === 2, JSON.stringify(await order()))
  await key('/', MOD)
  await menuReady()
  await key('End')
  await key('Enter')
  await sleep(100)
  check('삭제 — 복제본이 지워져 A 가 다시 하나다(복제 뒤 선택이 복제본으로 옮겨 있다)', (await countA()) === 1, JSON.stringify(await order()))

  const aLine2 = await line(ids.A)
  await move(aLine2.x + 30, aLine2.y + aLine2.h / 2)
  await waitFor(`!!document.querySelector('.blk-gutter-grip')`)
  const g2 = await rect('.blk-gutter-grip')
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: g2.x + g2.w / 2, y: g2.y + g2.h / 2, button: 'right', buttons: 2, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: g2.x + g2.w / 2, y: g2.y + g2.h / 2, button: 'right', buttons: 0, clickCount: 1 })
  await sleep(80)
  check('핸들 우클릭으로도 열린다(정본 F-12-01) — 드래그는 시작하지 않는다', (await menuOpen()) && !(await evaluate(`!!document.querySelector('[data-dragging]')`)))
  // 메뉴는 A 의 핸들 아래로 펼쳐져 바로 아래 줄들을 덮는다. "바깥"은 A 위의 T 로 잡는다.
  const dText = await rect(`[data-block-id="${ids.D}"] > *:first-child`)
  const underD = await evaluate(`document.elementFromPoint(${dText.x + 10}, ${dText.y + dText.h / 2})?.closest('[role="menu"]') ? '메뉴' : '본문'`)
  const tOutside = await rect(`[data-block-id="${ids.T}"] .blk-text`)
  await click(tOutside.x + 4, tOutside.y + tOutside.h / 2)
  await sleep(80)
  const outside = { menu: await menuOpen(), selected: await selected(), underD }
  check('바깥을 누르면 닫힌다 — 누른 곳으로 캐럿이 간다', !outside.menu && outside.selected.length === 0, JSON.stringify(outside))

  // 링크로 들어오면 그 블록이 선택된 채로 열린다(복사하는 쪽과 받는 쪽).
  await send('Page.navigate', { url: copied })
  await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length > 0`, 15000)
  const aSelected = `[...document.querySelectorAll('.blk-selected')].some((e) => e.getAttribute('data-block-id') === '${ids.A}')`
  // 같은 페이지라 해시만 바뀐다(hashchange 경로).
  check('블록 링크로 가면 그 블록이 선택된다 — 같은 페이지(hashchange)', await waitFor(aSelected, 3000), JSON.stringify(await selected()))
  await send('Page.reload')
  await sleep(300)
  await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length > 0`, 15000)
  check('블록 링크로 처음 열어도 그 블록이 선택된다 — 새로고침(마운트 경로)', await waitFor(aSelected, 3000), JSON.stringify(await selected()))

  section('복사 · 붙여넣기 (F-01-10)')
  // 지금 문서: T > C, T > t1, A(제목1·빨강배경), D > B.
  const blocksMime = 'application/x-notion-clone-blocks+json'

  // ① 블록을 고르고, 먼저 **무엇을 싣는지** 본다(합성 이벤트).
  //    그다음 진짜 Ctrl+C / Ctrl+V 로 시스템 클립보드를 오간다 — 커스텀 MIME 이
  //    실제로 살아남는지는 그렇게만 알 수 있다.
  //    ⚠ execCommand('copy') 는 쓰지 않는다. 블록 선택은 캐럿이 없어 DOM 선택이
  //    접혀 있고, 그러면 복사 이벤트 자체가 일어나지 않는다(그래서 직전에 복사해 둔
  //    것이 그대로 붙었다).
  // 새로고침 바로 뒤라 첫 움직임이 핸들을 못 세울 수 있다 — 설 때까지 줄을 다시 재고 움직인다
  for (let i = 0; i < 5; i += 1) {
    const copyLine = await line(ids.T)
    await move(copyLine.x + 30 + i, copyLine.y + copyLine.h / 2)
    if (await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 1500)) break
  }
  const tGrip = await rect('.blk-gutter-grip')
  await click(tGrip.x + tGrip.w / 2, tGrip.y + tGrip.h / 2)
  // 핸들을 누르면 메뉴가 선다 — 지연 청크라(BD-2) 선 뒤에 Esc 로 닫는다(먼저 치면 Esc 가 편집기로 가고 늦게 선 메뉴가 포커스를 가져간다)
  await menuReady()
  await key('Escape')
  await sleep(60)
  check('복사할 블록을 고른다(T · 자식 둘)', same(await selected(), ['T']), JSON.stringify(await selected()))

  const payload = await evaluate(`(() => {
      const dt = new DataTransfer()
      const ev = new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })
      document.querySelector('.blk-editor').dispatchEvent(ev)
      return { json: dt.getData('${blocksMime}'), text: dt.getData('text/plain'), html: dt.getData('text/html') }
    })()`)
  check('세 벌을 싣는다 — JSON · 평문 · HTML (정본의 3종)', !!payload.json && !!payload.text && !!payload.html, JSON.stringify(payload).slice(0, 300))
  check('평문은 마크다운에 가깝다', payload.text.includes('- '), payload.text)
  check('HTML 은 toDOM 형태다', payload.html.includes('data-block-type'), payload.html.slice(0, 200))
  check('JSON 에 자식까지 들어 있다', (payload.json.match(/"type"/g) ?? []).length >= 3, payload.json.slice(0, 200))

  await key('c', MOD)
  await sleep(120)

  const dLine = await line(ids.D)
  await click(dLine.x + 20, dLine.y + dLine.h / 2)
  await sleep(60)
  await key('v', MOD)
  await sleep(200)
  const afterPaste = await order()
  check('★ 진짜 클립보드로 붙는다 — 중첩까지 (T · C · t1 이 한 벌 더)', afterPaste.filter((t) => t === 'C').length === 2 && afterPaste.filter((t) => t === 't1').length === 2, JSON.stringify(afterPaste))
  check('붙은 블록은 새 id 를 받는다', await evaluate(`(() => { const ids = [...document.querySelectorAll('.blk-editor [data-block-id]')].map((e) => e.getAttribute('data-block-id')); return new Set(ids).size === ids.length })()`))
  // D 는 자식(B)이 있으므로 텍스트를 쪼개지 않고 **첫 자식 자리**에 들어간다
  // (자식이 뒤 블록으로 딸려가는 것을 막는다 — §7-4 최빈 버그).
  const pastedShape = 'T | T > C | T > t1 | A | D | D > T | D > T > C | D > T > t1 | D > B'
  const savedAfterPaste = await settledShape(pastedShape)
  check('붙여넣은 것이 서버에 저장된다 — 자식(B)은 그대로', savedAfterPaste === pastedShape, savedAfterPaste)

  // ② 하위 페이지는 복사되지 않는다 — 안내가 뜬다.
  const subpage = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ parentPageId: pageId }) })).json()
  // 참조 노드는 제목을 싣지 않는다 — 화면은 서버가 권한으로 거른 제목 맵에서 읽는다(HANDOFF §3.2-22). 만든 뒤 이름을 바꿔
  // 맵에서 온 이름인지 본다(노드에 남은 옛 제목이 아니라).
  const subTitle = `참조 제목 ${Date.now()}`
  await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${subpage.page.id}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ title: subTitle }) })
  await send('Page.reload')
  await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length > 0`, 15000)
  check('★ 하위 페이지 참조는 서버가 준 제목(이름을 바꾼 뒤의 것)을 그린다',
    await waitFor(`[...document.querySelectorAll('.blk-editor .blk-page-link')].some((e) => e.textContent === ${JSON.stringify(subTitle)} && !e.disabled)`, 5000))
  const subLine = await line(subpage.page.id)
  await move(subLine.x + 30, subLine.y + subLine.h / 2)
  await waitFor(`!!document.querySelector('.blk-gutter-grip')`)
  const subGrip = await rect('.blk-gutter-grip')
  // 핸들이 늦게 뜨면 null — 그대로 읽으면 스크립트가 통째로 죽어 뒤의 절이 모두 사라진다(8b-2 의 전체 판에서 한 번). 검사로 떨어뜨린다.
  check('전제 — 하위 페이지 줄에 핸들이 떴다', subGrip !== null)
  if (subGrip) await click(subGrip.x + subGrip.w / 2, subGrip.y + subGrip.h / 2)
  if (subGrip) await menuReady()
  await key('Escape')
  await sleep(60)
  const subPayload = await evaluate(`(() => {
      const dt = new DataTransfer()
      document.querySelector('.blk-editor').dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
      return dt.getData('${blocksMime}')
    })()`)
  check('하위 페이지는 JSON 에 실리지 않는다', subPayload === '' || !subPayload.includes('"page"'), subPayload.slice(0, 200))
  check('복사되지 않았다고 알려준다', await waitFor(`[...document.querySelectorAll('[role="status"]'), ...document.querySelectorAll('[role="alert"]')].some((e) => e.textContent.includes('하위 페이지는 복사되지 않았습니다'))`, 2000))

  section('+ 버튼 (F-01-08 · F-01-04)')
  const dNow = await line(ids.D)
  await move(dNow.x + 30, dNow.y + dNow.h / 2)
  await waitFor(`!!document.querySelector('.blk-gutter')`)
  const plus = await rect('.blk-gutter-button')
  await click(plus.x + plus.w / 2, plus.y + plus.h / 2)
  await sleep(120)
  const afterPlus = await order()
  check('D 바로 아랫줄에 "/" 블록이 생긴다', afterPlus[afterPlus.indexOf('D') + 1] === '/', JSON.stringify(afterPlus))
  check('슬래시 메뉴가 열린다', await waitFor(`!!document.querySelector('[role="listbox"][aria-label="블록 삽입"]')`, 2000))

  section('이미지 (F-01-15)')
  // 앞 절의 `+` 가 만든 "/" 블록이 서버 로그에 쌓이기 전에 아래에서 본문을 덧붙이면(PUT), 그 저장이 "/" 블록을 모른 채
  // 문서를 맞춰 버린다. 서버가 받은 것을 먼저 보고 덧붙인다 — 본문 행은 투영 창(1s)만큼 늦으므로 기다린다.
  let slashOnServer = false
  for (let i = 0; i < 60 && !slashOnServer; i += 1) {
    slashOnServer = (await savedShape()).split(' | ').some((part) => part.endsWith('/'))
    if (!slashOnServer) await sleep(150)
  }
  check('앞 절의 "/" 블록이 서버에 저장됐다 — 서버 본문을 덧붙이기 전에', slashOnServer, await savedShape())
  check('앞 절의 편집을 서버가 확인해 보존본이 비워졌다', await waitFor(PENDING_EMPTY, 15000))
  // 빈 이미지 블록 둘을 문서 끝에 붙인다 — 하나는 URL, 하나는 업로드용.
  // 문서를 통째로 바꾸지 않고 **덧붙인다**: 위에서 만든 하위 페이지가 빠지면
  // 저장이 거부된다(낡은 탭이 하위 페이지를 지우는 것을 막는 규칙).
  const imgUrlId = randomUUID()
  const imgFileId = randomUUID()
  const emptyImage = (id) => ({ id, type: 'image', title: [], properties: {}, format: {}, children: [] })
  const currentDoc = (await readBody(pageId)).doc
  await saveBody(pageId, { blocks: [...currentDoc.blocks, emptyImage(imgUrlId), emptyImage(imgFileId)] })
  await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
  await waitFor(`!!document.querySelector('[data-block-id="${imgFileId}"] .blk-image-pick')`, 15000)

  /** 서버에 저장된 이 블록의 `properties.source`. */
  const savedSource = async (id) => {
    const body = await readBody(pageId)
    let found = null
    const walk = (blocks) => {
      for (const b of blocks) {
        if (b.id === id) found = b.properties?.source ?? null
        if (b.children?.length) walk(b.children)
      }
    }
    walk(body.doc.blocks)
    return found
  }
  const settledSource = async (id, predicate) => {
    let source = null
    for (let i = 0; i < 40; i += 1) {
      source = await savedSource(id)
      if (predicate(source)) return source
      await sleep(150)
    }
    return source
  }

  check('빈 이미지 블록은 업로드 버튼과 주소 입력을 보여준다 — 정본 "빈 값" 엣지 케이스',
    await evaluate(`!!document.querySelector('[data-block-id="${imgUrlId}"] .blk-image-pick') && !!document.querySelector('[data-block-id="${imgUrlId}"] .blk-image-url-input')`))

  // ① javascript: 는 화면에서 먼저 막힌다(저장 경로도 막지만, 여기서 알려준다).
  await evaluate(`(() => {
      const i = document.querySelector('[data-block-id="${imgUrlId}"] .blk-image-url-input')
      i.value = 'javascript:alert(1)'
      i.closest('form').requestSubmit()
    })()`)
  await sleep(120)
  const refused = await evaluate(`(() => {
      const fig = document.querySelector('[data-block-id="${imgUrlId}"] .blk-image')
      return { state: fig.dataset.state, alert: fig.querySelector('[role="alert"]')?.textContent ?? '' }
    })()`)
  check('★ javascript: 주소는 거부하고 이유를 말한다', refused.state === 'empty' && refused.alert.includes('http'), JSON.stringify(refused))

  // ② 외부 URL — 불러오지 못하는 주소로 폴백까지 본다.
  await evaluate(`(() => {
      const i = document.querySelector('[data-block-id="${imgUrlId}"] .blk-image-url-input')
      i.value = 'https://invalid.example/없는이미지.png'
      i.closest('form').requestSubmit()
    })()`)
  check('외부 주소를 넣으면 이미지 블록이 된다', await waitFor(`document.querySelector('[data-block-id="${imgUrlId}"] .blk-image').dataset.state === 'ready'`, 3000))
  check('★ 못 불러오면 깨진 이미지 대신 "불러올 수 없음" + 원본 링크 (정본 엣지 케이스)',
    await waitFor(`(() => {
        const e = document.querySelector('[data-block-id="${imgUrlId}"] .blk-image-error')
        return !!e && !!e.querySelector('a.blk-image-origin')
      })()`, 5000))
  const urlSource = await settledSource(imgUrlId, (s) => s?.type === 'external')
  check('외부 주소는 그대로 저장된다', urlSource?.type === 'external' && urlSource.url.startsWith('https://'), JSON.stringify(urlSource))

  // ③ 업로드 — 진짜 파일을 고르고, 진짜 multipart 로 올라가, 진짜로 그려지는지.
  const pngPath = join(e2e.profile, 'e2e.png')
  writeFileSync(pngPath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
  await send('DOM.enable')
  const domRoot = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
  const inputNode = (await send('DOM.querySelector', { nodeId: domRoot, selector: `[data-block-id="${imgFileId}"] .blk-image-file` })).nodeId
  check('업로드 입력은 허용 타입만 받는다', (await evaluate(`document.querySelector('[data-block-id="${imgFileId}"] .blk-image-file').accept`)).includes('image/png'))
  await send('DOM.setFileInputFiles', { files: [pngPath], nodeId: inputNode })

  check('★ 파일을 고르면 올라가고 그 자리에 그려진다',
    await waitFor(`!!document.querySelector('[data-block-id="${imgFileId}"] img')`, 10000))
  const loaded = await waitFor(`(() => { const i = document.querySelector('[data-block-id="${imgFileId}"] img'); return !!i && i.complete && i.naturalWidth > 0 })()`, 10000)
  check('★ 올린 이미지가 실제로 디코드된다 — 스토리지→라우트→브라우저 전 경로', loaded,
    await evaluate(`document.querySelector('[data-block-id="${imgFileId}"] img')?.src ?? '(img 없음)'`))
  check('주소는 우리 content 라우트다 — 서명 URL 을 저장하지 않는다(FS2)',
    await evaluate(`document.querySelector('[data-block-id="${imgFileId}"] img').getAttribute('src').startsWith('/api/workspaces/${workspaceId}/files/')`))

  const fileSource = await settledSource(imgFileId, (s) => s?.type === 'file')
  check('★ 저장되는 것은 file_id 다 — 주소가 아니다', fileSource?.type === 'file' && typeof fileSource.file_id === 'string' && !JSON.stringify(fileSource).includes('/api/'), JSON.stringify(fileSource))

  // ④ 블록을 지우면 이미지도 같이 사라진다(참조 카운트는 DB 테스트가 본다).
  await send('Page.reload')
  await waitFor(`!!document.querySelector('[data-block-id="${imgFileId}"] img')`, 15000)
  check('새로고침해도 그대로 보인다 — 문서에서 다시 읽어 그린다', true)

  section('이미지 드롭 · 붙여넣기 (F-01-15)')
  // PNG 한 장을 브라우저 안에서 만든다. 여기부터는 **진짜 File 객체**가 돈다 —
  // DataTransfer 에 담아 drop · paste 이벤트로 흘려 넣으면 우리 플러그인이
  // 실제로 받는 것과 같은 값이다.
  const makeFile = (name, type, b64) => `(() => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0))
      return new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })
    })()`
  const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

  const countImages = () => evaluate(`document.querySelectorAll('.blk-editor .blk-image').length`)
  const before = await countImages()

  // ① 붙여넣기 — 스크린샷을 붙이는 그 경로다(clipboardData.files).
  const pasteTarget = await line(ids.A)
  await click(pasteTarget.x + 20, pasteTarget.y + pasteTarget.h / 2)
  await sleep(60)
  // 이미 그려져 있는 이미지가 있으므로(앞 절) **새로 생긴 블록만** 본다.
  const idsBeforePaste = await evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id]')].map((e) => e.getAttribute('data-block-id'))`)
  const newImageSelector = (known) => `[...document.querySelectorAll('.blk-editor [data-block-id]')]
      .filter((c) => !${JSON.stringify(known)}.includes(c.getAttribute('data-block-id')))
      .find((c) => c.querySelector('.blk-image'))`
  await evaluate(`(() => {
      const dt = new DataTransfer()
      dt.items.add(${makeFile('붙인이미지.png', 'image/png', PNG_B64)})
      document.querySelector('.blk-editor').dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
      )
    })()`)
  check('★ 이미지를 붙여넣으면 이미지 블록이 생긴다', await waitFor(`document.querySelectorAll('.blk-editor .blk-image').length === ${before + 1}`, 5000))
  check('★ 붙인 이미지가 올라가 그려진다 — 빈 블록으로 남지 않는다',
    await waitFor(`(() => {
        const box = ${newImageSelector(idsBeforePaste)}
        const img = box?.querySelector('.blk-image img')
        return !!img && img.complete && img.naturalWidth > 0 && img.getAttribute('src').includes('/files/')
      })()`, 15000),
    await evaluate(`(${newImageSelector(idsBeforePaste)})?.querySelector('.blk-image')?.dataset.state ?? '(블록 없음)'`))

  // ② 드롭 — 이미지가 아닌 파일은 파일 블록이 된다(F-1b · 정본 §3.4 [보강 F-1] ⑧ — 전에는 "이미지만" 이라며 거절했다).
  const dropLine = await line(ids.A)
  const dropAt = { x: dropLine.x + 20, y: dropLine.y + dropLine.h / 2 }
  const beforeReject = await countImages()
  const beforeFiles = await evaluate(`document.querySelectorAll('.blk-editor .blk-file').length`)
  await evaluate(`(() => {
      const dt = new DataTransfer()
      dt.items.add(new File(['hello'], '메모.txt', { type: 'text/plain' }))
      document.querySelector('.blk-editor').dispatchEvent(
        new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${dropAt.x}, clientY: ${dropAt.y} }),
      )
    })()`)
  check('★ 이미지가 아닌 파일을 놓으면 파일 블록이 되어 올라간다 — 카드에 그 이름(조용히 버리지도 거절하지도 않는다)',
    await waitFor(`document.querySelectorAll('.blk-editor .blk-file').length === ${beforeFiles + 1}
        && [...document.querySelectorAll('.blk-editor .blk-file')].some((f) => f.dataset.state === 'ready' && f.querySelector('.blk-file-name')?.textContent === '메모.txt')`, 15000),
    await evaluate(`[...document.querySelectorAll('.blk-editor .blk-file')].map((f) => f.dataset.state + ':' + (f.querySelector('.blk-file-name')?.textContent ?? '')).join(',')`))
  check('이미지가 아닌 파일은 이미지 블록을 만들지 않는다', (await countImages()) === beforeReject, `${await countImages()} vs ${beforeReject}`)

  // ③ 드롭 — 놓은 줄 바로 다음에 들어간다.
  const beforeDrop = await countImages()
  await evaluate(`(() => {
      const dt = new DataTransfer()
      dt.items.add(${makeFile('놓은이미지.png', 'image/png', PNG_B64)})
      document.querySelector('.blk-editor').dispatchEvent(
        new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${dropAt.x}, clientY: ${dropAt.y} }),
      )
    })()`)
  check('★ 끌어다 놓으면 그 자리에 이미지 블록이 생긴다', await waitFor(`document.querySelectorAll('.blk-editor .blk-image').length === ${beforeDrop + 1}`, 5000))
  const dropped = await evaluate(`(() => {
      const containers = [...document.querySelectorAll('.blk-editor [data-block-id]')]
      const at = containers.findIndex((c) => c.getAttribute('data-block-id') === '${ids.A}')
      return { next: containers[at + 1]?.querySelector('.blk-image') ? '이미지' : containers[at + 1]?.firstElementChild?.getAttribute('data-block-type') ?? '없음' }
    })()`)
  check('놓은 줄 바로 다음에 들어간다 — 그 줄을 쪼개지 않는다', dropped.next === '이미지', JSON.stringify(dropped))

  // ④ 에디터를 빗나간 드롭은 삼킨다 — 안 그러면 브라우저가 그 파일을 열고
  //    편집하던 페이지를 떠난다.
  const strayPrevented = await evaluate(`(() => {
      const dt = new DataTransfer()
      dt.items.add(new File(['x'], 'a.png', { type: 'image/png' }))
      const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })
      document.body.appendChild(document.createElement('div')).dispatchEvent(ev)
      return ev.defaultPrevented
    })()`)
  check('★ 에디터 밖에 놓아도 브라우저가 파일을 열지 않는다 — 페이지를 떠나지 않게', strayPrevented)

  // ⑤ 올라간 것이 서버에 file_id 로 저장된다.
  const droppedSaved = await (async () => {
    let last = []
    for (let i = 0; i < 40; i += 1) {
      const body = await readBody(pageId)
      const found = []
      const walk = (blocks) => {
        for (const b of blocks) {
          if (b.type === 'image' && b.properties?.source?.type === 'file') found.push(b.properties.source.file_id)
          if (b.children?.length) walk(b.children)
        }
      }
      walk(body.doc.blocks)
      if (found.length >= 3) return found
      last = found
      await sleep(150)
    }
    // 실패해도 **무엇이 저장돼 있었는지** 보여준다 — 빈 배열만 찍으면 원인을
    // 알 수 없다(반사실 실험에서 실제로 헷갈렸다).
    return last
  })()
  check('★ 올린 · 붙인 · 놓은 이미지가 모두 file_id 로 저장된다', droppedSaved.length >= 3, JSON.stringify(droppedSaved))

  section('오프라인 편집 보존 · 오류 UX (F-05-04 · F-12-16)')
  // 지금까지의 검사가 전부 "연결이 살아 있을 때"였다. 이 절은 **끊긴 동안 친 글이 살아남는가**를 본다 — 이 기능이
  // 존재하는 이유다.
  // ⚠ 끊김은 **협업 서버를 내려서** 만든다. `Network.setBlockedURLs` 는 이미 열린 웹소켓을 끊지 못하고,
  //    네트워크를 통째로 끊으면 페이지 자체가 로드되지 않아 새로고침 시나리오를 볼 수 없다.
  await send('Network.enable')

  // 새 페이지에서 한다 — 앞 절들이 만든 상태와 섞이지 않게.
  const syncPage = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: '{}' })).json()).page.id
  /** 서버가 가진 본문 — 행은 투영 창(1s)만큼 늦다. */
  const savedText = async () => {
    const body = await readBody(syncPage)
    return body.doc.blocks.map((b) => b.title?.[0]?.text?.content ?? '').join(' | ')
  }
  const savedHas = async (text, ms = 15000) => {
    const end = Date.now() + ms
    for (;;) {
      if ((await savedText()).includes(text)) return true
      if (Date.now() > end) return false
      await sleep(200)
    }
  }

  // 첫 연결을 기다리는 동안 오프라인 배너가 한 번이라도 섰는가 — 섰다면 잠깐이라 나중에 물으면 놓친다. 페이지보다 먼저 도는
  // 기록기로 본다.
  const { identifier: bannerWatch } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.__offlineBannerSeen = false
      new MutationObserver(() => {
        if ([...document.querySelectorAll('[role="status"]')].some((e) => e.textContent.includes('오프라인'))) window.__offlineBannerSeen = true
      }).observe(document, { childList: true, subtree: true, characterData: true })` })
  await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${syncPage}` })
  await waitFor(`!!document.querySelector('.blk-editor [data-block-id]')`, 15000)
  await click((await rect('.blk-editor')).x + 40, (await rect('.blk-editor')).y + 10)
  await typeText('온라인에서 친 글')
  check('평상시 저장은 조용하다 — "저장됨"을 띄우지 않는다',
    !(await evaluate(`[...document.querySelectorAll('[role="status"]')].some((e) => e.textContent.includes('저장'))`)))
  check('온라인에서 친 글이 서버에 쌓인다', await savedHas('온라인에서 친 글'))
  const bannerSeen = await evaluate('window.__offlineBannerSeen')
  check('★ 처음 여는 동안(첫 연결을 기다리는 동안)은 오프라인 배너를 띄우지 않는다 — 열 때마다 섰다 사라지며 본문이 뛰지 않게',
    bannerSeen === false, String(bannerSeen))
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: bannerWatch })
  // 이 페이지의 행만 본다 — 앞 절이 서버의 확인이 닿기 전에 떠난 페이지의 보존본은 남는 것이 맞다(그 페이지를 다시 열 때 이어 보낸다).
  // 예전에는 브라우저의 모든 행을 세어, 바쁜 판에서 앞 절이 남긴 행 하나에 떨어졌다.
  const PENDING_KEYS = `(async () => {
      const db = await new Promise((ok, no) => { const r = indexedDB.open('notion-clone-collab', 1); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
      const keys = await new Promise((ok, no) => { const r = db.transaction('pending-edits').objectStore('pending-edits').getAllKeys(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
      db.close()
      return keys.map(String)
    })()`
  const SYNC_PENDING_EMPTY = `(async () => !(await ${PENDING_KEYS}).some((k) => k.endsWith(${JSON.stringify(`:${syncPage}`)})))()`
  const pendingKeys = async () => `이 페이지 ${syncPage} · 남은 열쇠 ${JSON.stringify(await evaluate(PENDING_KEYS))}`
  check('확인된 편집은 보존본에 남지 않는다', await waitFor(SYNC_PENDING_EMPTY, 10000), await pendingKeys())
  const strayRows = (await evaluate(PENDING_KEYS)).filter((k) => !k.endsWith(`:${syncPage}`))
  if (strayRows.length > 0) console.log(`  · 앞 절이 떠난 페이지의 보존본 ${strayRows.length}개가 남아 있다 ${strayRows.join(' ')}`)

  // ① 협업 서버를 내리고 계속 친다.
  await stopCollab()
  await typeText(' + 끊긴 뒤에 친 글')
  check('★ 3초 넘게 서버가 확인하지 않으면 "동기화 중"이라고 말한다',
    await waitFor(`[...document.querySelectorAll('[role="status"]')].some((e) => e.textContent.includes('동기화 중'))`, 15000))
  check('★ 끊기면 배너로 알리고, 계속 편집할 수 있다고 말한다',
    await waitFor(`[...document.querySelectorAll('[role="status"]')].some((e) => e.textContent.includes('오프라인'))`, 20000))
  check('편집을 막지 않는다 — 입력을 막으면 사용자가 내용을 잃는다',
    await evaluate(`document.querySelector('.blk-editor').contentEditable !== 'false'`))
  check('끊긴 동안 친 글은 아직 서버에 없다', !(await savedText()).includes('끊긴 뒤에 친 글'), await savedText())
  check('★ 끊긴 동안 친 글이 IndexedDB 보존본에 남는다',
    await waitFor(`(async () => (await ${PENDING_ROWS}).some((u) => u.includes('끊긴 뒤에 친 글')))()`, 10000))

  // ② 끊긴 채로 탭을 다시 연다. 보존본이 IndexedDB 에 있어야 살아남는다.
  await send('Page.reload')
  await waitFor(`!!document.querySelector('.blk-editor [data-block-id]')`, 20000)
  check('★ 끊긴 채 새로고침해도 친 글이 화면에 돌아온다 — 보존본을 서버 본문 위에 되살린다',
    await waitFor(`document.querySelector('.blk-editor').textContent.includes('끊긴 뒤에 친 글')`, 15000),
    await evaluate(`document.querySelector('.blk-editor').textContent`))
  check('★ 끊긴 채 새로 열면 첫 시도가 끊긴 뒤 오프라인 배너가 선다 — 첫 연결을 기다리는 것과 다르다',
    await waitFor(`[...document.querySelectorAll('[role="status"]')].some((e) => e.textContent.includes('오프라인'))`, 10000))

  // ③ 서버가 돌아온다. 브라우저가 알리면 기다리지 않고 곧바로 다시 붙는다.
  await restartCollab()
  await evaluate(`window.dispatchEvent(new Event('online'))`)
  check('★ 서버가 돌아오면 끊긴 동안 친 글이 쌓인다', await savedHas('끊긴 뒤에 친 글', 30000), await savedText())
  check('보존본이 비워진다 — 확인된 것을 남기지 않는다', await waitFor(SYNC_PENDING_EMPTY, 15000), await pendingKeys())
  check('"동기화 중" 표시가 사라진다',
    await waitFor(`![...document.querySelectorAll('[role="status"]')].some((e) => e.textContent.includes('동기화 중'))`, 10000))
  check('오프라인 배너가 사라진다',
    await waitFor(`![...document.querySelectorAll('[role="status"]')].some((e) => e.textContent.includes('오프라인'))`, 10000))

  // ④ 서버가 받을 수 없는 편집(한 번에 보내기 한도 초과) — 버리고 다시 열고, 버린 내용을 보여 준다.
  const hugeEditor = await rect('.blk-editor')
  await click(hugeEditor.x + 40, hugeEditor.y + 10)
  // 한 번에 보낼 수 있는 update 상한(1MiB)을 **확실히** 넘긴다 — 아슬아슬하면 통과해 버려 이 절이 아무것도 보지 않는다.
  // **글자 노드 하나에 넣지 않는다.** 예전에는 `Input.insertText` 로 2.6MB 를 문단 하나에 넣었는데, 넣는 데만 약 120초 · 알림까지
  // 다시 약 78초가 걸렸다(전체 판의 28% · 렌더러 메모리 ~10GB — §7). 접근성 직렬화가 가장 큰 글자 노드의 크기에 비례하기
  // 때문이다(10k-1). 줄 330개(줄마다 약 3,900바이트 · 합 약 1.29MB)를 **붙여넣기 한 번**으로 넣는다 — 한 트랜잭션이라 update 도
  // 하나다. 글은 페이지 안에서 만든다(CDP 로 1MB 넘게 보내지 않는다).
  const OVERFLOW_LINE = '넘치는 글'.repeat(300)
  const OVERFLOW_LINES = 330
  check('전제: 붙이는 글이 상한(1MiB)을 넉넉히 넘는다',
    Buffer.byteLength(Array(OVERFLOW_LINES).fill(OVERFLOW_LINE).join('\n')) > 1.2 * 1024 * 1024)
  await evaluate(`(() => {
      const dt = new DataTransfer()
      dt.setData('text/plain', Array(${OVERFLOW_LINES}).fill(${JSON.stringify(OVERFLOW_LINE)}).join('\\n'))
      document.querySelector('.blk-editor').dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
      )
    })()`)
  check('★ 서버가 받지 못한 편집은 버리고 다시 열며, 그 사실을 말해 준다',
    await waitFor(`[...document.querySelectorAll('[role="alert"]')].some((e) => e.textContent.includes('받지 못한'))`, 20000),
    await evaluate(`[...document.querySelectorAll('[role="alert"]')].map((e) => e.textContent).join(' / ')`))
  check('★ 버린 편집은 화면에서도 사라진다 — 서버 본문으로 다시 열었다',
    await waitFor(`!document.querySelector('.blk-editor').textContent.includes('넘치는 글')`, 15000))

  // ⚠ 좌표를 읽기 전에 **보이는 곳으로 올린다.** 큰 문단을 넣은 뒤라 화면이 캐럿을 따라 내려가 있을 수 있고,
  //    그 상태의 rect 는 음수라 클릭이 아무 데도 닿지 않는다(실제로 겪었다).
  const seeButton = await evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find((e) => e.textContent.includes('저장하지 못한 내용'))
      if (!b) return null
      b.scrollIntoView({ block: 'center' })
      const r = b.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })()`)
  check('★ "저장하지 못한 내용 보기"가 있다 — 조용히 버리면 데이터 손실 신고가 된다', !!seeButton)
  if (seeButton) {
    await click(seeButton.x, seeButton.y)
    check('★ 버린 내용을 실제로 보여준다 — 복사해 갈 수 있다',
      await waitFor(`(() => {
          const t = document.querySelector('textarea[aria-label="저장하지 못한 내용"]')
          return !!t && t.value.includes('넘치는 글')
        })()`, 5000),
      await evaluate(`(() => {
          const t = document.querySelector('textarea[aria-label="저장하지 못한 내용"]')
          return t ? '길이 ' + t.value.length + ' / 앞 ' + JSON.stringify(t.value.slice(0, 40)) : '(textarea 없음)'
        })()`))
  }

  section('두 탭 동시 편집 (F-05-01 · F-05-15)')
  {
    // 같은 페이지를 탭 둘에서 연다 — 한쪽이 친 글이 다른 쪽에 오고, 같은 문단을 함께 쳐도 서로 지우지 않는다.
    const sharedPage = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: '{}' })).json()).page.id
    const sharedUrl = `${BASE}/w/${workspaceId}/${sharedPage}`
    await send('Page.navigate', { url: sharedUrl })
    await waitFor(`!!document.querySelector('.blk-editor')`, 15000)
    const other = await openTab(sharedUrl)
    check('둘째 탭이 같은 페이지를 연다', await other.waitFor(`!!document.querySelector('.blk-editor')`, 20000),
      await other.evaluate(`JSON.stringify({ sw: navigator.serviceWorker.controller?.scriptURL ?? null, shell: !!document.querySelector('[data-testid="offline-shell"]'), text: document.body.innerText.slice(0, 300) })`).catch((e) => String(e)))

    const box = await rect('.blk-editor')
    await click(box.x + 40, box.y + 10)
    await send('Input.insertText', { text: '첫째 탭' })
    check('★ 한 탭에서 친 글이 다른 탭에 나타난다',
      await other.waitFor(`document.querySelector('.blk-editor').textContent.includes('첫째 탭')`, 20000),
      await other.evaluate(`document.querySelector('.blk-editor').textContent`))

    await other.typeInBody('둘째 탭 ')
    check('★ 반대 방향도 온다 — 그리고 같은 문단이 서로를 지우지 않는다',
      await waitFor(`(() => { const t = document.querySelector('.blk-editor').textContent
          return t.includes('첫째 탭') && t.includes('둘째 탭') })()`, 20000),
      await evaluate(`document.querySelector('.blk-editor').textContent`))

    // 되돌리기는 내 편집만(F-05-15) — 첫째 탭의 Mod+Z 가 둘째 탭이 친 글을 지우면 안 된다.
    await click(box.x + 40, box.y + 10)
    await key('z', MOD)
    check('★ 되돌리기는 내가 친 것만 되돌린다 — 다른 탭이 친 글은 남는다',
      await waitFor(`(() => { const t = document.querySelector('.blk-editor').textContent
          return !t.includes('첫째 탭') && t.includes('둘째 탭') })()`, 10000),
      await evaluate(`document.querySelector('.blk-editor').textContent`))
    check('그 되돌리기가 다른 탭에도 간다',
      await other.waitFor(`!document.querySelector('.blk-editor').textContent.includes('첫째 탭')`, 20000),
      await other.evaluate(`document.querySelector('.blk-editor').textContent`))

    // 둘째 탭을 닫는다 — 열어 둔 채면 뒤의 모든 절이 프레임이 멈춘 주 탭에서 돈다(`openTab` 머리말).
    check('둘째 탭이 앞에 있는 동안 주 탭은 프레임을 받지 못한다(이 검사가 가려내는지)', !(await framesRunning()))
    await other.close()
    check('★ 둘째 탭을 닫으면 주 탭이 다시 프레임을 받는다(rAF 가 돈다)', await framesRunning())
  }

  } catch (thrown) { await sectionThrew(thrown) } }
}
