export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, ctx, databaseRef, evaluate, key, loginCodeFor, para, saveBody, sectionIf, sectionThrew, send,
    session, setDark, snap, src, typeInto, waitFor, waitHydrated, pressEnter,
  } = e2e

  if (sectionIf('공개 페이지 복제 · 화면 (DU-2 · F-06-08)')) { try {
    // 게시 설정의 "복제 허용" → 공개 화면의 `복제` 링크 → 로그인(새 이메일 = 가입)하고 돌아오기 → 워크스페이스 고르기 → 사본.
    // 방문자는 이 절에서 새로 가입하는 사람이고, 그 사람의 워크스페이스는 끝에 지운다. 게시 · 정책 · 사이트 주소 · 브라우저 세션도 되돌린다.
    const { query } = await import(src('db/pool.ts'))
    const { setPageCover, setPageIcon } = await import(src('block/page.ts'))
    const stamp = Date.now()
    const email = `e2e-duplicate-${stamp}@example.com`
    const domain = `du-${stamp.toString(36)}`
    const SECTION = '[role="dialog"][aria-label="공유 설정"] [data-testid="publish-section"]'
    const BOX = `${SECTION} [data-testid="publish-duplicate"]`
    const LINK = '[data-testid="public-duplicate-link"]'
    const SUBMIT = '[data-testid="public-duplicate-submit"]'
    const RADIO = '[data-testid="public-duplicate-workspace"]'
    const rootTitle = `복제할 안내 ${stamp}`
    const childTitle = `그 아래 장 ${stamp}`
    const published = []
    const workspaces = []
    let cookie = null

    const newPage = async (title, parentPageId) =>
      (await api('POST', '/pages', parentPageId === undefined ? { title } : { title, parentPageId })).body.page.id
    const publish = async (pageId) => {
      const res = await api('PUT', `/pages/${pageId}/publish`)
      published.push(pageId)
      return res.body.token
    }
    const allow = (pageId) => api('PATCH', `/pages/${pageId}/publish`, { allowDuplicate: true })
    const policy = (value) => api('PUT', '/settings/workspace.allow_duplicate_to_other_workspace', { value })
    const openShare = async (pageId) => {
      await send('Page.navigate', { url: `${BASE}/w/${ctx.workspaceId}/${pageId}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`, 15000)
      await waitHydrated('header button')
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('${SECTION}')`)); i += 1) {
        await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '공유')?.click()`)
        await waitFor(`!!document.querySelector('${SECTION}')`, 2000)
      }
      return evaluate(`!!document.querySelector('${SECTION}')`)
    }
    const open = async (path, selector) => {
      await send('Page.navigate', { url: `${BASE}${path}` })
      return waitFor(`location.pathname + location.search === ${JSON.stringify(path)} && !!document.querySelector('${selector}')`, 15000)
    }
    const statusOf = async (path) => (await fetch(`${BASE}${path}`, { redirect: 'manual' })).status
    const linkHref = () => evaluate(`document.querySelector('${LINK}')?.getAttribute('href') ?? null`)
    const titleOfRow = (row) => (row?.properties?.title ?? []).map((r) => r.plain_text).join('')
    const rowOf = async (id) => (await query(`SELECT properties, parent_type, parent_id, owner_user_id, workspace_id FROM block WHERE id = $1`, [id]))[0]
    const topPagesIn = async (ws) =>
      (await query(`SELECT count(*)::int AS n FROM block WHERE workspace_id = $1 AND type = 'page' AND parent_type = 'workspace' AND lifecycle = 'live'`, [ws]))[0].n
    const copyIdFromUrl = async (ws) => {
      const arrived = await waitFor(`location.pathname.startsWith('/w/${ws}/') && location.pathname.split('/').length === 4`, 20000)
      return arrived ? String(await evaluate(`location.pathname.split('/')[3]`)) : null
    }
    const choose = async (ws) => {
      await waitHydrated(`${RADIO}[value="${ws}"]`)
      await clickSelector(`${RADIO}[value="${ws}"]`)
      return waitFor(`document.querySelector('${SUBMIT}')?.disabled === false`, 5000)
    }

    try {
      // ── 원본 — 아이콘 · 커버가 있는 뿌리 · 하위 페이지 ──
      const root = await newPage(rootTitle)
      const child = await newPage(childTitle, root)
      await saveBody(root, { blocks: [para('복제해 갈 본문'), { id: child, type: 'page', title: [], properties: {}, format: {}, children: [] }] })
      await saveBody(child, { blocks: [para('아래 장의 본문')] })
      await setPageIcon(ctx, root, { type: 'emoji', emoji: '📘' })
      await setPageCover(ctx, root, { type: 'gallery', gallery: 'gradient_5' })
      const token = await publish(root)

      // ① 허용을 끈 채로
      const closed = await open(`/p/${token}`, '[data-testid="public-page"]')
      const offLink = await linkHref()
      const offStatus = await statusOf(`/p/${token}/duplicate`)
      check('★ 허용을 끈 채로 `복제` 링크가 없고 주소를 직접 쳐도 404', closed && offLink === null && offStatus === 404, JSON.stringify([closed, offLink, offStatus]))

      // ② 게시 설정의 체크
      await openShare(root)
      await waitFor(`!!document.querySelector('${BOX}')`, 8000)
      const before = await evaluate(`({ checked: document.querySelector('${BOX}')?.checked, hint: !!document.querySelector('${SECTION} [data-testid="publish-duplicate-hint"]') })`)
      await clickSelector(BOX)
      const turned = await waitFor(`document.querySelector('${BOX}')?.checked === true && !!document.querySelector('${SECTION} [data-testid="publish-duplicate-hint"]')`, 8000)
      check('★ 게시 설정 — 기본은 꺼짐 · 켜면 체크가 남고 안내 한 줄이 선다',
        before.checked === false && !before.hint && turned, JSON.stringify([before, turned]))
      await api('DELETE', `/pages/${root}/publish`)
      await api('PUT', `/pages/${root}/publish`)
      await openShare(root)
      check('해제했다 다시 게시해도 허용은 켜진 채 — 게시 설정이 그 값을 보인다',
        await waitFor(`document.querySelector('${BOX}')?.checked === true`, 8000))

      await open(`/p/${token}`, LINK)
      const onLink = await evaluate(`(() => { const a = document.querySelector('${LINK}'); return a && { href: a.getAttribute('href'), rel: a.rel, tag: a.tagName } })()`)
      check('★ 켜면 공개 화면에 `복제` 링크가 선다(새로고침) — nofollow 링크',
        onLink?.href === `/p/${token}/duplicate` && onLink.rel === 'nofollow' && onLink.tag === 'A', JSON.stringify(onLink))
      const layout = () => evaluate(`(() => {
          const box = (s) => document.querySelector(s)?.getBoundingClientRect()
          const hit = (a, b) => !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
          const link = box('${LINK}')
          // 아이콘은 폭 전체의 상자라 그려진 글자의 자리를 본다
          const glyph = document.createRange()
          glyph.selectNodeContents(document.querySelector('.pub-icon'))
          const on = document.elementFromPoint(link.x + link.width / 2, link.y + link.height / 2)
          return { title: hit(link, box('[data-testid="public-title"]')), icon: hit(link, glyph.getBoundingClientRect()), clickable: on === document.querySelector('${LINK}'),
            wide: document.documentElement.scrollWidth > innerWidth,
            iconTop: Math.round((box('.pub-icon')?.top ?? 0) - (box('.pub-cover')?.bottom ?? 0)) }
        })()`)
      const wide = await layout()
      await snap('du2-public-light.png')
      await setDark(true)
      await snap('du2-public-dark.png')
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      const narrow = await layout()
      await snap('du2-public-375-dark.png')
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
      check('커버 · 375px — 링크가 제목 · 아이콘과 겹치지 않고 가로 넘침이 없다 · 아이콘은 커버에 걸친 자리 그대로(-40px 근처)',
        !wide.title && !wide.icon && wide.clickable && !narrow.title && !narrow.icon && narrow.clickable && !narrow.wide && Math.abs(wide.iconTop + 40) <= 12,
        JSON.stringify([wide, narrow]))

      // ③ 틀(iframe) — 복제 화면만 막는다
      const frameOf = async (path) => (await fetch(`${BASE}${path}`, { redirect: 'manual' })).headers.get('content-security-policy')
      const frames = await Promise.all([`/p/${token}/duplicate`, `/p/${token}/duplicate?page=${child}`, `/p/${token}/dupl%69cate`, `/p/${token}`].map(frameOf))
      const encoded = await statusOf(`/p/${token}/dupl%69cate`)
      check('★ 복제 화면의 응답은 frame-ancestors \'none\' — 공개 화면의 머리는 그대로',
        frames[0] === "frame-ancestors 'none'" && frames[1] === frames[0] && (frames[2] === frames[0] || encoded === 404) && frames[3] === null,
        JSON.stringify([frames, encoded]))

      // ④ 로그인하지 않은 브라우저 → 로그인(가입) → 돌아온다
      await send('Network.deleteCookies', { name: 'nc_session', domain: 'localhost' })
      await open(`/p/${token}`, LINK)
      await clickSelector(LINK)
      const sent = await waitFor(`location.pathname === '/login' && new URLSearchParams(location.search).get('next') === '/p/${token}/duplicate'`, 15000)
      check('★ 로그인하지 않고 `복제` 를 누르면 /login?next=<복제 화면>', sent, String(await evaluate('location.href')))
      await waitHydrated('#email')
      await typeInto('#email', email)
      await clickSelector('form button[type="submit"]')
      const FIRST = 'input[aria-label="코드 1번째 자리"]'
      await waitFor(`!!document.querySelector('${FIRST}')`, 15000)
      await typeInto(FIRST, await loginCodeFor(email))
      const back = await waitFor(`location.pathname === '/p/${token}/duplicate' && !!document.querySelector('[data-testid="public-duplicate"]')`, 20000)
      const empty = await evaluate(`({
          text: document.querySelector('[data-testid="public-duplicate-empty"]')?.textContent ?? '',
          home: document.querySelector('[data-testid="public-duplicate-empty"] a')?.getAttribute('href') ?? null,
          account: document.querySelector('[data-testid="public-duplicate-account"]')?.textContent ?? '',
          title: document.querySelector('[data-testid="public-duplicate-title"]')?.textContent ?? '',
          meta: [document.querySelector('meta[name="robots"]')?.content, document.querySelector('meta[name="referrer"]')?.content],
        })`)
      check('★ 새 이메일로 가입해도 복제 화면으로 돌아온다 — 제목 · 계정 · 워크스페이스가 없으면 첫 화면으로 가는 링크',
        back && empty.text.includes('복제할 워크스페이스가 없습니다') && empty.home === '/' && empty.account.includes(email) && empty.title === rootTitle,
        JSON.stringify([back, empty]))
      check('복제 화면은 색인하지 않고 referrer 를 보내지 않는다', empty.meta[0] === 'noindex, nofollow' && empty.meta[1] === 'no-referrer', JSON.stringify(empty.meta))

      const { cookies } = await send('Network.getCookies', { urls: [BASE] })
      cookie = cookies.find((c) => c.name === 'nc_session')?.value ?? null
      const asNewcomer = { 'content-type': 'application/json', cookie: `nc_session=${cookie}` }
      const createWorkspace = async (name) => {
        const res = await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asNewcomer, body: JSON.stringify({ name }) })
        const made = { id: (await res.json()).workspaceId, name }
        workspaces.push(made)
        return made.id
      }
      const first = await createWorkspace(`내 서재 ${stamp}`)
      await open(`/p/${token}/duplicate`, SUBMIT)
      await waitHydrated(RADIO)
      check('워크스페이스가 하나면 골라 둔다',
        await waitFor(`document.querySelector('${RADIO}')?.checked === true && document.querySelector('${SUBMIT}')?.disabled === false`, 5000))
      const second = await createWorkspace(`둘째 서재 ${stamp}`)
      await open(`/p/${token}/duplicate`, SUBMIT)
      await waitHydrated(RADIO)
      const unchosen = await evaluate(`({ n: document.querySelectorAll('${RADIO}').length, checked: !!document.querySelector('${RADIO}:checked'), disabled: document.querySelector('${SUBMIT}')?.disabled })`)
      await snap('du2-screen-light.png')
      await setDark(true)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await snap('du2-screen-375-dark.png')
      const narrowScreen = await evaluate(`document.documentElement.scrollWidth <= innerWidth`)
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
      check('둘이면 고르기 전에는 누를 수 없다 · 375px 에서 가로 넘침이 없다',
        unchosen.n === 2 && !unchosen.checked && unchosen.disabled === true && narrowScreen, JSON.stringify([unchosen, narrowScreen]))

      // ⑤ 키보드 — 화살표로 둘째를 고르고 Enter
      await clickSelector(`${RADIO}[value="${first}"]`)
      await evaluate(`document.querySelector('${RADIO}[value="${first}"]')?.focus()`)
      await key('ArrowDown')
      const arrowed = await waitFor(`document.querySelector('${RADIO}[value="${second}"]')?.checked === true`, 3000)
      await pressEnter()
      const copyId = await copyIdFromUrl(second)
      const copy = copyId === null ? null : await rowOf(copyId)
      const owner = (await query(`SELECT user_id FROM user_email WHERE email = $1`, [email]))[0]?.user_id
      const kids = copyId === null ? [] : await query(`SELECT properties FROM block WHERE parent_id = $1 AND type = 'page'`, [copyId])
      check('★ 화살표 · Enter 로 고른 워크스페이스에 — 사본이 내 개인 최상위에 · 제목 · 하위 페이지',
        arrowed && copy?.workspace_id === second && copy.parent_type === 'workspace' && copy.owner_user_id === owner && titleOfRow(copy) === rootTitle
          && kids.length === 1 && titleOfRow(kids[0]) === childTitle,
        JSON.stringify([arrowed, copyId, copy, kids]))
      check('사본 화면이 열리고 사이드바에 그 제목이 있다',
        await waitFor(`[...document.querySelectorAll('nav a, aside a')].some((a) => a.textContent.includes(${JSON.stringify(rootTitle)}))`, 15000))

      // ⑥ 하위 페이지에서 누르면 그 페이지가 뿌리다
      await open(`/p/${token}/${child}`, LINK)
      const childHref = await linkHref()
      const trail = await evaluate(`(() => { const t = document.querySelector('[data-testid="public-trail"]')?.getBoundingClientRect(); const a = document.querySelector('${LINK}')?.getBoundingClientRect(); return !!t && !!a && a.left >= t.right && a.top < t.bottom })()`)
      await snap('du2-public-child.png')
      await clickSelector(LINK)
      await waitFor(`!!document.querySelector('${SUBMIT}')`, 15000)
      const childScreen = await evaluate(`document.querySelector('[data-testid="public-duplicate-title"]')?.textContent ?? ''`)
      await choose(first)
      await clickSelector(SUBMIT)
      const childCopy = await copyIdFromUrl(first)
      const childRow = childCopy === null ? null : await rowOf(childCopy)
      check('★ 하위 페이지의 링크는 ?page= — 그 페이지가 뿌리인 사본 · 이동 경로와 같은 줄',
        childHref === `/p/${token}/duplicate?page=${child}` && trail && childScreen === childTitle && childRow?.parent_type === 'workspace'
          && titleOfRow(childRow) === childTitle,
        JSON.stringify([childHref, trail, childScreen, childRow]))

      // ⑦ 두 번 눌러도 사본은 하나
      await open(`/p/${token}/duplicate?page=${child}`, SUBMIT)
      await choose(first)
      const count = await topPagesIn(first)
      await evaluate(`(() => { const b = document.querySelector('${SUBMIT}'); b.click(); b.click(); document.querySelector('[data-testid="public-duplicate-form"]')?.requestSubmit() })()`)
      await copyIdFromUrl(first)
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const added = (await topPagesIn(first)) - count
      check('★ 두 번 눌러도 한 번만 간다', added === 1, String(added))

      // ⑧ 데이터베이스가 든 페이지 — 결과를 보이고 넘어가지 않는다
      await browseAs(session)
      const withDb = await newPage(`표가 든 쪽 ${stamp}`)
      const db = (await api('POST', `/pages/${withDb}/databases`, { name: `안쪽 표 ${stamp}` })).body.database
      await saveBody(withDb, { blocks: [para('표 앞의 글'), databaseRef(db)] })
      const dbToken = await publish(withDb)
      await allow(withDb)
      await browseAs(cookie)
      await open(`/p/${dbToken}/duplicate`, SUBMIT)
      await choose(first)
      await clickSelector(SUBMIT)
      const resulted = await waitFor(`!!document.querySelector('[data-testid="public-duplicate-result"]')`, 20000)
      const result = await evaluate(`({ role: document.querySelector('[data-testid="public-duplicate-result"]')?.getAttribute('role'),
          text: document.querySelector('[data-testid="public-duplicate-result"] p')?.textContent, href: document.querySelector('[data-testid="public-duplicate-open"]')?.getAttribute('href'),
          path: location.pathname })`)
      await snap('du2-result.png')
      check('★ 데이터베이스가 빠지면 결과와 `사본 열기` 를 보인다',
        resulted && result.role === 'status' && result.text === '페이지 1개를 복제했습니다. 데이터베이스 1개는 아직 복제할 수 없어 빠졌습니다.'
          && (result.href ?? '').startsWith(`/w/${first}/`) && result.path === `/p/${dbToken}/duplicate`,
        JSON.stringify(result))

      // ⑨ 그 사이 허용을 끄면 — 오류를 말한다
      await open(`/p/${dbToken}/duplicate`, SUBMIT)
      await choose(first)
      await api('PATCH', `/pages/${withDb}/publish`, { allowDuplicate: false })
      await clickSelector(SUBMIT)
      const refused = await waitFor(`(document.querySelector('[data-testid="public-duplicate-error"]')?.textContent ?? '').includes('복제가 허용되어 있지 않습니다')`, 15000)
      check('그 사이 허용을 끄면 alert 로 말하고 단추가 다시 눌린다',
        refused && (await evaluate(`document.querySelector('[data-testid="public-duplicate-error"]')?.getAttribute('role') === 'alert' && document.querySelector('${SUBMIT}')?.disabled === false`)))

      // ⑩ 게시한 데이터베이스 — 링크가 없고 주소도 404
      await browseAs(session)
      const tableDb = (await api('POST', '/databases', { name: `게시한 표 ${stamp}` })).body.database
      const tableToken = await publish(tableDb.id)
      await allow(tableDb.id)
      await open(`/p/${tableToken}`, '[data-testid="public-page"]')
      check('★ 게시한 데이터베이스에는 `복제` 링크가 없고 복제 화면은 404',
        (await linkHref()) === null && (await statusOf(`/p/${tableToken}/duplicate`)) === 404, String(await linkHref()))

      // ⑪ 사이트 주소
      await api('PUT', '/site-domain', { name: domain })
      await api('PATCH', `/pages/${root}/publish`, { slug: 'guide' })
      await browseAs(cookie)
      await open(`/s/${domain}/guide`, LINK)
      const siteHref = await linkHref()
      await clickSelector(LINK)
      const bySite = await waitFor(`location.pathname === '/p/${token}/duplicate' && !!document.querySelector('${SUBMIT}')`, 15000)
      await choose(first)
      await clickSelector(SUBMIT)
      const siteCopy = await copyIdFromUrl(first)
      check('★ 사이트 주소(/s/…)에서도 — 링크는 토큰 경로 · 사본이 선다',
        siteHref === `/p/${token}/duplicate` && bySite && siteCopy !== null && titleOfRow(await rowOf(siteCopy)) === rootTitle,
        JSON.stringify([siteHref, bySite, siteCopy]))

      // ⑫ 정책을 끄면
      await browseAs(session)
      const off = await policy(false)
      await open(`/p/${token}`, '[data-testid="public-page"]')
      const gone = (await linkHref()) === null
      const screenStatus = await statusOf(`/p/${token}/duplicate`)
      await openShare(root)
      const blocked = await waitFor(`document.querySelector('${BOX}')?.disabled === true && !!document.querySelector('${SECTION} [data-testid="publish-duplicate-policy"]')`, 8000)
      await snap('du2-share-policy-off.png')
      check('★ 정책을 끄면 링크가 사라지고 화면은 404 · 게시 설정의 체크가 막히고 까닭을 말한다',
        off.status === 200 && gone && screenStatus === 404 && blocked, JSON.stringify([off.status, gone, screenStatus, blocked]))
      await policy(true)
      await openShare(root)
      await waitFor(`document.querySelector('${BOX}')?.disabled === false`, 8000)
      await snap('du2-share.png')
      await send('Page.navigate', { url: `${BASE}/w/${ctx.workspaceId}/settings?s=workspace.security` })
      const ROW = '[data-testid="setting-row"][data-setting-key="workspace.allow_duplicate_to_other_workspace"]'
      check('보안 설정에 토글이 있다 — 켜진 값',
        await waitFor(`document.querySelector('${ROW} [data-testid="setting-control"]')?.checked === true
            && document.querySelector('${ROW}').textContent.includes('다른 워크스페이스로 페이지 복제 허용')`, 15000),
        String(await evaluate(`document.querySelector('${ROW}')?.textContent ?? '(줄 없음)'`)))

      // ⑬ 만료 — 같은 안내
      await query(`UPDATE public_link SET expires_at = now() - interval '1 minute' WHERE node_id = $1`, [root])
      await browseAs(cookie)
      check('만료된 링크의 복제 화면은 만료 안내', await open(`/p/${token}/duplicate`, '[data-testid="public-expired"]'))
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
      await send('Network.deleteCookies', { name: 'nc_accounts', domain: 'localhost' }) // 로그인이 남긴 계정 목록 쿠키(FX-8)
      await browseAs(session)
      await policy(true)
      await api('PUT', '/site-domain', { name: null })
      for (const pageId of published) await api('DELETE', `/pages/${pageId}/publish`)
      for (const made of workspaces) {
        await fetch(`${BASE}/api/workspaces/${made.id}`, {
          method: 'DELETE', headers: { 'content-type': 'application/json', cookie: `nc_session=${cookie}` }, body: JSON.stringify({ confirmName: made.name }),
        })
      }
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
