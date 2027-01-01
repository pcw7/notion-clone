import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, clickUntil, evaluate, has, inflightCount, key, move, press, rect, release, sectionIf,
    sectionThrew, send, setDark, snap, waitFor, waitSteady, waitStill,
  } = e2e

  if (sectionIf('사이드바 구역 정렬 (SS-2 · F-02-03)')) { try {
    // 정본 §3.4 [보강 SS-2]. 구역의 `···` 에서 "마지막 수정순" 을 고르면 맨 위 줄이 늦게 고친 것부터 선다 · 하위 페이지는 본문 순서 · 줄 사이에는
    // 끌어 놓지 못한다. 자기 워크스페이스를 만들고 끝에 지운다 — E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now().toString(36)
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const name = `SS2 ${stamp}`
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name }) })).json()).workspaceId
    await setWorkspacePlan(ws, 'business')
    const api = async (method, path, body) => {
      const r = await fetch(`${BASE}/api/workspaces/${ws}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    try {
      const pageOf = async (title, where = { parentPageId: null }) => (await api('POST', '/pages', { title: `${title} ${stamp}`, ...where })).body.page.id
      const A = await pageOf('정렬 가')
      const B = await pageOf('정렬 나')
      const C = await pageOf('정렬 다')
      const B1 = await pageOf('아래 하나', { parentPageId: B })
      const B2 = await pageOf('아래 둘', { parentPageId: B })
      const team = (await api('POST', '/teamspaces', { name: `정렬 팀 ${stamp}` })).body.teamspace.id
      const T1 = await pageOf('팀 하나', { teamspaceId: team })
      const T2 = await pageOf('팀 둘', { teamspaceId: team })
      for (const id of [A, C]) await api('POST', `/pages/${id}/favorite`)
      const rename = async (id, title) => (await api('PATCH', `/pages/${id}`, { title: `${title} ${stamp}` })).status
      const renamed = [await rename(T2, '팀 둘 고침'), await rename(C, '정렬 다 고침'), await rename(B, '정렬 나 고침')]

      const ids = { [A]: 'A', [B]: 'B', [C]: 'C', [B1]: '1', [B2]: '2', [T1]: 'T', [T2]: 'U' }
      const names = JSON.stringify(ids)
      const NAV = '[data-testid="sidebar-nav"]'
      const HEAD = (k) => `[data-section-toggle="${k}"]`
      const TRIG = (k) => `[data-section-menu="${k}"]`
      const ROW = (id) => `[data-tree-id="${id}"]`
      const NOTE = '[data-testid="sidebar-note"]'
      const REFUSED = '마지막 수정순으로 보는 구역입니다'
      const letters = (selector) => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => (${names})[e.dataset.menuRow] ?? '').join('')`)
      const top = () => letters('[data-section-key="workspace"] > div > ul > li > [data-menu-row]')
      const subs = () => letters(`${ROW(B)} + ul > li > [data-menu-row]`)
      const teamRows = () => letters('[data-testid="sidebar-teamspace"] > ul > li > [data-menu-row]')
      const favorites = () => letters('[data-section-key="favorites"] li[data-menu-row]')
      const orderIs = (selector, want, ms = 10000) =>
        waitFor(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => (${names})[e.dataset.menuRow] ?? '').join('') === '${want}'`, ms)
      const TOP = '[data-section-key="workspace"] > div > ul > li > [data-menu-row]'
      const TEAM = '[data-testid="sidebar-teamspace"] > ul > li > [data-menu-row]'
      const FAV = '[data-section-key="favorites"] li[data-menu-row]'
      const saved = () => evaluate(`/(?:^|; )nc_sbs=([^;]*)/.exec(document.cookie)?.[1] ?? null`)
      const focused = (sel) => waitFor(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`, 5000)
      const shots = async (label) => {
        await snap(`ss2-${label}-light.png`)
        await setDark(true)
        await snap(`ss2-${label}-dark.png`)
        await setDark(false)
      }
      const goto = async (ready = HEAD('workspace')) => {
        for (let waited = 0; inflightCount() > 0 && waited < 3000; waited += 50) await sleep(50)
        await send('Page.navigate', { url: 'about:blank' })
        await send('Page.navigate', { url: `${BASE}/w/${ws}/${A}` })
        return waitSteady(ready, 20000)
      }
      const openMenu = async (k) => {
        if (!(await clickUntil(TRIG(k), `!!document.querySelector('[data-testid="section-menu-hide"]')`, 5, 3000))) return false
        return waitStill('[data-testid="section-menu-hide"]')
      }
      const choose = async (k, mode) => (await openMenu(k)) && (await clickSelector(`[data-testid="section-sort-${mode}"]`))
      /** `from` 줄을 잡아 `to` 줄의 세로 `frac` 자리까지 끈다 — 손은 떼지 않는다. */
      const dragTo = async (from, to, frac) => {
        const a = await rect(from)
        const fx = a.x + 60
        const fy = a.y + a.h / 2
        await move(fx, fy)
        await sleep(300)
        await press(fx, fy)
        const b = await rect(to)
        const ty = b.y + b.h * frac
        for (let i = 1; i <= 10; i += 1) {
          await move(fx, fy + ((ty - fy) * i) / 10, true)
          await sleep(16)
        }
        return { fx, ty }
      }
      /** 끌던 것을 취소한다 — Esc 뒤에 손을 뗀다. */
      const cancel = async (at) => {
        await key('Escape')
        await release(at.fx, at.ty)
      }
      const dragging = (id) => waitFor(`document.querySelector('${ROW(id)}')?.dataset.dragging === 'true'`, 5000)
      const noLine = () => evaluate(`!document.querySelector('[data-testid="tree-drop-line"]') && !document.querySelector('[data-tree-drop]')`)

      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      await send('Network.deleteCookies', { name: 'nc_sbs', url: BASE })
      await goto()
      await evaluate(`localStorage.clear()`)
      await goto()
      await clickUntil(`${ROW(B)} button[aria-label="펼치기"]`, `!!document.querySelector('${ROW(B1)}')`, 3, 8000)
      check('전제 — 직접 정한 차례(A B C · 하위 1 2 · 팀 T U · 즐겨찾기 A C)',
        renamed.every((s) => s === 200) && (await top()) === 'ABC' && (await subs()) === '12' && (await teamRows()) === 'TU' && (await favorites()) === 'AC',
        JSON.stringify({ renamed, top: await top(), subs: await subs(), team: await teamRows(), fav: await favorites() }))

      // ── 메뉴 — 키보드로 고른다 ──
      await evaluate(`window.__ss2 = 1`)
      await openMenu('workspace')
      const radios = await evaluate(`[...document.querySelectorAll('[role="menu"] [data-testid^="section-sort-"]')].map((e) => e.getAttribute('role') + ':' + e.textContent + ':' + e.getAttribute('aria-checked')).join('|')`)
      const onChecked = await waitFor(`document.activeElement?.dataset.testid === 'section-sort-manual'`, 5000)
      await shots('menu')
      await key('ArrowDown')
      const down = await waitFor(`document.activeElement?.dataset.testid === 'section-sort-edited'`, 3000)
      check('★ 메뉴 — 차례 둘(menuitemradio) · 고른 것에 ✓ 와 포커스 · ↓',
        radios === 'menuitemradio:직접 정한 차례✓:true|menuitemradio:마지막 수정순:false' && onChecked && down, JSON.stringify({ radios, onChecked, down }))
      // Enter 로 단추를 누르려면 글자가 실려야 한다
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...enter, text: '\r' })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
      const sorted = await orderIs(TOP, 'BCA')
      check('★ 고르면 새로고침 없이 늦게 고친 것부터 · 메뉴는 닫히고 포커스는 `···`',
        sorted && (await focused(TRIG('workspace'))) && !(await has('[role="menu"]')) && (await evaluate(`window.__ss2 === 1`)) && (await saved()) === 'ftspwer',
        JSON.stringify({ top: await top(), cookie: await saved() }))
      const { nodes } = await send('Accessibility.getPartialAXTree', {
        objectId: (await send('Runtime.evaluate', { expression: `document.querySelector('${HEAD('workspace')}')` })).result.objectId,
        fetchRelatives: false,
      })
      check('★ 머리의 title · 접근성 설명이 "마지막 수정순" · 다른 구역의 머리에는 없다',
        nodes[0]?.description?.value === '마지막 수정순' && (await evaluate(`document.querySelector('${HEAD('workspace')}').title === '마지막 수정순' && !document.querySelector('${HEAD('private')}').hasAttribute('title')`)),
        JSON.stringify(nodes[0]?.description ?? null))
      check('★ 하위 페이지는 본문 순서 그대로', (await subs()) === '12', await subs())

      await goto()
      await waitFor(`!!document.querySelector('${ROW(B2)}')`, 8000)
      check('★ 새로고침해도 서버가 그 차례로 그린다', (await top()) === 'BCA' && (await subs()) === '12' && (await teamRows()) === 'TU', JSON.stringify({ top: await top(), subs: await subs() }))

      // ── 트리 신호로 다시 읽을 때도 같은 규칙 ──
      await rename(A, '정렬 가 고침')
      check('★ 누가 고쳐 트리를 다시 받으면 그 차례로(묻기의 답도 늘어놓는다)', await orderIs(TOP, 'ABC', 20000) && (await rename(C, '정렬 다 또')) === 200 && (await orderIs(TOP, 'CAB', 20000)), await top())
      await shots('sorted')

      // ── 끌기 ──
      // C A B 에서 B 를 C 의 앞으로 — 직접 정한 차례라면 놓을 수 있는 자리다
      const between = await dragTo(ROW(B), ROW(C), 0.1)
      const started = await dragging(B)
      const quiet = await noLine()
      await release(between.fx, between.ty)
      await sleep(600)
      check('★ 맨 위 줄 사이에는 표시선이 서지 않고 놓아도 그대로', started && quiet && (await top()) === 'CAB', JSON.stringify({ started, quiet, top: await top() }))
      const inside = await dragTo(ROW(A), ROW(C), 0.5)
      const ring = await waitFor(`document.querySelector('${ROW(C)}')?.dataset.treeDrop === 'inside'`, 5000)
      await cancel(inside)
      const child = await dragTo(ROW(B1), ROW(B2), 0.9)
      const childLine = await waitFor(`!!document.querySelector('${ROW(B2)} [data-testid="tree-drop-line"]')`, 5000)
      await cancel(child)
      check('★ "안으로" 는 되고 · 하위 줄 사이의 선은 전과 같다', ring && childLine, JSON.stringify({ ring, childLine }))
      await evaluate(`document.querySelector('${ROW(A)} a').focus()`)
      await key('ArrowUp', 1)
      check('★ Alt+↑ 는 거부하고 까닭을 말한다', (await waitFor(`document.querySelector('${NOTE}')?.textContent === '${REFUSED}'`, 5000)) && (await top()) === 'CAB', await top())

      // ── 되돌리기 ──
      await choose('workspace', 'manual')
      const back = await orderIs(TOP, 'ABC')
      check('★ "직접 정한 차례" 로 되돌리면 원래 차례 · 쿠키 · 알림을 지운다', back && (await saved()) === null && !(await has(NOTE)), JSON.stringify({ top: await top(), cookie: await saved() }))
      const again = await dragTo(ROW(C), ROW(A), 0.1)
      const line = await waitFor(`!!document.querySelector('${ROW(A)} [data-testid="tree-drop-line"]')`, 5000)
      await cancel(again)
      check('되돌리면 줄 사이 선이 다시 선다', line)

      // ── teamspace 안 · 즐겨찾기 ──
      await rename(T2, '팀 둘 또')
      await choose('teamspaces', 'edited')
      check('★ teamspace 의 맨 위 페이지도 늦게 고친 것부터', await orderIs(TEAM, 'UT'), await teamRows())
      await choose('favorites', 'edited')
      check('★ 즐겨찾기 — 늦게 고친 것부터(C 를 A 보다 늦게 고쳤다)', await orderIs(FAV, 'CA'), await favorites())
      const fav = (id) => `[data-section-key="favorites"] li[data-menu-row="${id}"] a`
      const drag = await dragTo(fav(A), fav(C), 0.1)
      const favQuiet = await evaluate(`!document.querySelector('[data-testid="nav-drop-line"]') && !document.querySelector('[data-section-key="favorites"] [data-nav-id]')`)
      await release(drag.fx, drag.ty)
      await evaluate(`document.querySelector('${fav(A)}').focus()`)
      await key('ArrowUp', 1)
      check('★ 즐겨찾기 — 끌 수 없고 Alt+↑ 는 까닭을 말한다',
        favQuiet && (await waitFor(`document.querySelector('${NOTE}')?.textContent === '${REFUSED}'`, 5000)) && (await favorites()) === 'CA', JSON.stringify({ favQuiet, fav: await favorites() }))
      await openMenu('recent')
      const recentMenu = await evaluate(`!!document.querySelector('[data-testid="nav-count-menu-recent"]') && !document.querySelector('[data-testid^="section-sort-"]')`)
      await key('Escape')
      check('★ 최근의 메뉴에는 차례 고르기가 없다', recentMenu)

      // ── 좁은 화면 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await goto('[data-testid="sidebar-drawer-toggle"]')
      await clickUntil('[data-testid="sidebar-drawer-toggle"]', `document.querySelector('${NAV}')?.getBoundingClientRect().width > 0`, 5, 3000)
      await waitSteady(HEAD('workspace'))
      await openMenu('teamspaces')
      const fits = await evaluate(`(() => { const r = document.querySelector('[role="menu"]').getBoundingClientRect(); return r.left >= 0 && r.right <= 375 })()`)
      await shots('narrow-menu')
      await key('Escape')
      await shots('narrow-sorted')
      check('★ 375px 에서 메뉴가 넘치지 않는다', fits)
    } finally {
      await setDark(false).catch(() => undefined)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => undefined)
      await send('Network.deleteCookies', { name: 'nc_sbs', url: BASE }).catch(() => undefined)
      // 열어 둔 화면이 지운 워크스페이스를 두드리지 않게 먼저 비운다
      await send('Page.navigate', { url: 'about:blank' }).catch(() => undefined)
      await fetch(`${BASE}/api/workspaces/${ws}`, { method: 'DELETE', headers: authed, body: JSON.stringify({ confirmName: name }) }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
