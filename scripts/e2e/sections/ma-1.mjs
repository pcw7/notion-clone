import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, has, joinAs, json, sectionIf, sectionThrew, send, session, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('딥링크의 계정 고르기 (MA-1 · F-14-07)')) { try {
    // 한 브라우저에 A 와 B 가 로그인했고 지금 계정은 B(A 의 워크스페이스의 멤버가 아니다) — A 의 워크스페이스 페이지 주소(쿼리 포함)를 열면 밖의
    // 사람 요청 화면 · 404 보다 먼저 계정 고르기가 선다 · GET 은 계정을 바꾸지 않는다 · A 단추 → 그 주소가 열리고 지금 계정이 A · "지금 계정으로
    // 계속" → 밖의 사람 요청 화면 · 둘 다 멤버가 아닌 워크스페이스 주소는 계정 고르기 없이 지금처럼. 자기 데이터를 스스로 만들고 끝에 소유자로 되돌린다.
    const stamp = Date.now()
    const accountA = await createUser(`딥링크의 A ${stamp}`)
    const sideA = await joinAs(workspaceId, accountA, 'member')
    const sideB = await joinAs(workspaceId, await createUser(`딥링크의 B ${stamp}`), 'member')
    const sideC = await joinAs(workspaceId, await createUser(`딥링크의 C ${stamp}`), 'member')
    const asA = { ...json, cookie: `nc_session=${sideA.token}` }
    const asC = { ...json, cookie: `nc_session=${sideC.token}` }
    const SPACE_A = `딥링크 공간 ${stamp}`
    const wsA = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asA, body: JSON.stringify({ name: SPACE_A }) })).json().catch(() => null))?.workspaceId ?? 'missing'
    const wsC = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asC, body: JSON.stringify({ name: `딥링크 남의 공간 ${stamp}` }) })).json().catch(() => null))?.workspaceId ?? 'missing'
    const pageA = (await (await fetch(`${BASE}/api/workspaces/${wsA}/pages`, { method: 'POST', headers: asA, body: JSON.stringify({ title: `딥링크 문서 ${stamp}` }) })).json()).page.id
    const pageC = (await (await fetch(`${BASE}/api/workspaces/${wsC}/pages`, { method: 'POST', headers: asC, body: JSON.stringify({ title: `딥링크 남의 문서 ${stamp}` }) })).json()).page.id
    const CHOOSER = '[data-testid="account-chooser"]'
    const cookieOf = async (name) => (await send('Network.getCookies', { urls: [BASE] })).cookies.find((c) => c.name === name)?.value ?? null
    const asBrowser = async () => {
      // 지금 계정은 B · 함께 로그인한 계정은 A
      await browseAs(sideB.token)
      await send('Network.setCookie', { name: 'nc_accounts', value: sideA.token, domain: 'localhost', path: '/', httpOnly: true })
    }
    const target = `/w/${wsA}/${pageA}?share=1&ma1=${stamp}`
    try {
      // ① 서버 — 화면은 서고 GET 은 쿠키를 쓰지 않는다
      const viaB = await fetch(`${BASE}${target}`, { headers: { cookie: `nc_session=${sideB.token}; nc_accounts=${sideA.token}` } })
      const html = await viaB.text()
      check('★ 지금 계정이 멤버가 아니고 다른 계정이 멤버면 계정 고르기가 서고 · GET 은 계정을 바꾸지 않는다(Set-Cookie 없음) · 토큰은 싣지 않는다',
        html.includes('data-testid="account-chooser"') && html.includes(SPACE_A) && !viaB.headers.has('set-cookie') && !html.includes(sideA.token),
        `${viaB.status} · ${viaB.headers.get('set-cookie') ?? ''}`)
      const noOther = await fetch(`${BASE}${target}`, { headers: { cookie: `nc_session=${sideB.token}` } })
      const noOtherHtml = await noOther.text()
      check('★ 함께 로그인한 계정이 없으면 지금처럼 — 계정 고르기가 없고 워크스페이스 이름도 드러나지 않는다',
        !noOtherHtml.includes('data-testid="account-chooser"') && !noOtherHtml.includes(SPACE_A), String(noOther.status))
      const neither = await fetch(`${BASE}/w/${wsC}/${pageC}`, { headers: { cookie: `nc_session=${sideB.token}; nc_accounts=${sideA.token}` } })
      const neitherHtml = await neither.text()
      check('★ 둘 다 멤버가 아닌 워크스페이스 주소는 지금처럼 — 계정 고르기 없음 · 없는 워크스페이스와 같다',
        !neitherHtml.includes('data-testid="account-chooser"') && !neitherHtml.includes(`딥링크 남의 공간 ${stamp}`), String(neither.status))
      const asMember = await fetch(`${BASE}${target}`, { headers: { cookie: `nc_session=${sideA.token}; nc_accounts=${sideB.token}` } })
      check('지금 계정이 멤버면 계정 고르기가 서지 않는다', asMember.status === 200 && !(await asMember.text()).includes('data-testid="account-chooser"'), String(asMember.status))

      // ①' 폼 길 — 출처 검사 · 303 · 안전하지 않은 next · 둘째 단계 대기
      const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
      const formCookie = `nc_session=${sideB.token}; nc_accounts=${sideA.token}`
      const postSwitch = (headers, fields) =>
        fetch(`${BASE}/api/auth/switch-account`, {
          method: 'POST', redirect: 'manual',
          headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: formCookie, ...headers },
          body: new URLSearchParams(fields),
        })
      const fields = { userId: accountA.userId, next: target, workspaceId: wsA }
      const noOrigin = await postSwitch({}, fields)
      const foreign = await postSwitch({ origin: 'https://evil.example' }, fields)
      check('★ 폼 길 — Origin 이 없거나 다른 사이트면 403 · 계정을 바꾸지 않는다(Set-Cookie 없음)',
        noOrigin.status === 403 && foreign.status === 403 && !noOrigin.headers.has('set-cookie') && !foreign.headers.has('set-cookie'),
        `${noOrigin.status} · ${foreign.status}`)
      const okForm = await postSwitch({ origin: BASE }, fields)
      check('★ 폼 길 — 이 서버의 출처면 303 으로 원래 주소(쿼리 포함) · 지금 계정이 A 로 바뀐다',
        okForm.status === 303 && okForm.headers.get('location') === target && /nc_session=/.test(okForm.headers.get('set-cookie') ?? ''),
        `${okForm.status} · ${okForm.headers.get('location')}`)
      const unsafe = await postSwitch({ origin: BASE }, { ...fields, next: '//evil.example/x' })
      check('폼 길 — 안전하지 않은 next 는 그 워크스페이스 홈으로', unsafe.status === 303 && unsafe.headers.get('location') === `/w/${wsA}`, String(unsafe.headers.get('location')))
      const missing = await postSwitch({ origin: BASE }, { ...fields, userId: randomUUID() })
      check('폼 길 — 이 브라우저에 없는 계정이면 바꾸지 않고 같은 원래 주소로 303(지금 계정으로 다시 판정된다)',
        missing.status === 303 && missing.headers.get('location') === target && !missing.headers.has('set-cookie'), String(missing.headers.get('location')))
      const pendingUser = await joinAs(workspaceId, await createUser(`딥링크의 2단계 ${stamp}`), 'member')
      await dbQuery(`INSERT INTO mfa_method (id, user_id, kind, label, created_at, confirmed_at) VALUES (gen_random_uuid(), $1, 'totp', 'e2e', now(), now())`, [pendingUser.userId])
      const formCookie2 = `nc_session=${sideB.token}; nc_accounts=${pendingUser.token}`
      const mfa = await fetch(`${BASE}/api/auth/switch-account`, {
        method: 'POST', redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: formCookie2, origin: BASE },
        body: new URLSearchParams({ userId: pendingUser.userId, next: target, workspaceId: wsA }),
      })
      check('★ 폼 길 — 둘째 단계가 남은 계정이면 303 으로 로그인 화면(mfa=1 · next 유지)',
        mfa.status === 303 && mfa.headers.get('location') === `/login?next=${encodeURIComponent(target)}&mfa=1`, String(mfa.headers.get('location')))

      // ② 브라우저 — A 단추 → 그 주소(쿼리 포함)가 열리고 지금 계정이 A
      await asBrowser()
      await send('Page.navigate', { url: `${BASE}${target}` })
      check('★ 주소를 열면 계정 고르기가 선다 — A 의 이름 · 이메일 · 워크스페이스 이름 · "지금 계정으로 계속"',
        (await waitFor(`!!document.querySelector(${JSON.stringify(CHOOSER)})`, 20000))
          && String(await evaluate(`document.querySelector(${JSON.stringify(CHOOSER)}).textContent`)).includes(accountA.email)
          && String(await evaluate(`document.querySelector('[data-testid="account-chooser-workspace"]')?.textContent ?? ''`)) === SPACE_A
          && (await has('[data-testid="account-chooser-continue"]')) && !(await evaluate(`document.querySelector('[data-testid="no-access"]')?.checkVisibility() ?? false`)),
        String(await evaluate('location.href')))
      check('GET 만으로는 계정이 바뀌지 않았다 — 지금 계정은 그대로 B', (await cookieOf('nc_session')) === sideB.token)
      await clickSelector(`[data-testid="account-chooser-account"][data-user-id="${accountA.userId}"] [data-testid="account-chooser-open"]`)
      check('★ [이 계정으로 열기] — 그 페이지가 열리고(쿼리 포함) 지금 계정이 A 로 바뀌었다',
        (await waitFor(`location.pathname === ${JSON.stringify(`/w/${wsA}/${pageA}`)} && location.search.includes('ma1=${stamp}') && !document.querySelector(${JSON.stringify(CHOOSER)}) && !!document.querySelector('[data-testid="sidebar-workspace-switcher"]')`, 20000))
          && (await cookieOf('nc_session')) === sideA.token,
        String(await evaluate('location.href')))

      // ③ "지금 계정으로 계속" → 밖의 사람 요청 화면(또는 404) — 계정은 그대로
      await asBrowser()
      await send('Page.navigate', { url: `${BASE}${target}` })
      await waitFor(`!!document.querySelector(${JSON.stringify(CHOOSER)})`, 20000)
      const foldedFirst = !(await evaluate(`document.querySelector('[data-testid="account-chooser-more"]').open`))
        && !(await evaluate(`document.querySelector('[data-testid="no-access"]')?.checkVisibility() ?? false`))
      await clickSelector('[data-testid="account-chooser-continue"]')
      check('★ "지금 계정으로 계속"(details) — 접힌 동안은 요청 화면이 안 보이고 · 펼치면 밖의 사람 요청 화면(404 가 아니다)이 보이며 계정은 그대로다',
        foldedFirst
          && (await waitFor(`document.querySelector('[data-testid="account-chooser-more"]').open && !!document.querySelector('[data-testid="no-access"]')?.checkVisibility()`, 15000))
          && (await cookieOf('nc_session')) === sideB.token,
        String(await evaluate('document.body.innerText')).slice(0, 80))

      // ④ 둘 다 멤버가 아닌 주소 — 브라우저에서도 계정 고르기 없음
      await send('Page.navigate', { url: `${BASE}/w/${wsC}/${pageC}` })
      await waitFor(`document.readyState === 'complete'`, 15000)
      check('둘 다 멤버가 아닌 주소 — 브라우저에서도 계정 고르기가 없다', !(await has(CHOOSER)), String(await evaluate('location.href')))
    } finally {
      await send('Network.deleteCookies', { name: 'nc_accounts', domain: 'localhost' })
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
