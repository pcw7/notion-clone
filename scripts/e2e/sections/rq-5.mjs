import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('게스트의 멤버 요청 (RQ-5 · F-06-15)')) { try {
    // 게스트가 설정의 사람 절 "멤버 요청" 폼으로 메시지를 보낸다 → 보낸 뒤에는 폼이 사라지고 "요청을 보냈습니다" · 새로 열어도 "(대기 중)". 소유자의 사람 절
    // "멤버 초대" 에 "멤버가 되려는 게스트 N건" · 줄(이름 · 이메일 · 받은 페이지 · 메시지) → "멤버로 올리기" 가 같은 트랜잭션에서 역할을 멤버로 바꾸고 줄이 빠진다
    // (멤버 절의 그 줄의 역할이 멤버). 둘째 요청은 "무시"(역할은 게스트 그대로). 정책을 끄면 게스트의 사람 절에 폼이 없고 API 는 403 policy_disabled. 멤버는 요청도
    // 목록도 못 한다. 자기 데이터를 스스로 만들고 끝에 치운다(정책 되돌리기 · 남은 요청 무시 · 만든 사람 내보내기 · 브라우저 세션) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const setting = (key, value) => fetch(`${apiUrl}/settings/${key}`, { method: 'PUT', headers: authed, body: JSON.stringify({ value }) })
    const POLICY = 'workspace.allow_guest_request_membership'
    const riseName = `올라가고 싶은 손님 ${stamp}`
    const ignoredName = `무시될 손님 ${stamp}`
    const rise = await createUser(riseName)
    const ignored = await createUser(ignoredName)
    const riseGuest = await joinAs(workspaceId, rise, 'guest')
    const ignoredGuest = await joinAs(workspaceId, ignored, 'guest')
    const mate = await joinAs(workspaceId, await createUser(`요청 못 하는 멤버 ${stamp}`), 'member')
    const asRise = { ...json, cookie: `nc_session=${riseGuest.token}` }
    const asIgnored = { ...json, cookie: `nc_session=${ignoredGuest.token}` }
    const asMate = { ...json, cookie: `nc_session=${mate.token}` }
    const MESSAGE = `정식 멤버로 일하고 싶어요 ${stamp}`
    const PEOPLE = `${BASE}/w/${workspaceId}/settings?s=workspace.people`
    const FORM = '[data-testid="membership-request-form"]'
    const ROW = '[data-testid="membership-request-row"]'
    const rowOf = (email) => `[...document.querySelectorAll('${ROW}')].find((li) => li.dataset.requester === ${JSON.stringify(email)})`
    const setValue = (selector, proto, text) =>
      evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)})
          if (!el) return false
          Object.getOwnPropertyDescriptor(${proto}.prototype, 'value').set.call(el, ${JSON.stringify(text)})
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return el.value === ${JSON.stringify(text)}
        })()`)
    const memberRole = (name) => `(() => {
        const li = [...document.querySelectorAll('[data-testid="workspace-members"] [data-testid="member-row"]')]
          .find((row) => row.textContent.includes(${JSON.stringify(name)}))
        if (!li) return ''
        const select = li.querySelector('[data-testid="member-role-select"]')
        return select ? select.value : (li.querySelector('[data-testid="member-role"]')?.textContent ?? '')
      })()`
    const listPending = async () => (await (await fetch(`${apiUrl}/membership-requests`, { headers: authed })).json()).requests ?? []
    const baseline = (await listPending()).length

    try {
      // ① 게스트 — 폼이 서고 요청을 보낸다
      await browseAs(riseGuest.token)
      await send('Page.navigate', { url: PEOPLE })
      check('★ 게스트의 사람 절에 "멤버 요청" 폼이 선다',
        await waitFor(`!!document.querySelector('${FORM}')`, 15000),
        await evaluate(`document.body.innerText.slice(0, 300)`))
      await waitHydrated(`${FORM} textarea`, 15000)
      check('입력 — 메시지를 넣는다', await setValue(`${FORM} textarea`, 'HTMLTextAreaElement', MESSAGE))
      await clickSelector('[data-testid="membership-request-submit"]')
      check('★ 보내면 "요청을 보냈습니다 — 소유자나 멤버 관리자가 허락하면 멤버가 됩니다" 가 서고 폼은 사라진다',
        (await waitFor(`(document.querySelector('[data-testid="membership-request-notice"]')?.textContent ?? '').includes('허락하면 멤버가 됩니다')`, 10000))
          && !(await evaluate(`!!document.querySelector('${FORM}')`)),
        await evaluate(`document.querySelector('[data-testid="membership-request-panel"]')?.textContent ?? '(패널 없음)'`))
      const dup = await fetch(`${apiUrl}/membership-requests`, { method: 'POST', headers: asRise, body: '{}' })
      check('둘째 요청은 409 already_requested', dup.status === 409 && (await dup.json()).error === 'already_requested', String(dup.status))
      await send('Page.navigate', { url: PEOPLE })
      check('★ 새로 열어도 "(대기 중)" 이 서고 폼은 없다',
        (await waitFor(`(document.querySelector('[data-testid="membership-request-notice"]')?.textContent ?? '').includes('(대기 중)')`, 15000))
          && !(await evaluate(`!!document.querySelector('${FORM}')`)))
      const second = await fetch(`${apiUrl}/membership-requests`, { method: 'POST', headers: asIgnored, body: JSON.stringify({ message: `무시될 요청 ${stamp}` }) })
      check('전제 — 둘째 게스트의 요청(무시할 것)도 API 로 보냈다', second.ok, String(second.status))
      check('멤버는 요청(403)도 목록(403)도 못 한다',
        (await fetch(`${apiUrl}/membership-requests`, { method: 'POST', headers: asMate, body: '{}' })).status === 403
          && (await fetch(`${apiUrl}/membership-requests`, { headers: asMate })).status === 403)

      // ② 소유자 — 줄이 서고 올린다
      await browseAs(session)
      await send('Page.navigate', { url: PEOPLE })
      const count = baseline + 2
      check('★ 소유자의 사람 절에 "멤버가 되려는 게스트 N건" 과 줄(이름 · 이메일 · 받은 페이지 · 메시지)이 선다',
        (await waitFor(`!!${rowOf(rise.email)}`, 15000))
          && (await evaluate(`(document.querySelector('[data-testid="membership-request-count"]')?.textContent ?? '').trim()`)) === `멤버가 되려는 게스트 ${count}건`
          && (await evaluate(`(${rowOf(rise.email)}?.textContent ?? '').includes(${JSON.stringify(riseName)})`))
          && (await evaluate(`(${rowOf(rise.email)}?.textContent ?? '').includes('받은 페이지')`))
          && (await evaluate(`(${rowOf(rise.email)}?.querySelector('[data-testid="membership-request-text"]')?.textContent ?? '') === ${JSON.stringify(MESSAGE)}`)),
        await evaluate(`document.querySelector('[data-testid="membership-requests"]')?.textContent ?? '(목록 없음)'`))
      check('전제 — 멤버 절의 그 줄은 아직 게스트다', (await evaluate(memberRole(riseName))) === '게스트', await evaluate(memberRole(riseName)))

      const riseRequestId = await evaluate(`${rowOf(rise.email)}?.dataset.requestId ?? null`)
      await waitHydrated(`${ROW}[data-requester="${rise.email}"] [data-testid="membership-request-approve"]`, 15000)
      await clickSelector(`${ROW}[data-requester="${rise.email}"] [data-testid="membership-request-approve"]`)
      check('★ "멤버로 올리기" — 요청 줄이 빠지고 멤버 절의 그 줄의 역할이 멤버가 된다',
        (await waitFor(`!${rowOf(rise.email)}`, 15000))
          && (await waitFor(`(${memberRole(riseName)}) === 'member'`, 15000))
          && (await evaluate(`(document.querySelector('[data-testid="membership-request-list-notice"]')?.textContent ?? '').includes('멤버로 올렸습니다')`)),
        `${await evaluate(memberRole(riseName))} · ${await evaluate(`document.querySelector('[data-testid="membership-request-list-notice"]')?.textContent ?? ''`)}`)
      const again = await fetch(`${apiUrl}/membership-requests/${riseRequestId}/approve`, { method: 'POST', headers: authed })
      check('이미 올린 요청의 둘째 허락은 409 decided', typeof riseRequestId === 'string' && again.status === 409 && (await again.json()).error === 'decided', String(again.status))

      // ③ 무시 — 줄이 빠지고 역할은 게스트 그대로
      await send('Page.navigate', { url: PEOPLE })
      await waitFor(`!!${rowOf(ignored.email)}`, 15000)
      await waitHydrated(`${ROW}[data-requester="${ignored.email}"] [data-testid="membership-request-ignore"]`, 15000)
      await clickSelector(`${ROW}[data-requester="${ignored.email}"] [data-testid="membership-request-ignore"]`)
      check('★ "무시" — 요청 줄이 빠지고 요청한 사람에게 알리지 않는다는 말 · 역할은 게스트 그대로',
        (await waitFor(`!${rowOf(ignored.email)}`, 15000))
          && (await waitFor(`(document.querySelector('[data-testid="membership-request-list-notice"]')?.textContent ?? '').includes('알리지 않습니다')`, 10000))
          && (await evaluate(memberRole(ignoredName))) === '게스트')
      const left = await listPending()
      check('서버 목록에도 남은 요청이 없다(허락 · 무시 모두 닫혔다)', left.length === baseline && !left.some((r) => [rise.userId, ignored.userId].includes(r.requesterId)), JSON.stringify(left))

      // ④ 정책 — 폼이 없다
      const htmlOf = async (headers) => (await fetch(PEOPLE, { headers })).text()
      check('전제 — 정책이 켜져 있고 대기가 없으면 게스트의 서버 렌더에는 폼이 있다', (await htmlOf({ cookie: asIgnored.cookie })).includes('data-testid="membership-request-form"'))
      check('★ 멤버의 사람 절에는 폼이 없다', !(await htmlOf({ cookie: asMate.cookie })).includes('data-testid="membership-request-form"'))
      const off = await setting(POLICY, false)
      const htmlOff = await htmlOf({ cookie: asIgnored.cookie })
      const blocked = await fetch(`${apiUrl}/membership-requests`, { method: 'POST', headers: asIgnored, body: '{}' })
      check('★ 정책을 끄면 게스트의 사람 절에 폼이 없고 요청은 403 policy_disabled',
        off.ok && !htmlOff.includes('data-testid="membership-request-form"') && blocked.status === 403 && (await blocked.json()).error === 'policy_disabled',
        `${off.status} · ${blocked.status}`)
      await browseAs(ignoredGuest.token)
      await send('Page.navigate', { url: PEOPLE })
      check('브라우저에서도 게스트의 사람 절에 폼이 없다',
        (await waitFor(`!!document.querySelector('[data-testid="workspace-members"]') || document.body.innerText.length > 50`, 15000))
          && !(await evaluate(`!!document.querySelector('${FORM}')`)))
    } finally {
      await browseAs(session)
      await setting(POLICY, true)
      // 남은 요청을 무시하고 만든 사람을 내보낸다 — 뒤 절의 멤버 · 게스트 · 요청 개수를 깨지 않는다
      for (const r of await listPending()) {
        if ([rise.userId, ignored.userId].includes(r.requesterId)) await fetch(`${apiUrl}/membership-requests/${r.id}/ignore`, { method: 'POST', headers: authed })
      }
      await fetch(`${apiUrl}/guests/${ignored.userId}`, { method: 'DELETE', headers: authed }).catch(() => {})
      for (const id of [rise.userId, mate.userId]) await fetch(`${apiUrl}/members/${id}`, { method: 'DELETE', headers: authed }).catch(() => {})
    }
    // 처리의 refresh 가 끝나기 전에 다음 절이 화면을 옮기지 않게 한다(§6).
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
