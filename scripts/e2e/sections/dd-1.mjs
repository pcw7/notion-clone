import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, click, clickSelector, clickUntil, createUser, evaluate, has, joinAs, key, MOD, move, openTab, press,
    release, sectionIf, sectionThrew, send, session, snap, textOf, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('속성 설명 · 데이터베이스 설명 · 뷰 링크 (DD-1 · F-03-02 · F-04-01)')) { try {
    // 열 머리 메뉴의 "설명" → 이름 옆 ⓘ(마우스 · 키보드 · 터치) · 행 화면 · 둘째 탭 · 데이터베이스 설명(추가 · 고치기 · Esc · 본문 안의 표) · 볼 수만 있는 사람 ·
    // 잠금 · 뷰 링크 복사 · 390px (정본 §3.5 [보강 DD-1]). 사진은 E2E_PHOTOS 폴더가 주어졌을 때만. 자기 데이터를 만든다.
    const stamp = Date.now()
    const made = []
    const viewer = await joinAs(workspaceId, await createUser(`설명 보기 ${stamp % 100000}`), 'member')
    try {
      const db = (await api('POST', '/databases', { name: `설명 DD-1 ${stamp}`, privateTop: true })).body.database
      made.push(db.id)
      const ds = `/data-sources/${db.dataSourceId}`
      const add = async (name, type) => (await api('POST', `${ds}/properties`, { name, type })).body.property.id
      const num = await add('수량', 'number')
      const memo = await add('메모', 'rich_text')
      const view = db.defaultViewId
      const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      // 제목이 빈 행 화면은 제목 칸에 포커스를 가져간다 — 이름을 준다
      const row = (await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('행 하나')] } }] })).body.row.id
      const other = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '다른' })).body.view.id
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      const URL_OF = `${BASE}/w/${workspaceId}/db/${db.id}`
      const TH = (id) => `th[data-property-id="${id}"]`
      const MENU = (id) => `${TH(id)} [data-testid="db-column-menu"]`
      const INFO = (id) => `${TH(id)} [data-testid="db-property-info"]`
      const PANEL = '[data-testid="db-column-menu-panel"]'
      const INPUT = '[data-testid="db-column-description-input"]'
      const TIP = '[data-testid="db-property-tooltip"]'
      const appears = (sel, ms = 8000) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, ms)
      const gone = (sel, ms = 8000) => waitFor(`!document.querySelector(${JSON.stringify(sel)})`, ms)
      const active = () => evaluate(`document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName`)
      const open = async (url = `${URL_OF}?v=${view}`, ready = MENU(num)) => {
        await send('Page.navigate', { url })
        await sleep(200)
        await waitHydrated(ready, 20000)
      }
      const enter = async (modifiers = 0) => {
        const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers }
        await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(modifiers === 0 ? { text: '\r', unmodifiedText: '\r' } : {}) })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      }
      const openMenu = (id) => clickUntil(MENU(id), `!!document.querySelector('${PANEL} [role^="menuitem"]')`)
      const openForm = async (id) => {
        await openMenu(id)
        await clickSelector(`${PANEL} [data-testid="db-column-description"]`)
        return waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-column-description-input'`, 8000)
      }
      const center = (sel) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      const headers = () => evaluate(`[...document.querySelectorAll('thead th[data-property-id]')].map((th) => th.dataset.propertyId).join()`)

      // ═ 속성 설명 ═
      await open()
      check('설명이 없는 열에는 ⓘ 가 없다', !(await has('[data-testid="db-property-info"]')))
      await openMenu(num)
      const items = await evaluate(`[...document.querySelectorAll('${PANEL} [role^="menuitem"]')].map((e) => e.dataset.testid)`)
      check('★ 열 머리 메뉴의 "이름 바꾸기" 바로 아래에 "설명"', items.indexOf('db-column-description') === items.indexOf('db-column-rename') + 1 && items.includes('db-column-rename'), JSON.stringify(items))
      await key('Escape')
      const focused = await openForm(num)
      await typeText('버릴 글')
      await key('Escape')
      const back = await waitFor(`!document.querySelector('${INPUT}') && document.activeElement?.getAttribute('data-testid') === 'db-column-description'`, 5000)
      check('★ Esc 는 입력만 닫고 메뉴의 "설명" 으로 돌아온다(저장하지 않는다)', focused && back && (await has(PANEL)) && !(await has('[data-testid="db-property-info"]')), JSON.stringify([focused, back, await active()]))
      await key('Escape')
      await openForm(num)
      await typeText('주문한 개수\n둘째 줄 <b>')
      // 거절 — 친 글과 까닭이 남는다
      await evaluate(`(() => { window.__dd1 ??= window.fetch; window.fetch = (u, o) => (o?.method === 'PATCH' && String(u).includes('/properties/'))
          ? Promise.resolve(new Response(JSON.stringify({ error: 'locked' }), { status: 409, headers: { 'content-type': 'application/json' } }))
          : window.__dd1(u, o) })()`)
      await enter(MOD)
      const refused = await appears('[data-testid="db-column-description-form"] [role="alert"]')
      check('★ 저장이 거절되면 친 글이 남고 까닭이 선다 · 포커스는 입력에', refused && (await evaluate(`document.querySelector('${INPUT}')?.value`)) === '주문한 개수\n둘째 줄 <b>' && (await active()) === 'db-column-description-input',
        JSON.stringify([refused, await active()]))
      await evaluate(`window.fetch = window.__dd1`)
      const tab = await openTab(`${URL_OF}?v=${view}`)
      try {
        const tabReady = await tab.waitFor(`!!document.querySelector('${MENU(num)}')`, 20000)
        await send('Page.bringToFront')
        await sleep(1500) // 둘째 탭의 실시간 구독이 서야 뒤의 변경이 간다
        await enter(MOD)
        const saved = await appears(INFO(num))
        check('★ Ctrl(Cmd)+Enter 로 저장하면 이름 옆에 ⓘ 가 선다', saved && (await gone(INPUT)), JSON.stringify([saved]))
        check('★ 둘째 탭에도 ⓘ 가 새로고침 없이 온다', tabReady && (await tab.waitFor(`!!document.querySelector('${INFO(num)}')`, 20000)))

        // 데이터베이스 설명이 둘째 탭에도 온다
        await waitHydrated('[data-testid="db-description-add"]', 10000)
        await clickSelector('[data-testid="db-description-add"]')
        await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-description-input'`, 8000)
        await typeText('이 표는 주문을 모은다\n**굵게** <script>')
        await evaluate(`document.activeElement.blur()`)
        const shown = await appears('[data-testid="db-description"]')
        check('★ "설명 추가" → 치고 벗어나면 저장되어 제목 아래에 글 그대로 선다',
          shown && (await textOf('[data-testid="db-description"]')) === '이 표는 주문을 모은다\n**굵게** <script>', JSON.stringify(await textOf('[data-testid="db-description"]')))
        // 경로(트리 신호)는 보이는 탭만 묻는다(FX-15) — 둘째 탭을 앞에 세운다
        await tab.send('Page.bringToFront')
        check('★ 둘째 탭에도 데이터베이스 설명이 온다', await tab.waitFor(`(document.querySelector('[data-testid="db-description"]')?.textContent ?? '').startsWith('이 표는 주문을 모은다')`, 20000))
      } finally {
        await tab.close?.()
        await send('Page.bringToFront')
      }

      // 마우스 · 키보드 · 터치로 보기
      const info = await center(INFO(num))
      await move(info.x, info.y)
      const hovered = await appears(TIP, 5000)
      check('★ ⓘ 에 올리면 설명이 뜬다(줄바꿈 · 글 그대로)', hovered && (await textOf(TIP)) === '주문한 개수\n둘째 줄 <b>', JSON.stringify(await textOf(TIP)))
      await snap('dd1-tooltip.png')
      await move(5, 5)
      check('벗어나면 닫힌다', await gone(TIP, 3000))
      await evaluate(`document.querySelector('${INFO(num)}').focus()`)
      const keyed = await appears(TIP, 5000)
      const described = await evaluate(`(() => { const b = document.querySelector('${INFO(num)}'); const d = document.getElementById(b.getAttribute('aria-describedby')); const th = document.querySelector('${TH(num)}'); return [d?.textContent ?? null, th.getAttribute('aria-describedby') === b.getAttribute('aria-describedby')] })()`)
      check('★ 키보드 포커스로도 뜨고 열 이름의 설명으로 읽힌다', keyed && described[0] === '주문한 개수\n둘째 줄 <b>' && described[1], JSON.stringify([keyed, described]))
      await key('Escape')
      check('Esc 로 닫힌다 · 열 메뉴는 열리지 않는다', (await gone(TIP, 3000)) && !(await has(PANEL)))
      await evaluate(`document.activeElement.blur()`)

      // ⓘ 를 잡고 끌어도 열은 움직이지 않는다 · 눌러도 열 메뉴가 열리지 않는다
      const before = await headers()
      const at = await center(INFO(num))
      await move(at.x, at.y)
      await press(at.x, at.y)
      for (let i = 1; i <= 8; i += 1) {
        await move(at.x + i * 40, at.y, true)
        await sleep(16)
      }
      const dragged = await has('th[data-col-dragging]')
      await release(at.x + 320, at.y)
      await sleep(600)
      check('★ ⓘ 를 잡고 끌어도 열을 끌지 않는다', !dragged && (await headers()) === before && !(await has(PANEL)), JSON.stringify([dragged, before, await headers()]))
      await clickSelector(INFO(num))
      check('★ ⓘ 를 눌러도 열 메뉴가 열리지 않는다', (await appears(TIP, 5000)) && !(await has(PANEL)))
      const t = await center(INFO(num))
      await click(5, 5)
      await gone(TIP, 3000)
      await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
      try {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: t.x, y: t.y }] })
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        const touched = await appears(TIP, 5000)
        await sleep(300) // 마우스가 떠날 때 걸린 닫기(150ms)가 뒤늦게 닫지 않는다
        const stays = await has(TIP)
        check('★ 터치로 누르면 설명이 뜬 채로 있다 — 마우스가 막 떠났어도', touched && stays && !(await has(PANEL)), JSON.stringify([touched, stays]))
      } finally {
        await send('Emulation.setTouchEmulationEnabled', { enabled: false })
      }

      // 행 화면
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${row}` })
      await sleep(200)
      const onRow = await waitHydrated('[data-testid="db-property-info"]', 20000)
      // 행 화면에는 감춘 표(레이아웃의 다른 모양)가 함께 있을 수 있다 — 보이는 ⓘ 를 고른다
      await waitFor(`[...document.querySelectorAll('[data-testid="db-property-info"]')].some((e) => e.checkVisibility())`, 8000)
      await evaluate(`[...document.querySelectorAll('[data-testid="db-property-info"]')].find((e) => e.checkVisibility())?.focus()`)
      check('★ 행 화면의 속성 이름 옆에도 ⓘ 가 서고 설명이 뜬다', onRow && (await appears(TIP, 5000)) && ((await textOf(TIP)) ?? '').startsWith('주문한 개수'), JSON.stringify([onRow, await active(), await textOf(TIP)]))
      await snap('dd1-row.png')

      // 옆 보기 — 같은 ⓘ. Esc 는 풍선만 닫고(옆 보기는 남는다) 그다음 Esc 가 옆 보기를 닫는다
      const PEEK = '[data-testid="row-peek"]'
      await api('PATCH', `/views/${view}`, { openPagesIn: 'side_peek' })
      await open()
      await clickUntil(`tr[data-row-id="${row}"] [data-testid="db-row-open"]`, `!!document.querySelector('${PEEK} [data-testid="db-property-info"]')`)
      await waitHydrated(`${PEEK} [data-testid="db-property-info"]`, 15000)
      await evaluate(`[...document.querySelectorAll('${PEEK} [data-testid="db-property-info"]')].find((e) => e.checkVisibility())?.focus()`)
      const peekTip = (await appears(TIP, 5000)) && ((await textOf(TIP)) ?? '').startsWith('주문한 개수')
      await snap('dd1-peek.png')
      await key('Escape')
      const tipOnly = (await gone(TIP, 3000)) && (await has(PEEK))
      await key('Escape')
      check('★ 옆 보기의 ⓘ — 설명이 뜨고 Esc 는 풍선만, 그다음 Esc 가 옆 보기를 닫는다', peekTip && tipOnly && (await gone(PEEK, 8000)), JSON.stringify([peekTip, tipOnly]))

      // 아주 좁은 열 — ⓘ 를 감추고 이름을 남긴다(설명은 열 메뉴에서 읽는다)
      const narrowed = await api('PATCH', `/views/${view}/columns/${num}`, { width: 80 })
      await open()
      const narrow = await evaluate(`(() => { const th = document.querySelector('${TH(num)}'); return { width: Math.round(th.getBoundingClientRect().width), info: !!th.querySelector('[data-testid="db-property-info"]')?.checkVisibility(), text: th.innerText.trim() } })()`)
      await snap('dd1-narrow.png')
      check('★ 아주 좁은 열에서는 ⓘ 를 감추고 이름이 남는다', narrow.width <= 100 && !narrow.info && narrow.text.includes('수'), JSON.stringify([narrowed.status, narrow]))
      await api('PATCH', `/views/${view}/columns/${num}`, { width: 160 })

      // 게시한 화면 — 데이터베이스 설명만 보이고 속성 설명은 나가지 않는다
      const publicToken = (await api('PUT', `/pages/${db.id}/publish`)).body?.token
      const publicHtml = publicToken ? await (await fetch(`${BASE}/p/${publicToken}`)).text() : ''
      await send('Page.navigate', { url: `${BASE}/p/${publicToken}` })
      const publicShown = await appears('[data-testid="public-db-description"]', 15000)
      const publicText = await evaluate(`(() => { const e = document.querySelector('[data-testid="public-db-description"]'); return e && { text: e.innerText, space: getComputedStyle(e).whiteSpace, after: !!(document.querySelector('h1')?.compareDocumentPosition(e) & 4) } })()`)
      await snap('dd1-public.png')
      check('★ 게시한 화면 — 데이터베이스 설명이 제목 아래에 글 그대로 서고 속성 설명은 나가지 않는다',
        publicShown && publicText.text.startsWith('이 표는 주문을 모은다\n') && publicText.space === 'pre-wrap' && publicText.after && publicHtml.includes('이 표는 주문을 모은다') && !publicHtml.includes('주문한 개수'),
        JSON.stringify([publicText, publicHtml.length, publicHtml.includes('주문한 개수')]))
      await api('DELETE', `/pages/${db.id}/publish`)

      // 비우기
      await open()
      await openForm(num)
      await evaluate(`document.querySelector('${INPUT}').select()`)
      await key('Backspace')
      await clickSelector('[data-testid="db-column-description-save"]')
      check('★ 빈 글로 저장하면 ⓘ 가 사라진다', (await gone(INFO(num))) && (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.propertyId === num).description === undefined)
      await api('PATCH', `${ds}/properties/${memo}`, { description: '메모의 설명' })

      // ═ 데이터베이스 설명 — 고치기 · Esc ═
      await open(`${URL_OF}?v=${view}`, '[data-testid="db-description"]')
      await clickSelector('[data-testid="db-description"]')
      await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-description-input'`, 8000)
      await typeText(' 버릴 말')
      await key('Escape')
      const reverted = await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-description'`, 5000)
      check('★ Esc 는 되돌리고 포커스는 설명으로', reverted && !(await textOf('[data-testid="db-description"]')).includes('버릴'), JSON.stringify([reverted, await active()]))
      await clickSelector('[data-testid="db-description"]')
      await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-description-input'`, 8000)
      await typeText(' 고친 말')
      await evaluate(`document.activeElement.blur()`)
      check('★ 고치고 벗어나면 저장된다', await waitFor(`(document.querySelector('[data-testid="db-description"]')?.textContent ?? '').endsWith('<script> 고친 말')`, 8000))
      await send('Page.reload', {})
      check('새로고침해도 그대로', await waitFor(`(document.querySelector('[data-testid="db-description"]')?.textContent ?? '').endsWith('<script> 고친 말')`, 20000))
      await snap('dd1-database.png')

      // 본문 안의 표
      const host = (await api('POST', '/pages', {})).body.page.id
      made.push(host)
      const inline = (await api('POST', `/pages/${host}/databases`, { name: `설명 인라인 ${stamp}` })).body.database
      await api('PATCH', `/databases/${inline.id}`, { description: '본문 안의 설명' })
      const BOX = `[data-block-id="${inline.id}"] .blk-database-preview`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
      const inlineShown = await waitFor(`document.querySelector('${BOX} [data-testid="inline-db-description"]')?.textContent === '본문 안의 설명'`, 20000)
      check('★ 본문 안의 표에 설명이 읽기 전용으로 선다', inlineShown && !(await has(`${BOX} [data-testid="db-description"]`)))
      await snap('dd1-inline.png')

      // ═ 뷰 링크 복사 ═
      await open(`${URL_OF}?v=${other}`, '[data-testid="db-view-menu"]')
      const stub = (ok) => evaluate(`(() => { window.__copied = null; navigator.clipboard.writeText = (t) => { window.__copied = t; return ${ok} ? Promise.resolve() : Promise.reject(new Error('denied')) }
          if (!${ok}) document.execCommand = () => false })()`)
      const copyFromMenu = async () => {
        await clickUntil('[data-testid="db-view-menu"]', `!!document.querySelector('[data-testid="db-view-copy-link"]')`)
        await clickSelector('[data-testid="db-view-copy-link"]')
        await waitFor(`(document.querySelector('[data-testid="db-view-link-notice"]')?.textContent ?? '') !== ''`, 5000)
        return { url: await evaluate('window.__copied'), notice: await textOf('[data-testid="db-view-link-notice"]') }
      }
      await stub(true)
      const copied = await copyFromMenu()
      check('★ "뷰 링크 복사" — 그 뷰의 주소 · 알리고(role=status) 포커스는 메뉴 단추로', copied.url === `${URL_OF}?v=${other}` && copied.notice === '뷰 링크를 복사했습니다.'
        && (await evaluate(`document.querySelector('[data-testid="db-view-link-notice"]').getAttribute('role')`)) === 'status' && (await active()) === 'db-view-menu', JSON.stringify([copied, await active()]))
      const linked = await openTab(copied.url)
      try {
        check('★ 복사한 주소를 새 탭에서 열면 그 뷰', await linked.waitFor(`document.querySelector('[data-testid="db-view-tab"][aria-current]')?.dataset.viewId === '${other}'`, 20000))
      } finally {
        await linked.close?.()
        await send('Page.bringToFront')
      }
      await stub(false)
      const failedCopy = await copyFromMenu()
      check('★ 못 복사하면 주소를 보여 준다', failedCopy.notice === `복사하지 못했습니다. 이 링크를 직접 복사하세요: ${URL_OF}?v=${other}`, JSON.stringify(failedCopy))
      await snap('dd1-link-failed.png')

      const mine = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '내 것', personal: true })).body.view.id
      await open(`${URL_OF}?v=${mine}`, '[data-testid="db-view-menu"]')
      await clickUntil('[data-testid="db-view-menu"]', `!!document.querySelector('[data-testid="db-view-copy-link"]')`)
      check('★ 나만 보는 뷰의 항목은 "나만 볼 수 있는 뷰입니다" 를 덧붙인다', (await textOf('[data-testid="db-view-copy-link"]')) === '뷰 링크 복사나만 볼 수 있는 뷰입니다')
      await snap('dd1-link-personal.png')
      await key('Escape')

      const dash = (await api('POST', `/databases/${db.id}/views`, { type: 'dashboard', name: '대시' })).body.view.id
      const widget = (await api('POST', `/views/${dash}/dashboard/widgets`, { dataSourceId: db.dataSourceId, type: 'table' })).body.widgetId
      await open(`${URL_OF}?view=${widget}`, '[data-testid="db-view-menu"]')
      await stub(true)
      const widgetCopy = await copyFromMenu()
      check('★ 전체로 연 위젯의 링크는 "전체로 열기" 의 주소(?view=)', widgetCopy.url === `${URL_OF}?view=${widget}`, JSON.stringify(widgetCopy))

      // ═ 볼 수만 있는 사람 ═
      await browseAs(viewer.token)
      try {
        await open(`${URL_OF}?v=${view}`, INFO(memo))
        await evaluate(`document.querySelector('${INFO(memo)}').focus()`)
        check('★ 볼 수만 있는 사람 — 설명은 보이고 "설명 추가" · 고치기 단추는 없다', (await appears(TIP, 5000))
          && (await evaluate(`document.querySelector('[data-testid="db-description"]')?.tagName`)) === 'P' && !(await has('[data-testid="db-description-add"]')))
        if (await has(MENU(memo))) {
          await openMenu(memo)
          check('열 메뉴에는 설명 글만 있고 "설명" 항목은 없다', !(await has(`${PANEL} [data-testid="db-column-description"]`)) && (await textOf(`${PANEL} [data-testid="db-column-description-text"]`)) === '메모의 설명', JSON.stringify(await textOf(PANEL)))
          await key('Escape')
        }
        await stub(true)
        const theirs = await copyFromMenu()
        check('★ 볼 수만 있는 사람도 뷰 링크를 복사한다', theirs.url === `${URL_OF}?v=${view}`, JSON.stringify(theirs))
      } finally {
        await browseAs(session)
      }

      // ═ 잠긴 데이터베이스 ═
      await api('PUT', `/databases/${db.id}/lock`)
      await open(`${URL_OF}?v=${view}`, MENU(memo))
      await openMenu(memo)
      check('★ 잠기면 "설명" 항목이 없고 글은 읽을 수 있다', !(await has(`${PANEL} [data-testid="db-column-description"]`)) && (await textOf(`${PANEL} [data-testid="db-column-description-text"]`)) === '메모의 설명'
        && (await evaluate(`document.querySelector('[data-testid="db-description"]')?.tagName`)) === 'P' && !(await has('[data-testid="db-description-add"]')),
        JSON.stringify([await textOf(PANEL), await evaluate(`document.querySelector('[data-testid="db-description"]')?.tagName ?? null`)]))
      await key('Escape')
      await api('DELETE', `/databases/${db.id}/lock`)

      // ═ 390px ═
      await api('PATCH', `${ds}/properties/${num}`, { description: '좁은 폭의 설명 '.repeat(12).trim() })
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await open(`${URL_OF}?v=${view}`, INFO(num))
        await evaluate(`document.querySelector('${INFO(num)}').focus()`)
        await appears(TIP, 5000)
        const box = () => evaluate(`(() => { const r = (document.querySelector('${TIP}') ?? document.querySelector('${PANEL}'))?.getBoundingClientRect(); return r ? [r.left, r.right, innerWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth] : null })()`)
        const tip = await box()
        check('★ 390px — 설명 풍선이 화면 안이고 페이지가 가로로 넘치지 않는다', tip !== null && tip[0] >= 0 && tip[1] <= tip[2] && tip[3] <= 0, JSON.stringify(tip))
        await snap('dd1-390-tooltip.png')
        await evaluate(`document.activeElement.blur()`)
        await openForm(num)
        const form = await box()
        check('★ 390px — 설명 입력이 화면 안이다', form !== null && form[0] >= 0 && form[1] <= form[2], JSON.stringify(form))
        await snap('dd1-390-form.png')
        await key('Escape')
        await key('Escape')
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }
    } finally {
      await browseAs(session)
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
