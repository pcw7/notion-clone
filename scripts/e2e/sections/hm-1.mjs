import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, click, clickSelector, createUser, evaluate, joinAs, key, sectionIf, sectionThrew, send, session, snap,
    typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('열 머리 메뉴 — 끼워 넣기 · 복제 · 필터 (HM-1 · F-03-02 · F-04-09)')) { try {
    // 머리 메뉴에서 왼쪽 · 오른쪽에 속성 추가 → 속성 복제 → 이 속성으로 필터. 거절되는 길 · 키보드만 · 볼 수만 있는 사람 · 390px.
    // 사진은 E2E_PHOTOS 폴더가 주어졌을 때만. 자기 데이터를 만든다.
    const stamp = Date.now()
    // 개인 최상위 — 뒤의 "볼 수만 있는 사람" 에게 view 만 준다(워크스페이스 전체 권한이 없어야 한다)
    const db = (await api('POST', '/databases', { name: `머리 메뉴 HM-1 ${stamp}`, privateTop: true })).body.database
    try {
      const ds = `/data-sources/${db.dataSourceId}`
      const add = async (name, type) => (await api('POST', `${ds}/properties`, { name, type })).body.property.id
      const text = await add('메모', 'rich_text')
      const sel = await add('태그', 'select')
      const option = (await api('POST', `${ds}/properties/${sel}/options`, { name: '빨강', color: 'red' })).body.option.id
      const view = db.defaultViewId
      const row = (await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: sel, value: { type: 'select', select: { id: option } } }] })).body.row.id
      const other = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '다른' })).body.view.id
      const columnsOf = async (id) => (await api('GET', `/views/${id}`)).body.view.columns
      const TH = (id) => `th[data-property-id="${id}"]`
      const MENU = (id) => `${TH(id)} [data-testid="db-column-menu"]`
      const PANEL = '[data-testid="db-column-menu-panel"]'
      const FORM = '[data-testid="db-add-column-form"]'
      const headers = () => evaluate(`[...document.querySelectorAll('thead th[data-property-id]')].map((th) => th.dataset.propertyId)`)
      const items = () => evaluate(`[...document.querySelectorAll('${PANEL} [role^="menuitem"]')].map((e) => e.dataset.testid)`)
      const open = async (url = `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}`) => {
        await send('Page.navigate', { url })
        await sleep(200)
        await waitHydrated(MENU(text), 20000)
      }
      const clickOn = async (selector) => {
        await waitFor(`!!document.querySelector(${JSON.stringify(selector)})`, 8000)
        const p = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null
            e.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
        if (p) await click(p.x, p.y)
        return p !== null
      }
      const openMenu = async (id) => {
        await clickOn(MENU(id))
        return waitFor(`!!document.querySelector('${PANEL} [role^="menuitem"]')`, 8000)
      }
      const pick = async (id, item) => {
        await openMenu(id)
        await clickOn(`${PANEL} [data-testid="${item}"]`)
      }
      const enter = async () => {
        const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
        await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: '\r', unmodifiedText: '\r' })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      }
      /** 키보드만 — 머리 단추에 포커스 → Enter → ↓ 로 항목까지 → Enter. */
      const pickByKeys = async (id, item) => {
        await evaluate(`document.querySelector('${MENU(id)}').focus()`)
        await enter()
        await waitFor(`!!document.querySelector('${PANEL}') && document.querySelector('${PANEL}').contains(document.activeElement)`, 8000)
        for (let i = 0; i < 20; i += 1) {
          if (await evaluate(`document.activeElement?.dataset.testid === ${JSON.stringify(item)}`)) break
          await key('ArrowDown')
        }
        await enter()
      }
      const focusName = () => evaluate(`document.querySelector('${FORM} [aria-label="속성 이름"]').focus()`)
      const pickType = (type) => evaluate(`(() => { const s = document.querySelector('${FORM} [aria-label="속성 유형"]'); s.value = ${JSON.stringify(type)}; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      /** 화면이 보내는 쓰기 요청을 센다. `refuse` 로 끝나는 주소는 그 까닭으로 거절한다. */
      const watchWrites = (refuse = null) => evaluate(`(() => {
          window.__hm1 ??= window.fetch
          window.__writes = []
          window.fetch = (u, o) => {
            const method = o?.method ?? 'GET'
            if (method !== 'GET') window.__writes.push(method + ' ' + u)
            const refuse = ${JSON.stringify(refuse)}
            if (method === 'POST' && refuse !== null && String(u).endsWith(refuse)) {
              return Promise.resolve(new Response(JSON.stringify({ error: 'too_large' }), { status: 400, headers: { 'content-type': 'application/json' } }))
            }
            return window.__hm1(u, o)
          }
        })()`)
      const writes = () => evaluate(`window.__writes`)

      await open()
      await openMenu(text)
      const order = await items()
      const at = (id) => order.indexOf(id)
      check('★ 메뉴의 순서 — 정렬 아래 필터 · 옮기기 위 끼워 넣기 · 숨기기 위 복제',
        at('db-column-filter') > 0 && at('db-column-insert-left') > at('db-column-filter') && at('db-column-insert-right') === at('db-column-insert-left') + 1 &&
        at('db-column-duplicate') > at('db-column-insert-right') && at('db-column-hide') === at('db-column-duplicate') + 1, order.join(' '))
      await snap('hm1-menu.png')
      await key('Escape')
      const first = (await headers())[0]
      await openMenu(first)
      check('제목 열 — 복제는 없다', !(await items()).includes('db-column-duplicate'), (await items()).join(' '))
      await key('Escape')

      // ── 끼워 넣기 ──
      await pick(sel, 'db-column-insert-left')
      // 폼은 body 로 포털된다 — 머리 칸의 아래 · 곁에 섰는지는 좌표로 본다
      const beside = `(() => { const f = document.querySelector('${FORM}')?.getBoundingClientRect(); const h = document.querySelector('${TH(sel)}').getBoundingClientRect()
          return !!f && f.top >= h.bottom - 8 && f.top <= h.bottom + 40 && f.left < h.right && f.right > h.left })()`
      check('★ 폼이 그 열 곁에 선다', await waitFor(beside, 8000),
        JSON.stringify(await evaluate(`[document.querySelector('${FORM}')?.getBoundingClientRect(), document.querySelector('${TH(sel)}')?.getBoundingClientRect()]`)))
      await snap('hm1-insert.png')
      await waitFor(`!!document.querySelector('${FORM} [aria-label="속성 이름"]')`, 5000)
      await focusName()
      await typeText('왼쪽 글')
      await enter()
      await waitFor(`!document.querySelector('${FORM}') && document.querySelectorAll('thead th[data-property-id]').length === 4`, 15000)
      let now = await headers()
      const left = now[now.indexOf(sel) - 1]
      check('★ 왼쪽에 끼운 글 속성이 그 자리에 서고 머리에 포커스',
        left !== text && now.indexOf(left) === now.indexOf(text) + 1 && (await waitFor(`document.activeElement === document.querySelector('${MENU(left)}')`, 8000)), JSON.stringify(now))

      // 오른쪽에 수식 — 키보드만으로
      await pickByKeys(text, 'db-column-insert-right')
      await waitFor(`!!document.querySelector('${FORM} [aria-label="속성 유형"]')`, 8000)
      await pickType('formula')
      await waitFor(`!!document.querySelector('${FORM} [data-testid="db-formula-expression"]')`, 10000)
      await focusName()
      await typeText('오른쪽 식')
      await evaluate(`document.querySelector('${FORM} [data-testid="db-formula-expression"]').focus()`)
      await typeText('1 + 2')
      await waitFor(`!document.querySelector('${FORM} button[type="submit"]').disabled`, 8000)
      await evaluate(`document.querySelector('${FORM} button[type="submit"]').focus()`)
      await enter()
      await waitFor(`!document.querySelector('${FORM}') && document.querySelectorAll('thead th[data-property-id]').length === 5`, 15000)
      now = await headers()
      const right = now[now.indexOf(text) + 1]
      check('★ 오른쪽에 끼운 수식 속성(키보드만) — 그 자리 · 머리에 포커스',
        right !== left && right !== sel && (await waitFor(`document.activeElement === document.querySelector('${MENU(right)}')`, 8000)), JSON.stringify(now))
      const expected = JSON.stringify(now)
      await open()
      check('★ 새로고침 뒤에도 같은 자리', JSON.stringify(await headers()) === expected, JSON.stringify(await headers()))
      const otherIds = (await columnsOf(other)).map((c) => c.propertyId)
      check('다른 뷰에는 맨 끝에 선다', JSON.stringify(otherIds.slice(-2)) === JSON.stringify([left, right]), JSON.stringify(otherIds))

      // ── 복제 — 거절되는 길(키보드) 먼저 ──
      await watchWrites('/duplicate')
      await pickByKeys(sel, 'db-column-duplicate')
      const refused = await waitFor(`!!document.querySelector('${PANEL} [role="alert"]')`, 8000)
      const held = await evaluate(`!!document.querySelector('${PANEL}')?.contains(document.activeElement)`)
      await key('Escape')
      check('★ 거절되면 메뉴에 까닭 · 포커스가 메뉴 안에 남고 Esc 로 연 단추에 돌아온다',
        refused && held && (await waitFor(`!document.querySelector('${PANEL}') && document.activeElement === document.querySelector('${MENU(sel)}')`, 5000)), JSON.stringify([refused, held]))
      await evaluate(`window.fetch = window.__hm1`)

      await pickByKeys(sel, 'db-column-duplicate')
      await waitFor(`document.querySelectorAll('thead th[data-property-id]').length === 6`, 15000)
      const said = await waitFor(`document.querySelector('[data-testid="db-table-status"]')?.textContent === "'태그 (1)' 을 만들었습니다"`, 8000)
      now = await headers()
      const copy = now[now.indexOf(sel) + 1]
      check('★ 복제 — 원본 바로 오른쪽 · 알림 · 머리에 포커스(키보드만)',
        said && (await waitFor(`document.activeElement === document.querySelector('${MENU(copy)}')`, 8000)), JSON.stringify([said, now]))
      const cellText = (id) => evaluate(`document.querySelector('tbody tr[data-row-id="${row}"] td[data-property-id="${id}"]')?.textContent ?? null`)
      const optionsOf = async () => Object.fromEntries((await columnsOf(view)).filter((c) => c.propertyId === sel || c.propertyId === copy).map((c) => [c.propertyId, c.options]))
      let options = await optionsOf()
      check('★ 옵션 이름 · 색 · 값이 같고 id 는 새것',
        (await waitFor(`document.querySelector('tbody tr[data-row-id="${row}"] td[data-property-id="${copy}"]')?.textContent.includes('빨강')`, 8000)) &&
        (await cellText(copy)) === (await cellText(sel)) && options[copy][0].name === '빨강' && options[copy][0].color === 'red' && options[copy][0].id !== option,
        JSON.stringify(options))
      await api('PATCH', `${ds}/properties/${copy}/options/${options[copy][0].id}`, { name: '파랑' })
      options = await optionsOf()
      check('★ 사본의 옵션을 고쳐도 원본은 그대로', options[copy][0].name === '파랑' && options[sel][0].name === '빨강', JSON.stringify(options))
      check('복제는 다른 뷰에서도 원본 바로 오른쪽', await (async () => {
        const ids = (await columnsOf(other)).map((c) => c.propertyId)
        return ids[ids.indexOf(sel) + 1] === copy
      })())

      // ── 이 속성으로 필터 ──
      await open()
      await watchWrites()
      await pick(text, 'db-column-filter')
      const VALUE_FOCUSED = `!!document.activeElement?.closest('[data-testid="db-filter-rule"] [data-rule-value]')`
      const RULES = `document.querySelectorAll('[data-testid="db-filter-rule"]').length`
      check('★ 필터 줄이 서고 값 칸에 포커스', (await waitFor(`${RULES} === 1 && ${VALUE_FOCUSED}`, 10000)), String(await evaluate(RULES)))
      await snap('hm1-filter.png')
      await sleep(800)
      const stored = async () => (await api('GET', `/views/${view}`)).body.view.filter
      check('★ 값을 넣기 전에는 쓰기 0번', (await writes()).length === 0 && !(await stored()), JSON.stringify([await writes(), await stored()]))
      await typeText('없는 값')
      await enter()
      await waitFor(`window.__writes.length >= 1`, 8000)
      await sleep(800)
      check('값을 넣으면 저장한다', JSON.stringify(await stored()).includes('없는 값'), JSON.stringify(await stored()))

      // 이미 조건이 있을 때 — 키보드만 · 뒤에 붙는다(제목 열에서)
      await open()
      await pickByKeys(first, 'db-column-filter')
      check('★ 있는 조건 뒤에 붙고 값 칸에 포커스(키보드만)',
        (await waitFor(`${RULES} === 2 && ${VALUE_FOCUSED} && !!document.activeElement.closest('[data-testid="db-filter-rule"]:last-of-type')`, 10000)), String(await evaluate(RULES)))
      await api('PATCH', `/views/${view}`, { filter: null })

      // ── 맨 앞 열의 왼쪽 · 맨 끝 열의 오른쪽 ──
      const insertAt = async (id, item, name) => {
        const had = await headers()
        await pick(id, item)
        await waitFor(`!!document.querySelector('${FORM} [aria-label="속성 이름"]')`, 8000)
        await focusName()
        await typeText(name)
        await enter()
        await waitFor(`!document.querySelector('${FORM}') && document.querySelectorAll('thead th[data-property-id]').length === ${had.length + 1}`, 15000)
        const now = await headers()
        // 새 머리로 굴려 포커스를 두는 일은 다음 프레임이다 — 그 전에 다음 열의 메뉴를 누르면 누르는 사이 표가 굴러 빗나간다
        const made = now.find((h) => !had.includes(h))
        await waitFor(`document.activeElement === document.querySelector('${MENU(made)}')`, 8000)
        return { had, now }
      }
      await open()
      const front = await insertAt((await headers())[0], 'db-column-insert-left', '맨 앞')
      check('★ 맨 앞 열(제목)의 왼쪽에도 넣는다', front.now.length === front.had.length + 1 && JSON.stringify(front.now.slice(1)) === JSON.stringify(front.had), JSON.stringify(front))
      const back = await insertAt(front.now.at(-1), 'db-column-insert-right', '맨 끝')
      check('★ 맨 끝 열의 오른쪽에도 넣는다', back.now.length === back.had.length + 1 && JSON.stringify(back.now.slice(0, -1)) === JSON.stringify(back.had), JSON.stringify(back))
      await open()
      check('새로고침 뒤에도 앞뒤 자리가 그대로다', JSON.stringify(await headers()) === JSON.stringify(back.now), JSON.stringify(await headers()))

      // ── 본문 안의 데이터베이스 — 접힌 도구줄이 펴지며 필터 줄이 선다 · 제안 모드에서는 머리 메뉴가 없다 ──
      const page = (await api('POST', '/pages', { title: `머리 메뉴 본문 ${stamp}`, privateTop: true })).body.page.id
      const inline = (await api('POST', `/pages/${page}/databases`, { name: `본문 표 ${stamp}` })).body.database
      const memo = (await api('POST', `/data-sources/${inline.dataSourceId}/properties`, { name: '메모', type: 'rich_text' })).body.property.id
      const BOX = `[data-block-id="${inline.id}"] .blk-database-preview`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true' && document.querySelector('section[aria-label="본문"]')?.dataset.online === 'true'`, 15000)
      await waitHydrated(`${BOX} ${MENU(memo)}`, 20000)
      const folded = await evaluate(`!document.querySelector('${BOX} [data-testid="db-toolbar"]')`)
      await clickOn(`${BOX} ${MENU(memo)}`)
      await waitFor(`!!document.querySelector('${PANEL} [data-testid="db-column-filter"]')`, 8000)
      await clickOn(`${PANEL} [data-testid="db-column-filter"]`)
      check('★ 본문 안의 표 — 접힌 도구줄이 펴지고 필터 줄이 서며 값 칸에 포커스',
        folded && (await waitFor(`!!document.querySelector('${BOX} [data-testid="db-toolbar"]') && ${RULES} === 1 && ${VALUE_FOCUSED}`, 10000)),
        JSON.stringify([folded, await evaluate(RULES), await evaluate(`document.activeElement?.outerHTML.slice(0, 160)`)]))
      await key('Escape')
      let suggesting = false
      for (let i = 0; i < 4 && !suggesting; i += 1) {
        await clickSelector('[data-testid="suggestion-mode-toggle"]')
        suggesting = await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 2000)
      }
      check('★ 제안 모드에서는 본문 표에 머리 메뉴가 없다',
        suggesting && (await waitFor(`!!document.querySelector('${BOX} ${TH(memo)}') && !document.querySelector('${BOX} [data-testid="db-column-menu"]')`, 8000)), String(suggesting))
      await api('POST', `/pages/${page}/trash`, {})

      // ── 390px ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await open()
        await openMenu(text)
        const inside = (selector) => evaluate(`(() => { const r = document.querySelector('${selector}')?.getBoundingClientRect(); return r ? [r.left, r.right] : null })()`)
        const menuBox = await inside(PANEL)
        await clickOn(`${PANEL} [data-testid="db-column-insert-right"]`)
        await waitFor(`!!document.querySelector('${FORM}')`, 8000)
        await sleep(300)
        const formBox = await inside(FORM)
        const fits = (b) => b !== null && b[0] >= -1 && b[1] <= 391
        check('390px — 메뉴와 끼워 넣는 폼이 화면 안에 선다', fits(menuBox) && fits(formBox), JSON.stringify([menuBox, formBox]))
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`머리 메뉴 보기 ${stamp % 100000}`), 'member')
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      try {
        await browseAs(viewer.token)
        await open()
        await openMenu(text)
        const seen = (await items()).join(' ')
        await clickOn(`${PANEL} [data-testid="db-column-filter"]`)
        check('★ 볼 수만 있는 사람 — 머리 메뉴에는 필터 하나 · 필터 줄이 선다',
          seen === 'db-column-filter' && (await waitFor(`document.querySelectorAll('[data-testid="db-filter-rule"]').length === 1`, 10000)), seen)
      } finally {
        await browseAs(session)
      }
    } finally {
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
