import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, clickUntil, createUser, evaluate, has, inflightCount, key, move, press, rect, release, sectionIf,
    sectionThrew, send, session, setDark, snap, waitFor, waitSteady, waitStill,
  } = e2e

  if (sectionIf('사이드바 구역 (SS-1 · F-02-03)')) { try {
    // 정본 §3.4 [보강 SS-1]. 구역 머리를 눌러 접고, `···` 로 차례를 바꾸거나 숨긴다 — 쿠키 `nc_sbs`(기기마다 하나) · 서버가 처음부터 그대로 그린다.
    // 자기 워크스페이스 둘을 만들고 끝에 지운다 — E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now().toString(36)
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const made = []
    const newSpace = async (name) => {
      const id = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name }) })).json()).workspaceId
      made.push({ id, name })
      await setWorkspacePlan(id, 'business')
      return id
    }
    const ws = await newSpace(`SS1 ${stamp}`)
    const ws2 = await newSpace(`SS1 둘째 ${stamp}`)
    const api = async (method, path, body, space = ws) => {
      const r = await fetch(`${BASE}/api/workspaces/${space}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const pageOf = async (title, where = { parentPageId: null }) => (await api('POST', '/pages', { title, ...where })).body.page.id
    const W = await pageOf(`구역 워크 ${stamp}`)
    const X = await pageOf(`구역 워크 둘 ${stamp}`)
    const P = await pageOf(`구역 개인 ${stamp}`, { privateTop: true })
    const team = (await api('POST', '/teamspaces', { name: `구역 팀 ${stamp}` })).body?.teamspace?.id
    const shots = async (name) => {
      await snap(`ss1-${name}-light.png`)
      await setDark(true)
      await snap(`ss1-${name}-dark.png`)
      await setDark(false)
    }
    const NAV = '[data-testid="sidebar-nav"]'
    const HEAD = (key) => `[data-section-toggle="${key}"]`
    const TRIG = (key) => `[data-section-menu="${key}"]`
    const BODY = (key) => `[data-section-key="${key}"] li`
    const dropCookie = () => send('Network.deleteCookies', { name: 'nc_sbs', url: BASE })
    const putCookie = (value) => send('Network.setCookie', { name: 'nc_sbs', value, domain: 'localhost', path: '/' })
    const saved = () => evaluate(`/(?:^|; )nc_sbs=([^;]*)/.exec(document.cookie)?.[1] ?? null`)
    const order = () => evaluate(`[...document.querySelectorAll('[data-testid="sidebar-scroll"] > section[data-section-key]')].map((e) => e.dataset.sectionKey).join()`)
    const expandedOf = (key) => evaluate(`document.querySelector('${HEAD(key)}')?.getAttribute('aria-expanded') ?? null`)
    const isExpanded = (key, want) => waitFor(`document.querySelector('${HEAD(key)}')?.getAttribute('aria-expanded') === '${want}'`, 8000)
    const rows = (key) => evaluate(`document.querySelectorAll('${BODY(key)}').length`)
    const focused = (sel) => waitFor(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`, 5000)
    const notice = () => evaluate(`(document.querySelector('[data-testid="sidebar-section-status"]')?.textContent ?? '').trim()`)
    const goto = async (space, page, ready = HEAD('private')) => {
      for (let waited = 0; inflightCount() > 0 && waited < 3000; waited += 50) await sleep(50)
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${BASE}/w/${space}${page === null ? '' : `/${page}`}` })
      return waitSteady(ready, 20000)
    }
    /** 단추를 누르는 키 — `text` 가 있어야 브라우저가 클릭으로 바꾼다. */
    const activate = async (name, code, vk, text) => {
      const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text, unmodifiedText: text, ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const enter = () => activate('Enter', 'Enter', 13, '\r')
    const space = () => activate(' ', 'Space', 32, ' ')
    const openMenu = async (key) => {
      await clickSelector(TRIG(key))
      return waitFor(`!!document.querySelector('[data-testid="section-menu-hide"]')`, 8000)
    }
    const choose = async (key, item) => (await openMenu(key)) && (await clickSelector(`[data-testid="section-menu-${item}"]`))
    const htmlWith = async (value, page) =>
      (await fetch(`${BASE}/w/${ws}/${page}`, { headers: { cookie: `nc_session=${session}${value === null ? '' : `; nc_sbs=${value}`}` } })).text()
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      await dropCookie()
      check('전제 — teamspace 를 만들었고 화면이 선다', typeof team === 'string' && (await goto(ws, P)) && (await goto(ws, X)))
      check('★ 기본 — 차례는 Teamspaces · 개인 · 워크스페이스 · 최근, 모두 펴져 있고 쿠키가 없다',
        (await order()) === 'teamspaces,private,workspace,recent' && (await expandedOf('private')) === 'true' && (await saved()) === null, JSON.stringify({ order: await order(), cookie: await saved() }))
      check('머리의 삼각형은 평소에 숨어 있다', (await evaluate(`getComputedStyle(document.querySelector('${HEAD('private')} [data-testid="section-chevron"]')).opacity`)) === '0')
      await shots('default')

      // ── 접기 · 새로 고침 · 서버가 그린 HTML ──
      const leftBefore = (await rect(`${HEAD('private')} span`)).x
      await clickSelector(HEAD('private'))
      check('★ 머리를 누르면 접힌다 — 줄이 DOM 에 없고 쿠키에 남는다', (await isExpanded('private', false)) && (await rows('private')) === 0 && (await saved()) === 'ftspcwr',
        JSON.stringify({ rows: await rows('private'), cookie: await saved() }))
      check('★ 접혀도 글자 자리는 밀리지 않고 삼각형이 보인다',
        (await rect(`${HEAD('private')} span`)).x === leftBefore && (await evaluate(`getComputedStyle(document.querySelector('${HEAD('private')} [data-testid="section-chevron"]')).opacity`)) === '1')
      // 연 적이 있는 페이지는 "최근" 에도 서므로 개인 구역의 HTML 만 떼어 본다
      const privateHtml = (html) => /data-section-key="private"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
      const html = await htmlWith('ftspcwr', X)
      const folded0 = privateHtml(html)
      check('★ 서버가 준 HTML 에도 접힌 구역의 줄이 없다(다른 구역의 줄은 있다)',
        /id="nav-section-private" hidden=""/.test(folded0) && !folded0.includes('data-menu-row') && html.includes(`data-menu-row="${W}"`), folded0.slice(-200))
      check('망가진 쿠키는 기본 그대로', privateHtml(await htmlWith('zzz', X)).includes(`data-menu-row="${P}"`))
      await goto(ws, X)
      check('★ 새로 고쳐도 접혀 있다', (await expandedOf('private')) === 'false' && (await rows('private')) === 0)
      await shots('collapsed')
      const renamed = `구역 개인 새 이름 ${stamp}`
      await api('PATCH', `/pages/${P}`, { title: renamed })
      await sleep(1500)
      await clickSelector(HEAD('private'))
      check('★ 펴면 접혀 있는 동안 바뀐 이름까지 최신이다', (await isExpanded('private', true)) && (await waitFor(`(document.querySelector('[data-section-key="private"]')?.textContent ?? '').includes(${JSON.stringify(renamed)})`, 20000)) && (await saved()) === null)

      // ── 지금 연 페이지가 접힌 구역 안 ──
      await putCookie('ftspcwr')
      await goto(ws, P)
      check('★ 지금 연 페이지가 접힌 구역에 있으면 저절로 펴지 않고 머리를 진하게 한다',
        (await expandedOf('private')) === 'false' && (await has(`${HEAD('private')}[data-current-inside]`)) && (await evaluate(`Number(getComputedStyle(document.querySelector('${HEAD('private')}')).fontWeight)`)) >= 600)
      check('그 페이지가 없는 구역의 머리는 진하지 않다', !(await has(`${HEAD('workspace')}[data-current-inside]`)))

      // ── 접힌 채 + ──
      await clickSelector('[data-testid="sidebar-private-add"]')
      check('★ 접힌 개인 페이지에서 + 로 만들면 구역을 편다', (await isExpanded('private', true)) && (await waitFor(`document.querySelectorAll('${BODY('private')} [data-menu-row]').length >= 2`, 15000)) && (await saved()) === null,
        JSON.stringify({ rows: await rows('private'), cookie: await saved() }))

      await clickSelector(HEAD('teamspaces'))
      const teamFolded = await isExpanded('teamspaces', false)
      await clickSelector('[data-testid="teamspace-create-open"]')
      check('★ 접힌 Teamspaces 에서 + 를 누르면 펴고 만들기 칸이 선다',
        teamFolded && (await isExpanded('teamspaces', true)) && (await waitFor(`!!document.querySelector('[data-testid="teamspace-create-form"]')`, 8000)))

      // ── 차례 ──
      await goto(ws, X)
      check('메뉴가 열리고 맨 위 구역의 "위로" 는 꺼져 있다', (await openMenu('teamspaces')) && (await evaluate(`document.querySelector('[data-testid="section-menu-up"]').disabled`)) && !(await evaluate(`document.querySelector('[data-testid="section-menu-down"]').disabled`)))
      await shots('menu')
      await key('Escape')
      await choose('private', 'up')
      check('★ "위로" — 빈 공유됨은 건너뛰고 Teamspaces 와 바뀐다 · 포커스는 그 `···` · 알린다',
        (await waitFor(`document.querySelector('[data-testid="sidebar-scroll"] > section[data-section-key]').dataset.sectionKey === 'private'`, 5000)) &&
        (await order()) === 'private,teamspaces,workspace,recent' && (await focused(TRIG('private'))) && (await notice()) === '개인 페이지를 위로 옮겼습니다',
        JSON.stringify({ order: await order(), notice: await notice() }))
      const movedCookie = await saved()
      await goto(ws, X)
      check('★ 새로 고쳐도 그 차례다', (await order()) === 'private,teamspaces,workspace,recent', await order())
      await goto(ws2, null)
      check('★ 다른 워크스페이스에서도 같은 차례다', (await order()).startsWith('private,teamspaces,workspace') && (await saved()) === movedCookie, JSON.stringify({ order: await order(), movedCookie }))
      await goto(ws, X)
      await choose('workspace', 'up')
      check('★ 워크스페이스를 올려도 "+ 새 페이지" 묶음은 그 자리를 따른다',
        (await waitFor(`document.querySelectorAll('[data-testid="sidebar-scroll"] > section[data-section-key]')[1]?.dataset.sectionKey === 'workspace'`, 5000)) &&
        (await evaluate(`document.querySelector('[data-testid="sidebar-scroll"] > section[data-section-key="workspace"]').nextElementSibling?.textContent.includes('+ 새 페이지')`)), await order())

      // ── 숨기기 · 되살리기 ──
      await dropCookie()
      await goto(ws, X)
      await choose('teamspaces', 'hide')
      const TOGGLE = '[data-testid="sidebar-hidden-toggle"]'
      check('★ 숨기면 구역이 사라지고 "숨긴 구역 1" 이 휴지통 위에 선다 · 포커스는 거기',
        (await waitFor(`!document.querySelector('[data-section-key="teamspaces"]')`, 5000)) && (await focused(TOGGLE)) &&
        (await evaluate(`document.querySelector('${TOGGLE}').textContent.includes('숨긴 구역 1')`)) &&
        (await evaluate(`!!(document.querySelector('${TOGGLE}').compareDocumentPosition(document.querySelector('[data-testid="trash-toggle"]')) & Node.DOCUMENT_POSITION_FOLLOWING)`)))
      await clickSelector(TOGGLE)
      await waitFor(`!!document.querySelector('[data-testid="sidebar-hidden-show"]')`, 8000)
      await shots('hidden')
      await clickSelector('[data-testid="sidebar-hidden-show"][data-section="teamspaces"]')
      check('★ "숨긴 구역" 에서 되살린다 · 포커스는 그 머리', (await waitFor(`!!document.querySelector('[data-section-key="teamspaces"]') && !document.querySelector('${TOGGLE}')`, 5000)) && (await focused(HEAD('teamspaces'))) && (await saved()) === null)
      for (const k of ['teamspaces', 'private', 'workspace', 'recent']) {
        await choose(k, 'hide')
        await waitFor(`!document.querySelector('[data-section-key="${k}"]')`, 5000)
      }
      check('★ 모두 숨겨도 되살리는 길이 남는다', (await order()) === '' && (await evaluate(`document.querySelector('${TOGGLE}')?.textContent.includes('숨긴 구역 4')`)), JSON.stringify({ order: await order(), cookie: await saved() }))
      check('숨겨도 "+ 새 페이지" 는 남는다', await evaluate(`[...document.querySelectorAll('${NAV} button')].some((b) => b.textContent.trim() === '+ 새 페이지')`))

      // ── 숨긴 즐겨찾기에 더하면 다시 보인다 ──
      await dropCookie()
      await api('POST', `/pages/${W}/favorite`)
      await goto(ws, X, '[data-section-toggle="favorites"]')
      await choose('favorites', 'hide')
      check('전제 — 즐겨찾기를 숨겼다', await waitFor(`!document.querySelector('[data-section-key="favorites"]')`, 5000))
      await clickUntil('button[aria-label="즐겨찾기에 넣기"]', `!!document.querySelector('[data-section-key="favorites"]')`, 3, 8000)
      check('★ 숨긴 즐겨찾기에 새로 더하면 구역이 다시 보인다', (await has(`[data-section-key="favorites"] [data-menu-row="${X}"]`)) && (await saved()) === null, String(await saved()))
      await goto(ws, X, '[data-section-toggle="favorites"]')
      await clickSelector('[data-testid="nav-count-favorites"]')
      check('★ 즐겨찾기의 메뉴 — 표시 개수 아래에 줄 · 위로 · 아래로 · 숨기기 · 포커스는 고른 개수',
        (await waitFor(`!!document.querySelector('[data-testid="nav-count-menu-favorites"] [role="separator"]') && document.activeElement?.getAttribute('aria-checked') === 'true'`, 8000)) &&
        (await has('[data-testid="nav-count-menu-favorites"] [data-testid="section-menu-hide"]')))
      await key('Escape')

      // ── 키보드 ──
      await evaluate(`document.querySelector('${HEAD('recent')}').focus()`)
      await enter()
      const byEnter = await isExpanded('recent', false)
      await space()
      check('★ 머리는 Enter 로 접고 Space 로 편다', byEnter && (await isExpanded('recent', true)), JSON.stringify({ byEnter }))
      await evaluate(`document.querySelector('${TRIG('private')}').focus()`)
      await enter()
      // 첫 항목은 차례 고르기(SS-2)의 고른 것 — 그 아래가 마지막 수정순 · 위로 · 아래로
      const opened = await waitFor(`document.activeElement?.closest('[role="menu"]') !== null && document.activeElement?.textContent === '직접 정한 차례✓'`, 8000)
      await key('ArrowDown')
      const down = await evaluate(`document.activeElement?.textContent`)
      await key('Escape')
      check('★ 메뉴 — 첫 항목에 포커스 · ↓ · Esc 는 `···` 로 돌려준다', opened && down === '마지막 수정순' && (await focused(TRIG('private'))) && !(await has('[role="menu"]')), JSON.stringify({ opened, down }))
      await enter()
      await waitFor(`document.activeElement?.textContent === '직접 정한 차례✓'`, 8000)
      await key('ArrowDown')
      await key('ArrowDown')
      await waitFor(`document.activeElement?.textContent === '위로'`, 5000)
      await enter()
      check('★ 키보드만으로 옮긴다 — 포커스가 `···` 에 남는다', (await waitFor(`document.querySelectorAll('[data-testid="sidebar-scroll"] > section[data-section-key]')[1]?.dataset.sectionKey === 'private'`, 5000)) && (await focused(TRIG('private'))), await order())

      // ── 끌다가 접힌 머리에 머무른다 ──
      await dropCookie()
      await goto(ws, X)
      await clickSelector(HEAD('private'))
      await isExpanded('private', false)
      const ROWT = (id) => `[data-tree-id="${id}"]`
      const hoverHead = async () => {
        const from = await rect(ROWT(W))
        const fx = from.x + 60
        const fy = from.y + from.h / 2
        await move(fx, fy)
        await sleep(400)
        await press(fx, fy)
        const head = await rect('[data-section-spring="private"]')
        for (let i = 1; i <= 8; i += 1) {
          await move(fx, fy + ((head.y + head.h / 2 - fy) * i) / 8, true)
          await sleep(16)
        }
        return { fx, hy: head.y + head.h / 2 }
      }
      const first = await hoverHead()
      const sprung = await waitFor(`document.querySelectorAll('${BODY('private')} [data-tree-id]').length > 0`, 5000)
      await key('Escape')
      const folded = await isExpanded('private', false)
      await release(first.fx, first.hy)
      check('★ 접힌 구역의 머리에 머물면 펴고 · 놓지 않고 끝나면 다시 접는다', sprung && folded && (await saved()) === 'ftspcwr', JSON.stringify({ sprung, folded, cookie: await saved() }))
      const second = await hoverHead()
      await waitFor(`!!document.querySelector('[data-section-key="private"] ${ROWT(P)}')`, 5000)
      const target = await rect(ROWT(P))
      for (let i = 1; i <= 8; i += 1) {
        await move(second.fx, second.hy + ((target.y + target.h * 0.9 - second.hy) * i) / 8, true)
        await sleep(16)
      }
      const zone = await evaluate(`document.querySelector('${ROWT(P)}')?.dataset.treeDrop ?? null`)
      await release(second.fx, target.y + target.h * 0.9)
      const inPrivate = `!!document.querySelector('[data-section-key="private"] ${ROWT(W)}')`
      await waitFor(`${inPrivate} || !!document.querySelector('[data-testid="tree-move-preview-confirm"]')`, 10000)
      if (await has('[data-testid="tree-move-preview-confirm"]')) await clickSelector('[data-testid="tree-move-preview-confirm"]')
      check('★ 펴진 구역에 놓으면 옮겨지고 그 구역은 펴 둔다', zone === 'after' && (await waitFor(inPrivate, 10000)) && (await expandedOf('private')) === 'true', JSON.stringify({ zone, expanded: await expandedOf('private') }))

      // ── 좁은 화면의 서랍 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await dropCookie()
      await goto(ws, X, '[data-testid="sidebar-drawer-toggle"]')
      await clickUntil('[data-testid="sidebar-drawer-toggle"]', `document.querySelector('${NAV}')?.getBoundingClientRect().width > 0`, 5, 3000)
      await waitSteady(HEAD('private'))
      await clickSelector(HEAD('private'))
      const drawerFold = await isExpanded('private', false)
      await openMenu('private')
      await waitStill('[data-testid="section-menu-up"]')
      const onTop = await evaluate(`(() => { const e = document.querySelector('[data-testid="section-menu-up"]'); const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })()`)
      await shots('drawer')
      await clickSelector('[data-testid="section-menu-up"]')
      check('★ 좁은 화면의 서랍에서도 접고 옮긴다 — 메뉴가 서랍 위에 서고 서랍은 닫히지 않는다',
        // 앞에서 W 를 즐겨찾기 해 두었다 — 개인 구역은 Teamspaces 와 바뀌어 즐겨찾기 다음에 선다
        drawerFold && onTop && (await waitFor(`document.querySelectorAll('[data-testid="sidebar-scroll"] > section[data-section-key]')[1]?.dataset.sectionKey === 'private'`, 5000)) && (await has(`${NAV}[data-drawer="open"]`)),
        JSON.stringify({ drawerFold, onTop, order: await order() }))
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── 게스트 ──
      const guest = await createUser(`구역 손님 ${stamp}`)
      // 개인 페이지를 나누면 손님에게는 "공유됨" 에 선다(워크스페이스 직속을 나누면 머리 없는 "워크스페이스 페이지" 에 선다)
      const invited = await api('POST', `/pages/${P}/guests`, { email: guest.email, level: 'comment' })
      const { createSession } = await import(new URL('../../../src/lib/auth/session.ts', import.meta.url).href)
      const { withTransaction } = await import(new URL('../../../src/lib/db/tx.ts', import.meta.url).href)
      const guestSession = await withTransaction((tx) => createSession(tx, { userId: guest.userId, authMethod: 'login_code', mfaSatisfied: false, ip: null, userAgent: 'e2e' }))
      await send('Network.setCookie', { name: 'nc_session', value: guestSession.token, domain: 'localhost', path: '/', httpOnly: true })
      await putCookie('ftspchwcr')
      check('전제 — 손님이 게스트로 들어왔다', invited.status < 300, String(invited.status))
      await goto(ws, P, HEAD('shared'))
      check('★ 게스트 — 없는 구역(개인)은 그려지지 않고 "숨긴 구역" 에도 세지 않는다',
        !(await has(TOGGLE)) && !(await has('[data-section-key="private"]')) && (await has(`[data-section-key="shared"] [data-menu-row="${P}"]`)),
        JSON.stringify({ toggle: await has(TOGGLE), order: await order() }))
      await choose('shared', 'hide')
      check('게스트도 숨기고 되살린다', (await waitFor(`!document.querySelector('[data-section-key="shared"]') && !!document.querySelector('${TOGGLE}')`, 5000)))
    } finally {
      await setDark(false).catch(() => undefined)
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true }).catch(() => undefined)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => undefined)
      await dropCookie().catch(() => undefined)
      // 열어 둔 화면이 지운 워크스페이스를 두드리지 않게 먼저 비운다
      await send('Page.navigate', { url: 'about:blank' }).catch(() => undefined)
      for (const { id, name } of made) await fetch(`${BASE}/api/workspaces/${id}`, { method: 'DELETE', headers: authed, body: JSON.stringify({ confirmName: name }) }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
