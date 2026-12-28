import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, browseAs, check, clickSelector, clickText, createUser, evaluate, inviteLinkFor, joinAs, json, pagesUrl,
    sectionIf, sectionThrew, send, session, waitFor, workspaceId,
  } = e2e

  if (sectionIf('게스트 추가 요청 (RQ-4 · F-06-15)')) { try {
    // 소유자가 멤버의 게스트 초대 정책을 끈다 → 멤버가 공유 패널에서 바깥 이메일을 초대하면 정책이 막고 그 자리에 "관리자에게 요청" 이 선다 →
    // 보낸다 → 소유자의 인박스에 카드(누가 · 누구를 · 어떤 레벨로) → 누르면 공유 패널의 "접근 요청" 절에 줄 → "허락" 이 초대 메일을 보내
    // 대기 초대가 선다. 둘째 요청은 "무시". 요청 정책도 끄면 단추가 없고 지금 문구 그대로. 자기 데이터를 스스로 만들고 끝에 치운다(정책 둘 되돌리기 ·
    // 만든 초대 취소 · 남은 요청 무시 · 인박스 정리 · 페이지 휴지통 · 브라우저 세션) — 뒤 절의 인박스 · 대기 초대 개수를 깨지 않게(FX-8).
    const stamp = Date.now()
    const setting = (key, value) => fetch(`${apiUrl}/settings/${key}`, { method: 'PUT', headers: authed, body: JSON.stringify({ value }) })
    const INVITE_POLICY = 'workspace.allow_member_invite_guests'
    const REQUEST_POLICY = 'workspace.allow_member_request_add_guests'
    const mateName = `게스트를 부탁하는 멤버 ${stamp}`
    const mate = await joinAs(workspaceId, await createUser(mateName), 'member')
    const asMate = { ...json, cookie: `nc_session=${mate.token}` }
    const docTitle = `외부 사람과 나눌 문서 ${stamp}`
    const doc = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: docTitle, privateTop: true }) })).json()).page.id
    const granted = await fetch(`${pagesUrl}/${doc}/access`, {
      method: 'POST', headers: authed,
      body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'full_access' }),
    })
    const approvedEmail = `rq4-approve-${stamp}@example.com`
    const ignoredEmail = `rq4-ignore-${stamp}@example.com`
    const offEmail = `rq4-off-${stamp}@example.com`
    const MESSAGE = `같이 일할 외부 디자이너예요 ${stamp}`
    const DIALOG = '[role="dialog"][aria-label="공유 설정"]'
    const REQ_ROW = `${DIALOG} [data-testid="access-requests"] [data-testid="access-request-row"]`
    const PEOPLE = `${BASE}/w/${workspaceId}/settings?s=workspace.people`
    const setValue = (selector, proto, text) =>
      evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)})
          if (!el) return false
          Object.getOwnPropertyDescriptor(${proto}.prototype, 'value').set.call(el, ${JSON.stringify(text)})
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return el.value === ${JSON.stringify(text)}
        })()`)
    const guestRequestsOf = async () => ((await (await fetch(`${pagesUrl}/${doc}/access`, { headers: authed })).json()).guestRequests ?? [])
    // 서버 렌더 뒤 붙기 전의 클릭은 사라진다 — 패널이 뜰 때까지 다시 누른다(§6)
    const openPanel = async () => {
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`, 15000)
      for (let i = 0; i < 10; i += 1) {
        await clickText('공유')
        if (await waitFor(`!!document.querySelector('${DIALOG} [data-testid="share-invite-guest"]')`, 1500)) return true
      }
      return false
    }
    const inviteAs = async (email) => {
      await setValue(`${DIALOG} [data-testid="share-invite-guest"] input[type="email"]`, 'HTMLInputElement', email)
      await clickSelector(`${DIALOG} [data-testid="share-invite-guest-submit"]`)
    }
    const pendingInviteRowOf = (email) => `[...document.querySelectorAll('[data-testid="pending-invite-row"]')].find((li) => li.textContent.includes(${JSON.stringify(email)}))`

    try {
      check('전제 — 동료는 그 문서의 전체 권한을 받았고 정책을 끌 수 있다', granted.ok && (await setting(INVITE_POLICY, false)).ok, String(granted.status))

      // ① 멤버 — 정책이 막은 자리에 요청이 선다
      await browseAs(mate.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}` })
      check('전제 — 멤버의 공유 패널이 열리고 이메일 초대 줄이 있다', await openPanel(), await evaluate(`document.querySelector('${DIALOG}')?.textContent?.slice(0, 200) ?? '(패널 없음)'`))
      await inviteAs(approvedEmail)
      check('★ 정책이 막은 초대는 오류 대신 "관리자에게 요청" 줄이 선다',
        await waitFor(`!!document.querySelector('${DIALOG} [data-testid="guest-request-send"]')`, 10000),
        await evaluate(`document.querySelector('${DIALOG}')?.textContent?.slice(0, 300) ?? '(패널 없음)'`))
      check('요청 줄의 말 — 소유자나 멤버 관리자에게 요청할 수 있다 · 오류 문구는 없다',
        (await evaluate(`(document.querySelector('${DIALOG} [data-testid="guest-request-hint"]')?.textContent ?? '').includes('요청할 수 있습니다')`))
          && !(await evaluate(`!!document.querySelector('${DIALOG} [role="alert"]')`)))
      await clickSelector(`${DIALOG} [data-testid="access-request-message-toggle"]`)
      check('입력 — 메시지를 붙인다', await waitFor(`!!document.querySelector('${DIALOG} [data-testid="access-request-message-input"]')`, 5000)
        && (await setValue(`${DIALOG} [data-testid="access-request-message-input"]`, 'HTMLTextAreaElement', MESSAGE)))
      await clickSelector(`${DIALOG} [data-testid="guest-request-send"]`)
      check('★ 보내면 "요청을 보냈습니다 — 소유자나 멤버 관리자가 허락하면 그 사람에게 초대 메일이 갑니다"',
        await waitFor(`(document.querySelector('${DIALOG} [role="status"]')?.textContent ?? '').includes('허락하면 그 사람에게 초대 메일이 갑니다')`, 10000),
        await evaluate(`document.querySelector('${DIALOG}')?.textContent?.slice(0, 300) ?? '(패널 없음)'`))
      check('요청 줄이 사라진다', !(await evaluate(`!!document.querySelector('${DIALOG} [data-testid="guest-request"]')`)))
      const dup = await fetch(`${pagesUrl}/${doc}/guest-requests`, { method: 'POST', headers: asMate, body: JSON.stringify({ email: approvedEmail, level: 'comment' }) })
      check('같은 페이지 · 같은 이메일의 둘째 요청은 409 already_requested', dup.status === 409 && (await dup.json()).error === 'already_requested', String(dup.status))
      const second = await fetch(`${pagesUrl}/${doc}/guest-requests`, { method: 'POST', headers: asMate, body: JSON.stringify({ email: ignoredEmail, level: 'view', message: `무시될 요청 ${stamp}` }) })
      check('전제 — 둘째 요청(무시할 것)도 API 로 보냈다', second.ok, String(second.status))
      const mateView = await fetch(`${pagesUrl}/${doc}/access`, { headers: asMate })
      check('멤버의 공유 설정 응답에는 대기 요청 줄이 없다(처리할 수 있는 사람에게만)', ((await mateView.json()).guestRequests ?? []).length === 0)

      // ② 소유자 — 인박스 카드 → 공유 패널의 줄
      await browseAs(session)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
      const inboxLine = `([...document.querySelectorAll('ul[aria-label="알림 목록"] li')].find((li) => li.textContent.includes(${JSON.stringify(docTitle)}) && li.textContent.includes(${JSON.stringify(approvedEmail)}))?.textContent ?? '')`
      check('★ 소유자의 인박스에 "누가 · 누구를 · 게스트(댓글)로 초대해 달라고" 카드와 메시지',
        await waitFor(`${inboxLine}.includes(${JSON.stringify(`${mateName} 님이 ${approvedEmail} 을(를) 게스트(댓글)로 초대해 달라고 요청했습니다`)})`, 15000)
          && (await evaluate(`${inboxLine}.includes(${JSON.stringify(MESSAGE)})`)),
        await evaluate(inboxLine))
      await clickSelector(`ul[aria-label="알림 목록"] a[href="/w/${workspaceId}/${doc}?share=1"]`)
      check('★ 공유 패널의 "접근 요청" 절에 "게스트 초대 요청 → 이메일" 줄 둘 · 허락할 레벨은 게스트 레벨만(요청한 댓글이 기본)',
        (await waitFor(`document.querySelectorAll('${REQ_ROW}').length === 2`, 15000))
          && (await evaluate(`(() => {
              const row = [...document.querySelectorAll('${REQ_ROW}')].find((li) => (li.querySelector('[data-testid="access-request-invitee"]')?.textContent ?? '').includes(${JSON.stringify(approvedEmail)}))
              if (!row) return false
              const select = row.querySelector('[data-testid="access-request-level"]')
              return (row.querySelector('[data-testid="access-request-kind"]')?.textContent ?? '') === '게스트 초대 요청'
                && select?.value === 'comment'
                && JSON.stringify([...select.options].map((o) => o.value)) === JSON.stringify(['view', 'comment', 'edit'])
                && (row.querySelector('[data-testid="access-request-message"]')?.textContent ?? '') === ${JSON.stringify(MESSAGE)}
            })()`)),
        await evaluate(`document.querySelector('${DIALOG}')?.textContent?.slice(0, 400) ?? '(패널 없음)'`))
      const requests = await guestRequestsOf()
      const approvedId = requests.find((r) => r.inviteeEmail === approvedEmail)?.id
      const ignoredId = requests.find((r) => r.inviteeEmail === ignoredEmail)?.id
      check('서버 목록에도 두 요청이 있다', typeof approvedId === 'string' && typeof ignoredId === 'string', JSON.stringify(requests))

      for (let i = 0; i < 10; i += 1) {
        await clickSelector(`${REQ_ROW}[data-request-id="${approvedId}"] [data-testid="access-request-approve"]`)
        if (await waitFor(`!document.querySelector('${REQ_ROW}[data-request-id="${approvedId}"]')`, 1500)) break
      }
      check('★ "허락" — 줄이 빠지고 "초대 메일을 보냈습니다" (계정이 없는 이메일 — 대기 초대)',
        (await waitFor(`!document.querySelector('${REQ_ROW}[data-request-id="${approvedId}"]')`, 10000))
          && (await waitFor(`(document.querySelector('${DIALOG} [role="status"]')?.textContent ?? '').includes(${JSON.stringify(`${approvedEmail} 에게 초대 메일을 보냈습니다`)})`, 10000)),
        await evaluate(`document.querySelector('${DIALOG}')?.textContent?.slice(0, 400) ?? '(패널 없음)'`))
      const link = await inviteLinkFor(approvedEmail)
      check('초대 메일이 기존 길로 나갔다(개발 콘솔의 수락 링크) — 그 링크가 열린다',
        typeof link === 'string' && !(await (await fetch(`${BASE}${new URL(link).pathname}`)).text()).includes('유효하지 않은 초대입니다'), String(link))
      await send('Page.navigate', { url: PEOPLE })
      check('★ 설정의 "대기 중인 초대" 에 그 이메일이 선다', await waitFor(`!!${pendingInviteRowOf(approvedEmail)}`, 15000),
        await evaluate(`document.querySelector('[data-testid="pending-invites"]')?.textContent ?? '(목록 없음)'`))

      // ③ 무시 — 줄이 빠지고 초대는 없다
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}?share=1` })
      await waitFor(`!!document.querySelector('${REQ_ROW}[data-request-id="${ignoredId}"]')`, 15000)
      for (let i = 0; i < 10; i += 1) {
        await clickSelector(`${REQ_ROW}[data-request-id="${ignoredId}"] [data-testid="access-request-ignore"]`)
        if (await waitFor(`!document.querySelector('${REQ_ROW}[data-request-id="${ignoredId}"]')`, 1500)) break
      }
      check('★ "무시" — 줄이 빠지고 요청한 사람에게 알리지 않는다는 말',
        (await waitFor(`!document.querySelector('${REQ_ROW}[data-request-id="${ignoredId}"]')`, 10000))
          && (await waitFor(`(document.querySelector('${DIALOG} [role="status"]')?.textContent ?? '').includes('알리지 않습니다')`, 10000)))
      check('서버 목록에 남은 요청이 없다 · 무시한 이메일의 초대는 없다', (await guestRequestsOf()).length === 0 && !(await inviteLinkFor(ignoredEmail).catch(() => null)))

      // ④ 요청 정책도 끄면 — 단추가 없고 지금 문구 그대로
      const off = await setting(REQUEST_POLICY, false)
      await browseAs(mate.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}` })
      await openPanel()
      await inviteAs(offEmail)
      check('★ 요청 정책이 꺼져 있으면 "관리자에게 요청" 이 없고 정책 문구("부탁하세요")가 선다',
        off.ok
          && (await waitFor(`(document.querySelector('${DIALOG} [role="alert"]')?.textContent ?? '').includes('소유자나 멤버 관리자에게 부탁하세요')`, 10000))
          && !(await evaluate(`!!document.querySelector('${DIALOG} [data-testid="guest-request-send"]')`)),
        await evaluate(`document.querySelector('${DIALOG}')?.textContent?.slice(0, 300) ?? '(패널 없음)'`))
      const blocked = await fetch(`${pagesUrl}/${doc}/guest-requests`, { method: 'POST', headers: asMate, body: JSON.stringify({ email: offEmail, level: 'view' }) })
      check('API 도 403 policy_disabled', blocked.status === 403 && (await blocked.json()).error === 'policy_disabled', String(blocked.status))
    } finally {
      await browseAs(session)
      await setting(INVITE_POLICY, true)
      await setting(REQUEST_POLICY, true)
      // 만든 초대를 취소하고 남은 요청을 무시한다 — 뒤 절의 대기 초대 · 인박스 개수를 깨지 않는다(FX-8)
      await send('Page.navigate', { url: PEOPLE })
      await waitFor(`!!document.querySelector('[data-testid="pending-invites"]') || !!document.querySelector('[data-testid="workspace-members"]')`, 15000)
      const inviteIds = await evaluate(`[...document.querySelectorAll('[data-testid="pending-invite-row"]')].filter((li) => li.textContent.includes('rq4-') && li.textContent.includes(${JSON.stringify(`-${stamp}@example.com`)})).map((li) => li.dataset.inviteId)`)
      for (const id of Array.isArray(inviteIds) ? inviteIds : []) await fetch(`${apiUrl}/invites/${id}`, { method: 'DELETE', headers: authed })
      for (const r of await guestRequestsOf()) await fetch(`${pagesUrl}/${doc}/guest-requests/${r.id}/ignore`, { method: 'POST', headers: authed })
      const inbox = await (await fetch(`${apiUrl}/inbox`, { headers: authed })).json()
      const ids = (inbox.items ?? []).filter((i) => i.pageId === doc).flatMap((i) => i.notificationIds)
      if (ids.length > 0) {
        await fetch(`${apiUrl}/inbox`, { method: 'PATCH', headers: authed, body: JSON.stringify({ ids, read: true, archived: true }) })
      }
      await fetch(`${pagesUrl}/${doc}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
    // 취소 · 무시의 refresh 가 끝나기 전에 다음 절이 화면을 옮기지 않게 한다(§6).
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
