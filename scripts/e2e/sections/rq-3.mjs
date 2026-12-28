import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, browseAs, check, clickSelector, createUser, evaluate, inviteLinkFor, joinAs, json, sectionIf, sectionThrew, send,
    session, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('멤버 추가 요청 (RQ-3 · F-06-15)')) { try {
    // 초대할 수 없는 멤버가 설정의 사람 절에서 "멤버 추가 요청" 폼으로 이메일 · 메시지를 보낸다 → 소유자의 사람 절 "멤버 초대" 에 "멤버 추가
    // 요청 N건" · 줄(들일 이메일 · 요청한 사람 · 메시지) → "초대 보내기" 가 같은 트랜잭션에서 초대를 만들어 "대기 중인 초대" 에 그 이메일이 서고
    // 요청 줄이 빠진다(초대 메일은 기존 길 — 개발 콘솔). 둘째 요청은 "무시". 정책을 끄면 멤버의 사람 절에 폼이 없고(서버 렌더 · API 403
    // policy_disabled) 게스트에게도 폼이 없다. 자기 데이터를 스스로 만들고 끝에 치운다(만든 초대 취소 · 남은 요청 무시 · 정책 되돌리기 · 브라우저
    // 세션) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const setting = (key, value) => fetch(`${apiUrl}/settings/${key}`, { method: 'PUT', headers: authed, body: JSON.stringify({ value }) })
    const POLICY = 'workspace.allow_member_request_add_members'
    const mateName = `요청하는 멤버 ${stamp}`
    const mate = await joinAs(workspaceId, await createUser(mateName), 'member')
    const guest = await joinAs(workspaceId, await createUser(`요청 못 하는 게스트 ${stamp}`), 'guest')
    const asMate = { ...json, cookie: `nc_session=${mate.token}` }
    const asGuest = { ...json, cookie: `nc_session=${guest.token}` }
    const approvedEmail = `rq3-approve-${stamp}@example.com`
    const ignoredEmail = `rq3-ignore-${stamp}@example.com`
    const MESSAGE = `우리 팀에 합류하면 좋겠어요 ${stamp}`
    const PEOPLE = `${BASE}/w/${workspaceId}/settings?s=workspace.people`
    const FORM = '[data-testid="member-request-form"]'
    const ROW = '[data-testid="member-request-row"]'
    const rowOf = (email) => `[...document.querySelectorAll('${ROW}')].find((li) => li.dataset.invitee === ${JSON.stringify(email)})`
    const inviteRowOf = (email) => `[...document.querySelectorAll('[data-testid="pending-invite-row"]')].find((li) => li.textContent.includes(${JSON.stringify(email)}))`
    const setValue = (selector, proto, text) =>
      evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)})
          if (!el) return false
          Object.getOwnPropertyDescriptor(${proto}.prototype, 'value').set.call(el, ${JSON.stringify(text)})
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return el.value === ${JSON.stringify(text)}
        })()`)
    const listPending = async () => (await (await fetch(`${apiUrl}/member-requests`, { headers: authed })).json()).requests ?? []
    const baseline = (await listPending()).length
    let approvedInviteId = null

    try {
      // ① 멤버 — 폼이 서고 요청을 보낸다
      await browseAs(mate.token)
      await send('Page.navigate', { url: PEOPLE })
      // 폼은 서버가 그린 HTML 에 먼저 선다 — 화면이 살아나기(hydration) 전에 넣은 값은 React 상태에 들지 않아 단추가 막힌 채로 남는다(FX-9 · 전체 판 4f93c8f)
      check('★ 초대할 수 없는 멤버의 사람 절에 "멤버 추가 요청" 폼이 선다 — 멤버 초대 폼은 없다',
        (await waitHydrated(`${FORM} input[type="email"]`, 15000)) && !(await evaluate(`!!document.querySelector('[data-testid="invite-form"]')`)))
      check('입력 — 이메일 · 메시지를 넣는다',
        (await setValue(`${FORM} input[type="email"]`, 'HTMLInputElement', approvedEmail)) && (await setValue(`${FORM} textarea`, 'HTMLTextAreaElement', MESSAGE)))
      await clickSelector('[data-testid="member-request-submit"]')
      check('★ 보내면 "요청을 보냈습니다 — 관리자가 초대를 보내면 그 사람에게 메일이 갑니다"',
        await waitFor(`(document.querySelector('[data-testid="member-request-notice"]')?.textContent ?? '').includes('관리자가 초대를 보내면 그 사람에게 메일이 갑니다')`, 10000),
        await evaluate(`document.querySelector('[data-testid="member-request-panel"]')?.textContent ?? '(패널 없음)'`))
      const dup = await fetch(`${apiUrl}/member-requests`, { method: 'POST', headers: asMate, body: JSON.stringify({ email: approvedEmail }) })
      check('같은 이메일의 둘째 요청은 409 already_requested · 게스트는 403 forbidden',
        dup.status === 409 && (await dup.json()).error === 'already_requested'
          && (await fetch(`${apiUrl}/member-requests`, { method: 'POST', headers: asGuest, body: JSON.stringify({ email: ignoredEmail }) })).status === 403)
      const mateList = await fetch(`${apiUrl}/member-requests`, { headers: asMate })
      check('멤버는 요청 목록을 못 본다(403)', mateList.status === 403, String(mateList.status))
      const second = await fetch(`${apiUrl}/member-requests`, { method: 'POST', headers: asMate, body: JSON.stringify({ email: ignoredEmail, message: `무시될 요청 ${stamp}` }) })
      check('전제 — 둘째 요청(무시할 것)도 API 로 보냈다', second.ok, String(second.status))

      // ② 소유자 — 줄이 서고 허락한다
      await browseAs(session)
      await send('Page.navigate', { url: PEOPLE })
      const count = baseline + 2
      check('★ 소유자의 사람 절에 "멤버 추가 요청 N건" 과 줄(들일 이메일 · 요청한 사람 · 메시지)이 선다',
        (await waitFor(`!!${rowOf(approvedEmail)}`, 15000))
          && (await evaluate(`(document.querySelector('[data-testid="member-request-count"]')?.textContent ?? '').trim()`)) === `멤버 추가 요청 ${count}건`
          && (await evaluate(`(${rowOf(approvedEmail)}?.textContent ?? '').includes(${JSON.stringify(mateName)})`))
          && (await evaluate(`(${rowOf(approvedEmail)}?.querySelector('[data-testid="member-request-text"]')?.textContent ?? '') === ${JSON.stringify(MESSAGE)}`)),
        await evaluate(`document.querySelector('[data-testid="member-requests"]')?.textContent ?? '(목록 없음)'`))

      await waitHydrated(`${ROW}[data-invitee="${approvedEmail}"] [data-testid="member-request-approve"]`, 15000)
      await clickSelector(`${ROW}[data-invitee="${approvedEmail}"] [data-testid="member-request-approve"]`)
      check('★ "초대 보내기" — 요청 줄이 빠지고 "대기 중인 초대" 에 그 이메일이 선다',
        (await waitFor(`!${rowOf(approvedEmail)}`, 15000)) && (await waitFor(`!!${inviteRowOf(approvedEmail)}`, 15000)),
        await evaluate(`document.querySelector('[data-testid="pending-invites"]')?.textContent ?? '(목록 없음)'`))
      approvedInviteId = await evaluate(`${inviteRowOf(approvedEmail)}?.dataset.inviteId ?? null`)
      const link = await inviteLinkFor(approvedEmail)
      check('초대 메일이 기존 길로 나갔다(개발 콘솔의 수락 링크) — 그 링크가 열린다',
        typeof link === 'string' && !(await (await fetch(`${BASE}${new URL(link).pathname}`)).text()).includes('유효하지 않은 초대입니다'), String(link))
      const again = await fetch(`${apiUrl}/member-requests`, { method: 'POST', headers: asMate, body: JSON.stringify({ email: approvedEmail }) })
      check('초대가 나간 이메일은 멤버의 새 요청이 409 already_invited', again.status === 409 && (await again.json()).error === 'already_invited', String(again.status))

      // ③ 무시 — 줄이 빠지고 초대는 없다
      await send('Page.navigate', { url: PEOPLE })
      await waitHydrated(`${ROW}[data-invitee="${ignoredEmail}"] [data-testid="member-request-ignore"]`, 15000)
      await clickSelector(`${ROW}[data-invitee="${ignoredEmail}"] [data-testid="member-request-ignore"]`)
      check('★ "무시" — 요청 줄이 빠지고 초대는 서지 않는다 · 요청한 사람에게 알리지 않는다는 말',
        (await waitFor(`!${rowOf(ignoredEmail)}`, 15000))
          && (await waitFor(`(document.querySelector('[data-testid="member-request-list-notice"]')?.textContent ?? '').includes('알리지 않습니다')`, 10000))
          && !(await evaluate(`!!${inviteRowOf(ignoredEmail)}`)))
      const left = await listPending()
      check('서버 목록에도 남은 요청이 없다(허락 · 무시 모두 닫혔다)', left.length === baseline && !left.some((r) => [approvedEmail, ignoredEmail].includes(r.inviteeEmail)), JSON.stringify(left))

      // ④ 게스트 · 정책 — 폼이 없다
      const htmlOf = async (headers) => (await fetch(PEOPLE, { headers })).text()
      const mateHtmlOn = await htmlOf({ cookie: asMate.cookie })
      check('전제 — 정책이 켜져 있을 때 멤버의 서버 렌더에는 폼이 있다', mateHtmlOn.includes('data-testid="member-request-form"'))
      check('★ 게스트의 사람 절에는 폼이 없다', !(await htmlOf({ cookie: asGuest.cookie })).includes('data-testid="member-request-form"'))
      const off = await setting(POLICY, false)
      const mateHtmlOff = await htmlOf({ cookie: asMate.cookie })
      const blocked = await fetch(`${apiUrl}/member-requests`, { method: 'POST', headers: asMate, body: JSON.stringify({ email: `rq3-off-${stamp}@example.com` }) })
      check('★ 정책을 끄면 멤버의 사람 절에 폼이 없고 요청은 403 policy_disabled',
        off.ok && !mateHtmlOff.includes('data-testid="member-request-form"') && blocked.status === 403 && (await blocked.json()).error === 'policy_disabled',
        `${off.status} · ${blocked.status}`)
      await browseAs(mate.token)
      await send('Page.navigate', { url: PEOPLE })
      check('브라우저에서도 멤버의 사람 절에 폼이 없다 — 멤버 목록은 그대로 선다',
        (await waitFor(`!!document.querySelector('[data-testid="workspace-members"]')`, 15000))
          && !(await evaluate(`!!document.querySelector('${FORM}')`)))
    } finally {
      await browseAs(session)
      await setting(POLICY, true)
      // 만든 초대를 취소하고 남은 요청을 무시한다 — 뒤 절의 대기 초대 개수 · 요청 목록을 깨지 않는다
      if (typeof approvedInviteId === 'string') await fetch(`${apiUrl}/invites/${approvedInviteId}`, { method: 'DELETE', headers: authed })
      for (const r of await listPending()) {
        if (r.inviteeEmail.startsWith('rq3-') && r.inviteeEmail.endsWith(`-${stamp}@example.com`)) {
          await fetch(`${apiUrl}/member-requests/${r.id}/ignore`, { method: 'POST', headers: authed })
        }
      }
    }
    // 취소 · 무시의 refresh 가 끝나기 전에 다음 절이 화면을 옮기지 않게 한다(§6).
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
