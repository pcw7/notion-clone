export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session, typeInto, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('로그인 뒤 돌아오기 (LR-1)')) { try {
    // 쿠키 없는 브라우저로 워크스페이스 주소(쿼리 포함)를 열면 /login?next=… 로 가고, 비밀번호로 들어오면 그 주소가 열린다. 바깥으로 가는
    // next(`/\example.com` · `//example.com`)는 처음 화면(/)으로 떨어진다. 자기 데이터를 스스로 만들고 끝에 소유자로 되돌린다.
    const stamp = Date.now()
    const walker = await createUser(`돌아올 사람 ${stamp}`)
    const walkerSide = await joinAs(workspaceId, walker, 'member')
    const PASSWORD = `correct horse ${stamp}`
    await fetch(`${BASE}/api/workspaces/${workspaceId}/account/password`, { method: 'PUT', headers: { ...json, cookie: `nc_session=${walkerSide.token}` }, body: JSON.stringify({ newPassword: PASSWORD }) })
    const openUntil = async (button, target) => {
      for (let i = 0; i < 6; i += 1) {
        if (await evaluate(`!!document.querySelector(${JSON.stringify(target)})`)) return true
        await clickSelector(button)
        if (await waitFor(`!!document.querySelector(${JSON.stringify(target)})`, 1500)) return true
      }
      return false
    }
    const signIn = async () => {
      await waitFor(`!!document.querySelector('#email')`, 15000)
      await typeInto('#email', walker.email)
      await openUntil('[data-testid="login-password-open"]', '[data-testid="login-password-form"]')
      await typeInto('[data-testid="login-password"]', PASSWORD)
      await clickSelector('[data-testid="login-password-submit"]')
    }
    try {
      const target = `/w/${workspaceId}?lr1=${stamp}`
      await send('Network.deleteCookies', { name: 'nc_session', domain: 'localhost' })
      await send('Page.navigate', { url: `${BASE}${target}` })
      check('★ 로그인하지 않고 워크스페이스 주소를 열면 /login?next=<그 주소> 로 온다',
        await waitFor(`location.pathname === '/login' && new URLSearchParams(location.search).get('next') === ${JSON.stringify(target)}`, 15000),
        String(await evaluate('location.href')))
      const forged = await fetch(`${BASE}/w/${workspaceId}`, { redirect: 'manual', headers: { 'x-notion-path': '//example.com' } })
      check('★ 클라이언트가 보낸 x-notion-path 는 믿지 않는다 — 실제 주소로 덮어쓴다',
        (forged.headers.get('location') ?? '').endsWith(`/login?next=${encodeURIComponent(`/w/${workspaceId}`)}`), String(forged.headers.get('location')))
      await signIn()
      check('★ 로그인하면 열려던 주소(쿼리 포함)가 열린다',
        await waitFor(`location.pathname.startsWith('/w/${workspaceId}') && location.search.includes('lr1=${stamp}')`, 15000),
        String(await evaluate('location.href')))

      for (const bad of ['/\\example.com', '//example.com', '/login?next=/w/x']) {
        await send('Network.deleteCookies', { name: 'nc_session', domain: 'localhost' })
        await send('Page.navigate', { url: `${BASE}/login?next=${encodeURIComponent(bad)}` })
        await signIn()
        check(`★ 바깥 · 로그인 화면으로 가는 next(${bad})는 처음 화면으로 — 출처가 그대로다`,
          (await waitFor(`location.pathname !== '/login'`, 15000)) && (await evaluate('location.origin')) === BASE,
          String(await evaluate('location.href')))
      }
    } finally {
      await send('Network.deleteCookies', { name: 'nc_accounts', domain: 'localhost' }) // 로그인이 남긴 계정 목록 쿠키(FX-8)
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
