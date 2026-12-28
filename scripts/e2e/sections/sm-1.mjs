import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, click, clickSelector, clickUntil, createUser, evaluate, has, inflightCount, joinAs, key, move, rect,
    sectionIf, sectionThrew, send, session, SHIFT, snap, textOf, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('사이드바 항목 메뉴 — ··· · 오른쪽 클릭 · 이름 · 즐겨찾기 · 옮기기 · 휴지통 (SM-1 · F-07-16)')) { try {
    // 정본 §3.4 [보강 SM-1]. 사이드바 줄의 "···" 메뉴(호버 · 초점 · 터치에서 늘) = 오른쪽 클릭 · Shift+F10 · 메뉴 키. 서는 항목은 열 때 묻는 한 번의 답(GET …/menu)이 정한다.
    // 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now().toString(36)
    const pageOf = async (title, where = {}) => (await api('POST', '/pages', { title, ...where })).body.page.id
    const PRIVATE = '워크스페이스 페이지'
    const MINE = '개인 페이지'
    const ROW = (id, sec = PRIVATE) => `section[aria-label="${sec}"] [data-menu-row="${id}"]`
    const TRIG = (id, sec = PRIVATE) => `${ROW(id, sec)} [data-testid="sidebar-item-menu-open"]`
    const MENU = '[data-testid="sidebar-item-menu"]'
    const ITEM = (name) => `[data-testid="sidebar-menu-${name}"]`
    const titleIn = (id, sec = PRIVATE) => textOf(`${ROW(id, sec)} a`)
    const menuState = () => evaluate(`document.querySelector('${MENU}')?.dataset.state ?? null`)
    const menuItems = () => evaluate(`JSON.stringify([...document.querySelectorAll('${MENU} [role="menuitem"]')].map((e) => e.dataset.testid.replace('sidebar-menu-', '')))`).then((j) => JSON.parse(j))
    const focusedTestId = () => evaluate(`document.activeElement?.dataset?.testid ?? null`)
    const goto = async (id) => {
      // 앞 동작의 갱신(router.refresh 의 스트림)이 끝나기 전에 떠나면 서버가 "destination stream closed early" 를 남긴다
      for (let waited = 0; inflightCount() > 0 && waited < 3000; waited += 50) await sleep(50)
      await sleep(300)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${id}` })
      return waitFor(`!!document.querySelector('[data-testid="sidebar-nav"]')`, 20000)
    }
    const hoverRow = async (id, sec = PRIVATE) => {
      // 굴린 뒤에 사이드바가 다시 그려지면(앞 절의 페이지가 쌓여 목록이 길다) 줄이 도로 창 밖에 선다 — 그 자리로 옮긴 마우스는 아무 줄에도 서지
      // 않는다(TOC-1 의 판: y=1054 · 창 900). 창 안에 있고 정말 호버될 때까지 다시 굴려 옮긴다(3초까지 — 그 뒤의 판정은 검사가 한다)
      let r = null
      for (let tries = 0; tries < 12; tries += 1) {
        await evaluate(`document.querySelector(${JSON.stringify(ROW(id, sec))})?.scrollIntoView({ block: 'center' })`)
        await sleep(100)
        r = await rect(ROW(id, sec))
        if (r === null) return r
        await move(r.x + 30, r.y + r.h / 2 - 3)
        await move(r.x + 40, r.y + r.h / 2)
        if (await evaluate(`document.querySelector(${JSON.stringify(ROW(id, sec))})?.matches(':hover') === true`)) break
        await sleep(150)
      }
      return r
    }
    const openMenu = async (id, sec = PRIVATE) => {
      await waitFor(`!!document.querySelector('${ROW(id, sec)}')`, 15000)
      await hoverRow(id, sec)
      // 진단 — 층이 언제 왜 사라졌는지(실패 때만 읽는다)
      await evaluate(`(() => {
          if (window.__lgOn) return
          window.__lgOn = true
          window.__lg = []
          const realFetch = window.fetch.bind(window)
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
            const tracked = /\\/(trash|trail|menu)(\\?|$)/.test(url)
            if (tracked) window.__lg.push('fetch>' + url.split('/').slice(-2).join('/') + '@' + Math.round(performance.now()))
            try {
              const res = await realFetch(input, init)
              if (tracked) window.__lg.push('fetch<' + res.status + '@' + Math.round(performance.now()))
              return res
            } catch (e) {
              if (tracked) window.__lg.push('fetch!' + String(e) + '@' + Math.round(performance.now()))
              throw e
            }
          }
          const at = (e) => (e.target?.dataset?.testid ?? e.target?.tagName ?? '?')
          for (const t of ['mousedown', 'focusout', 'keydown', 'scroll', 'click']) document.addEventListener(t, (e) => window.__lg.push(t + ':' + at(e) + '@' + Math.round(performance.now())), true)
          new MutationObserver(() => {
            const on = !!document.querySelector('[data-testid="sidebar-item-layer"]')
            if (on !== window.__lgLast) { window.__lgLast = on; window.__lg.push('layer=' + on + '@' + Math.round(performance.now())) }
          }).observe(document.body, { childList: true, subtree: true })
        })()`)
      await pressTrigger(id, sec)
      return waitFor(`document.querySelector('${MENU}')?.dataset.state === 'ready'`, 10000)
    }
    /** `···` 를 눌러 그 줄의 층을 세운다. 목록이 다시 그려지며 줄이 움직이면 누른 자리가 빗나가거나 이웃 줄의 단추를 누른다 — 층이 안 섰거나 다른 줄의 것이면 닫고 다시 누른다. */
    const pressTrigger = async (id, sec = PRIVATE) => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await hoverRow(id, sec)
        await clickSelector(TRIG(id, sec))
        if (await waitFor(`!!document.querySelector('[data-testid="sidebar-item-layer"]')`, 2500)) {
          if ((await evaluate(`document.querySelector('[data-testid="sidebar-item-layer"]')?.dataset.itemId ?? null`)) === id) return true
          await key('Escape')
          await waitFor(`!document.querySelector('[data-testid="sidebar-item-layer"]')`, 3000)
        }
      }
      return false
    }
    const closeMenu = async () => {
      if (!(await has(MENU))) return true
      await key('Escape')
      return waitFor(`!document.querySelector('[data-testid="sidebar-item-layer"]')`, 3000)
    }
    const rightClick = async (x, y, modifiers = 0) => {
      await move(x, y)
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', buttons: 2, clickCount: 1, modifiers })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', buttons: 0, clickCount: 1, modifiers })
    }
    const rawKey = async (name, code, vk, modifiers = 0) => {
      const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const childrenOf = async (parent) => (await api('GET', `/pages${parent === null ? '' : `?parent=${parent}`}`)).body.pages
    const STUB = `(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t } })()`
    const stubConfirm = (answer) => evaluate(`(() => { window.__confirms = []; window.confirm = (m) => { window.__confirms.push(String(m)); return ${answer} } })()`)

    const A = await pageOf(`엠알에이 ${stamp}`)
    const TARGET = await pageOf(`엠알목적 ${stamp}`)
    const MV = await pageOf(`엠알이동 ${stamp}`)
    const T1 = await pageOf(`엠알지움 ${stamp}`)
    const PK = await pageOf(`엠알부모 ${stamp}`)
    await pageOf(`엠알자식 ${stamp}`, { parentPageId: PK })
    const W = await pageOf(`엠알조상 ${stamp}`)
    const OPEN = await pageOf(`엠알열림 ${stamp}`, { parentPageId: W })
    const Z = await pageOf(`엠알최상 ${stamp}`)
    const ZK = await pageOf(`엠알최상자식 ${stamp}`, { parentPageId: Z })
    const L = await pageOf(`엠알잠금 ${stamp}`)
    const V = await pageOf(`엠알보기 ${stamp}`, { privateTop: true })
    const db = (await api('POST', '/databases', { name: `엠알표 ${stamp}`, privateTop: true })).body.database
    const viewer = await joinAs(workspaceId, await createUser(`엠알보는이 ${stamp}`), 'member')
    const granted = await api('POST', `/pages/${V}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
    const lockedOk = (await api('PUT', `/pages/${L}/lock`, {})).status
    const theme = await evaluate(`document.documentElement.dataset.theme ?? null`)
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      await send('Network.setBypassServiceWorker', { bypass: true })
      check('전제 — 자기 데이터가 만들어졌다', [A, TARGET, MV, T1, PK, W, OPEN, Z, ZK, L, V, db?.id].every((x) => typeof x === 'string') && granted.status === 200 && lockedOk === 200, JSON.stringify({ granted: granted.status, lockedOk }))
      await goto(A)
      await evaluate(STUB)

      // ── ① ··· 단추 — 호버에 서고 ⧉ 는 줄에서 사라졌다 · 메뉴의 순서와 접근성 ──
      await waitFor(`!!document.querySelector('${ROW(A)}')`, 15000)
      const idleOpacity = await evaluate(`getComputedStyle(document.querySelector('${TRIG(A)}')).opacity`)
      await hoverRow(A)
      await waitFor(`getComputedStyle(document.querySelector('${TRIG(A)}')).opacity === '1'`, 3000)
      const hoverOpacity = await evaluate(`getComputedStyle(document.querySelector('${TRIG(A)}')).opacity`)
      check('★ ··· 단추는 줄에 호버하면 서고 평소에는 숨어 있다 — 줄에는 ⧉ 가 없다',
        idleOpacity === '0' && hoverOpacity === '1' && !(await has('[data-testid="sidebar-duplicate"]')),
        JSON.stringify({ idleOpacity, hoverOpacity, diag: await evaluate(`(() => { const row = document.querySelector('${ROW(A)}'); const r = row.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + 40, r.y + r.height / 2); return JSON.stringify({ rowHover: row.matches(':hover'), hoverMedia: matchMedia('(hover: hover)').matches, noneMedia: matchMedia('(hover: none)').matches, box: [r.x, r.y, r.width, r.height], hit: hit ? hit.outerHTML.slice(0, 160) : null, vw: innerWidth }) })()`) }))
      check('··· 단추 이름표 · aria-haspopup', (await evaluate(`document.querySelector('${TRIG(A)}').getAttribute('aria-label')`)) === `엠알에이 ${stamp} 메뉴 열기`
        && (await evaluate(`document.querySelector('${TRIG(A)}').getAttribute('aria-haspopup')`)) === 'menu')
      // 묻는 동안(지연망)에도 링크 복사 · 새 탭에서 열기는 바로 선다
      await send('Network.emulateNetworkConditions', { offline: false, latency: 1500, downloadThroughput: -1, uploadThroughput: -1 })
      await pressTrigger(A)
      const early = await waitFor(`!!document.querySelector('${MENU}') && !!document.querySelector('${ITEM('copy-link')}') && !!document.querySelector('${ITEM('open-tab')}')`, 5000)
      const earlyState = await menuState()
      const ghosts = await evaluate(`document.querySelectorAll('${ITEM('ghost')}').length`)
      const earlyRename = await has(ITEM('rename'))
      await snap('sm1-loading-1280-light.png')
      await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
      check('★ 묻는 동안에도 링크 복사 · 새 탭에서 열기는 바로 서고 나머지 자리는 비어 있다',
        early && earlyState === 'loading' && ghosts > 0 && !earlyRename, JSON.stringify({ early, earlyState, ghosts, earlyRename }))
      check('답이 오면 항목이 선다', await waitFor(`document.querySelector('${MENU}')?.dataset.state === 'ready'`, 15000))
      const items = await menuItems()
      check('★ 항목의 순서 — 즐겨찾기 · 링크 복사 · 복제 · 이름 바꾸기 · 옮기기 · 휴지통 · 새 탭에서 열기',
        JSON.stringify(items) === JSON.stringify(['favorite', 'copy-link', 'duplicate', 'rename', 'move', 'trash', 'open-tab']), JSON.stringify(items))
      check('role=menu · 이름표 "<이름> 메뉴" · 마지막 편집 줄', (await evaluate(`document.querySelector('${MENU}').getAttribute('role')`)) === 'menu'
        && (await evaluate(`document.querySelector('${MENU}').getAttribute('aria-label')`)) === `엠알에이 ${stamp} 메뉴`
        && (await textOf(ITEM('last-edit')))?.includes('마지막 편집'), await textOf(ITEM('last-edit')))
      await snap('sm1-menu-1280-light.png')
      await evaluate(`document.documentElement.dataset.theme = 'dark'`)
      await snap('sm1-menu-1280-dark.png')
      await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme ?? 'system')}`)
      // ↑↓ Home End
      await key('ArrowDown')
      const first = await focusedTestId()
      await key('End')
      const last = await focusedTestId()
      await rawKey('Home', 'Home', 36)
      const home = await focusedTestId()
      await key('ArrowUp')
      const wrapped = await focusedTestId()
      check('키보드 — ↓ 첫 항목 · End 끝 · Home 처음 · ↑ 처음에서 끝으로', first === 'sidebar-menu-favorite' && last === 'sidebar-menu-open-tab' && home === 'sidebar-menu-favorite' && wrapped === 'sidebar-menu-open-tab',
        JSON.stringify({ first, last, home, wrapped }))
      await key('Escape')
      const closed = await waitFor(`!document.querySelector('${MENU}')`, 3000)
      await sleep(200)
      check('★ Esc 로 닫으면 연 줄(링크)로 초점이 돌아온다', closed && (await evaluate(`document.activeElement?.closest('[data-menu-row="${A}"]') !== null && document.activeElement?.tagName === 'A'`)))
      await openMenu(A)
      await key('Tab')
      check('Tab 으로 나가면 닫힌다', await waitFor(`!document.querySelector('${MENU}')`, 3000))

      // ── ② 오른쪽 클릭 · 키보드로 열기 ──
      const r0 = await rect(ROW(A))
      await rightClick(r0.x + 60, r0.y + r0.h / 2)
      const ctxOpen = await waitFor(`document.querySelector('${MENU}')?.dataset.state === 'ready'`, 10000)
      const mr = await rect(MENU)
      check('★ 오른쪽 클릭은 같은 메뉴를 마우스 자리에 연다', ctxOpen && mr !== null && Math.abs(mr.x - (r0.x + 60)) < 40 && mr.y >= r0.y - 5 && mr.y < r0.y + 60, JSON.stringify({ mr, click: [r0.x + 60, r0.y] }))
      await snap('sm1-contextmenu-1280-light.png')
      await closeMenu()
      await rightClick(r0.x + 60, r0.y + r0.h / 2, SHIFT)
      await sleep(500)
      check('★ Shift+오른쪽 클릭은 브라우저 메뉴 그대로다 — 우리 메뉴는 서지 않는다', !(await has(MENU)))
      await evaluate(`document.querySelector('${ROW(A)} a').focus()`)
      await rawKey('F10', 'F10', 121, SHIFT)
      const f10 = await waitFor(`document.querySelector('${MENU}')?.dataset.state === 'ready'`, 10000)
      await closeMenu()
      await evaluate(`document.querySelector('${ROW(A)} a').focus()`)
      await rawKey('ContextMenu', 'ContextMenu', 93)
      const ctxKey = await waitFor(`document.querySelector('${MENU}')?.dataset.state === 'ready'`, 10000)
      check('★ 키보드 — Shift+F10 · 메뉴 키로 줄에서 연다', f10 && ctxKey, JSON.stringify({ f10, ctxKey }))
      await closeMenu()

      // ── ③ 링크 복사 · 즐겨찾기 ──
      await openMenu(A)
      await clickSelector(ITEM('copy-link'))
      const copied = await waitFor(`window.__copied !== null`, 5000)
      check('★ 링크 복사 — 그 페이지의 주소가 클립보드로 가고 알림이 선다', copied && (await evaluate(`window.__copied`)) === `${BASE.replace(/\/$/, '')}/w/${workspaceId}/${A}`
        && (await waitFor(`(document.querySelector('[data-testid="sidebar-note"]')?.textContent ?? '').includes('링크를 복사')`, 3000)), String(await evaluate(`window.__copied`)))
      await openMenu(A)
      const tabAttrs = await evaluate(`JSON.stringify({ href: document.querySelector('${ITEM('open-tab')}').getAttribute('href'), target: document.querySelector('${ITEM('open-tab')}').target, rel: document.querySelector('${ITEM('open-tab')}').rel })`)
      check('새 탭에서 열기는 새 탭 링크다(rel=noopener)', JSON.parse(tabAttrs).href === `/w/${workspaceId}/${A}` && JSON.parse(tabAttrs).target === '_blank' && JSON.parse(tabAttrs).rel.includes('noopener'), tabAttrs)
      await clickSelector(ITEM('favorite'))
      const faved = await waitFor(`!!document.querySelector('${ROW(A, '즐겨찾기')}')`, 10000)
      check('★ 즐겨찾기 추가 — 즐겨찾기 줄에 선다', faved)
      await openMenu(A, '즐겨찾기')
      const favLabel = await textOf(ITEM('favorite'))
      await snap('sm1-favorite-row-1280-light.png')
      await clickSelector(ITEM('favorite'))
      const unfaved = await waitFor(`!document.querySelector('${ROW(A, '즐겨찾기')}')`, 10000)
      check('★ 즐겨찾기 줄의 메뉴에서 제거한다 — "즐겨찾기에서 제거"로 바뀌어 있었고 줄이 사라진다', unfaved && favLabel.includes('제거'), favLabel)

      // ── ④ 이름 바꾸기 ──
      await openMenu(A)
      await clickSelector(ITEM('rename'))
      const boxUp = await waitFor(`!!document.querySelector('[data-testid="sidebar-rename-input"]')`, 5000)
      await sleep(200)
      check('★ 이름 상자 — 열리면 초점이 있고 이름이 모두 선택돼 있다',
        boxUp && (await evaluate(`(() => { const i = document.querySelector('[data-testid="sidebar-rename-input"]'); return document.activeElement === i && i.selectionStart === 0 && i.selectionEnd === i.value.length && i.value.length > 0 })()`)))
      await snap('sm1-rename-1280-light.png')
      await typeText(`엠알이름${stamp}`)
      await send('Input.imeSetComposition', { text: '가', selectionStart: 1, selectionEnd: 1 })
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 })
      await sleep(500)
      const stillOpen = await has('[data-testid="sidebar-rename-input"]')
      const notSaved = !(await titleIn(A))?.includes(`엠알이름${stamp}`)
      check('★ 조합 중의 Enter 는 저장하지 않는다 — 상자가 열려 있고 이름은 그대로', stillOpen && notSaved, JSON.stringify({ stillOpen, notSaved }))
      await send('Input.insertText', { text: '가' })
      await key('Enter')
      const renamed = await waitFor(`(document.querySelector('${ROW(A)} a')?.textContent ?? '').includes('엠알이름${stamp}')`, 10000)
      check('★ Enter 는 저장한다 — 줄의 이름이 바뀌고 상자는 닫힌다', renamed && (await waitFor(`!document.querySelector('[data-testid="sidebar-rename-input"]')`, 3000)), String(await titleIn(A)))
      await openMenu(A)
      await clickSelector(ITEM('rename'))
      await waitFor(`!!document.querySelector('[data-testid="sidebar-rename-input"]')`, 5000)
      await typeText('버릴이름')
      await key('Escape')
      await sleep(500)
      check('★ Esc 는 취소한다 — 이름이 그대로', !(await has('[data-testid="sidebar-rename-input"]')) && (await titleIn(A))?.includes('엠알이름') === true && !(await titleIn(A))?.includes('버릴이름'), String(await titleIn(A)))
      await openMenu(A)
      await clickSelector(ITEM('rename'))
      await waitFor(`!!document.querySelector('[data-testid="sidebar-rename-input"]')`, 5000)
      await typeText(`엠알바깥${stamp}`)
      await click(900, 500)
      check('바깥을 누르면 저장한다', await waitFor(`(document.querySelector('${ROW(A)} a')?.textContent ?? '').includes('엠알바깥')`, 10000), String(await titleIn(A)))
      // 잠긴 페이지 — 거절 말이 그대로 보인다
      await goto(L)
      await openMenu(L)
      const lockedItems = await menuItems()
      check('★ 잠긴 페이지의 메뉴 — 이름 바꾸기는 서지 않고 옮기기 · 휴지통은 선다(명령이 그렇다)', !lockedItems.includes('rename') && lockedItems.includes('move') && lockedItems.includes('trash'), JSON.stringify(lockedItems))
      await closeMenu()
      await api('DELETE', `/pages/${L}/lock`)
      await goto(L)
      await openMenu(L)
      await clickSelector(ITEM('rename'))
      await waitFor(`!!document.querySelector('[data-testid="sidebar-rename-input"]')`, 5000)
      await api('PUT', `/pages/${L}/lock`, {})
      await typeText('잠긴글')
      await key('Enter')
      const lockedMsg = await waitFor(`!!document.querySelector('[data-testid="sidebar-rename-error"]')`, 8000)
      check('★ 잠긴 페이지의 이름 바꾸기 — 서버의 거절 말이 그대로 보이고 상자는 열려 있다', lockedMsg && (await has('[data-testid="sidebar-rename-input"]')) && (await textOf('[data-testid="sidebar-rename-error"]')).length > 0, String(await textOf('[data-testid="sidebar-rename-error"]')))
      await key('Escape')
      await sleep(300)

      // ── ⑤ 옮기기 ──
      await goto(MV)
      await openMenu(MV)
      await clickSelector(ITEM('move'))
      const pickerUp = await waitFor(`!!document.querySelector('[data-testid="sidebar-move"] [data-testid="move-picker"]')`, 10000)
      // 전체 판의 DB 는 페이지가 쌓여 첫 50개에 이 절의 것이 들지 않는다 — 이 절의 이름표(stamp)로 좁힌 뒤 고른다(MT-1 절과 같다)
      await waitFor(`!!document.querySelector('input[aria-label="이동할 위치 검색"]')`, 10000)
      await evaluate(`(() => {
          const el = document.querySelector('input[aria-label="이동할 위치 검색"]')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(stamp)})
          el.dispatchEvent(new Event('input', { bubbles: true }))
        })()`)
      await waitFor(`(() => { const rows = [...document.querySelectorAll('[data-testid="move-to-page"]')]; return rows.length > 0 && rows.every((row) => row.textContent.includes('${stamp}')) })()`, 10000)
      await waitFor(`!!document.querySelector('[data-testid="move-to-page"][data-page-id="${TARGET}"]')`, 10000)
      await snap('sm1-move-1280-light.png')
      await clickSelector(`[data-testid="move-to-page"][data-page-id="${TARGET}"]`)
      // 개인 → 다른 개인 페이지 밑 — 미리보기 확인이 있으면 확인한다
      if (await waitFor(`!!document.querySelector('[data-testid="move-preview-confirm"]')`, 1500)) await clickSelector('[data-testid="move-preview-confirm"]')
      const moved = await waitFor(`!document.querySelector('[data-testid="sidebar-item-layer"]')`, 10000)
      await sleep(500)
      const under = (await childrenOf(TARGET)).some((p) => p.id === MV) && !(await childrenOf(null)).some((p) => p.id === MV)
      check('★ 옮기기 — 옮길 곳을 고르면 그 페이지 밑으로 간다', pickerUp && moved && under, JSON.stringify({ pickerUp, moved, under, lg: pickerUp ? null : await evaluate(`JSON.stringify(window.__lg ?? null)`) }))

      // ── ⑥ 휴지통 ──
      await goto(A)
      await stubConfirm('true')
      await openMenu(T1)
      await clickSelector(ITEM('trash'))
      const gone = await waitFor(`!document.querySelector('${ROW(T1)}')`, 10000)
      check('★ 휴지통 — 다른 페이지를 지우면 열린 화면은 그대로이고 줄이 사라진다(하위가 없어 묻지 않는다)',
        gone && (await evaluate(`location.pathname`)) === `/w/${workspaceId}/${A}` && (await evaluate(`window.__confirms.length`)) === 0, JSON.stringify({ gone, stillOnServer: gone ? null : (await childrenOf(null)).some((p) => p.id === T1), path: await evaluate(`location.pathname`), note: await textOf('[data-testid="sidebar-note"]'), lg: await evaluate(`JSON.stringify((window.__lg ?? []).slice(-14))`) }))
      await stubConfirm('false')
      await openMenu(PK)
      await clickSelector(ITEM('trash'))
      await sleep(600)
      const asked = JSON.parse(await evaluate(`JSON.stringify(window.__confirms)`))
      check('★ 하위 페이지가 있으면 먼저 묻는다 — 취소하면 그대로다', asked.length === 1 && asked[0].includes('하위 페이지 1개') && (await has(ROW(PK))), JSON.stringify(asked))
      await stubConfirm('true')
      await clickSelector(ITEM('trash'))
      check('확인하면 지워진다', await waitFor(`!document.querySelector('${ROW(PK)}')`, 10000))
      // 열려 있는 페이지 → 부모로
      await goto(OPEN)
      await waitFor(`!!document.querySelector('${ROW(W)}')`, 10000)
      await evaluate(`(() => { window.__confirms = []; window.confirm = () => true })()`)
      await openMenu(OPEN)
      await clickSelector(ITEM('trash'))
      const toParent = await waitFor(`location.pathname === '/w/${workspaceId}/${W}'`, 10000)
      check('★ 열려 있는 페이지를 지우면 부모 페이지로 간다', toParent, String(await evaluate(`location.pathname`)))
      // 열려 있는 페이지의 조상 → 워크스페이스 홈
      await goto(ZK)
      await waitFor(`!!document.querySelector('${ROW(Z)}')`, 10000)
      await openMenu(Z)
      // 확인 창은 메뉴를 연 뒤에 가로챈다 — 화면이 다시 그려지며(재수화) 앞서 심은 것이 사라지면 진짜 confirm 이 거절로 끝난다
      await stubConfirm('true')
      await clickSelector(ITEM('trash'))
      const toHome = await waitFor(`location.pathname === '/w/${workspaceId}'`, 10000)
      check('★ 열려 있는 페이지의 조상을 지우면 워크스페이스 홈으로 간다', toHome, JSON.stringify({ trashed: !(await childrenOf(null)).some((p) => p.id === Z), confirms: await evaluate(`JSON.stringify(window.__confirms ?? null)`), path: await evaluate(`location.pathname`), after5s: await (async () => { await sleep(5000); return evaluate(`location.pathname`) })(), note: await textOf('[data-testid="sidebar-note"]'), lg: await evaluate(`JSON.stringify((window.__lg ?? []).slice(-14))`) }))

      // ── ⑦ 데이터베이스 줄 · 최근 줄 ──
      await goto(A)
      const dbUp = await openMenu(db.id, MINE)
      const dbItems = await menuItems()
      check('★ 데이터베이스 줄의 메뉴 — 즐겨찾기는 없고 이름 바꾸기 · 휴지통은 있다', !dbItems.includes('favorite') && dbItems.includes('rename') && dbItems.includes('trash') && dbItems.includes('duplicate'),
        JSON.stringify({ dbUp, dbItems, layer: await evaluate(`document.querySelector('[data-testid="sidebar-item-layer"]')?.outerHTML.slice(0, 600) ?? null`), path: await evaluate(`location.pathname`), lg: await evaluate(`JSON.stringify(window.__lg ?? null)`) }))
      await clickSelector(ITEM('rename'))
      await waitFor(`!!document.querySelector('[data-testid="sidebar-rename-input"]')`, 5000)
      await typeText(`엠알표이름${stamp}`)
      await key('Enter')
      check('데이터베이스 이름도 바꾼다', await waitFor(`(document.querySelector('${ROW(db.id, MINE)} a')?.textContent ?? '').includes('엠알표이름')`, 10000), String(await titleIn(db.id, MINE)))
      const recentRow = ROW(A, '최근')
      const recentUp = await waitFor(`!!document.querySelector('${recentRow}')`, 10000)
      await openMenu(A, '최근')
      check('최근 줄에도 같은 메뉴가 선다', recentUp && (await menuItems()).includes('copy-link'))
      await closeMenu()
      // 행 페이지는 트리에 서지 않는다 — 그 데이터베이스를 지우면 화면이 빠져나오는지는 서버의 머리 경로로 안다(SL-3 에서 고쳤다)
      const made = await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })
      const rowPage = made.body?.row?.id
      await goto(rowPage)
      await openMenu(db.id, MINE)
      await stubConfirm('true')
      await clickSelector(ITEM('trash'))
      check('★ 데이터베이스의 행을 보다가 그 데이터베이스를 지우면 워크스페이스 홈으로 간다',
        typeof rowPage === 'string' && (await waitFor(`location.pathname === '/w/${workspaceId}'`, 10000)), JSON.stringify({ made: made.status, at: await evaluate(`location.pathname`) }))

      // ── ⑧ 보기만 하는 사람 ──
      await browseAs(viewer.token)
      try {
        await goto(V)
        await openMenu(V, '공유됨')
        const viewerItems = await menuItems()
        await snap('sm1-viewer-1280-light.png')
        // 복제는 view 만 있으면 되는 명령이다(사본은 보는 사람의 몫으로) — 이름 바꾸기 · 옮기기 · 휴지통은 edit_content 가 있어야 서고 여기엔 없다
        check('★ 보기만 하는 사람의 메뉴 — 즐겨찾기 · 링크 복사 · 복제 · 새 탭에서 열기뿐(이름 · 옮기기 · 휴지통은 서지 않는다)',
          JSON.stringify(viewerItems) === JSON.stringify(['favorite', 'copy-link', 'duplicate', 'open-tab']), JSON.stringify(viewerItems))
        await closeMenu()
      } finally {
        await browseAs(session)
      }

      // ── ⑨ 폭 390 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await goto(A)
      // 재수화 전의 클릭은 버려진다 — 줄은 닫힌 서랍 안에도 있으니 보이는 폭으로 연 것을 확인한다(fa99591 전체 판에서 떨어졌다)
      await clickUntil('[data-testid="sidebar-drawer-toggle"]', `document.querySelector('${ROW(A)}')?.getBoundingClientRect().width > 0`, 5, 3000)
      await waitFor(`!!document.querySelector('${ROW(A)}')`, 10000)
      await sleep(400)
      await openMenu(A)
      const mm = await rect(MENU)
      check('★ 폭 390 — 메뉴가 화면 안에 선다', mm !== null && mm.x >= 0 && mm.y >= 0 && mm.x + mm.w <= 390 && mm.y + mm.h <= 844, JSON.stringify({ mm, lg: await evaluate(`JSON.stringify((window.__lg ?? []).slice(-14))`) }))
      await snap('sm1-menu-390-light.png')
      await closeMenu()
    } finally {
      await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => undefined)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => undefined)
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      await browseAs(session)
      await api('DELETE', `/pages/${L}/lock`).catch(() => {})
      for (const one of [A, TARGET, MV, T1, PK, W, OPEN, Z, L, V, db?.id]) if (one) await api('POST', `/pages/${one}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
