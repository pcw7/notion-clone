import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, key, openTab, pressEnter, sectionIf, sectionThrew,
    send, session, snap, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('조건부 색 (RC-1 · F-03-16)')) { try {
    // 규칙 만들기(선택지의 색이 기본) → 맞는 행만 → 새로 열어도 처음부터 → 칸 · 둘째 탭의 변경 → 칸 색 → 키보드로 차례 바꾸기 → 더 보기 →
    // 고정 열 → 목록 · 그룹 표 → 볼 수만 있는 사람 → 속성 지움 · 되살림 → 390px (정본 §3.6 [보강 RC-1]). 사진은 E2E_PHOTOS 가 주어졌을 때만.
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const stamp = Date.now()
    const bothThemes = async (name) => {
      await snap(`${name}-light.png`)
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap(`${name}-dark.png`)
      await send('Emulation.setEmulatedMedia', { features: [] })
    }
    const made = []
    const viewer = await joinAs(workspaceId, await createUser(`색 보기 ${stamp % 100000}`), 'member')
    const choose = (selector, value) => evaluate(`(() => { const s = document.querySelector(${JSON.stringify(selector)}); if (!s) return false
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)})
        s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === ${JSON.stringify(value)} })()`)
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
      const db = (await api('POST', '/databases', { name: `조건부 색 ${stamp}`, privateTop: true })).body.database
      made.push(db.id)
      const ds = `/data-sources/${db.dataSourceId}`
      const add = async (name, type) => (await api('POST', `${ds}/properties`, { name, type })).body.property.id
      const stateProp = await add('상태', 'select')
      const countProp = await add('수량', 'number')
      const wide = []
      for (const name of ['글1', '글2', '글3']) wide.push(await add(name, 'rich_text'))
      const option = async (name, color) => (await api('POST', `${ds}/properties/${stateProp}/options`, { name, color })).body.option.id
      const doing = await option('진행', 'red')
      const todo = await option('할 일', 'gray')
      const view = db.defaultViewId
      const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      for (const id of wide) await api('PATCH', `/views/${view}/columns/${id}`, { width: 400 })
      const addRow = async (name, state, count) =>
        (await api('POST', `/views/${view}/rows`, { cells: [
          { propertyId: titleProp, value: { type: 'title', title: [textRun(name)] } },
          { propertyId: stateProp, value: { type: 'select', select: { id: state } } },
          { propertyId: countProp, value: { type: 'number', number: count } },
        ] })).body.row.id
      const a = await addRow('가 둘 다', doing, 10)
      const b = await addRow('나 진행만', doing, 1)
      const c = await addRow('다 수량만', todo, 10)
      const d = await addRow('라 없음', todo, 1)

      const URL_OF = (v) => `${BASE}/w/${workspaceId}/db/${db.id}?v=${v}`
      const BUTTON = '[data-testid="db-row-color-button"]'
      const PANEL = '[data-testid="db-row-color-panel"]'
      const RULE = (n) => `${PANEL} li[aria-label="${n}번 규칙"]`
      const ROW = (id) => `tr[data-row-id="${id}"]`
      const CELL = (id, prop) => `${ROW(id)} td[data-property-id="${prop}"]`
      const open = async (v = view, ready = ROW(a)) => {
        await send('Page.navigate', { url: URL_OF(v) })
        const ok = await waitFor(`!!document.querySelector(${JSON.stringify(ready)})`, 20000)
        await waitHydrated(ready, 15000)
        return ok
      }
      /** `행 색` 을 `[a, b, c, d]` 순서로 — 없으면 '' */
      const colorsOf = (ids) => evaluate(`${JSON.stringify(ids)}.map((id) => document.querySelector('tr[data-row-id="' + id + '"]')?.getAttribute('data-row-color') ?? '')`)
      const colorsAre = async (ids, expected, ms = 10000) =>
        waitFor(`JSON.stringify(${JSON.stringify(ids)}.map((id) => document.querySelector('tr[data-row-id="' + id + '"]')?.getAttribute('data-row-color') ?? '')) === ${JSON.stringify(JSON.stringify(expected))}`, ms)
      const cellColor = (id, prop) => evaluate(`document.querySelector('${CELL(id, prop)}')?.getAttribute('data-cell-color') ?? ''`)
      const styleOf = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const s = getComputedStyle(e)
          return { bg: s.backgroundColor, image: s.backgroundImage, position: s.position } })()`)
      const serverRules = async () => (await api('GET', `/views/${view}`)).body.view.rowColors ?? []
      const rulesAre = async (test) => {
        for (let i = 0; i < 80; i += 1) {
          if (test(await serverRules())) return true
          await sleep(100)
        }
        return false
      }
      const RED = 'red_background'
      const BLUE = 'blue_background'
      const openPanel = async () => {
        await clickSelector(BUTTON)
        return waitFor(`!!document.querySelector('${PANEL}')`, 10000)
      }

      check('전제 — 표가 서고 색 단추가 있다', (await open()) && (await evaluate(`!!document.querySelector('${BUTTON}')`)))

      // ═ 규칙 만들기 ═
      check('색 단추를 누르면 패널이 열린다', await openPanel())
      await clickSelector('[data-testid="db-row-color-add"]')
      check('★ 규칙을 더하면 포커스가 속성 고르개로 간다', await waitFor(`document.activeElement?.getAttribute('aria-label') === '1번 규칙 속성'`, 5000),
        String(await evaluate(`document.activeElement?.getAttribute('aria-label')`)))
      await choose(`${RULE(1)} select[aria-label="1번 규칙 속성"]`, stateProp)
      await waitFor(`[...document.querySelectorAll('${RULE(1)} [data-testid="db-filter-value"] option')].some((o) => o.value === ${JSON.stringify(doing)})`, 5000)
      await choose(`${RULE(1)} [data-testid="db-filter-value"]`, doing)
      check('★ 선택지를 고르면 그 선택지의 색(빨강)이 기본이다',
        await waitFor(`document.querySelector('${RULE(1)} [data-color="${RED}"]')?.getAttribute('aria-pressed') === 'true'`, 5000))
      check('★ 맞는 행(가 · 나)만 빨강으로 칠해진다', await colorsAre([a, b, c, d], [RED, RED, '', '']), JSON.stringify(await colorsOf([a, b, c, d])))
      check('서버에 규칙 하나가 저장됐다', await rulesAre((list) => list.length === 1 && list[0].color === RED && list[0].apply === 'row'), JSON.stringify(await serverRules()))
      await key('Escape')
      check('★ Esc — 패널이 닫히고 포커스가 색 단추로 돌아온다',
        await waitFor(`!document.querySelector('${PANEL}') && document.activeElement === document.querySelector('${BUTTON}')`, 5000),
        String(await evaluate(`document.activeElement?.outerHTML.slice(0, 120)`)))
      check('단추가 규칙 수를 말한다', await evaluate(`document.querySelector('${BUTTON}').getAttribute('aria-label') === '조건부 색 1개'`))

      // ═ 새로 열어도 처음부터 ═
      const html = await (await fetch(URL_OF(view), { headers: authed })).text()
      check('★ 서버가 그린 HTML 에 이미 색이 있다(색 없는 첫 그림이 없다)', (html.match(/data-row-color="red_background"/g) ?? []).length === 2, String((html.match(/data-row-color=/g) ?? []).length))
      await open()
      await sleep(800)
      const asked = await evaluate(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/row-colors')).length`)
      check('★ 새로 연 화면은 색을 다시 묻지 않는다', asked === 0 && (await colorsAre([a, b, c, d], [RED, RED, '', ''], 2000)), String(asked))

      // ═ 칸을 고치면 ═
      await clickSelector(CELL(d, countProp))
      await waitFor(`document.activeElement === document.querySelector('${CELL(d, countProp)}')`, 5000)
      // 둘째 탭이 고친 것
      const tab = await openTab(URL_OF(view))
      await tab.waitFor(`location.pathname.includes('/db/') && !!document.querySelector('${ROW(c)}')`, 20000)
      const patched = await tab.evaluate(`fetch('/api/workspaces/${workspaceId}/rows/${c}', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify({ cells: [{ propertyId: stateProp, value: { type: 'select', select: { id: doing } } }] }))} }).then((r) => r.status)`)
      await tab.close()
      await send('Page.bringToFront')
      check('★ 둘째 탭이 고친 행도 색이 바뀐다', patched === 200 && (await colorsAre([a, b, c, d], [RED, RED, RED, ''], 20000)), JSON.stringify([patched, await colorsOf([a, b, c, d])]))
      await api('PATCH', `/rows/${c}`, { cells: [{ propertyId: stateProp, value: { type: 'select', select: { id: todo } } }] })
      check('되돌리면 색도 걷힌다', await colorsAre([a, b, c, d], [RED, RED, '', ''], 20000), JSON.stringify(await colorsOf([a, b, c, d])))

      // ═ 둘째 규칙 · 칸 색 ═
      await open()
      await openPanel()
      await clickSelector('[data-testid="db-row-color-add"]')
      await waitFor(`!!document.querySelector('${RULE(2)}')`, 5000)
      await choose(`${RULE(2)} select[aria-label="2번 규칙 속성"]`, countProp)
      await waitFor(`!!document.querySelector('${RULE(2)} option[value="greater_than"]')`, 5000)
      await choose(`${RULE(2)} select[aria-label="2번 규칙 조건"]`, 'greater_than')
      await clickSelector(`${RULE(2)} [data-testid="db-filter-value"]`)
      await typeText('5')
      await pressEnter()
      await clickSelector(`${RULE(2)} [data-color="${BLUE}"]`)
      await choose(`${RULE(2)} select[aria-label="2번 규칙 칠할 곳"]`, 'property')
      const cellsPainted = await waitFor(`document.querySelector('${CELL(a, countProp)}')?.getAttribute('data-cell-color') === '${BLUE}' && document.querySelector('${CELL(c, countProp)}')?.getAttribute('data-cell-color') === '${BLUE}'`, 10000)
      check('★ 칸 색 — 맞는 행의 수량 칸만 파랑 · 행 색은 그대로', cellsPainted && (await colorsAre([a, c, d], [RED, '', ''], 3000)) && (await cellColor(d, countProp)) === '' && (await cellColor(a, titleProp)) === '',
        JSON.stringify([await colorsOf([a, b, c, d]), await cellColor(a, countProp), await cellColor(c, countProp), await cellColor(d, countProp)]))
      // 내가 칸을 고친 것 — 규칙은 그대로고 그 행의 버전만 바뀐다
      await rulesAre((list) => list.length === 2 && list[1].apply === 'property')
      await key('Escape')
      await open()
      await clickSelector(CELL(b, countProp))
      await waitFor(`document.activeElement === document.querySelector('${CELL(b, countProp)}')`, 5000)
      await pressEnter()
      check('전제 — 수량 칸의 편집 칸이 열린다', await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 8000))
      await evaluate(`document.activeElement.select()`)
      await typeText('7')
      await pressEnter()
      check('★ 내가 고친 칸(나의 수량 1 → 7)도 색이 따라온다', await waitFor(`document.querySelector('${CELL(b, countProp)}')?.getAttribute('data-cell-color') === '${BLUE}'`, 10000), await cellColor(b, countProp))
      // 남이 고쳐 색이 생기는 칸 — 반짝임이 먼저 서고 색은 서버의 답 뒤에 온다. 반짝임이 끝나면 그 색이 보여야 한다
      const countOf = (id, number) => api('PATCH', `/rows/${id}`, { cells: [{ propertyId: countProp, value: { type: 'number', number } }] })
      const FLASHING = (id, prop) => `document.querySelector('${CELL(id, prop)}')?.hasAttribute('data-remote-changed') === true`
      // 움직임을 켠 채로 본다 — OS 가 애니메이션을 끈 PC 에서는 흐리기가 돌지 않아 이 검사가 거저 통과한다
      const motionOn = () => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
      await motionOn()
      await countOf(d, 10)
      const flashed = await waitFor(FLASHING(d, countProp), 15000)
      const fades = await waitFor(`document.querySelector('${CELL(d, countProp)}').getAnimations().length > 0`, 2000)
      const dPainted = await waitFor(`document.querySelector('${CELL(d, countProp)}')?.getAttribute('data-cell-color') === '${BLUE}'`, 10000)
      const flashOver = await waitFor(`!(${FLASHING(d, countProp)})`, 8000)
      const afterFlash = await waitFor(`getComputedStyle(document.querySelector('${CELL(d, countProp)}')).backgroundColor === getComputedStyle(document.querySelector('${CELL(a, countProp)}')).backgroundColor`, 1500)
      check('★ 남이 고친 칸은 반짝인 뒤 새 칸 색으로 보인다', flashed && fades && dPainted && flashOver && afterFlash,
        JSON.stringify({ flashed, fades, dPainted, flashOver, bg: await styleOf(CELL(d, countProp)), want: await styleOf(CELL(a, countProp)) }))
      await countOf(d, 1)
      check('되돌리면 칸 색이 걷히고 바탕도 투명해진다', (await waitFor(`!document.querySelector('${CELL(d, countProp)}').hasAttribute('data-cell-color')`, 15000))
        && (await waitFor(`!(${FLASHING(d, countProp)}) && getComputedStyle(document.querySelector('${CELL(d, countProp)}')).backgroundColor === 'rgba(0, 0, 0, 0)'`, 8000)), JSON.stringify(await styleOf(CELL(d, countProp))))
      await send('Emulation.setEmulatedMedia', { features: [] })
      await openPanel()
      const cellStyle = await styleOf(CELL(a, countProp))
      const rowStyle = await styleOf(CELL(a, titleProp))
      check('칸 색이 행 색 위에 보인다', cellStyle.bg !== rowStyle.bg && cellStyle.bg !== 'rgba(0, 0, 0, 0)', JSON.stringify([cellStyle, rowStyle]))
      await bothThemes('rc1-panel')

      // ═ 키보드로 차례 바꾸기 ═
      await choose(`${RULE(2)} select[aria-label="2번 규칙 칠할 곳"]`, 'row')
      check('두 규칙이 다 맞는 행(가)은 위의 규칙(빨강)', await colorsAre([a, b, c, d], [RED, RED, BLUE, ''], 10000), JSON.stringify(await colorsOf([a, b, c, d])))
      await evaluate(`document.querySelector('${PANEL} button[aria-label="2번 규칙 위로"]').focus()`)
      await pressEnter()
      check('★ 키보드로 2번을 위로 — 두 규칙이 맞는 행이 파랑', await colorsAre([a, b, c, d], [BLUE, BLUE, BLUE, ''], 10000), JSON.stringify(await colorsOf([a, b, c, d])))
      check('★ 옮긴 뒤 포커스는 옮겨 간 규칙의 단추에 남는다(맨 위라 "위로"가 꺼져 "아래로")',
        await waitFor(`document.activeElement?.getAttribute('aria-label') === '1번 규칙 아래로'`, 5000), String(await evaluate(`document.activeElement?.getAttribute('aria-label')`)))
      await pressEnter()
      check('★ 다시 아래로 — 빨강이 이긴다 · 포커스는 "위로"(맨 아래라 "아래로"가 꺼진다)',
        (await colorsAre([a, b, c, d], [RED, RED, BLUE, ''], 10000)) && (await waitFor(`document.activeElement?.getAttribute('aria-label') === '2번 규칙 위로'`, 5000)),
        JSON.stringify([await colorsOf([a, b, c, d]), await evaluate(`document.activeElement?.getAttribute('aria-label')`)]))
      await rulesAre((list) => list.length === 2 && list[0].color === RED)
      await key('Escape')
      await waitFor(`!document.querySelector('${PANEL}')`, 5000)

      // ═ 고른 행 · 칸 범위가 색 위에 보인다 ═
      await clickSelector(`${ROW(a)} [data-testid="db-row-check"]`)
      await clickSelector(CELL(b, countProp))
      for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, modifiers: 8 })
      await waitFor(`document.querySelectorAll('td[data-range]').length === 2`, 5000)
      const picked = await styleOf(CELL(a, titleProp))
      const ranged = await styleOf(CELL(b, countProp))
      check('★ 고른 행 · 칸 범위는 색 위에 덧칠로 보인다', picked.image !== 'none' && ranged.image !== 'none', JSON.stringify([picked, ranged]))
      await bothThemes('rc1-picked')

      // ═ 고정 열 · 가로 굴림 ═
      await api('PATCH', `/views/${view}`, { frozenUptoPropertyId: titleProp })
      await open()
      const SCROLL = '[data-testid="db-table-scroll"]'
      const moved = await evaluate(`(() => { const s = document.querySelector('${SCROLL}'); s.scrollLeft = 500; return s.scrollLeft })()`)
      await sleep(200)
      const frozen = await styleOf(CELL(a, titleProp))
      check('★ 고정 칸은 굴려도 sticky 이고 색이 불투명하다', moved >= 400 && frozen.position === 'sticky' && /^(rgb|oklab|oklch|lab|lch|color)\(/.test(frozen.bg) && !/\/\s*0?\.\d|rgba\(/.test(frozen.bg), JSON.stringify([moved, frozen]))
      await bothThemes('rc1-frozen')
      // 고정 칸을 남이 고친 뒤에도 불투명하다 — 전에는 반짝임이 투명을 붙들어 굴린 글이 비쳤다
      const still = (await styleOf(CELL(d, titleProp))).bg
      await motionOn()
      await api('PATCH', `/rows/${d}`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('라 고침')] } }] })
      const frozenFlashed = await waitFor(FLASHING(d, titleProp), 15000)
      const frozenOver = await waitFor(`!(${FLASHING(d, titleProp)})`, 8000)
      check('★ 남이 고친 고정 칸은 반짝인 뒤 제 불투명한 바탕으로 돌아온다',
        frozenFlashed && frozenOver && still !== 'rgba(0, 0, 0, 0)' && (await waitFor(`getComputedStyle(document.querySelector('${CELL(d, titleProp)}')).backgroundColor === ${JSON.stringify(still)}`, 1500)),
        JSON.stringify([frozenFlashed, frozenOver, still, await styleOf(CELL(d, titleProp))]))
      await send('Emulation.setEmulatedMedia', { features: [] })
      await api('PATCH', `/views/${view}`, { frozenUptoPropertyId: null })

      // ═ 더 보기로 온 행 ═
      const e = await addRow('마 뒤의 진행', doing, 1)
      await api('PATCH', `/views/${view}`, { loadLimit: 3 })
      await open()
      check('전제 — 처음에는 셋만', await evaluate(`document.querySelectorAll('tbody tr[data-row-id]').length === 3`))
      await clickSelector('[data-testid="db-load-more"]')
      await waitFor(`!!document.querySelector('${ROW(e)}')`, 10000)
      check('★ "더 보기"로 온 행도 칠해진다', await colorsAre([d, e], ['', RED], 10000), JSON.stringify(await colorsOf([d, e])))
      await api('PATCH', `/views/${view}`, { loadLimit: 50 })

      // ═ 목록 · 그룹 표 ═
      const rules = await serverRules()
      const list = (await api('POST', `/databases/${db.id}/views`, { type: 'list', name: '목록' })).body.view.id
      await api('PATCH', `/views/${list}`, { rowColors: rules })
      await open(list)
      check('★ 목록 뷰도 칠한다', await colorsAre([a, b, c, d], [RED, RED, BLUE, ''], 8000), JSON.stringify(await colorsOf([a, b, c, d])))
      check('목록의 칠해진 줄은 바탕색이 있다', (await styleOf(CELL(a, titleProp))).bg !== 'rgba(0, 0, 0, 0)')
      await bothThemes('rc1-list')
      const grouped = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '묶은 표', groupBy: { property_id: stateProp } })).body.view.id
      await api('PATCH', `/views/${grouped}`, { rowColors: rules })
      await open(grouped, `[data-testid="db-group"] ${ROW(a)}`)
      check('★ 그룹 표도 칠한다', await colorsAre([a, b, c, d], [RED, RED, BLUE, ''], 8000), JSON.stringify(await colorsOf([a, b, c, d])))
      await bothThemes('rc1-grouped')

      // ═ 볼 수만 있는 사람 ═
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await browseAs(viewer.token)
      await open()
      check('★ 볼 수만 있는 사람 — 색은 보이고 색 단추는 없다',
        (await colorsAre([a, b, c, d], [RED, RED, BLUE, ''], 8000)) && !(await evaluate(`!!document.querySelector('${BUTTON}')`)), JSON.stringify(await colorsOf([a, b, c, d])))
      await browseAs(session)

      // ═ 속성 지움 · 되살림 ═
      await api('DELETE', `${ds}/properties/${stateProp}`)
      await open()
      check('★ 속성을 지우면 그 규칙의 색이 사라진다(다른 규칙은 남는다)', await colorsAre([a, b, c, d], [BLUE, BLUE, BLUE, ''], 8000), JSON.stringify(await colorsOf([a, b, c, d])))
      await openPanel()
      check('★ 설정에 "지워진 속성" 안내', await waitFor(`document.querySelector('${RULE(1)} [data-testid="db-row-color-note"]')?.textContent === '지워진 속성 — 칠하지 않습니다'`, 8000),
        String(await evaluate(`document.querySelector('${PANEL}')?.textContent`)))
      await snap('rc1-deleted.png')
      await key('Escape')
      await api('POST', `${ds}/properties/${stateProp}/restore`, {})
      await open()
      check('★ 되살리면 다시 칠해진다', await colorsAre([a, b, c, d], [RED, RED, BLUE, ''], 8000), JSON.stringify(await colorsOf([a, b, c, d])))

      // ═ 규칙 지우기 ═
      await openPanel()
      await clickSelector(`${PANEL} button[aria-label="1번 규칙 삭제"]`)
      check('★ 지우면 다음 규칙의 속성 고르개로 포커스', await waitFor(`document.activeElement?.getAttribute('aria-label') === '1번 규칙 속성'`, 5000))
      await clickSelector(`${PANEL} button[aria-label="1번 규칙 삭제"]`)
      check('★ 마지막 규칙을 지우면 "규칙 추가"로 포커스 · 색이 모두 걷힌다',
        (await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-row-color-add'`, 5000)) && (await colorsAre([a, b, c, d], ['', '', '', ''], 8000)),
        JSON.stringify(await colorsOf([a, b, c, d])))
      await rulesAre((l) => l.length === 0)
      await key('Escape')
      await api('PATCH', `/views/${view}`, { rowColors: rules })

      // ═ 390px ═
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await open()
      await openPanel()
      await sleep(300)
      const narrow = await evaluate(`(() => { const r = document.querySelector('${PANEL}').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), innerWidth, document.documentElement.scrollWidth] })()`)
      check('★ 390px — 패널이 쓸 만큼 넓다(도구줄이 오른쪽 단추들에 눌리지 않는다)', narrow[1] - narrow[0] >= 260, JSON.stringify(narrow))
      check('★ 390px — 패널이 화면 안이고 페이지가 가로로 넘치지 않는다', narrow[0] >= 0 && narrow[1] <= narrow[2] && narrow[3] <= narrow[2], JSON.stringify(narrow))
      await bothThemes('rc1-390')
      await key('Escape')
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session)
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
