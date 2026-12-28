import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, check, createUser, evaluate, joinAs, json, pagesUrl, saveBody, sectionIf, sectionThrew, send, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('다른 사람이 잠그면 머리의 잠김이 선다 (PU-2 · F-06-16)')) { try {
    // PU-1 의 거울 — 소유자(브라우저)가 본문을 연 채 **다른 사람(API)**이 잠근다 → 새로고침 없이(창에 심은 표지가 그대로) 편집기가 읽기 전용이
    // 되고 머리의 "잠김" · 잠긴 페이지 배너가 선다(서버 렌더를 다시 받는다). 끝에 풀고 치운다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const doc = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `잠길 문서 ${stamp}`, privateTop: true }) })).json()).page.id
    await saveBody(doc, { blocks: [block(randomUUID(), 'paragraph', '잠기기 전의 본문')] })
    const mate = await joinAs(workspaceId, await createUser(`잠그는 동료 ${stamp}`), 'member')
    await fetch(`${pagesUrl}/${doc}/access`, {
      method: 'POST', headers: authed,
      body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'edit' }),
    })
    const as = { ...json, cookie: `nc_session=${mate.token}` }
    const EDITABLE = `document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`
    const BANNER = `(document.querySelector('section[aria-label="본문"] > p[role="status"]')?.textContent ?? '')`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}` })
    check('전제 — 소유자가 연 본문은 고칠 수 있고 머리에 "잠김" 이 없다',
      (await waitHydrated('[data-testid="page-lock-toggle"], section[aria-label="본문"]', 15000)) && (await waitFor(EDITABLE, 15000))
        && !(await evaluate(`!!document.querySelector('[data-testid="page-locked"]')`)))
    await evaluate(`window.__pu2Mark = 'still-here'`)

    const lockedByMate = await fetch(`${pagesUrl}/${doc}/lock`, { method: 'PUT', headers: as })
    check('동료가 잠근다 (PUT lock)', lockedByMate.ok, String(lockedByMate.status))
    check('★ 열어 둔 편집기가 새로고침 없이 읽기 전용이 된다', await waitFor(`!(${EDITABLE})`, 15000))
    check('★ 머리의 "잠김" 과 잠긴 페이지 배너가 선다(서버 렌더를 다시 받는다)',
      await waitFor(`!!document.querySelector('[data-testid="page-locked"]') && ${BANNER}.includes('잠긴 페이지입니다')`, 15000),
      await evaluate(BANNER))
    check('그동안 창의 표지가 그대로다 — 한 번도 다시 열리지 않았다', (await evaluate(`window.__pu2Mark`)) === 'still-here')
    // 풀면 화면이 다시 받는다(PU-1) — 그것이 끝난 뒤에 떠난다(떠나는 이동이 받던 렌더를 끊지 않게)
    await fetch(`${pagesUrl}/${doc}/lock`, { method: 'DELETE', headers: as })
    await waitFor(`${EDITABLE} && !document.querySelector('[data-testid="page-locked"]') && !${BANNER}.includes('잠긴 페이지입니다')`, 15000)
    await sleep(500)

    // 그린 뒤 첫 연결이 붙기 전에 잠긴다 — 첫 인증이 바로 읽기 전용이라 닫힘(`forbidden`)이 없다. 소켓이 보내는 것을 붙잡아 그 차례를 만든다
    // (전체 판 936c4ab 에서 우연히 이 차례가 되어 떨어졌다 — 40번에 4번)
    const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => { const W = window.WebSocket; window.__held = []; window.WebSocket = new Proxy(W, { construct(t, a) { const s = new t(...a); const out = s.send.bind(s); s.send = (d) => { if (window.__held) window.__held.push(() => out(d)); else out(d) }; return s } }) })()`,
    })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}` })
      const held = await waitFor(`(window.__held?.length ?? 0) > 0 && !!document.querySelector('.blk-editor') && !document.querySelector('[data-testid="page-locked"]')`, 15000)
      const lockedEarly = await fetch(`${pagesUrl}/${doc}/lock`, { method: 'PUT', headers: as })
      await evaluate(`(() => { window.__pu2Mark = 'early'; const held = window.__held; window.__held = null; for (const go of held) go() })()`)
      const told = await waitFor(`!!document.querySelector('[data-testid="page-locked"]') && ${BANNER}.includes('잠긴 페이지입니다') && !(${EDITABLE})`, 15000)
      check('★ 첫 연결이 붙기 전에 잠겨도 머리의 "잠김" 과 배너가 선다 — 새로고침 없이',
        held && lockedEarly.ok && told && (await evaluate(`window.__pu2Mark`)) === 'early', JSON.stringify({ held, locked: lockedEarly.status, told, banner: await evaluate(BANNER) }))
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
    }

    // 풀면 화면이 다시 받는다(PU-1) — 그것이 끝난 뒤에 떠난다(떠나는 이동이 받던 렌더를 끊지 않게)
    await fetch(`${pagesUrl}/${doc}/lock`, { method: 'DELETE', headers: as })
    await waitFor(`${EDITABLE} && !document.querySelector('[data-testid="page-locked"]') && !${BANNER}.includes('잠긴 페이지입니다')`, 15000)
    await sleep(500)
    await fetch(`${pagesUrl}/${doc}`, { method: 'DELETE', headers: authed })
    await sleep(1000)
  } catch (thrown) { await sectionThrew(thrown) } }
}
