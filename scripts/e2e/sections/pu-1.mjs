import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, check, createUser, evaluate, joinAs, json, pagesUrl, readBody, saveBody, sectionIf, sectionThrew, send, typeText,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('잠금을 풀면 열린 편집기가 올라간다 (PU-1 · F-05-19 · F-06-16)')) { try {
    // 소유자(브라우저)가 본문을 연 채 **다른 사람(API)**이 잠갔다 푼다 → 새로고침 없이(창에 심은 표지가 그대로) 편집기가 다시 고칠 수 있게
    // 되고, 친 글이 서버 본문에 저장되며, 머리의 "잠김" 이 사라진다. 자기 데이터를 스스로 만들고 끝에 치운다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const doc = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `올라갈 문서 ${stamp}`, privateTop: true }) })).json()).page.id
    await saveBody(doc, { blocks: [block(randomUUID(), 'paragraph', '올라가기 전의 본문')] })
    const mate = await joinAs(workspaceId, await createUser(`잠그고 푸는 동료 ${stamp}`), 'member')
    await fetch(`${pagesUrl}/${doc}/access`, {
      method: 'POST', headers: authed,
      body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'edit' }),
    })
    const as = { ...json, cookie: `nc_session=${mate.token}` }
    const EDITABLE = `document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`
    const BANNER = `(document.querySelector('section[aria-label="본문"] > p[role="status"]')?.textContent ?? '')`
    const typed = `올라간 뒤에 친 글 ${stamp}`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}` })
    check('전제 — 소유자가 연 본문은 고칠 수 있다', (await waitHydrated('[data-testid="page-lock-toggle"], section[aria-label="본문"]', 15000)) && (await waitFor(EDITABLE, 15000)))
    await evaluate(`window.__pu1Mark = 'still-here'`)

    const lockedByMate = await fetch(`${pagesUrl}/${doc}/lock`, { method: 'PUT', headers: as })
    check('동료가 잠근다 (PUT lock)', lockedByMate.ok, String(lockedByMate.status))
    check('열어 둔 편집기가 읽기 전용이 된다(서버가 연결을 다시 연다)',
      await waitFor(`!(${EDITABLE}) && /읽기 전용|잠긴 페이지/.test(${BANNER})`, 15000), await evaluate(BANNER))

    // 잠긴 채로 다시 연다 — 서버 렌더가 "잠김" · 잠긴 페이지 배너를 그린다. 그 화면에서 풀림을 받는다.
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}` })
    check('잠긴 채 다시 열면 머리에 "잠김" 이 서고 편집기는 읽기 전용이다',
      (await waitFor(`!!document.querySelector('[data-testid="page-locked"]') && ${BANNER}.includes('잠긴 페이지입니다')`, 15000))
        && !(await evaluate(EDITABLE)))
    check('전제 — 읽기 전용 연결이 서버와 붙었다', await waitFor(`document.querySelector('section[aria-label="본문"]')?.getAttribute('data-online') === 'true'`, 15000))
    await evaluate(`window.__pu1Mark = 'still-here'`)

    const unlockedByMate = await fetch(`${pagesUrl}/${doc}/lock`, { method: 'DELETE', headers: as })
    check('동료가 푼다 (DELETE lock)', unlockedByMate.ok, String(unlockedByMate.status))
    check('★ 풀면 열어 둔 편집기가 새로고침 없이 고칠 수 있게 된다 — 창의 표지가 그대로다',
      (await waitFor(EDITABLE, 15000)) && (await evaluate(`window.__pu1Mark`)) === 'still-here', await evaluate(BANNER))
    check('★ 머리의 "잠김" 과 잠긴 페이지 배너가 사라진다(서버 렌더를 다시 받는다)',
      await waitFor(`!document.querySelector('[data-testid="page-locked"]') && !${BANNER}.includes('잠긴 페이지입니다')`, 15000),
      await evaluate(BANNER))

    await evaluate(`(() => {
        const editor = document.querySelector('.blk-editor')
        editor.focus()
        const p = editor.querySelector('p')
        const range = document.createRange()
        range.selectNodeContents(p)
        range.collapse(false)
        const selection = window.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
      })()`)
    await typeText(typed)
    let saved = false
    for (let i = 0; i < 40 && !saved; i += 1) {
      saved = JSON.stringify(await readBody(doc)).includes(typed)
      if (!saved) await sleep(500)
    }
    check('★ 올라간 편집기에서 친 글이 서버 본문에 저장된다', saved)
    check('그동안 창의 표지가 그대로다 — 한 번도 다시 열리지 않았다', (await evaluate(`window.__pu1Mark`)) === 'still-here')
    await fetch(`${pagesUrl}/${doc}`, { method: 'DELETE', headers: authed })
    await sleep(1000)
  } catch (thrown) { await sectionThrew(thrown) } }
}
