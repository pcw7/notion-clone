export default async function run(e2e) {
  const { BASE, check, click, clickSelector, evaluate, makePage, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('좁은 화면 — 사이드바 서랍 (10j-1 · F-12-12)')) { try {
    // 폰 폭(390)에서 — 사이드바는 숨고 "☰" 가 선다 · 누르면 덮개로 서고 뒤가 어두워진다 · 사이드바의 페이지를 누르면 옮기며 닫힌다 · Esc ·
    // 덮인 곳을 누르면 닫힌다. 넓은 화면은 그대로(☰ 가 없고 사이드바가 그 자리). 끝에 폭을 되돌린다.
    const stamp = Date.now()
    const pageA = await makePage(`서랍 가 ${stamp}`)
    const pageB = await makePage(`서랍 나 ${stamp}`)
    const NAV = '[data-testid="sidebar-nav"]'
    const TOGGLE = '[data-testid="sidebar-drawer-toggle"]'
    const BACKDROP = '[data-testid="sidebar-backdrop"]'
    const shown = (sel) => `(() => {
        const el = document.querySelector(${JSON.stringify(sel)})
        if (!el) return false
        const r = el.getBoundingClientRect()
        return getComputedStyle(el).display !== 'none' && r.width > 0 && r.height > 0
      })()`
    const navState = () => evaluate(`JSON.stringify({ nav: ${shown(NAV)}, toggle: ${shown(TOGGLE)}, backdrop: ${shown(BACKDROP)},
        position: document.querySelector(${JSON.stringify(NAV)}) ? getComputedStyle(document.querySelector(${JSON.stringify(NAV)})).position : null,
        main: Math.round(document.querySelector('main')?.getBoundingClientRect().width ?? 0), path: location.pathname, width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
        // 진단(66번 트랙 끝 판 — 전체 판에서만 ☰ 를 여덟 번 눌러도 안 열렸다): ☰ 자리의 맨 위 요소 · 열린 대화상자 · 띄움 — 무엇이 덮었는지 본다
        hit: (() => {
          const t = document.querySelector(${JSON.stringify(TOGGLE)})
          if (!t) return null
          const r = t.getBoundingClientRect()
          const h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          if (!h) return 'none'
          if (h === t || t.contains(h)) return 'toggle'
          const id = h.getAttribute('data-testid')
          const cls = typeof h.className === 'string' ? h.className.trim().split(/\\s+/).slice(0, 3).join('.') : ''
          return h.tagName.toLowerCase() + (id ? '[' + id + ']' : '') + (cls ? '.' + cls : '')
        })(),
        dialogs: document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"]').length,
        hydrated: !!document.querySelector(${JSON.stringify(TOGGLE)}) && Object.keys(document.querySelector(${JSON.stringify(TOGGLE)})).some((k) => k.startsWith('__reactProps')) })`)
    // 가로 스크롤이 없다 — 문서 폭이 보이는 폭을 넘지 않는다
    const noSideScroll = `document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1`
    // 살아나기 전의 클릭은 버려진다 — 서랍이 열릴 때까지 다시 누른다
    const openDrawer = async () => {
      for (let i = 0; i < 8 && !(await evaluate(shown(NAV))); i += 1) {
        await clickSelector(TOGGLE)
        await waitFor(shown(NAV), 2000)
      }
      return evaluate(shown(NAV))
    }
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageA}` })
      await waitFor(`document.readyState === 'complete' && !!document.querySelector('.blk-editor')`, 15000)
      check('★ 좁은 화면 — 사이드바는 숨고 ☰ 가 선다 · 본문이 화면 폭을 쓴다 · 가로 스크롤이 없다(머리의 단추가 감긴다)',
        await waitFor(`!${shown(NAV)} && ${shown(TOGGLE)} && (document.querySelector('main')?.getBoundingClientRect().width ?? 0) > 330 && ${noSideScroll}`, 5000),
        await navState())
      const opened = await openDrawer()
      check('★ ☰ 를 누르면 덮개로 선다 — 뒤가 어두워진다',
        opened && (await evaluate(shown(BACKDROP))) && JSON.parse(await navState()).position === 'fixed', await navState())
      await clickSelector(`${NAV} a[href="/w/${workspaceId}/${pageB}"]`)
      check('★ 사이드바의 페이지를 누르면 옮기고 서랍은 닫힌다',
        await waitFor(`location.pathname.endsWith(${JSON.stringify(pageB)}) && !${shown(NAV)} && !${shown(BACKDROP)}`, 10000), await navState())
      const reopened = await openDrawer()
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      check('Esc 로 닫힌다', reopened && (await waitFor(`!${shown(NAV)}`, 3000)), await navState())
      const third = await openDrawer()
      // 서랍(폭 18rem) 밖 — 보이는 폭의 오른쪽 끝 안쪽
      await click((await evaluate('document.documentElement.clientWidth')) - 20, 420)
      check('덮인 곳(서랍 밖)을 누르면 닫힌다', third && (await waitFor(`!${shown(NAV)} && !${shown(BACKDROP)}`, 3000)), await navState())
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      check('홈도 가로 스크롤이 없다', await waitFor(`document.readyState === 'complete' && !!document.querySelector('[data-testid="workspace-title"]') && ${noSideScroll}`, 15000),
        await navState())
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageA}` })
    // 디자인-3 부터 데스크톱 사이드바는 화면에 고정(`sticky`)이다 — 덮개(`fixed`)가 아니면 된다
    check('넓은 화면은 그대로 — ☰ 가 없고 사이드바가 그 자리(덮개가 아니다 · 화면에 고정)',
      await waitFor(`document.readyState === 'complete' && ${shown(NAV)} && !${shown(TOGGLE)}
          && getComputedStyle(document.querySelector(${JSON.stringify(NAV)})).position === 'sticky'`, 15000), await navState())
  } catch (thrown) { await sectionThrew(thrown) } }
}
