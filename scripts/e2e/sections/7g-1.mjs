import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickText, evaluate, inviteLinkFor, json, loginCodeFor, pagesUrl, sectionIf, sectionThrew, send, session,
    shownNoAccess, waitFor, workspaceId,
  } = e2e

  if (sectionIf('게스트의 대기 초대 (7g-1 · F-06-09)')) { try {
    // 소유자가 가입하지 않은 이메일을 페이지에 초대한다 → 대기 초대 · 메일(개발 링크). 그 사람이 진짜 로그인 흐름으로 가입하고
    // 브라우저로 링크를 열어 받아들이면 그 페이지로 간다 — 그 페이지만 본다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const docTitle = `가입 전에 초대한 문서 ${stamp}`
    const doc = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: docTitle, privateTop: true }) })).json()).page.id
    const other = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `초대 안 한 문서 ${stamp}`, privateTop: true }) })).json()).page.id
    const email = `pending-${stamp}@example.com`
    const invited = await fetch(`${pagesUrl}/${doc}/guests`, { method: 'POST', headers: authed, body: JSON.stringify({ email, level: 'comment' }) })
    const body = await invited.json()
    const link = await inviteLinkFor(email)
    check('★ 계정이 없는 이메일을 초대하면 대기 초대가 된다 — 초대 메일이 나가고 토큰은 응답에 없다',
      invited.ok && body.as === 'pending' && typeof link === 'string' && body.token === undefined && !JSON.stringify(body).includes('/invite/'),
      `${JSON.stringify(body)} · ${link}`)
    const ownerHome = await (await fetch(`${BASE}/w/${workspaceId}/settings?s=workspace.people`, { headers: authed })).text()
    check('사람 절의 대기 중인 초대에 "게스트 · 페이지 하나"로 선다 — 페이지 제목은 없다',
      ownerHome.includes(email) && ownerHome.includes('게스트 · 페이지 하나'))

    // 그 사람이 가입한다 — 진짜 로그인 흐름(코드 요청 → 콘솔 메일러의 코드 → 확인)
    const requested = await fetch(`${BASE}/api/auth/request-code`, { method: 'POST', headers: json, body: JSON.stringify({ email }) })
    const code = await loginCodeFor(email)
    const verified = await fetch(`${BASE}/api/auth/verify-code`, { method: 'POST', headers: json, body: JSON.stringify({ email, code }) })
    const newcomer = verified.headers.getSetCookie().find((c) => c.startsWith('nc_session='))?.split(';')[0].slice('nc_session='.length)
    check('전제 — 그 이메일로 가입했다', requested.ok && verified.ok && typeof newcomer === 'string', String(verified.status))

    try {
      await send('Network.setCookie', { name: 'nc_session', value: newcomer, domain: 'localhost', path: '/', httpOnly: true })
      // 메일의 링크는 앱의 공개 주소(`NEXT_PUBLIC_APP_URL` — .env 의 개발 서버)를 가리킨다. e2e 서버는 다른 포트라 경로만 옮긴다.
      await send('Page.navigate', { url: `${BASE}${new URL(link).pathname}` })
      check('★ 링크를 열면 "페이지 하나에 게스트로" 초대됐다고 말한다 — 페이지 제목은 없다',
        (await waitFor(`(document.querySelector('[data-testid="invite-summary"]')?.textContent ?? '').includes('페이지 하나에 게스트로')`, 15000))
          && !(await evaluate(`document.body.innerText.includes(${JSON.stringify(docTitle)})`)))
      let arrived = false
      for (let i = 0; i < 10 && !arrived; i += 1) {
        await clickText('초대 받아들이기')
        arrived = await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}/${doc}`)}`, 1500)
      }
      check('★ 받아들이면 그 페이지로 가고 제목이 보인다',
        arrived && (await waitFor(`(document.querySelector('[aria-label="페이지 제목"]')?.value ?? '') === ${JSON.stringify(docTitle)}`, 15000)),
        await evaluate('location.pathname'))
      const asNewcomer = { cookie: `nc_session=${newcomer}` }
      check('★ 초대하지 않은 페이지는 못 연다(접근 요청 화면) — 게스트다',
        await shownNoAccess(await fetch(`${BASE}/w/${workspaceId}/${other}`, { headers: asNewcomer })))
      const again = await fetch(`${BASE}/api/invites/accept`, {
        method: 'POST', headers: { ...json, cookie: `nc_session=${newcomer}` }, body: JSON.stringify({ token: decodeURIComponent(new URL(link).pathname.split('/').pop()) }),
      })
      check('같은 링크로 다시 받아들이지 못한다 (404)', again.status === 404, String(again.status))
    } finally {
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
    }
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
