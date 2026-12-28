import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, createBareWorkspace, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('계정 — 프로필 · 프라이버시 (AC-5 · F-14-15)')) { try {
    // 정본 §3.2 [보강 AC-0] ⑬ [AC-5] · [AC-5 고침] — 새 멤버가 설정 → 프로필에서 사진을 고른다(브라우저가 가운데를 정사각으로 잘라 512px 로
    // 줄여 보낸다) → 패널 · 멤버 목록에 사진 · 서빙 주소는 그 사진만 · 그림이 아닌 파일 · 1 MiB 초과는 거부 · 바꾸면 옛 주소가 닫힌다 · 지우면
    // 글자. 프라이버시 둘(환경설정) — 발견 가능성을 끄면 워크스페이스를 함께 쓰지 않는 사람의 이메일 공유는 빈 주소와 같은 대기 초대 ·
    // 함께 쓰는 사람은 곧바로. "내가 아니에요" 는 그 로그인의 기기만 끊는다(다른 기기는 산다) · 끝난 화면의 보안 설정 링크. 폰 폭 · 어두운
    // 테마. 자기 데이터를 스스로 만들고 끝에 브라우저 세션을 소유자로 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const picName = `사진의 사람 ${stamp}`
    const pic = await joinAs(workspaceId, await createUser(picName), 'member')
    const asPic = { ...json, cookie: `nc_session=${pic.token}` }
    const PROFILE = `${BASE}/w/${workspaceId}/settings?s=account.profile`
    const PANEL = '[data-testid="avatar-panel"]'
    const avatarInDb = async () => (await dbQuery(`SELECT avatar_url FROM "user" WHERE id = $1`, [pic.userId]))[0]?.avatar_url ?? null
    // 서버의 답을 본다 — 사진은 오래 캐시되므로(주소가 바뀐다 · `immutable`) 브라우저의 캐시를 거치지 않는다
    const served = (path) => evaluate(`fetch(${JSON.stringify(path)}, { cache: 'no-store' }).then((r) => ({ status: r.status, type: r.headers.get('content-type'), nosniff: r.headers.get('x-content-type-options') }))`)
    // 이 탭에서 파일 하나를 골라 넣는다 — 캔버스 그림(가로로 긴 1200×800) 또는 글. 처리기가 붙은 뒤에(하이드레이션 전의 change 는 버려진다)
    const pick = async (kind) => (await waitHydrated('[data-testid="avatar-input"]', 15000)) && evaluate(`(async () => {
        const input = document.querySelector('[data-testid="avatar-input"]')
        if (!input) return false
        let file
        if (${JSON.stringify(kind)} === 'text') file = new File(['<html><script>alert(1)</script></html>'], 'evil.png', { type: 'image/png' })
        else {
          const c = document.createElement('canvas'); c.width = 1200; c.height = 800
          const g = c.getContext('2d'); g.fillStyle = '#d33'; g.fillRect(0, 0, 1200, 800); g.fillStyle = '#33d'; g.fillRect(200, 0, 800, 800)
          const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
          file = new File([blob], 'wide.png', { type: 'image/png' })
        }
        const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
    // 하이드레이션 전의 클릭은 아무 일이 없다 — 바라는 것이 될 때까지 다시 누른다
    const clickUntilTrue = async (selector, done) => {
      for (let i = 0; i < 5; i += 1) {
        if (await evaluate(done)) return true
        await evaluate(`document.querySelector(${JSON.stringify(selector)})?.click()`)
        if (await waitFor(done, 4000)) return true
      }
      return false
    }
    try {
      await browseAs(pic.token)
      await send('Page.navigate', { url: PROFILE })
      await waitFor(`!!document.querySelector('${PANEL}')`, 15000)
      const before = await evaluate(`(() => { const a = document.querySelector('${PANEL} [data-testid="person-avatar"]'); return a ? { photo: a.dataset.hasPhoto, drawn: getComputedStyle(a, '::before').content, text: a.textContent } : null })()`)
      check('전제 — 사진이 없으면 이름의 첫 글자(CSS 로 그린다 — 옆 글에 섞이지 않는다) · 올리기 단추',
        before?.photo === 'false' && before?.drawn === '"사"' && before?.text === '' && await evaluate(`!!document.querySelector('[data-testid="avatar-upload"]')`), JSON.stringify(before))

      // 올리기 — 하이드레이션 전의 변경은 사라진다 · 사진이 설 때까지 다시 고른다
      let uploaded = false
      for (let tries = 0; tries < 5 && !uploaded; tries += 1) {
        await pick('image')
        uploaded = await waitFor(`document.querySelector('${PANEL}')?.dataset.hasPhoto === 'true'`, 6000)
      }
      const first = await avatarInDb()
      const shown = await evaluate(`new Promise((done) => { const img = document.querySelector('${PANEL} [data-testid="person-avatar"] img'); if (!img) return done(null)
          const read = () => done({ w: img.naturalWidth, h: img.naturalHeight, src: img.getAttribute('src') }); img.complete ? read() : (img.onload = read, img.onerror = () => done({ error: true })) })`)
      const firstServed = typeof first === 'string' ? await served(first) : null
      check('★ 사진 올리기 — 가운데를 정사각으로 잘라 512px 로 줄여 보냈다 · 경로는 그 사람의 것 · 서빙은 이미지 · nosniff',
        uploaded && typeof first === 'string' && new RegExp(`^/api/avatars/${pic.userId}/[A-Za-z0-9_-]{22}\\.(webp|png)$`).test(first)
          && shown?.w === 512 && shown?.h === 512 && shown?.src === first && firstServed?.status === 200 && /^image\/(webp|png)$/.test(firstServed?.type ?? '') && firstServed?.nosniff === 'nosniff',
        JSON.stringify({ uploaded, first, shown, firstServed }))

      // 그림이 아닌 파일(이름 · 형식은 PNG 라고 말한다) — 브라우저가 풀지 못해 그대로 보내고 서버가 바이트로 거부한다
      await pick('text')
      const rejected = await waitFor(`document.querySelector('[data-testid="avatar-status"]')?.dataset.kind === 'error'`, 8000)
      const rejectText = await evaluate(`document.querySelector('[data-testid="avatar-status"]')?.textContent ?? null`)
      const big = await evaluate(`(async () => { const b = new Uint8Array(1024 * 1024 + 10); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); const f = new FormData(); f.set('file', new Blob([b], { type: 'image/png' }), 'big.png')
          return (await fetch('/api/workspaces/${workspaceId}/account/avatar', { method: 'POST', body: f })).status })()`)
      check('★ 그림이 아닌 파일은 415 로 거부되고 안내가 뜬다 · 1 MiB 를 넘으면 413 · 사진은 그대로',
        rejected && /PNG · JPEG · GIF · WEBP/.test(rejectText ?? '') && big === 413 && (await avatarInDb()) === first, JSON.stringify({ rejected, rejectText, big }))

      // 멤버 목록 · 공유 패널의 사람 — 같은 사진(이 사람의 브라우저 · 멤버도 멤버 목록을 본다)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.people` })
      await waitFor(`!!document.querySelector('[data-testid="workspace-members"]')`, 15000)
      const inList = await evaluate(`(() => { const a = document.querySelector('[data-testid="workspace-members"] [data-testid="person-avatar"][data-user-id="${pic.userId}"]'); return a ? { photo: a.dataset.hasPhoto, src: a.querySelector('img')?.getAttribute('src') ?? null } : null })()`)
      check('★ 멤버 목록의 그 사람 줄에 같은 사진', inList?.photo === 'true' && inList?.src === first, JSON.stringify(inList))

      // 바꾸기 — 옛 주소는 닫힌다(404)
      await send('Page.navigate', { url: PROFILE })
      await waitFor(`!!document.querySelector('${PANEL}')`, 15000)
      let replaced = false
      for (let tries = 0; tries < 5 && !replaced; tries += 1) {
        await pick('image')
        replaced = await waitFor(`(() => { const img = document.querySelector('${PANEL} [data-testid="person-avatar"] img'); return !!img && img.getAttribute('src') !== ${JSON.stringify(first)} })()`, 6000)
      }
      const second = await avatarInDb()
      const oldServed = typeof first === 'string' ? await served(first) : null
      check('바꾸면 새 주소 · 옛 주소는 404', replaced && typeof second === 'string' && second !== first && oldServed?.status === 404, JSON.stringify({ replaced, second, oldServed }))

      // 폰 폭 · 어두운 테마 — 사진 패널
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: PROFILE })
      await waitFor(`!!document.querySelector('${PANEL}')`, 15000)
      const fits = await evaluate(`(() => { const p = document.querySelector('${PANEL}'); return !!p && p.scrollWidth <= p.clientWidth + 1 && document.documentElement.scrollWidth <= 391 })()`)
      await send('Emulation.clearDeviceMetricsOverride')
      check('폰 폭(390) — 사진 패널이 칸 밖으로 넘치지 않는다', fits, String(fits))
      const buttonBorder = () => evaluate(`(() => { const b = document.querySelector('[data-testid="avatar-upload"]'); return b ? getComputedStyle(b).borderColor : null })()`)
      const lightBorder = await buttonBorder()
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await send('Page.navigate', { url: PROFILE })
      await waitFor(`!!document.querySelector('[data-testid="avatar-upload"]')`, 15000)
      const darkBorder = await buttonBorder()
      await send('Emulation.setEmulatedMedia', { features: [] })
      check('어두운 테마 — 사진 단추의 테두리가 밝을 때와 다르다', lightBorder !== null && darkBorder !== null && lightBorder !== darkBorder, JSON.stringify([lightBorder, darkBorder]))

      // 지우기 — 글자로 돌아간다 · 그 주소도 닫힌다
      await send('Page.navigate', { url: PROFILE })
      await waitFor(`!!document.querySelector('[data-testid="avatar-remove"]')`, 15000)
      const removed = await clickUntilTrue(`[data-testid="avatar-remove"]`, `document.querySelector('${PANEL}')?.dataset.hasPhoto === 'false'`)
      const secondServed = typeof second === 'string' ? await served(second) : null
      check('★ 사진 지우기 — 이름의 첫 글자로 돌아간다 · DB 는 비고 그 주소는 404', removed && (await avatarInDb()) === null && secondServed?.status === 404, JSON.stringify({ removed, secondServed }))

      // 프라이버시 둘 — 환경설정의 토글. 발견 가능성을 끈다(화면으로)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=account.preferences` })
      const ROW = (key) => `[data-testid="setting-row"][data-setting-key="${key}"] [data-testid="setting-control"]`
      // 하이드레이션 전에 누르면 체크 상자만 바뀌고 저장되지 않는다(처리기가 아직 없다) — React 가 붙은 뒤에 한 번 누른다
      await waitHydrated(ROW('account.discoverable_by_email'), 15000)
      const toggles = await evaluate(`[${JSON.stringify('account.show_view_history')}, ${JSON.stringify('account.discoverable_by_email')}].map((k) => document.querySelector('[data-testid="setting-row"][data-setting-key="' + k + '"] [data-testid="setting-control"]')?.checked ?? null)`)
      await evaluate(`document.querySelector('${ROW('account.discoverable_by_email')}')?.click()`)
      let stored = null
      for (let i = 0; i < 50 && stored !== false; i += 1) { stored = (await dbQuery(`SELECT discoverable_by_email AS d FROM "user" WHERE id = $1`, [pic.userId]))[0]?.d; if (stored !== false) await sleep(100) }
      const hidOff = await evaluate(`document.querySelector('${ROW('account.discoverable_by_email')}')?.checked === false`)
      check('★ 환경설정에 프라이버시 토글 둘(기본 켬) · 발견 가능성을 끄면 그 사람의 칸에 적힌다', JSON.stringify(toggles) === '[true,true]' && hidOff && stored === false, JSON.stringify({ toggles, hidOff, stored }))

      // 워크스페이스를 함께 쓰지 않는 사람이 이메일로 공유 — 빈 주소와 같은 대기 초대. 함께 쓰게 되면 곧바로
      const outWs = await createBareWorkspace(`AC-5 밖 ${stamp}`)
      const outsider = await joinAs(outWs, await createUser(`밖의 사람 ${stamp}`), 'owner')
      const asOut = { ...json, cookie: `nc_session=${outsider.token}` }
      const outPage = async () => (await (await fetch(`${BASE}/api/workspaces/${outWs}/pages`, { method: 'POST', headers: asOut, body: '{}' })).json())?.page?.id
      const share = async (pageId, email) => {
        const res = await fetch(`${BASE}/api/workspaces/${outWs}/pages/${pageId}/guests`, { method: 'POST', headers: asOut, body: JSON.stringify({ email, level: 'view' }) })
        return { status: res.status, body: await res.json().catch(() => null) }
      }
      const toPic = await share(await outPage(), pic.email)
      const toNobody = await share(await outPage(), `ac5-nobody-${stamp}@example.com`)
      const picInOut = (await dbQuery(`SELECT status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [outWs, pic.userId]))[0]?.status ?? null
      const shape = (r) => JSON.stringify({ status: r.status, keys: Object.keys(r.body ?? {}).sort(), as: r.body?.as, joined: r.body?.joined })
      check('★ 발견을 끈 사람의 주소 — 함께 쓰지 않는 사람의 공유는 빈 주소와 같은 응답(대기 초대) · 멤버십이 생기지 않는다',
        shape(toPic) === shape(toNobody) && toPic.body?.as === 'pending' && picInOut === null, JSON.stringify({ toPic: shape(toPic), toNobody: shape(toNobody), picInOut }))
      await joinAs(workspaceId, { userId: outsider.userId }, 'member')
      const nowColleague = await share(await outPage(), pic.email)
      check('★ 같은 워크스페이스를 함께 쓰게 되면 그대로 보인다 — 곧바로 게스트로', nowColleague.status === 200 && nowColleague.body?.as === 'guest' && nowColleague.body?.joined === true, JSON.stringify(nowColleague))

      // "내가 아니에요" — 비밀번호를 두고 두 기기(쿠키 없는 fetch 둘)로 들어온다. 둘째 기기의 알림 링크로 그 기기만 끊는다
      const password = `ac5-e2e-${stamp}`
      const setPw = await fetch(`${BASE}/api/workspaces/${workspaceId}/account/password`, { method: 'PUT', headers: asPic, body: JSON.stringify({ newPassword: password }) })
      const outputFrom = e2e.serverOutput.length
      const loginFresh = async () => {
        const res = await fetch(`${BASE}/api/auth/password-login`, { method: 'POST', headers: json, body: JSON.stringify({ email: pic.email, password }) })
        const token = res.headers.getSetCookie().map((l) => l.split(';')[0]).find((p) => p.startsWith('nc_session='))?.slice('nc_session='.length) ?? null
        return { status: res.status, token }
      }
      const laptop = await loginFresh()
      const phone = await loginFresh()
      const reportLinks = () => {
        const out = e2e.serverOutput.slice(outputFrom)
        const found = []
        for (let at = out.indexOf(`받는 사람 : ${pic.email}`); at >= 0; at = out.indexOf(`받는 사람 : ${pic.email}`, at + 1)) {
          const end = out.indexOf('└', at)
          const block = out.slice(at, end < 0 ? at + 1200 : end)
          if (block.includes('종류      : new_device_login')) found.push(block.match(/내가 아니에요 : (\S+)/)?.[1] ?? null)
        }
        return found
      }
      for (let i = 0; i < 50 && reportLinks().length < 2; i += 1) await sleep(100)
      const mailed = reportLinks()[1]
      const link = typeof mailed === 'string' ? `${BASE}${new URL(mailed).pathname}${new URL(mailed).search}` : `${BASE}/account/not-me`
      const inboxAs = async (token) => (await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, { headers: { ...json, cookie: `nc_session=${token}` } })).status
      await send('Page.navigate', { url: link })
      const ready = await waitFor(`document.querySelector('[data-testid="not-me"]')?.dataset.state === 'ready' && document.body.innerText.includes('그 로그인에 쓴 기기')`, 15000)
      await evaluate(`document.querySelector('[data-testid="not-me-submit"]')?.click()`)
      const done = await waitFor(`document.querySelector('[data-testid="not-me"]')?.dataset.state === 'done' && document.body.innerText.includes('2단계 인증')`, 15000)
      const securityHref = await evaluate(`document.querySelector('[data-testid="not-me-security"]')?.getAttribute('href') ?? null`)
      const after = { laptop: await inboxAs(laptop.token), phone: await inboxAs(phone.token), browser: await inboxAs(pic.token) }
      const phoneReason = (await dbQuery(`SELECT revoked_reason FROM user_session WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [pic.userId]))[0]?.revoked_reason
      check('★ "내가 아니에요" — 그 로그인의 기기만 끊는다(폰 401 · 노트북 · 이 브라우저는 200) · 비밀번호 · 2단계 인증 안내 · 이 사람으로 로그인한 브라우저에는 보안 설정 링크',
        setPw.status === 200 && laptop.status === 200 && phone.status === 200 && typeof mailed === 'string' && ready && done
          && after.phone === 401 && after.laptop === 200 && after.browser === 200 && phoneReason === 'user_reported'
          && securityHref === `/w/${workspaceId}/settings?s=account.security`,
        JSON.stringify({ setPw: setPw.status, laptop: laptop.status, phone: phone.status, mailed: typeof mailed, ready, done, after, phoneReason, securityHref }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
