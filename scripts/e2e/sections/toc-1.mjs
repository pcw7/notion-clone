import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, backToBaseline, BASE, callJson, check, click, clickSelector, evaluate, key, line, MOD, move, openTab, pageMentionRun,
    press, pressEnter, release, saveBody, sectionIf, sectionThrew, send, setDark, snap, textRun, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('떠 있는 목차 (TOC-1 · F-01-16)')) { try {
    // 정본 §3.4 [보강 TOC-1] — 제목이 둘 이상이면 오른쪽 가장자리에 가로줄이 서고, 올리면 목록이 펼쳐진다. 자기 데이터를 스스로 만든다.
    const stamp = Date.now()
    const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const block = (type, text = '', children = []) => ({ id: randomUUID(), type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children })
    const filler = (n, tag) => Array.from({ length: n }, (_, i) => block('paragraph', `${tag} 문단 ${i + 1} — 굴릴 만큼 길게 채운다.`))
    const NAV = '[data-testid="floating-outline"]'
    const LINK = `${NAV} a`
    const shownNav = `(document.querySelector('${NAV}')?.getClientRects().length ?? 0) > 0`
    const texts = () => evaluate(`[...document.querySelectorAll('${LINK}')].map((a) => a.textContent).join(',')`)
    const currentText = () => evaluate(`JSON.stringify([...document.querySelectorAll('${LINK}[aria-current="location"]')].map((a) => a.textContent))`)
    const isOpen = () => evaluate(`document.querySelector('${NAV}')?.hasAttribute('data-open') ?? false`)
    const opacity = (nav = NAV) => evaluate(`getComputedStyle(document.querySelector('${nav} .toc-float-card')).opacity`)
    const center = (selector) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null })()`)
    const hover = async (selector) => {
      const at = await center(selector)
      await move(at.x, at.y)
    }
    const away = () => move(5, 300)
    const scrollTo = (id) => evaluate(`document.querySelector('[data-block-id="${id}"]')?.scrollIntoView({ block: 'start' }) ?? null`)
    const linkTo = (id) => `${LINK}[href="#${id}"]`
    const clickLink = async (selector) => {
      const at = await center(selector)
      await move(at.x, at.y)
      await press(at.x, at.y)
      await release(at.x, at.y)
    }
    const contrast = () => evaluate(`(() => {
        const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1
        const g = canvas.getContext('2d', { willReadFrequently: true })
        const rgb = (color) => { g.clearRect(0, 0, 1, 1); g.fillStyle = color; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3) }
        const lum = (c) => { const [r, gg, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * gg + 0.0722 * b }
        const card = document.querySelector('.toc-float-card')
        const bg = lum(rgb(getComputedStyle(card).backgroundColor))
        return Math.min(...[...card.querySelectorAll('a')].map((a) => { const fg = lum(rgb(getComputedStyle(a).color)); return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) }))
      })()`)

    await viewport(1280, 900)
    // ── 제목 하나 → 둘 ──
    const one = (await callJson('POST', '/pages', { title: `떠 있는 목차 하나 ${stamp}` }))?.page?.id
    const last = block('paragraph', '끝 문단')
    await saveBody(one, { blocks: [block('heading_1', '혼자인 제목'), ...filler(3, '짧은'), last] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${one}` })
    await waitFor(`!!document.querySelector('.blk-editor [data-block-id="${last.id}"]')`, 15000)
    await waitFor(`!!document.querySelector('[data-online="true"]')`, 15000)
    await sleep(600)
    check('★ 제목이 하나면 떠 있는 목차가 없다', !(await evaluate(`!!document.querySelector('${NAV}')`)))
    const tail = await line(last.id)
    await click(tail.x + tail.w - 2, tail.y + tail.h / 2)
    await sleep(80)
    await key('End')
    await key('Enter')
    await typeText('#')
    await typeText('#')
    await typeText(' ')
    await typeText('나중 제목')
    check('★ 둘째 제목을 치면 선다 — 두 줄 · 목록', await waitFor(`document.querySelectorAll('${NAV} .toc-float-lines > span').length === 2 && ${shownNav}`, 8000)
      && (await texts()) === '혼자인 제목,나중 제목', String(await texts()))
    check('글을 치는 동안 저절로 펼쳐지지 않는다', !(await isOpen()) && (await opacity()) === '0')

    // ── 긴 페이지 ──
    const page = (await callJson('POST', '/pages', { title: `떠 있는 목차 ${stamp}` }))?.page?.id
    const h = {
      first: block('heading_1', '첫째'), second: block('heading_2', '둘째'), deep: block('heading_3', '깊은 곳'), third: block('heading_1', '셋째'),
      hidden: block('heading_2', '토글 속 제목'),
    }
    const toggle = block('toggle', '접어 둔 토글', [block('paragraph', '토글 첫 줄'), h.hidden])
    await saveBody(page, { blocks: [h.first, ...filler(30, '첫째'), h.second, ...filler(30, '둘째'), h.deep, ...filler(10, '깊은'), toggle, ...filler(10, '뒤'), h.third, ...filler(30, '셋째')] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`document.querySelectorAll('${LINK}').length === 5`, 15000)
    await waitFor(`!!document.querySelector('[data-online="true"]')`, 15000)
    await waitHydrated(LINK)
    check('★ 제목 다섯 — 문서 차례로(접힌 토글 안도) · 이름이 "페이지 목차" 인 nav', (await texts()) === '첫째,둘째,깊은 곳,토글 속 제목,셋째'
      && await evaluate(`document.querySelector('${NAV}').tagName === 'NAV' && document.querySelector('${NAV}').getAttribute('aria-label') === '페이지 목차'`), String(await texts()))
    const shape = await evaluate(`(() => { const nav = document.querySelector('${NAV}'); const r = nav.getBoundingClientRect()
        return { widths: [...nav.querySelectorAll('.toc-float-lines > span')].map((s) => s.getBoundingClientRect().width).join(), heights: [...new Set([...nav.querySelectorAll('.toc-float-lines > span')].map((s) => s.getBoundingClientRect().height))].join(),
          right: document.documentElement.clientWidth - r.right, middle: r.top + r.height / 2, half: innerHeight / 2 } })()`)
    check('★ 접힌 모양 — 들여쓰기마다 16 · 12 · 8px 의 2px 줄 · 오른쪽에서 12px · 창 높이의 가운데 · 카드는 투명',
      shape.widths === '16,12,8,12,16' && shape.heights === '2' && Math.abs(shape.right - 12) <= 1 && Math.abs(shape.middle - shape.half) <= 2 && (await opacity()) === '0', JSON.stringify(shape))
    await snap('closed-light.png')
    await setDark(true)
    await snap('closed-dark.png')
    await setDark(false)

    // ── 지금 위치 ──
    await scrollTo(h.second.id)
    check('★ 둘째까지 굴리면 "둘째" 만 지금 위치 · 가로줄도', await waitFor(`JSON.stringify([...document.querySelectorAll('${LINK}[aria-current="location"]')].map((a) => a.textContent)) === '["둘째"]' && [...document.querySelectorAll('${NAV} .toc-float-lines > span')].findIndex((s) => s.hasAttribute('data-current')) === 1`, 5000), await currentText())
    await scrollTo(h.third.id)
    check('★ 셋째까지 굴리면 "셋째"', await waitFor(`JSON.stringify([...document.querySelectorAll('${LINK}[aria-current="location"]')].map((a) => a.textContent)) === '["셋째"]'`, 5000), await currentText())
    await scrollTo(h.first.id)

    // ── 펼치기 · 접기 ──
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
    await hover(`${NAV} .toc-float-lines`)
    const opened = await waitFor(`document.querySelector('${NAV}').hasAttribute('data-open') && getComputedStyle(document.querySelector('${NAV} .toc-float-card')).opacity === '1'`, 3000)
    const card = await evaluate(`(() => { const c = document.querySelector('${NAV} .toc-float-card'); const r = c.getBoundingClientRect(); const a = c.querySelector('a'); const s = getComputedStyle(a)
        return { w: r.width, maxH: getComputedStyle(c).maxHeight, pad: [...c.querySelectorAll('a')].map((x) => getComputedStyle(x).paddingLeft).join(), wrap: s.whiteSpace, ellipsis: s.textOverflow, title: a.title, motion: getComputedStyle(c).transitionDuration } })()`)
    check('★ 올리면 펼쳐진다 — 폭 240 · 높이 창의 60% 까지 · 12px 씩 들여쓰기 · 한 줄 · title', opened && card.w === 240 && card.maxH === '540px'
      && card.pad === '8px,20px,32px,20px,8px' && card.wrap === 'nowrap' && card.ellipsis === 'ellipsis' && card.title === '첫째' && card.motion === '0.1s', JSON.stringify(card))
    await snap('open-light.png')
    const lightContrast = await contrast()
    await setDark(true)
    await sleep(200)
    const darkContrast = await contrast()
    await snap('open-dark.png')
    await setDark(false)
    await send('Emulation.setEmulatedMedia', { features: [] })
    check('★ 카드 글자의 대비 4.5:1 — 밝은 · 어두운', lightContrast >= 4.5 && darkContrast >= 4.5, JSON.stringify({ lightContrast, darkContrast }))
    await away()
    check('★ 마우스가 나가면 접힌다', await waitFor(`!document.querySelector('${NAV}').hasAttribute('data-open')`, 3000))

    // ── 누르기 ──
    await hover(`${NAV} .toc-float-lines`)
    await waitFor(`getComputedStyle(document.querySelector('${NAV} .toc-float-card')).opacity === '1'`, 3000)
    await clickLink(linkTo(h.third.id))
    const top = (id) => evaluate(`Math.round(document.querySelector('[data-block-id="${id}"]')?.getBoundingClientRect().top ?? -9999)`)
    const arrived = await waitFor(`location.hash === '#${h.third.id}' && Math.abs(document.querySelector('[data-block-id="${h.third.id}"]').getBoundingClientRect().top) < 200`, 8000)
    check('★ 누르면 그 제목으로 · 주소의 해시 · 카드는 펼친 채', arrived && await isOpen(), JSON.stringify({ hash: await evaluate('location.hash'), top: await top(h.third.id), open: await isOpen() }))
    await away()

    const hiddenBlock = `document.querySelector('[data-block-id="${h.hidden.id}"]').getClientRects().length`
    if (await evaluate(`${hiddenBlock} > 0`)) await clickSelector(`[data-block-id="${toggle.id}"] .blk-toggle-arrow`)
    check('전제 — 토글을 접어 안의 제목이 그려지지 않는다', await waitFor(`${hiddenBlock} === 0`, 3000))
    await scrollTo(h.first.id)
    await hover(`${NAV} .toc-float-lines`)
    await waitFor(`getComputedStyle(document.querySelector('${NAV} .toc-float-card')).opacity === '1'`, 3000)
    await clickLink(linkTo(h.hidden.id))
    check('★ 접힌 토글 안의 제목을 누르면 펼치고 간다', await waitFor(`${hiddenBlock} > 0 && location.hash === '#${h.hidden.id}' && Math.abs(document.querySelector('[data-block-id="${h.hidden.id}"]').getBoundingClientRect().top) < 200`, 8000),
      JSON.stringify({ hash: await evaluate('location.hash'), top: await top(h.hidden.id) }))
    await away()

    // ── 제목 고치기 ──
    await scrollTo(h.first.id)
    await sleep(600)
    const firstLine = await line(h.first.id)
    // 글자 오른쪽의 빈 자리를 눌러 끝에 선다 — 앞을 누르고 End 를 치면 느린 CPU 에서 캐럿이 잡히기 전에 키가 가 앞에 쳐졌다
    await click(firstLine.x + firstLine.w - 2, firstLine.y + firstLine.h / 2)
    await sleep(80)
    await key('End')
    await typeText(' 고침')
    check('★ 제목을 고치면 카드의 글자가 바뀐다', await waitFor(`document.querySelector('${LINK}')?.textContent === '첫째 고침'`, 8000), String(await texts()))

    // ── 키보드 ──
    const focusInfo = () => evaluate(`(() => { const a = document.activeElement; return a?.closest('${NAV}') ? a.textContent : null })()`)
    const tabbable = () => evaluate(`document.querySelectorAll('${LINK}[tabindex="0"]').length`)
    check('★ 탭 자리는 하나(로빙)', (await tabbable()) === 1 && await evaluate(`document.querySelectorAll('${NAV} [tabindex="-1"]').length === 4`))
    await evaluate(`document.querySelector('${LINK}[tabindex="0"]').focus({ preventScroll: true })`)
    check('★ 키보드 포커스가 들어오면 펼친다', await waitFor(`document.querySelector('${NAV}').hasAttribute('data-open')`, 3000))
    await key('Home')
    const k1 = await waitFor(`document.activeElement === document.querySelectorAll('${LINK}')[0]`, 2000)
    await key('ArrowDown')
    const k2 = await waitFor(`document.activeElement === document.querySelectorAll('${LINK}')[1]`, 2000)
    await key('End')
    const k3 = await waitFor(`document.activeElement === document.querySelectorAll('${LINK}')[4]`, 2000)
    await key('ArrowDown')
    const k4 = await waitFor(`document.activeElement === document.querySelectorAll('${LINK}')[0]`, 2000)
    await key('ArrowUp')
    const k5 = await waitFor(`document.activeElement === document.querySelectorAll('${LINK}')[4]`, 2000)
    check('★ Home · ↓ · End · ↓(처음으로) · ↑(끝으로) · 탭 자리도 따라간다', k1 && k2 && k3 && k4 && k5 && (await tabbable()) === 1
      && await evaluate(`document.activeElement.tabIndex === 0`), JSON.stringify({ k1, k2, k3, k4, k5, at: await focusInfo() }))
    await pressEnter()
    check('★ Enter 로 간다 — 카드는 펼친 채', await waitFor(`location.hash === '#${h.third.id}' && Math.abs(document.querySelector('[data-block-id="${h.third.id}"]').getBoundingClientRect().top) < 200`, 8000) && await isOpen(),
      JSON.stringify({ hash: await evaluate('location.hash'), at: await focusInfo(), open: await isOpen() }))
    await key('Escape')
    check('★ Esc — 접고 포커스를 본문 편집기로', await waitFor(`!document.querySelector('${NAV}').hasAttribute('data-open') && document.activeElement?.classList.contains('ProseMirror')`, 3000),
      String(await evaluate(`document.activeElement?.tagName + ' ' + document.activeElement?.className`)))

    // ── 좁은 창 ──
    await viewport(900, 900)
    check('★ 좁은 창(본문 여백 40px 미만)에는 보이지 않는다', await waitFor(`!(${shownNav})`, 3000))
    await viewport(390, 844)
    check('휴대폰 폭에도 없다', await waitFor(`!(${shownNav})`, 3000))
    await viewport(1280, 900)
    check('다시 넓히면 보인다', await waitFor(shownNav, 3000))

    // ── 뜬 것 아래 ──
    await viewport(1280, 260)
    await scrollTo(h.first.id)
    await waitHydrated('[data-testid="comment-panel-toggle"]')
    await clickSelector('[data-testid="comment-panel-toggle"]')
    await waitFor(`!!document.querySelector('[role="dialog"][aria-label="코멘트"]')`, 8000)
    await sleep(300)
    // 패널은 머리 단추 아래라 접힌 줄까지는 닿지 않는다 — 펼친 카드(폭 240)와 겹치는 자리에서 누가 위인가를 본다
    await hover(`${NAV} .toc-float-lines`)
    await waitFor(`getComputedStyle(document.querySelector('${NAV} .toc-float-card')).opacity === '1'`, 3000)
    const under = await evaluate(`(() => { const card = document.querySelector('${NAV} .toc-float-card').getBoundingClientRect()
        const panel = document.querySelector('[role="dialog"][aria-label="코멘트"]'); const p = panel.getBoundingClientRect()
        const x = Math.max(card.left, p.left) + 8; const y = (Math.max(card.top, p.top) + Math.min(card.bottom, p.bottom)) / 2
        const hit = document.elementFromPoint(x, y)
        return { overlap: x < Math.min(card.right, p.right) && Math.max(card.top, p.top) < Math.min(card.bottom, p.bottom), onPanel: panel.contains(hit), x, y, p: [p.left, p.top, p.right, p.bottom].map(Math.round) } })()`)
    check('★ 코멘트 패널이 열리면 펼친 카드가 그 아래에 깔린다(elementFromPoint)', under.overlap && under.onPanel, JSON.stringify(under))
    await away()
    await clickSelector('[data-testid="comment-panel-toggle"]')
    await viewport(1280, 900)

    // ── 전체 폭 · 끄기 ──
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`document.querySelectorAll('${LINK}').length === 5`, 15000)
    await waitHydrated('[data-testid="page-menu"]')
    const openMenu = async () => {
      await clickSelector('[data-testid="page-menu"]')
      await waitFor(`document.querySelector('[data-testid="page-menu-list"]')?.hidden === false`, 3000)
    }
    await openMenu()
    await clickSelector('[data-testid="page-full-width"]')
    await waitFor(`(document.querySelector('[aria-label="페이지 제목"]')?.getBoundingClientRect().width ?? 0) > 820`, 8000)
    await key('Escape')
    const clear = await evaluate(`(() => { const nav = document.querySelector('${NAV} .toc-float-lines').getBoundingClientRect(); const text = document.querySelector('.blk-editor').getBoundingClientRect()
        return { nav: Math.round(nav.left), text: Math.round(text.right), shown: document.querySelector('${NAV}').getClientRects().length > 0 } })()`)
    check('★ 전체 폭 페이지 — 보이고 본문과 겹치지 않는다', clear.shown && clear.text <= clear.nav, JSON.stringify(clear))
    await hover(`${NAV} .toc-float-lines`)
    await sleep(250)
    await snap('full-width.png')
    await away()
    await openMenu()
    check('페이지 메뉴의 "목차 표시" 는 켜져 있다', await evaluate(`document.querySelector('[data-testid="page-show-toc"]').getAttribute('aria-checked') === 'true'`))
    await clickSelector('[data-testid="page-show-toc"]')
    const gone = await waitFor(`!(${shownNav})`, 1000)
    const formatOfPage = async () => (await (await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)).query(`SELECT format FROM block WHERE id = $1`, [page]))[0]?.format ?? {}
    let stored = await formatOfPage()
    for (let i = 0; i < 40 && stored.page_hide_toc !== true; i += 1) { await sleep(100); stored = await formatOfPage() }
    check('★ 끄면 곧바로 사라진다 · 서버에는 page_hide_toc: true', gone && stored.page_hide_toc === true, JSON.stringify(stored))
    await send('Page.reload', {})
    await waitFor(`!!document.querySelector('.blk-editor [data-block-id="${h.third.id}"]') && !!document.querySelector('[data-online="true"]')`, 15000)
    await sleep(600)
    check('★ 새로고침해도 그대로', !(await evaluate(shownNav)) && await evaluate(`document.querySelector('.toc-rail').hasAttribute('data-hidden')`))
    const tab = await openTab(`${BASE}/w/${workspaceId}/${page}`)
    await tab.waitFor(`!!document.querySelector('.blk-editor [data-block-id="${h.third.id}"]') && !!document.querySelector('[data-online="true"]')`, 15000)
    await sleep(600)
    check('★ 다른 탭에서도 없다', await tab.evaluate(`!(${shownNav}) && !!document.querySelector('.toc-rail[data-hidden]')`))
    await backToBaseline()
    await viewport(1280, 900)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('.blk-editor [data-block-id="${h.third.id}"]')`, 15000)
    await waitHydrated('[data-testid="page-menu"]')
    await key('k', MOD)
    await waitFor(`document.activeElement === document.querySelector('[data-testid="search-input"]')`, 5000)
    await typeText('목차')
    await waitFor(`!!document.querySelector('[data-testid="command-action"][data-action="toggle-toc"]')`, 3000)
    const action = await evaluate(`document.querySelector('[data-testid="command-action"][data-action="toggle-toc"] span')?.textContent`)
    await key('Enter')
    check('★ 팔레트의 "목차 보이기" 로 다시 선다', action === '목차 보이기' && await waitFor(shownNav, 8000), String(action))

    // ── 게시 화면 ──
    const token = (await (await fetch(`${apiUrl}/pages/${page}/publish`, { method: 'PUT', headers: authed })).json()).token
    const PUB = '[data-testid="public-outline"]'
    await send('Page.navigate', { url: `${BASE}/p/${token}` })
    await waitFor(`!!document.querySelector('${PUB}')`, 15000)
    await sleep(400)
    const pub = await evaluate(`(() => { const nav = document.querySelector('${PUB}'); const r = nav.getBoundingClientRect()
        return { label: nav.getAttribute('aria-label'), links: [...nav.querySelectorAll('a')].map((a) => a.textContent).join(), lines: nav.querySelectorAll('.toc-float-lines > span').length,
          right: document.documentElement.clientWidth - r.right, middle: Math.round(r.top + r.height / 2), half: innerHeight / 2 } })()`)
    check('★ 게시 화면 — 같은 자리 · 같은 제목 · 카드는 투명', pub.label === '페이지 목차' && pub.links === '첫째 고침,둘째,깊은 곳,토글 속 제목,셋째' && pub.lines === 5
      && Math.abs(pub.right - 12) <= 1 && Math.abs(pub.middle - pub.half) <= 2 && (await opacity(PUB)) === '0', JSON.stringify(pub))
    await snap('public-closed.png')
    const pubClear = await evaluate(`(() => { const lines = document.querySelector('${PUB} .toc-float-lines').getBoundingClientRect(); const body = document.querySelector('[data-testid="public-body"]').getBoundingClientRect()
        return { wide: document.querySelector('[data-testid="public-page"]').hasAttribute('data-page-full-width'), body: Math.round(body.right), lines: Math.round(lines.left) } })()`)
    check('★ 전체 폭 게시 화면에서도 본문과 겹치지 않는다', pubClear.wide && pubClear.body <= pubClear.lines, JSON.stringify(pubClear))
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
    await hover(`${PUB} .toc-float-lines`)
    check('★ 올리면 펼친다(스크립트 없이)', await waitFor(`getComputedStyle(document.querySelector('${PUB} .toc-float-card')).opacity === '1'`, 3000))
    await snap('public-open.png')
    await away()
    check('나가면 접는다', await waitFor(`getComputedStyle(document.querySelector('${PUB} .toc-float-card')).opacity === '0'`, 3000))
    await send('Emulation.setEmulatedMedia', { features: [] })
    await evaluate(`document.querySelector('${PUB} a').focus({ preventScroll: true })`)
    check('★ 키보드 포커스로도 펼친다', await waitFor(`getComputedStyle(document.querySelector('${PUB} .toc-float-card')).opacity === '1'`, 3000))
    await hover(`${PUB} .toc-float-lines`)
    await clickLink(`${PUB} a[href="#h-${h.third.id}"]`)
    check('★ 링크를 누르면 그 제목으로', await waitFor(`location.hash === '#h-${h.third.id}' && Math.abs(document.getElementById('h-${h.third.id}').getBoundingClientRect().top) < 200`, 5000), String(await evaluate('location.hash')))
    await viewport(700, 900)
    check('★ 좁은 게시 화면에는 없다', await waitFor(`(document.querySelector('${PUB}')?.getClientRects().length ?? 0) === 0`, 3000))
    await viewport(1280, 900)
    await fetch(`${apiUrl}/pages/${page}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ appearance: { hideToc: true } }) })
    await send('Page.navigate', { url: `${BASE}/p/${token}` })
    await waitFor(`!!document.querySelector('[data-testid="public-body"]')`, 15000)
    check('★ 끄면 게시 화면에도 없다', !(await evaluate(`!!document.querySelector('${PUB}')`)))
    await fetch(`${apiUrl}/pages/${page}/publish`, { method: 'DELETE', headers: authed })

    // ── 제목이 많을 때 — 줄 40개 · 카드 안에서 구른다 ──
    const many = (await callJson('POST', '/pages', { title: `제목 많은 목차 ${stamp}` }))?.page?.id
    const heads = Array.from({ length: 60 }, (_, i) => block('heading_1', `제목 ${i + 1}`))
    await saveBody(many, { blocks: [...heads, ...filler(20, '끝')] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${many}` })
    await waitFor(`document.querySelectorAll('${LINK}').length === 60`, 15000)
    await waitHydrated(LINK)
    await scrollTo(heads[50].id)
    // 제목이 붙어 있어 기준선(160px)을 다음 제목도 지날 수 있다 — 지금 위치는 50번째이거나 그 바로 뒤다. 구간은 그 자리에서 셈한다
    await waitFor(`[...document.querySelectorAll('${LINK}')].findIndex((a) => a.hasAttribute('aria-current')) >= 50`, 5000)
    await hover(`${NAV} .toc-float-lines`)
    await waitFor(`getComputedStyle(document.querySelector('${NAV} .toc-float-card')).opacity === '1'`, 3000)
    const long = await evaluate(`(() => { const nav = document.querySelector('${NAV}'); const card = nav.querySelector('.toc-float-card'); const c = card.getBoundingClientRect(); const a = card.querySelector('a[aria-current]').getBoundingClientRect()
        const lines = [...nav.querySelectorAll('.toc-float-lines > span')]
        const at = [...card.querySelectorAll('a')].findIndex((x) => x.hasAttribute('aria-current'))
        return { at, lines: lines.length, currentLine: lines.findIndex((s) => s.hasAttribute('data-current')), scrolls: card.scrollHeight > card.clientHeight, height: Math.round(c.height), seen: a.top >= c.top && a.bottom <= c.bottom, scrolled: card.scrollTop } })()`)
    check('★ 제목 60개 — 줄은 40개(지금 위치를 담은 구간) · 카드는 창의 60% 까지 · 펼칠 때 지금 줄이 카드 안에', long.lines === 40 && long.at >= 50 && long.currentLine === long.at - Math.min(long.at - 20, 20)
      && long.scrolls && long.height === 540 && long.seen && long.scrolled > 0, JSON.stringify(long))
    await away()

    // ── 행 페이지 · 피크 ──
    const db = (await callJson('POST', '/databases', { name: `목차 표 ${stamp}` })).database
    const row = (await callJson('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })).row.id
    await saveBody(row, { blocks: [block('heading_1', '행의 첫 제목'), ...filler(5, '행'), block('heading_1', '행의 둘째 제목')] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${row}` })
    check('★ 행 페이지에도 선다', await waitFor(`document.querySelectorAll('${LINK}').length === 2 && ${shownNav}`, 15000), String(await texts()))
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?peek=${row}` })
    await waitFor(`!!document.querySelector('[data-testid="peek-page"] .blk-editor')`, 15000)
    await sleep(900)
    check('★ 피크에는 없다', await evaluate(`!document.querySelector('${NAV}') && !document.querySelector('.toc-rail')`))

    // ── 제목 안의 멘션 — 이름은 문서가 아니라 이름 맵에 있다 ──
    const named = (await callJson('POST', '/pages', { title: `멘션된 곳 ${stamp}` }))?.page?.id
    const mentioning = (await callJson('POST', '/pages', { title: `멘션 든 제목 ${stamp}` }))?.page?.id
    await saveBody(mentioning, { blocks: [block('heading_1', '앞 제목'), { ...block('heading_1'), title: [textRun('참고 '), pageMentionRun(named)] }] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${mentioning}` })
    check('★ 제목 안의 멘션은 그 이름으로 적힌다', await waitFor(`[...document.querySelectorAll('${LINK}')].at(-1)?.textContent.includes('멘션된 곳 ${stamp}')`, 15000), String(await texts()))
    await waitFor(`!!document.querySelector('[data-online="true"]')`, 15000)
    await callJson('PATCH', `/pages/${named}`, { title: `바뀐 이름 ${stamp}` })
    const chipFollowed = await waitFor(`document.querySelector('.blk-editor .blk-mention')?.textContent.includes('바뀐 이름 ${stamp}')`, 10000)
    check('★ 멘션된 페이지의 이름을 다른 곳에서 고치면 목차의 글자도 따라간다(본문의 칩과 같이)',
      chipFollowed && await waitFor(`[...document.querySelectorAll('${LINK}')].at(-1)?.textContent.includes('바뀐 이름 ${stamp}')`, 3000), JSON.stringify([chipFollowed, await texts()]))

    // ── 표의 "+" 손잡이 — 여백이 가장 좁을 때 ──
    const withTable = (await callJson('POST', '/pages', { title: `목차와 표 ${stamp}` }))?.page?.id
    const cells = () => ({ id: randomUUID(), type: 'table_row', title: [], properties: { cells: [[textRun('가')], [textRun('나')]] }, format: {}, children: [] })
    const table = { id: randomUUID(), type: 'table', title: [], properties: {}, format: {}, children: [cells(), cells(), cells(), cells(), cells(), cells(), cells(), cells()] }
    await saveBody(withTable, { blocks: [block('heading_1', '표 앞 제목'), table, block('heading_1', '표 뒤 제목'), ...filler(20, '표')] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${withTable}` })
    await waitFor(`document.querySelectorAll('${LINK}').length === 2 && !!document.querySelector('.blk-editor table')`, 15000)
    const side = await evaluate(`innerWidth - document.querySelector('[data-wide-scope]').getBoundingClientRect().width`)
    await viewport(Math.round(side) + 804, 500)
    await waitFor(shownNav, 3000)
    await evaluate(`(() => { const t = document.querySelector('.blk-editor table'); window.scrollBy(0, t.getBoundingClientRect().top + t.getBoundingClientRect().height / 2 - innerHeight / 2) })()`)
    await sleep(300)
    const cell = await center('.blk-editor table tr:nth-child(4) td:last-child')
    await move(cell.x, cell.y)
    await waitFor(`!!document.querySelector('.blk-table-add[data-edge="right"]')`, 5000)
    const plus = await evaluate(`(() => { const b = document.querySelector('.blk-table-add[data-edge="right"]'); const r = b.getBoundingClientRect(); const nav = document.querySelector('${NAV} .toc-float-lines').getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, nav.top + nav.height / 2)
        return { onButton: hit === b, over: Math.round(r.right - nav.left), y: [r.top, r.bottom, nav.top].map(Math.round) } })()`)
    check('★ 여백이 가장 좁을 때도 표의 "+" 막대가 눌린다(가운데 점)', plus.onButton, JSON.stringify(plus))
    await viewport(1280, 900)
    await send('Emulation.clearDeviceMetricsOverride')
  } catch (thrown) { await sectionThrew(thrown) } }
}
