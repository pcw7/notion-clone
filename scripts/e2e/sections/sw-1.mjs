import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, clickSelector, clickUntil, evaluate, inflightCount, key, makePage, move, pagesUrl, press, rect, release,
    sectionIf, sectionThrew, send, session, snap, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('사이드바 너비 (SW-1 · F-02-03)')) { try {
    // 정본 §3.4 [보강 SW-1]. 사이드바 오른쪽 경계를 끌어 폭을 바꾼다(200~480 · 기본 256) · 쿠키 `nc_sbw` · 서버가 처음부터 그 폭으로 그린다.
    // 자기 페이지를 스스로 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 쿠키를 지운다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now().toString(36)
    const A = await makePage(`너비 시험 ${stamp} — 사이드바를 넓히면 끝까지 보이는 긴 이름의 페이지`)
    const H = '[data-testid="sidebar-resize"]'
    const NAV = '[data-testid="sidebar-nav"]'
    const width = () => evaluate(`Math.round(document.querySelector('${NAV}')?.getBoundingClientRect().width ?? -1)`)
    const mainWidth = () => evaluate(`Math.round(document.querySelector('[data-sidebar-root] > div.flex-1')?.getBoundingClientRect().width ?? -1)`)
    const widthIs = (px) => waitFor(`Math.round(document.querySelector('${NAV}')?.getBoundingClientRect().width ?? -1) === ${px}`, 5000)
    const saved = () => evaluate(`/(?:^|; )nc_sbw=([^;]*)/.exec(document.cookie)?.[1] ?? null`)
    const valueNow = () => evaluate(`document.querySelector('${H}')?.getAttribute('aria-valuenow') ?? null`)
    const dropCookie = () => send('Network.deleteCookies', { name: 'nc_sbw', url: BASE })
    const putCookie = (value) => send('Network.setCookie', { name: 'nc_sbw', value, domain: 'localhost', path: '/' })
    const goto = async () => {
      for (let waited = 0; inflightCount() > 0 && waited < 3000; waited += 50) await sleep(50)
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${A}` })
      return (await waitFor(`!!document.querySelector('${NAV}')`, 20000)) && (await waitSteady(NAV))
    }
    const grab = async () => {
      const r = await rect(H)
      return { x: r.x + r.w / 2, y: r.y + 500 }
    }
    const dragBy = async (dx, { drop = true } = {}) => {
      const p = await grab()
      await move(p.x, p.y)
      await press(p.x, p.y)
      for (let i = 1; i <= 6; i += 1) await move(p.x + (dx * i) / 6, p.y, true)
      if (drop) await release(p.x + dx, p.y)
      return p
    }
    const pressOn = async (name, code, vk) => {
      const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const htmlWith = async (value) =>
      (await fetch(`${BASE}/w/${workspaceId}/${A}`, { headers: { cookie: `nc_session=${session}${value === null ? '' : `; nc_sbw=${value}`}` } })).text()
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      await dropCookie()
      check('전제 — 페이지를 열고 손잡이가 선다', (await goto()) && (await waitSteady(H)))
      const handle = await rect(H)
      check('★ 기본 폭은 전과 같은 256px 이고 본문이 곧바로 붙는다 · 손잡이는 오른쪽 경계의 8px',
        (await width()) === 256 && (await mainWidth()) === (await evaluate(`document.querySelector('[data-sidebar-root]').clientWidth`)) - 256 &&
        handle !== null && handle.x === 255 && handle.w === 8 && (await valueNow()) === '256',
        JSON.stringify({ w: await width(), main: await mainWidth(), handle, now: await valueNow() }))

      check('페이지의 붙박이 상단 바 높이에서도 손잡이가 맨 위다',
        await evaluate(`document.elementFromPoint(258, 20) === document.querySelector('${H}')`))

      // ── 끌기 — 첫 끌기(몸을 받기 전에 놓아도 놓치지 않는다) ──
      await dragBy(100)
      check('★ 100px 끌면 356px 이 되고 쿠키에 남는다', (await widthIs(356)) && (await waitFor(`document.cookie.includes('nc_sbw=356')`, 5000)) && (await valueNow()) === '356',
        JSON.stringify({ w: await width(), cookie: await saved(), now: await valueNow() }))
      await snap('sw1-wide.png')

      await evaluate(`(() => { window.__sw1 = 0; const o = new MutationObserver((list) => { window.__sw1 += list.length }); o.observe(document.querySelector('${NAV}'), { subtree: true, childList: true, attributes: true, characterData: true }); window.__sw1o = o })()`)
      const p = await dragBy(60, { drop: false })
      const mid = {
        w: await width(),
        cookie: await saved(),
        cursor: await evaluate(`getComputedStyle(document.querySelector('${H}')).cursor`),
        dragging: await evaluate(`document.querySelector('${H}').hasAttribute('data-dragging')`),
        selection: await evaluate(`String(getSelection())`),
        mutations: await evaluate(`window.__sw1`),
      }
      check('★ 끄는 동안 폭만 따라오고 저장은 아직 · 커서는 col-resize · 글자 선택 없음', mid.w === 416 && mid.cookie === '356' && mid.cursor === 'col-resize' && mid.dragging && mid.selection === '', JSON.stringify(mid))
      check('★ 끄는 동안 사이드바의 DOM 은 하나도 바뀌지 않는다(트리를 다시 그리지 않는다)', mid.mutations === 0, JSON.stringify(mid))
      await release(p.x + 60, p.y)
      await evaluate(`window.__sw1o.disconnect()`)
      check('놓으면 그 폭을 저장한다', (await waitFor(`document.cookie.includes('nc_sbw=416')`, 5000)) && (await width()) === 416)

      await dragBy(600)
      check('★ 최대 480px 에서 멈춘다', (await widthIs(480)) && (await saved()) === '480', JSON.stringify({ w: await width(), cookie: await saved() }))
      await dragBy(-700)
      check('★ 최소 200px 에서 멈춘다(접히지 않는다)', (await widthIs(200)) && (await saved()) === '200', JSON.stringify({ w: await width(), cookie: await saved() }))
      await dragBy(120)
      await widthIs(320)

      const e = await dragBy(90, { drop: false })
      await widthIs(410)
      await key('Escape')
      const escaped = await widthIs(320)
      await release(e.x + 90, e.y)
      await sleep(200)
      check('★ 끄는 중의 Esc 는 전 폭으로 — 저장하지 않는다', escaped && (await width()) === 320 && (await saved()) === '320' && (await valueNow()) === '320',
        JSON.stringify({ escaped, w: await width(), cookie: await saved(), now: await valueNow() }))

      const c = await dragBy(40, { drop: false })
      await widthIs(360)
      await evaluate(`document.querySelector('${H}').releasePointerCapture(1)`)
      await move(c.x + 41, c.y, true)
      const lost = await waitFor(`document.cookie.includes('nc_sbw=36')`, 5000)
      await release(c.x + 41, c.y)
      check('포인터를 놓치면 마지막 폭으로 끝낸다', lost && (await width()) >= 360 && (await width()) <= 361 && !(await evaluate(`document.querySelector('${H}').hasAttribute('data-dragging')`)),
        JSON.stringify({ lost, w: await width(), cookie: await saved() }))

      // ── 새로 고침 · 서버가 그린 HTML ──
      await putCookie('356')
      await goto()
      check('새로 고쳐도 그대로다', (await widthIs(356)) && (await waitSteady(H)) && (await valueNow()) === '356', JSON.stringify({ w: await width(), now: await valueNow() }))
      check('★ 서버가 준 HTML 이 이미 그 폭이다', (await htmlWith('356')).includes('--nc-sbw:356px'))
      for (const bad of ['abc', '9999', '-300', '300.5']) {
        const html = await htmlWith(bad)
        check(`망가진 쿠키(${bad})는 기본 폭`, html.includes('data-sidebar-root') && !html.includes('--nc-sbw:'))
      }
      await putCookie('abc')
      await goto()
      check('망가진 쿠키의 화면은 256px', (await width()) === 256 && (await waitSteady(H)) && (await valueNow()) === '256', JSON.stringify({ w: await width(), now: await valueNow() }))

      // ── 키보드 ──
      await evaluate(`document.querySelector('${H}').focus()`)
      check('손잡이는 포커스를 받는다', await waitFor(`document.activeElement === document.querySelector('${H}')`, 3000))
      const step = async (name, code, vk, px) => {
        await pressOn(name, code, vk)
        const ok = (await widthIs(px)) && (await waitFor(`document.cookie.includes('nc_sbw=${px}')`, 5000)) && (await valueNow()) === String(px)
        check(`★ 키보드 ${name} → ${px}px`, ok, JSON.stringify({ w: await width(), cookie: await saved(), now: await valueNow() }))
      }
      await step('ArrowRight', 'ArrowRight', 39, 272)
      await step('ArrowLeft', 'ArrowLeft', 37, 256)
      await step('End', 'End', 35, 480)
      await step('Home', 'Home', 36, 200)
      await step('Enter', 'Enter', 13, 256)

      await step('End', 'End', 35, 480)
      const d = await grab()
      await click(d.x, d.y)
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: d.x, y: d.y, button: 'left', buttons: 1, clickCount: 2 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: d.x, y: d.y, button: 'left', buttons: 0, clickCount: 2 })
      check('★ 두 번 누르면 기본 폭(256)', (await widthIs(256)) && (await saved()) === '256', JSON.stringify({ w: await width(), cookie: await saved() }))

      // ── 접었다 펴도 그대로 ──
      await sleep(600) // 앞의 두 번 누르기와 잇따른 누르기로 세지 않게
      await dragBy(90)
      await widthIs(346)
      await clickSelector('button[aria-label="사이드바 접기"]')
      check('접으면 손잡이도 없다', await waitFor(`!document.querySelector('${NAV}') && !document.querySelector('${H}')`, 5000))
      await clickSelector('button[title^="사이드바 열기"]')
      check('★ 접었다 펴도 폭이 그대로', (await widthIs(346)) && (await waitSteady(H)) && (await valueNow()) === '346', JSON.stringify({ w: await width(), now: await valueNow() }))

      const g = await grab()
      await move(g.x, g.y)
      await snap('sw1-hover.png')
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('sw1-dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })

      // ── 좁은 화면 ──
      await putCookie('480')
      await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 900, deviceScaleFactor: 1, mobile: false })
      await goto()
      const room = await evaluate(`document.querySelector('[data-sidebar-root]').clientWidth`)
      check('★ 768px — 본문 360px 은 남기고 사이드바가 줄어든다(저장한 값은 그대로)', (await width()) === room - 360 && (await mainWidth()) === 360 && (await saved()) === '480',
        JSON.stringify({ room, w: await width(), main: await mainWidth(), cookie: await saved() }))
      await waitSteady(H)
      const n = await grab()
      await click(n.x, n.y)
      await sleep(300)
      check('줄어 있을 때 누르기만 해서는 저장한 값이 바뀌지 않는다', (await saved()) === '480' && (await width()) === room - 360)
      await dropCookie()
      await goto()
      check('768px 의 기본 폭은 256px 그대로', (await width()) === 256, String(await width()))
      await putCookie('480')
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await goto()
      const opened = await clickUntil('[data-testid="sidebar-drawer-toggle"]', `document.querySelector('${NAV}')?.getBoundingClientRect().width > 0`, 5, 3000)
      const drawerHandle = await rect(H)
      check('★ 폭 390 의 서랍은 그대로(288px) · 손잡이는 없다', opened && (await width()) === 288 && (drawerHandle === null || drawerHandle.w === 0),
        JSON.stringify({ opened, w: await width(), drawerHandle }))
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => undefined)
      await dropCookie().catch(() => undefined)
      await fetch(`${pagesUrl}/${A}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
