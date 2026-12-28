export default async function run(e2e) {
  const { BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('좁은 화면의 설정 (SV-1 · F-17-12 · F-12-12)')) { try {
    // 폰 폭(375)에서 설정 화면 — 본문이 읽힐 폭을 갖고 · 내비는 접힌 단추 하나 · 소유자에게 보이는 모든 절이 화면 안에 선다. 끝에 폭을 되돌린다.
    const NAV_TOGGLE = '[data-testid="settings-nav-toggle"]'
    const NAV_LIST = '[data-testid="settings-nav"] h2'
    const settingsUrl = (s) => `${BASE}/w/${workspaceId}/settings${s ? `?s=${s}` : ''}`
    const ready = `document.readyState === 'complete' && !!document.querySelector('[data-testid="settings-title"]') && !!document.querySelector(${JSON.stringify(NAV_TOGGLE)})`
    const pause = (ms) => new Promise((r) => setTimeout(r, ms))
    // 보이는가(자신 · 조상 모두 display/visibility 로 감춰지지 않고 폭이 있다)
    const visibleFn = `const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) return false
        for (let p = el; p; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.display === 'none' || cs.visibility === 'hidden') return false } return true }`
    const noSideScroll = `document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1`
    // 화면 밖의 조작 요소 — 보이는 단추 · 입력칸 · 고르개 · 링크 중 화면 폭을 벗어났는데 가로로 굴러가는 상자(조상의 overflow-x)도 아닌 것의 이름
    const outside = `JSON.stringify((() => {
        ${visibleFn}
        const cw = document.documentElement.clientWidth
        const bad = []
        for (const el of document.querySelectorAll('main button, main input, main select, main textarea, main a[href], main [role="combobox"], main [role="switch"]')) {
          if (!vis(el)) continue
          const r = el.getBoundingClientRect()
          if (r.left >= -1 && r.right <= cw + 1) continue
          let scroller = false
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            const ox = getComputedStyle(p).overflowX
            const pr = p.getBoundingClientRect()
            // 굴러가는 상자만이다 — hidden 은 잘린 것이라 누를 수 없다
            if ((ox === 'auto' || ox === 'scroll') && pr.left >= -1 && pr.right <= cw + 1) { scroller = true; break }
          }
          if (!scroller) bad.push((el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.tagName + ':' + (el.textContent ?? '').trim().slice(0, 12)) + '@' + Math.round(r.left) + '-' + Math.round(r.right))
        }
        return bad.slice(0, 8)
      })())`
    // 세로로 꺾이는 글 — 글자가 든 요소가 3줄 이상인데 줄마다 평균 2.5자 미만(이름 · 설명 · 단추가 나란해 짓눌린 줄)
    const crushed = `JSON.stringify((() => {
        ${visibleFn}
        const bad = []
        for (const el of document.querySelectorAll('main *')) {
          const texts = [...el.childNodes].filter((n) => n.nodeType === 3)
          const own = texts.map((n) => n.textContent.replace(/\\s+/g, '')).join('')
          if (own.length < 4 || !vis(el)) continue
          // 글자 자체가 차지한 줄 수(칸 · 상자의 높이가 아니라 글의 사각형들의 서로 다른 윗선)
          const tops = new Set()
          for (const n of texts) { const rg = document.createRange(); rg.selectNodeContents(n); for (const q of rg.getClientRects()) if (q.width > 0) tops.add(Math.round(q.top / 4)) }
          const lines = tops.size
          if (lines >= 3 && own.length / lines < 2.5) bad.push(el.tagName + '.' + String(el.className).slice(0, 24) + ':' + own.slice(0, 8) + ' ' + Math.round(el.getBoundingClientRect().width) + 'x' + lines)
        }
        return bad.slice(0, 8)
      })())`
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: settingsUrl('') })
      check('좁은 화면의 설정 — 화면이 선다', await waitFor(ready, 15000), await evaluate('location.href'))
      // 본문(제목을 품은 절)이 읽을 폭을 갖는다 — 전에는 내비 176 + 간격 40 + 여백 48 이 가로를 먹어 111px 남았다
      const bodyW = await evaluate(`document.querySelector('[data-testid="settings-title"]').closest('section').getBoundingClientRect().width`)
      check('375 — 본문 절의 폭이 320px 이상', bodyW >= 320, String(bodyW))
      // 내비 목록은 접혀 보이지 않고 · 단추에 지금 절의 이름이 선다 · 단추는 ☰(왼쪽 위 서랍 단추)와 겹치지 않는다
      const folded = await evaluate(`(() => { ${visibleFn}
          const links = [...document.querySelectorAll('[data-testid="settings-nav-link"]')]
          const t = document.querySelector(${JSON.stringify(NAV_TOGGLE)}), drawer = document.querySelector('[data-testid="sidebar-drawer-toggle"]')
          const a = t.getBoundingClientRect(), b = drawer?.getBoundingClientRect()
          return { shown: links.filter(vis).length, total: links.length, expanded: t.getAttribute('aria-expanded'), controls: t.getAttribute('aria-controls'),
            label: t.textContent.trim(), title: document.querySelector('[data-testid="settings-title"]').textContent.trim(), toggleVisible: vis(t),
            overlap: !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
            controlled: !!document.getElementById(t.getAttribute('aria-controls') ?? '') } })()`)
      check('375 — 내비 목록은 접혀 보이지 않고(DOM 은 하나) 단추가 선다',
        folded.shown === 0 && folded.total > 0 && folded.toggleVisible && folded.expanded === 'false' && folded.controlled, JSON.stringify(folded))
      check('375 — 단추에 지금 절의 이름이 선다 · ☰ 와 겹치지 않는다', folded.label.includes(folded.title) && !folded.overlap, JSON.stringify(folded))
      // 단추 → 펼쳐지고 → 다른 절을 누르면 그 절로 가고 접힌다
      await clickSelector(NAV_TOGGLE)
      const opened = await waitFor(`document.querySelector(${JSON.stringify(NAV_TOGGLE)}).getAttribute('aria-expanded') === 'true' && [...document.querySelectorAll('[data-testid="settings-nav-link"]')].every((a) => a.getBoundingClientRect().width > 0)`, 5000)
      check('375 — 단추를 누르면 목록이 펼쳐진다', opened, await evaluate(`document.querySelector(${JSON.stringify(NAV_TOGGLE)}).getAttribute('aria-expanded')`))
      const sections = await evaluate(`[...document.querySelectorAll('[data-testid="settings-nav-link"]')].map((a) => a.dataset.section)`)
      const firstId = await evaluate(`document.querySelector('[data-testid="settings-nav-link"][aria-current="page"]').dataset.section`)
      const target = sections.find((s) => s !== firstId)
      await clickSelector(`[data-testid="settings-nav-link"][data-section="${target}"]`)
      const went = await waitFor(`document.querySelector('[data-testid="settings-nav-link"][aria-current="page"]')?.dataset.section === ${JSON.stringify(target)}
          && document.querySelector(${JSON.stringify(NAV_TOGGLE)}).getAttribute('aria-expanded') === 'false'
          && [...document.querySelectorAll('[data-testid="settings-nav-link"]')].every((a) => a.getBoundingClientRect().width === 0)
          && document.querySelector(${JSON.stringify(NAV_TOGGLE)}).textContent.includes(document.querySelector('[data-testid="settings-title"]').textContent.trim())`, 15000)
      check('375 — 다른 절을 누르면 그 절로 가고 접힌다(단추 글자도 따라 바뀐다)', went, await evaluate('location.href'))
      // Esc 로 접히고 포커스가 단추로 온다
      await clickSelector(NAV_TOGGLE)
      await waitFor(`document.querySelector(${JSON.stringify(NAV_TOGGLE)}).getAttribute('aria-expanded') === 'true'`, 5000)
      await evaluate(`document.querySelector('[data-testid="settings-nav-link"]').focus()`)
      await key('Escape')
      const esc = await waitFor(`document.querySelector(${JSON.stringify(NAV_TOGGLE)}).getAttribute('aria-expanded') === 'false' && document.activeElement === document.querySelector(${JSON.stringify(NAV_TOGGLE)})`, 5000)
      check('375 — Esc 로 접히고 포커스가 단추로 온다', esc, await evaluate(`document.querySelector(${JSON.stringify(NAV_TOGGLE)}).getAttribute('aria-expanded') + ' ' + (document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName)`))
      // 태블릿(768) — 사이드바(256)가 함께 서는 폭. 여기서 내비까지 왼쪽에 서면 본문이 248px 만 남는다
      await send('Emulation.setDeviceMetricsOverride', { width: 768, height: 1024, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: settingsUrl('') })
      await waitFor(ready, 15000)
      const tabletW = await evaluate(`document.querySelector('[data-testid="settings-title"]').closest('section').getBoundingClientRect().width`)
      check('768 — 사이드바가 함께 서도 본문 절의 폭이 400px 이상', tabletW >= 400, String(tabletW))
      // 소유자에게 보이는 모든 절 — 폭마다 하나씩 연다
      const problems = []
      for (const width of [768, 375, 280]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 812, deviceScaleFactor: 1, mobile: false })
        for (const id of sections) {
          await send('Page.navigate', { url: settingsUrl(id) })
          await waitFor(`${ready} && document.querySelector('[data-testid="settings-nav-link"][aria-current="page"]')?.dataset.section === ${JSON.stringify(id)}`, 15000)
          await pause(900) // 지연 로드 패널이 선다
          if (!(await evaluate(noSideScroll))) problems.push(`${width} ${id}: 가로 스크롤 ${await evaluate('document.documentElement.scrollWidth')}`)
          const out = JSON.parse(await evaluate(outside))
          if (out.length > 0) problems.push(`${width} ${id}: 화면 밖 ${out.join(', ')}`)
          const crush = JSON.parse(await evaluate(crushed))
          if (crush.length > 0) problems.push(`${width} ${id}: 세로로 꺾임 ${crush.join(', ')}`)
        }
      }
      check(`768 · 375 · 280 — 모든 절(${sections.length}개)이 가로 스크롤 없이 · 조작 요소가 화면 안(또는 굴러가는 상자 안)에 · 글이 세로로 꺾이지 않고 선다`, problems.length === 0, problems.join(' | '))
      // 넓은 화면은 그대로 — 단추가 숨고 내비가 왼쪽 176px
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: settingsUrl('') })
      await waitFor(ready, 15000)
      const wide = await evaluate(`(() => { ${visibleFn}
          const nav = document.querySelector('[data-testid="settings-nav"]').getBoundingClientRect()
          const main = document.querySelector('[data-testid="settings-title"]').closest('section').getBoundingClientRect()
          const links = [...document.querySelectorAll('[data-testid="settings-nav-link"]')]
          return { toggle: vis(document.querySelector(${JSON.stringify(NAV_TOGGLE)})), navW: Math.round(nav.width), navLeft: Math.round(nav.left), navRight: Math.round(nav.right),
            mainLeft: Math.round(main.left), allShown: links.every(vis), heads: document.querySelectorAll(${JSON.stringify(NAV_LIST)}).length } })()`)
      check('1280 — 단추가 숨고 내비가 왼쪽에 지금 자리 · 폭(176)으로 선다', !wide.toggle && wide.navW === 176 && wide.allShown && wide.mainLeft >= wide.navRight && wide.heads > 0, JSON.stringify(wide))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
