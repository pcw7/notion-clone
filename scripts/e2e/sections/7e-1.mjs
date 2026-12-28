import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, json, pagesUrl, sectionIf, sectionThrew, send, session,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('접근 요청 (7e-1 · F-06-15)')) { try {
    // 동료가(브라우저 세션을 동료로 바꾼다) 볼 수 없는 페이지를 열어 요청하고 → 소유자가 인박스의 그 줄을 눌러 공유 패널에서
    // 허락한다. 둘째 페이지는 무시한다 — 요청한 사람에게는 여전히 "요청했습니다"다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로
    // 홀로 돈다. 브라우저 세션은 끝에 반드시 소유자로 되돌린다(뒤 절이 소유자로 돈다).
    const stamp = Date.now()
    const askerName = `요청하는 동료 ${stamp}`
    const asker = await joinAs(workspaceId, await createUser(askerName), 'member')
    const asAsker = { ...json, cookie: `nc_session=${asker.token}` }
    const makePrivate = async (title) =>
      (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title, privateTop: true }) })).json()).page.id
    const secretTitle = `요청받을 문서 ${stamp}`
    const quietTitle = `무시할 문서 ${stamp}`
    const secret = await makePrivate(secretTitle)
    const quiet = await makePrivate(quietTitle)
    const REQ_ROW = '[data-testid="access-requests"] [data-testid="access-request-row"]'
    const noticeSays = (text) =>
      waitFor(`(document.querySelector('[role="dialog"][aria-label="공유 설정"] [role="status"]')?.textContent ?? '').includes(${JSON.stringify(text)})`, 10000)
    const clickUntilGone = async (button, row) => {
      for (let i = 0; i < 10; i += 1) {
        await clickSelector(button)
        if (await waitFor(`!document.querySelector('${row}')`, 1500)) return true
      }
      return false
    }

    try {
      // ① 요청하는 쪽
      await browseAs(asker.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${secret}` })
      check('★ 볼 수 없는 페이지를 열면 "권한이 없습니다"와 요청 버튼 — 제목은 없다',
        (await waitFor(`!!document.querySelector('[data-testid="access-request"]')`, 15000))
          && !(await evaluate(`document.body.innerText.includes(${JSON.stringify(secretTitle)})`)),
        await evaluate(`document.body.innerText.slice(0, 200)`))
      // 서버 렌더 뒤 React 가 붙기 전의 클릭은 사라진다(§6) — "요청했습니다"가 뜰 때까지 다시 누른다(두 번 가도 요청은 하나다).
      let sent = false
      for (let i = 0; i < 10 && !sent; i += 1) {
        await clickSelector('[data-testid="access-request"]')
        sent = await waitFor(`!!document.querySelector('[data-testid="access-requested"]')`, 800)
      }
      check('★ 누르면 "요청했습니다"로 바뀐다', sent)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${secret}` })
      check('다시 열어도 "요청했습니다"다 — 버튼이 없다',
        (await waitFor(`!!document.querySelector('[data-testid="access-requested"]')`, 15000))
          && !(await evaluate(`!!document.querySelector('[data-testid="access-request"]')`)))
      const again = await fetch(`${pagesUrl}/${secret}/access-requests`, { method: 'POST', headers: asAsker })
      check('다시 보내도 새 요청이 아니다 (sent: false)', again.ok && (await again.json()).sent === false, String(again.status))

      // ② 허락하는 쪽 — 인박스의 줄을 누르면 공유 패널이 열린 채로 온다
      await browseAs(session)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
      const inboxLine = `([...document.querySelectorAll('ul[aria-label="알림 목록"] li')].find((li) => li.textContent.includes(${JSON.stringify(secretTitle)}))?.textContent ?? '')`
      check('★ 소유자의 인박스에 "접근 요청" 줄 — 누가 요청했는지와 함께',
        await waitFor(`${inboxLine}.includes('접근 요청') && ${inboxLine}.includes(${JSON.stringify(`${askerName} 님이 접근을 요청했습니다`)})`, 15000),
        await evaluate(inboxLine))
      await clickSelector(`ul[aria-label="알림 목록"] a[href="/w/${workspaceId}/${secret}?share=1"]`)
      check('★ 그 줄을 누르면 공유 패널이 열린 채로 페이지가 열리고 요청 줄이 선다 · 줄 권한은 읽기부터',
        (await waitFor(`!!document.querySelector('${REQ_ROW}')`, 15000))
          && (await evaluate(`(document.querySelector('${REQ_ROW}')?.textContent ?? '').includes(${JSON.stringify(askerName)})
              && document.querySelector('${REQ_ROW} [data-testid="access-request-level"]')?.value === 'view'`)),
        await evaluate(`location.href`))

      let chose = false
      for (let i = 0; i < 10 && !chose; i += 1) {
        await evaluate(`(() => {
            const s = document.querySelector('${REQ_ROW} [data-testid="access-request-level"]')
            if (!s) return
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'edit')
            s.dispatchEvent(new Event('change', { bubbles: true }))
          })()`)
        chose = await waitFor(`document.querySelector('${REQ_ROW} [data-testid="access-request-level"]')?.value === 'edit'`, 500)
      }
      // 막 열린 페이지는 편집기가 붙으며 자리가 움직여 클릭이 빗나갈 수 있다 — 줄이 사라질 때까지 다시 누른다. 요청이 가는 동안
      // 버튼은 비활성이라(busy) 두 번 허락하지 않는다.
      await clickUntilGone(`${REQ_ROW} [data-testid="access-request-approve"]`, REQ_ROW)
      check('★ 편집으로 허락하면 요청 줄이 사라지고 · 준 권한을 말하고 · 공유 목록에 그 사람이 선다',
        chose && (await noticeSays(`${askerName} 님에게 편집 권한을 줬습니다`))
          && !(await evaluate(`!!document.querySelector('${REQ_ROW}')`))
          && (await waitFor(`[...document.querySelectorAll('[role="dialog"][aria-label="공유 설정"] li')].some((li) => li.textContent.includes(${JSON.stringify(askerName)}) && li.querySelector('select')?.value === 'edit')`, 10000)),
        `골랐나 ${chose} · ${await evaluate(`document.querySelector('[role="dialog"][aria-label="공유 설정"]')?.textContent?.slice(0, 300) ?? '(패널 없음)'`)}`)

      const opened = await fetch(`${BASE}/w/${workspaceId}/${secret}`, { headers: asAsker })
      check('★ 요청한 사람이 이제 그 페이지를 연다 — 제목과 함께',
        opened.status === 200 && (await opened.text()).includes(secretTitle), String(opened.status))
      const askerInbox = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, { headers: asAsker })).json()
      check('요청한 사람의 인박스에 "접근 허락"이 온다',
        (askerInbox.items ?? []).some((i) => i.pageId === secret && i.kind === 'access_granted'), JSON.stringify(askerInbox.items?.map((i) => i.kind)))
      const ownerInbox = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, { headers: authed })).json()
      check('소유자의 인박스 줄은 요청의 지금 상태(허락됨)를 읽는다',
        (ownerInbox.items ?? []).some((i) => i.pageId === secret && i.kind === 'access_requested' && i.access?.status === 'approved'))

      // ③ 무시 — 요청한 사람에게 알리지 않는다
      const quietAsk = await fetch(`${pagesUrl}/${quiet}/access-requests`, { method: 'POST', headers: asAsker })
      check('전제 — 둘째 페이지를 요청한다', quietAsk.ok && (await quietAsk.json()).sent === true, String(quietAsk.status))
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${quiet}?share=1` })
      await waitFor(`!!document.querySelector('${REQ_ROW}')`, 15000)
      await clickUntilGone(`${REQ_ROW} [data-testid="access-request-ignore"]`, REQ_ROW)
      check('★ 무시하면 요청 줄이 사라지고 · 요청한 사람에게 알리지 않는다고 말한다',
        (await noticeSays('알리지 않습니다')) && !(await evaluate(`!!document.querySelector('${REQ_ROW}')`)),
        await evaluate(`document.querySelector('[role="dialog"][aria-label="공유 설정"]')?.textContent?.slice(0, 300) ?? '(패널 없음)'`))
      const quietHtml = await (await fetch(`${BASE}/w/${workspaceId}/${quiet}`, { headers: asAsker })).text()
      const quietAgain = await fetch(`${pagesUrl}/${quiet}/access-requests`, { method: 'POST', headers: asAsker })
      const askerInboxAfter = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, { headers: asAsker })).json()
      check('★ 요청한 사람에게는 여전히 "요청했습니다"다 — 다시 보내도 새 요청이 아니고 · 인박스에 아무것도 없다',
        quietHtml.includes('data-testid="access-requested"') && !quietHtml.includes('data-testid="access-request"')
          && quietAgain.ok && (await quietAgain.json()).sent === false
          && !(askerInboxAfter.items ?? []).some((i) => i.pageId === quiet))
    } finally {
      await browseAs(session)
      // 소유자의 인박스에 남긴 요청 알림을 보관한다 — 뒤의 인박스 절은 안 읽은 알림 수를 센다(전체 판에서 배지가 1 이 아니라
      // 3 이 되어 떨어졌다). 절은 자기가 만든 것을 치운다.
      const mine = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, { headers: authed })).json()
      const ids = (mine.items ?? []).filter((i) => i.pageId === secret || i.pageId === quiet).flatMap((i) => i.notificationIds)
      if (ids.length > 0) {
        await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, {
          method: 'PATCH', headers: authed, body: JSON.stringify({ ids, read: true, archived: true }),
        })
      }
    }
    // 허락 · 무시의 refresh 가 끝나기 전에 다음 절이 화면을 옮기지 않게 한다(§6).
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
