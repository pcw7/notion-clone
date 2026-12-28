export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session, waitFor, workspaceId,
  } = e2e

  if (sectionIf('처음 화면의 다른 계정 (MA-2 · F-14-07)')) { try {
    // 한 브라우저에 A 와 B 가 로그인했고 지금 계정은 B — 처음 화면(`/`)에 A 가 들어갈 수 있는 워크스페이스 줄이 서버 HTML 에 있고 · GET 은 쿠키를
    // 바꾸지 않는다 · 단추 → 그 워크스페이스가 열리고 지금 계정이 A · 둘째 단계 전 / 폐기된 세션의 계정은 안 보인다 · 다른 계정이 없으면 묶음이 없다 ·
    // 375px 에서 가로로 넘치지 않는다. 자기 데이터를 스스로 만들고 끝에 주 사용자 쿠키로 되돌린다.
    const stamp = Date.now()
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { hashSessionToken } = await import(new URL('../../../src/lib/auth/session-context.ts', import.meta.url).href)
    const sideA = await joinAs(workspaceId, await createUser(`홈의 A ${stamp}`), 'member')
    const sideB = await joinAs(workspaceId, await createUser(`홈의 B ${stamp}`), 'member')
    const pendingSide = await joinAs(workspaceId, await createUser(`홈의 2단계 ${stamp}`), 'member')
    const revokedSide = await joinAs(workspaceId, await createUser(`홈의 폐기 ${stamp}`), 'member')
    await dbQuery(`INSERT INTO mfa_method (id, user_id, kind, label, created_at, confirmed_at) VALUES (gen_random_uuid(), $1, 'totp', 'e2e', now(), now())`, [pendingSide.userId])
    await dbQuery(`UPDATE user_session SET revoked_at = now(), revoked_reason = 'e2e' WHERE token_hash = $1`, [hashSessionToken(revokedSide.token)])
    const asA = { ...json, cookie: `nc_session=${sideA.token}` }
    const SPACE_A = `홈 공간 ${stamp}`
    const SPACE_LONG = `홈 아주 긴 이름의 공간 ${'가나다라마바사아자차카타파하'.repeat(6)} ${stamp}`
    const wsA = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asA, body: JSON.stringify({ name: SPACE_A }) })).json().catch(() => null))?.workspaceId ?? 'missing'
    const wsLong = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asA, body: JSON.stringify({ name: SPACE_LONG }) })).json().catch(() => null))?.workspaceId ?? 'missing'
    const cookieOf = async (name) => (await send('Network.getCookies', { urls: [BASE] })).cookies.find((c) => c.name === name)?.value ?? null
    const GROUP = '[data-testid="home-other-accounts"]'
    try {
      // ① 서버 — 다른 계정의 워크스페이스 줄이 HTML 에 있고 GET 은 쿠키를 쓰지 않는다 · 토큰은 싣지 않는다
      const viaB = await fetch(`${BASE}/`, { headers: { cookie: `nc_session=${sideB.token}; nc_accounts=${sideA.token}` } })
      const html = await viaB.text()
      check('★ 처음 화면 — 다른 계정의 워크스페이스 줄(이름 · 단추)이 서버 HTML 에 있다 · GET 은 쿠키를 바꾸지 않는다(Set-Cookie 없음) · 토큰은 싣지 않는다',
        viaB.status === 200 && html.includes('data-testid="home-other-accounts"') && html.includes(`data-workspace-id="${wsA}"`) && html.includes(SPACE_A)
          && html.includes('data-testid="home-other-open"') && !viaB.headers.has('set-cookie') && !html.includes(sideA.token),
        `${viaB.status} · ${viaB.headers.get('set-cookie') ?? ''}`)
      const hiddenRaw = await fetch(`${BASE}/`, { headers: { cookie: `nc_session=${sideB.token}; nc_accounts=${pendingSide.token}` } })
      const revokedRaw = await fetch(`${BASE}/`, { headers: { cookie: `nc_session=${sideB.token}; nc_accounts=${revokedSide.token}` } })
      check('★ 둘째 단계 전의 세션 · 폐기된 세션의 계정은 안 보인다 — 묶음이 없다',
        hiddenRaw.status === 200 && revokedRaw.status === 200
          && !(await hiddenRaw.text()).includes('data-testid="home-other-accounts"') && !(await revokedRaw.text()).includes('data-testid="home-other-accounts"'),
        `${hiddenRaw.status} · ${revokedRaw.status}`)
      const alone = await fetch(`${BASE}/`, { headers: { cookie: `nc_session=${sideB.token}` } })
      check('★ 다른 계정이 없으면 묶음을 그리지 않는다', alone.status === 200 && !(await alone.text()).includes('data-testid="home-other-accounts"'), String(alone.status))
      const self = await fetch(`${BASE}/`, { headers: { cookie: `nc_session=${sideA.token}; nc_accounts=${sideA.token}` } })
      check('지금 계정과 같은 사람의 토큰은 다른 계정으로 보이지 않는다', !(await self.text()).includes('data-testid="home-other-accounts"'), String(self.status))

      // ② 브라우저 — 단추 → 그 워크스페이스가 열리고 지금 계정이 A
      await browseAs(sideB.token)
      await send('Network.setCookie', { name: 'nc_accounts', value: sideA.token, domain: 'localhost', path: '/', httpOnly: true })
      await send('Page.navigate', { url: `${BASE}/` })
      check('★ 브라우저 — 처음 화면에 다른 계정 묶음이 서고 · A 의 이메일 · 워크스페이스 이름이 보이며 · GET 만으로는 계정이 바뀌지 않는다',
        (await waitFor(`!!document.querySelector(${JSON.stringify(GROUP)})`, 20000))
          && String(await evaluate(`document.querySelector(${JSON.stringify(GROUP)}).textContent`)).includes(sideA.email)
          && !!(await evaluate(`!!document.querySelector('[data-testid="home-other-account"][data-user-id="${sideA.userId}"]')`))
          && (await cookieOf('nc_session')) === sideB.token,
        String(await evaluate('location.href')))

      // ⑤ 375px — 긴 이름의 줄이 화면 밖으로 넘치지 않는다
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      try {
        await send('Page.navigate', { url: `${BASE}/` })
        await waitFor(`!!document.querySelector(${JSON.stringify(GROUP)})`, 20000)
        const overflow = await evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`)
        const rows = await evaluate(`[...document.querySelectorAll('[data-testid="home-other-workspace"]')].every((el) => el.getBoundingClientRect().right <= window.innerWidth + 1)`)
        check('★ 375px — 긴 이름의 줄도 가로로 넘치지 않는다(가로 스크롤 없음)', overflow <= 0 && rows === true, `${overflow} · ${rows}`)
      } finally {
        await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      }

      await send('Page.navigate', { url: `${BASE}/` })
      await waitFor(`!!document.querySelector(${JSON.stringify(GROUP)})`, 20000)
      await clickSelector(`[data-testid="home-other-workspace"][data-workspace-id="${wsA}"] [data-testid="home-other-open"]`)
      check('★ [이 계정으로 열기] — 그 워크스페이스가 열리고 지금 계정이 A 로 바뀌었다',
        (await waitFor(`location.pathname === ${JSON.stringify(`/w/${wsA}`)} && !!document.querySelector('[data-testid="sidebar-workspace-switcher"]')`, 20000))
          && (await cookieOf('nc_session')) === sideA.token,
        String(await evaluate('location.href')))
      void wsLong
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      await send('Network.deleteCookies', { name: 'nc_accounts', domain: 'localhost' })
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
