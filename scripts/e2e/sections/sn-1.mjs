import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, clickSelector, clickText, createUser, evaluate, joinAs, json, panelText, sectionIf, sectionThrew, send,
    session, waitFor, workspaceId,
  } = e2e

  if (sectionIf('공유 초대 알림 (SN-1 · F-11-07)')) { try {
    // 소유자가 공유 패널에서 동료를 고르면 → 동료의 인박스에 "초대했습니다 · 편집 허용" 줄이 오고 → 누르면 그 페이지가 열린다.
    // 소유자가 레벨만 바꾸면 새 줄이 없다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다. 브라우저 세션은 끝에 반드시 소유자로 되돌린다.
    const stamp = Date.now()
    const inviteeName = `초대받는 동료 ${stamp}`
    const invitee = await joinAs(workspaceId, await createUser(inviteeName), 'member')
    const asInvitee = { ...json, cookie: `nc_session=${invitee.token}` }
    const inviteTitle = `초대할 문서 ${stamp}`
    const invitePage = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: inviteTitle, privateTop: true }) })).json()).page.id
    const inviteAccessUrl = `${BASE}/api/workspaces/${workspaceId}/pages/${invitePage}/access`
    const chooseIn = (selector, value) => evaluate(`(() => {
        const s = document.querySelector(${JSON.stringify(selector)})
        if (!s) return false
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)})
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
    const inboxOf = async (headers) => (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, { headers })).json()).items ?? []
    check('전제 — 공유 전에는 동료가 그 페이지를 못 본다 (404)', (await fetch(inviteAccessUrl, { headers: asInvitee })).status === 404)
    check('전제 — 공유 전에는 동료의 인박스에 그 페이지의 알림이 없다', !(await inboxOf(asInvitee)).some((i) => i.pageId === invitePage))

    try {
      // ① 공유 패널에서 동료를 고른다 — 패널이 설 때까지 확인하며 다시 누른다(하이드레이션 전의 클릭은 버려진다 · FX-7)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${invitePage}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`, 15000)
      let opened = false
      for (let i = 0; i < 6 && !opened; i += 1) {
        await clickText('공유')
        opened = await waitFor(`!!document.querySelector('[role="dialog"][aria-label="공유 설정"] select[aria-label="추가할 사람"] option[value="user:${invitee.userId}"]')`, 4000)
      }
      check('전제 — 공유 패널의 추가 고르개에 동료가 있다', opened, await panelText())
      check('동료와 "편집"을 고른다',
        (await chooseIn('select[aria-label="추가할 사람"]', `user:${invitee.userId}`)) && (await chooseIn('select[aria-label="줄 권한"]', 'edit')))
      check('"추가"를 누른다', await clickText('추가', '[role="dialog"][aria-label="공유 설정"] button'))
      const granted = await waitFor(`(document.querySelector('[role="dialog"][aria-label="공유 설정"]')?.textContent ?? '').includes(${JSON.stringify(inviteeName)})`, 10000)
      const entries = (await (await fetch(inviteAccessUrl, { headers: authed })).json()).entries ?? []
      check('★ 동료가 편집으로 추가된다', granted && entries.some((e) => e.principalType === 'user' && e.principalId === invitee.userId && e.level === 'edit'), await panelText())
      await sleep(1500) // 패널 조작 끝의 새로고침 흐름이 끝나게

      // ② 동료의 인박스
      const invites = (await inboxOf(asInvitee)).filter((i) => i.pageId === invitePage && i.kind === 'invite')
      check('★ 동료의 인박스에 초대 하나 — 준 레벨과 준 사람의 이름', invites.length === 1 && invites[0].invite?.level === 'edit' && typeof invites[0].invite?.actorName === 'string', JSON.stringify(invites))

      await browseAs(invitee.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
      const inviteLine = `([...document.querySelectorAll('ul[aria-label="알림 목록"] li')].find((li) => li.textContent.includes(${JSON.stringify(inviteTitle)}))?.textContent ?? '')`
      check('★ 인박스 줄 — "님이 「제목」에 초대했습니다 · 편집 허용"',
        await waitFor(`${inviteLine}.includes('님이 「${inviteTitle}」에 초대했습니다 · 편집 허용')`, 15000),
        await evaluate(inviteLine))
      await clickSelector(`ul[aria-label="알림 목록"] a[href="/w/${workspaceId}/${invitePage}"]`)
      check('★ 줄을 누르면 그 페이지가 열린다 — 제목과 함께',
        (await waitFor(`location.pathname === '/w/${workspaceId}/${invitePage}'`, 15000))
          && (await waitFor(`document.body.innerText.includes(${JSON.stringify(inviteTitle)})`, 15000)),
        await evaluate(`location.href`))

      // ③ 소유자가 레벨만 바꾼다 — 새 줄이 없다
      await browseAs(session)
      const changed = await fetch(inviteAccessUrl, { method: 'POST', headers: authed, body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: invitee.userId }, level: 'comment' }) })
      check('전제 — 소유자가 동료의 레벨을 "댓글"로 바꾼다', changed.ok, String(changed.status))
      const after = (await inboxOf(asInvitee)).filter((i) => i.pageId === invitePage && i.kind === 'invite')
      check('★ 레벨만 바꾸면 새 줄이 없다 — 초대는 여전히 한 번', after.length === 1 && after[0].count === 1, JSON.stringify(after.map((i) => [i.count, i.invite])))
    } finally {
      await browseAs(session)
      // 뒤 절이 개인 페이지 섹션이 비었다고 기대한다(7c-7) — 이 절이 만든 개인 페이지를 치운다(FX-8).
      await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${invitePage}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
