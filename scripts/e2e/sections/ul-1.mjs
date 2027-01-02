import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, click, clickSelector, clickText, evaluate, saveBody, sectionIf, sectionThrew, send, session, setDark, snap,
    textRun, typeInto, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('게시한 페이지의 암호 (UL-1 · F-06-07 · F-06-08)')) { try {
    // 게시 탭에서 암호를 건다 → 로그인하지 않은 창에는 암호 화면만(제목이 원문 어디에도 없다) → 틀리면 안내 · 맞으면 그 페이지 →
    // 하위 페이지 · 그림 · 사이트 주소 → 스크립트 없이도 열린다 → 바꾸면 다시 묻고 지우면 그냥 열린다 → 시도 제한. 세션 · 쿠키 · 사이트 주소는 되돌린다.
    const stamp = Date.now()
    const domain = `ul-${stamp.toString(36)}`
    const title = `비밀 위키 ${stamp}`
    const childTitle = `비밀 하위 ${stamp}`
    const FIRST = `열려라 참깨 ${stamp}`
    const SECOND = `다른 암호 ${stamp}`
    const SECTION = '[role="dialog"][aria-label="공유 설정"] [data-testid="publish-section"]'
    const LOCK = '[data-testid="public-locked"]'
    const PASS = '[data-testid="public-unlock-password"]'
    const SUBMIT = '[data-testid="public-unlock-submit"]'

    const upload = async () => {
      const form = new FormData()
      form.append('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'ul1.png')
      return (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/files`, { method: 'POST', headers: { cookie: authed.cookie, origin: BASE }, body: form })).json()).file.id
    }
    const newPage = async (name, parentPageId) =>
      (await api('POST', '/pages', parentPageId === undefined ? { title: name } : { title: name, parentPageId })).body.page.id
    const root = await newPage(title)
    const child = await newPage(childTitle, root)
    const imageId = randomUUID()
    await saveBody(root, { blocks: [
      { id: randomUUID(), type: 'paragraph', title: [textRun(`본문의 비밀 ${stamp}`)], properties: {}, format: {}, children: [] },
      { id: imageId, type: 'image', title: [], properties: { source: { type: 'file', file_id: await upload() } }, format: {}, children: [] },
      { id: child, type: 'page', title: [], properties: {}, format: {}, children: [] },
    ] })
    await api('PATCH', `/pages/${root}`, { icon: { type: 'emoji', emoji: '🦄' } })
    await api('PATCH', `/pages/${child}`, { icon: { type: 'emoji', emoji: '🐙' } })
    // 작성자 · 워크스페이스 이름도 새지 않는지 보려고 잠깐 이 절만의 이름으로 바꾼다(끝에 되돌린다)
    const { query } = await import(e2e.src('db/pool.ts'))
    const [names] = await query(`SELECT u.name AS author, w.name AS space FROM "user" u, workspace w WHERE u.id = $1 AND w.id = $2`, [e2e.ctx.userId, workspaceId])
    const rename = async (author, space) => {
      await query(`UPDATE "user" SET name = $2 WHERE id = $1`, [e2e.ctx.userId, author])
      await query(`UPDATE workspace SET name = $2 WHERE id = $1`, [workspaceId, space])
    }
    const author = `글쓴이${stamp}`
    const space = `암호공간${stamp}`
    await rename(author, space)
    const token = (await api('PUT', `/pages/${root}/publish`)).body.token
    const page = `/p/${token}`
    const SECRETS = [title, childTitle, `본문의 비밀 ${stamp}`, '🦄', '🐙', author, space, e2e.email, 'argon2']

    const get = async (path, headers = {}) => {
      const res = await fetch(`${BASE}${path}`, { redirect: 'manual', headers })
      return { status: res.status, text: await res.text(), cache: res.headers.get('cache-control') ?? '' }
    }
    const leaks = (text) => SECRETS.filter((s) => text.includes(s))
    /** 암호를 보낸다 — `agent` 마다 방문자가 다르다(시도 제한이 이 절의 다른 검사를 막지 않게). */
    const post = async (password, { agent = `ul1-${stamp}`, back = page, origin = BASE } = {}) => {
      const res = await fetch(`${BASE}/p/${token}/unlock`, {
        method: 'POST', redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'user-agent': agent },
        body: new URLSearchParams({ password, back }).toString(),
      })
      return { status: res.status, location: res.headers.get('location'), cookie: res.headers.get('set-cookie') }
    }
    const openShare = async (pageId) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`, 15000)
      await waitHydrated('header button')
      await clickText('공유')
      return waitFor(`!!document.querySelector('${SECTION} [data-testid="publish-password"]')`, 10000)
    }
    const visit = async (path, selector) => {
      await send('Page.navigate', { url: `${BASE}${path}` })
      return waitFor(`location.pathname === ${JSON.stringify(path)} && !!document.querySelector('${selector}')`, 15000)
    }
    const dropCookies = async () => {
      const { cookies } = await send('Network.getCookies', { urls: [BASE] })
      for (const c of cookies.filter((c) => c.name.startsWith('nc_pl_'))) await send('Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path })
    }
    const submit = async (password) => {
      await waitFor(`!!document.querySelector('${PASS}')`, 10000)
      await evaluate(`(() => { document.querySelector('${PASS}').value = ${JSON.stringify(password)} })()`)
      await clickSelector(SUBMIT)
    }

    try {
      // ① 게시 탭에서 건다
      const opened = await openShare(root)
      const before = await evaluate(`document.querySelector('${SECTION} [data-testid="publish-password"]')?.textContent ?? ''`)
      await clickSelector(`${SECTION} [data-testid="publish-password-edit"]`)
      await waitFor(`!!document.querySelector('${SECTION} [data-testid="publish-password-input"]')`, 3000)
      await typeInto(`${SECTION} [data-testid="publish-password-input"]`, FIRST)
      await clickSelector(`${SECTION} [data-testid="publish-password-save"]`)
      const saved = await waitFor(`document.querySelector('${SECTION} [data-testid="publish-password-state"]')?.dataset.has === 'true' && !document.querySelector('${SECTION} [data-testid="publish-password-input"]')`, 8000)
      check('★ 게시 탭에서 암호를 건다 — "암호 없음" 에서 "암호가 있습니다" 로 · 입력칸이 닫힌다 · 다시 보여 주지 않는다는 말',
        opened && before.includes('암호 없음') && before.includes('다시 보여 주지 않습니다') && saved, JSON.stringify([opened, before, saved]))
      const state = (await api('GET', `/pages/${root}/publish`)).body
      check('상태에는 hasPassword 만 — 해시도 암호도 없다',
        state.hasPassword === true && !JSON.stringify(state).includes('argon2') && !JSON.stringify(state).includes(FIRST), JSON.stringify(state))
      await evaluate(`document.querySelector('${SECTION} [data-testid="publish-password"]')?.scrollIntoView({ block: 'center' })`)
      await snap('ul1-panel.png')

      // ② 세션 없이 — 원문 어디에도 제목이 없다
      const locked = await get(page)
      check('★ 잠긴 루트의 HTML 전체(메타 태그 · 안에 실린 RSC 데이터까지)에 제목 · 아이콘 · 본문 · 작성자 · 워크스페이스 이름이 없다 — 암호 화면만',
        locked.status === 200 && locked.text.includes('암호가 있는 페이지입니다') && leaks(locked.text).length === 0, JSON.stringify([locked.status, leaks(locked.text)]))
      check('★ 암호 화면의 <title> 은 같은 글 · noindex, nofollow · referrer 는 same-origin · 공용 캐시가 붙지 않는다',
        locked.text.includes('<title>암호가 있는 페이지입니다</title>') && locked.text.includes('content="noindex, nofollow"')
          && locked.text.includes('name="referrer" content="same-origin"') && !locked.cache.includes('public'),
        JSON.stringify([locked.cache, locked.text.match(/<title>[^<]*<\/title>/)?.[0], locked.text.match(/<meta name="(robots|referrer)"[^>]*>/g)]))
      const sub = await get(`${page}/${child}`)
      // `_rsc` 가 없으면 Next 가 붙인 주소로 돌려보낸다 — 따라가서 정말 RSC 답을 받았는지까지 본다(빈 답은 아무것도 증명하지 않는다)
      const flight = await fetch(`${BASE}${page}`, { headers: { rsc: '1' } })
      const rsc = { status: flight.status, type: flight.headers.get('content-type') ?? '', text: await flight.text() }
      check('★ 잠긴 하위 페이지 · RSC 요청(RSC: 1)에도 제목 · 아이콘 · 본문 · 작성자 · 워크스페이스 이름 · 해시가 없다',
        sub.status === 200 && sub.text.includes('암호가 있는') && leaks(sub.text).length === 0
          && rsc.status === 200 && rsc.type.includes('text/x-component') && rsc.text.includes('암호가 있는') && leaks(rsc.text).length === 0,
        JSON.stringify([sub.status, leaks(sub.text), rsc.status, rsc.type, leaks(rsc.text)]))
      const statuses = await Promise.all([`${page}/blocks/${imageId}/image`, `${page}/report`, `${page}/duplicate`].map(async (p) => (await get(p)).status))
      check('★ 잠긴 링크의 그림 · 신고 · 복제 화면은 없는 페이지와 같다(404)', JSON.stringify(statuses) === '[404,404,404]', JSON.stringify(statuses))

      // ③ 사이트 주소
      await api('PUT', '/site-domain', { name: domain })
      await api('PATCH', `/pages/${root}/publish`, { slug: 'secret', allowDuplicate: true })
      const site = `/s/${domain}/secret`
      const siteLocked = await get(site)
      check('★ 사이트 주소도 잠겨 있다 — 제목이 없다', siteLocked.status === 200 && siteLocked.text.includes('암호가 있는') && leaks(siteLocked.text).length === 0,
        JSON.stringify([siteLocked.status, leaks(siteLocked.text)]))

      // ④ 여는 요청 — 돌아갈 주소 · 출처
      const evil = await post(FIRST, { back: '//evil.example' })
      const foreign = await post(FIRST, { origin: 'https://evil.example' })
      const none = await fetch(`${BASE}/p/AAAAAAAAAAAAAAAAAAAAAA/unlock`, { method: 'POST', redirect: 'manual', headers: { origin: BASE }, body: new URLSearchParams({ password: 'x', back: '/w' }) })
      check('★ 돌아갈 주소는 허용 목록만(//evil 은 /p/{토큰}) · 다른 출처에는 쿠키를 주지 않는다 · 없는 토큰은 말없이 돌려보낸다',
        evil.status === 303 && evil.location === page && foreign.status === 303 && foreign.cookie === null
          && none.status === 303 && none.headers.get('location') === '/p/AAAAAAAAAAAAAAAAAAAAAA' && none.headers.get('set-cookie') === null,
        JSON.stringify([evil, foreign, none.status, none.headers.get('location')]))

      // ⑤ 브라우저 — 로그인하지 않은 창
      await send('Network.deleteCookies', { name: 'nc_session', domain: 'localhost' })
      await dropCookies()
      await visit(page, LOCK)
      await snap('ul1-locked-light.png')
      await submit('틀린 암호')
      const wrong = await waitFor(`location.search === '?unlock=wrong' && (document.querySelector('[data-testid="public-unlock-error"]')?.textContent ?? '').includes('맞지 않습니다')`, 15000)
      check('★ 틀리면 같은 화면에 "암호가 맞지 않습니다"', wrong, String(await evaluate('location.href')))
      await submit(FIRST)
      const into = await waitFor(`location.pathname === '${page}' && location.search === '' && document.querySelector('[data-testid="public-title"]')?.textContent === ${JSON.stringify(title)}`, 15000)
      check('★ 맞으면 그 페이지로 간다', into, String(await evaluate('location.href')))
      const held = (await send('Network.getCookies', { urls: [BASE] })).cookies.find((c) => c.name.startsWith('nc_pl_'))
      const days = held ? (held.expires * 1000 - Date.now()) / 86_400_000 : 0
      check('연 표시 쿠키 — HttpOnly · Lax · Path=/ · 7일', !!held && held.httpOnly && held.sameSite === 'Lax' && held.path === '/' && days > 6.9 && days <= 7.01,
        JSON.stringify(held ? [held.name, held.httpOnly, held.sameSite, held.path, days] : null))
      const pictured = await waitFor(`(() => { const i = document.querySelector('.pub-image img'); return !!i && i.complete && i.naturalWidth === 1 })()`, 10000)
      const opensChild = await visit(`${page}/${child}`, '[data-testid="public-title"]')
      check('★ 연 뒤에는 그림 · 하위 페이지가 열리고 신고 화면도 선다',
        pictured && opensChild && (await visit(`${page}/report`, '[data-testid="public-report-form"]')), JSON.stringify([pictured, opensChild]))
      check('★ 같은 연 표시로 사이트 주소도 열린다', await visit(site, '[data-testid="public-title"]'), String(await evaluate('location.href')))
      const robots = await visit(page, '[data-testid="public-title"]') && await evaluate(`document.querySelector('meta[name="robots"]')?.content ?? ''`)
      check('암호가 있으면 열린 뒤에도 noindex', String(robots).startsWith('noindex, nofollow'), String(robots))

      // ⑥ 스크립트 없이 · 사이트 주소에서 — 앱의 JS 조각을 막고 연다(ht-1 과 같다 · `setScriptExecutionDisabled` 는 그동안의 평가가 돌아오지 않는다).
      // 화면 조립 전이라 조립을 기다리는 도우미(`clickSelector`)를 쓰지 않고 자리를 재서 누른다.
      await dropCookies()
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Network.setCacheDisabled', { cacheDisabled: true })
      await send('Network.setBlockedURLs', { urls: ['*.js'] })
      try {
        await visit(site, LOCK)
        await waitFor(`document.readyState === 'complete'`, 15000)
        const button = await evaluate(`(() => {
          document.querySelector('${PASS}').value = ${JSON.stringify(FIRST)}
          const b = document.querySelector('${SUBMIT}')
          b.scrollIntoView({ block: 'center' })
          const r = b.getBoundingClientRect()
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })()`)
        await click(button.x, button.y)
        check('★ 스크립트 없이 사이트 주소에서 열면 그 주소로 돌아온다',
          await waitFor(`location.pathname === '${site}' && !!document.querySelector('[data-testid="public-title"]')`, 15000), String(await evaluate('location.href')))
      } finally {
        await send('Network.setBlockedURLs', { urls: [] })
        await send('Network.setCacheDisabled', { cacheDisabled: false })
        await send('Network.setBypassServiceWorker', { bypass: false })
      }

      // ⑦ 375px · 다크
      await dropCookies()
      await setDark(true)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      await visit(page, LOCK)
      const narrow = await evaluate(`({ wide: document.documentElement.scrollWidth > innerWidth, input: document.querySelector('${PASS}')?.getBoundingClientRect().width ?? 0 })`)
      await snap('ul1-locked-375-dark.png')
      await send('Emulation.clearDeviceMetricsOverride')
      await snap('ul1-locked-dark.png')
      await setDark(false)
      check('375px · 다크 — 가로 넘침이 없고 입력칸이 쓸 만하다', !narrow.wide && narrow.input > 150, JSON.stringify(narrow))

      // ⑧ 바꾸면 다시 묻는다 · 지우면 그냥 열린다
      await visit(page, LOCK)
      await submit(FIRST)
      await waitFor(`!!document.querySelector('[data-testid="public-title"]')`, 15000)
      await api('PATCH', `/pages/${root}/publish`, { password: SECOND })
      check('★ 암호를 바꾸면 연 사람에게도 다시 묻는다', await visit(page, LOCK))
      await browseAs(session)
      await openShare(root)
      await clickSelector(`${SECTION} [data-testid="publish-password-clear"]`)
      const cleared = await waitFor(`!document.querySelector('${SECTION} [data-testid="publish-password-state"]')?.dataset.has`, 8000)
      const free = await get(page)
      check('★ 패널에서 지우면 세션 · 쿠키 없이 그냥 열린다', cleared && free.status === 200 && free.text.includes(title), JSON.stringify([cleared, free.status]))

      // ⑨ 시도 제한
      await api('PATCH', `/pages/${root}/publish`, { password: FIRST })
      const agent = `ul1-limit-${stamp}`
      const tries = []
      for (let i = 0; i < 10; i += 1) tries.push((await post('틀림', { agent })).location)
      const right = await post(FIRST, { agent })
      const stranger = await post(FIRST, { agent: `${agent}-other` })
      check('★ 같은 방문자가 10번 틀리면 맞아도 열지 않는다 — 다른 방문자는 연다',
        tries.every((l) => l === `${page}?unlock=wrong`) && right.location === `${page}?unlock=wait` && right.cookie === null && (stranger.cookie ?? '').startsWith('nc_pl_'),
        JSON.stringify([tries.at(-1), right, stranger.location]))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
      await setDark(false)
      await dropCookies()
      await browseAs(session)
      await api('DELETE', `/pages/${root}/publish`)
      await api('PUT', '/site-domain', { name: null })
      await rename(names.author, names.space)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
