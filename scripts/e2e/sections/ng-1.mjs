import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, key, pageErrors, photos, sectionIf, sectionThrew,
    send, session, snap, textRun, titlePropertyOf, typeText, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('숫자 게이지 (NG-1 · F-03-03)')) { try {
    // 숫자를 막대 · 고리로(정본 [보강 NG-1]) — 고르개의 "보이기" 로 바꾸면 칸 · 배지 · 행 페이지 · 본문 안의 표 · 공개 표가 따른다. 채운
    // 비율은 실제 너비(고리는 채운 호)로 본다. 빈 칸은 그리지 않는다. CSV 는 원래 값이다. 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에
    // 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const tasks = (await api('POST', '/databases', { name: `NG1 작업 ${stamp}`, privateTop: true })).body.database
    const db = (await api('POST', '/databases', { name: `NG1 프로젝트 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const addProp = async (source, body) => (await api('POST', `/data-sources/${source.dataSourceId}/properties`, body)).body.property.id
    const rowIn = async (source, titleProp, title, cells = []) =>
      (await api('POST', `/views/${source.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }, ...cells] })).body.row.id
    const numberCell = (propertyId, number) => ({ propertyId, value: { type: 'number', number } })

    const done = await addProp(tasks, { name: '끝', type: 'checkbox' })
    const relation = (await api('POST', `/data-sources/${tasks.dataSourceId}/relations`, {
      name: '프로젝트', targetDataSourceId: db.dataSourceId, twoWay: { name: '작업들' },
    })).body
    const progress = await addProp(db, { name: '진행', type: 'number' })
    const score = await addProp(db, { name: '점수', type: 'number' })
    const rate = await addProp(db, { name: '달성률', type: 'number' })
    await api('PATCH', `/data-sources/${db.dataSourceId}/properties/${rate}`, { numberFormat: 'percent' })
    const checkedRatio = (await api('POST', `/data-sources/${db.dataSourceId}/rollups`, {
      name: '완료', relationPropertyId: relation.syncedPropertyId, targetPropertyId: done, function: 'percent_checked',
    })).body.property.id

    const title = await titlePropertyOf(db)
    const first = await rowIn(db, title, '알파', [numberCell(progress, 40), numberCell(score, 75), numberCell(rate, 1.2)])
    const empty = await rowIn(db, title, '베타')
    const third = await rowIn(db, title, '감마', [numberCell(progress, 80), numberCell(score, 30), numberCell(rate, 0.3)])
    const taskTitle = await titlePropertyOf(tasks)
    const work = []
    for (const [i, checked] of [true, false].entries()) {
      work.push(await rowIn(tasks, taskTitle, `작업 ${i}`, [{ propertyId: done, value: { type: 'checkbox', checkbox: checked } }]))
    }
    await api('POST', `/rows/${first}/relations/${relation.syncedPropertyId}`, { add: work })

    const cellOf = (prop, row = first) => `tbody tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
    const appears = (sel) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, 15000)
    /** 그 자리의 게이지 — 종류 · 채운 비율(막대는 실제 너비의 비 · 고리는 호) · 막대의 너비 · 글 · 접근성 이름. 없으면 null. */
    const gaugeJs = (scope) => `(() => {
        const g = document.querySelector(${JSON.stringify(`${scope} [data-testid="db-gauge"]`)})
        const track = g?.querySelector('[data-testid="db-gauge-track"]')
        if (!track) return null
        const fill = g.querySelector('[data-testid="db-gauge-fill"]')
        const width = track.getBoundingClientRect().width
        const ratio = !fill ? 0 : g.dataset.type === 'bar' ? fill.getBoundingClientRect().width / width : parseFloat(fill.getAttribute('stroke-dasharray')) / (2 * Math.PI * 6)
        const color = !fill ? '' : g.dataset.type === 'bar' ? getComputedStyle(fill).backgroundColor : getComputedStyle(fill).stroke
        return { type: g.dataset.type, ratio, width, color, text: g.textContent, title: g.title, role: track.getAttribute('role'), label: track.getAttribute('aria-label') }
      })()`
    const gauge = (prop, row) => evaluate(gaugeJs(cellOf(prop, row)))
    const ratioIs = (scope, ratio) => waitFor(`(() => { const g = ${gaugeJs(scope)}; return !!g && Math.abs(g.ratio - ${ratio}) < 0.02 })()`, 15000)
    const openAt = async (target, ready) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${target}` })
      const ok = await appears(ready)
      const up = ok && (await waitSteady(ready)) && (await waitHydrated(ready))
      await sleep(80)
      return up
    }
    const openTable = () => openAt(view, cellOf(progress))
    const press = async (sel) => {
      await appears(sel)
      await waitSteady(sel)
      await waitHydrated(sel)
      await clickSelector(sel)
    }
    const LIST = '[data-testid="db-show-as-list"]'
    const INPUT = '[data-testid="db-cell-input"]'
    const DIVIDE = '[data-testid="db-show-as-divide"]'
    const menuOf = (name) => `[data-testid="db-column-menu"][aria-label="${name} 속성 메뉴"]`
    const openMenu = async (name) => {
      await press(menuOf(name))
      await press('[data-testid="db-column-show-as"]')
      return appears(LIST)
    }
    const enter = () => key('Enter')
    const typeDivide = async (text) => {
      await press(DIVIDE)
      await evaluate(`document.querySelector('${DIVIDE}').select()`)
      await sleep(80)
      await typeText(text)
      await enter()
    }
    const columnShowAs = async (prop) => (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.propertyId === prop)?.showAs ?? null
    const saved = async (prop, wanted) => {
      for (let i = 0; i < 50; i += 1) {
        if (JSON.stringify(await columnShowAs(prop)) === JSON.stringify(wanted)) return true
        await sleep(100)
      }
      return false
    }
    const errorsBefore = pageErrors.length
    try {
      check('전제 — 고르기 전에는 게이지가 없고 원래 글', (await openTable()) && !(await evaluate(`!!document.querySelector('[data-testid="db-gauge"]')`))
        && (await evaluate(`document.querySelector('${cellOf(progress)}')?.textContent`)) === '40')

      // ── 막대 ──
      const opened = await openMenu('진행')
      check('★ "보이기" 고르개 — 숫자가 골라져 있고 설정 칸은 없다', opened
        && (await evaluate(`document.querySelector('[data-testid="db-show-as-number"]')?.getAttribute('aria-checked') === 'true' && !document.querySelector('${DIVIDE}')`)))
      await press('[data-testid="db-show-as-bar"]')
      check('★ 막대 — 40 / 100 만큼 찬다(실제 너비의 비) · 고르개는 열린 채', (await ratioIs(cellOf(progress), 0.4))
        && (await evaluate(`!!document.querySelector('${LIST}') && document.querySelector('${DIVIDE}')?.value === '100'`)), JSON.stringify(await gauge(progress)))
      const bar = await gauge(progress)
      check('★ 막대 옆에 숫자 · 최소 너비 40px', bar?.text === '40' && bar.width >= 39.5, JSON.stringify(bar))
      check('★ 빈 칸에는 아무것도 그리지 않는다(0% 가 아니다)', (await gauge(progress, empty)) === null
        && (await evaluate(`document.querySelector('${cellOf(progress, empty)}')?.textContent`)) === '', JSON.stringify(await gauge(progress, empty)))

      // ── 나눌 값 ──
      await typeDivide('200')
      check('★ 나눌 값을 200 으로 — Enter 로 저장 · 비율 0.2', (await ratioIs(cellOf(progress), 0.2)) && (await saved(progress, { type: 'bar', divide_by: 200, color: 'blue', show_number: true })),
        JSON.stringify(await columnShowAs(progress)))
      await typeDivide('0')
      check('★ 0 은 붉은 글 · 앞의 값을 지킨다', (await appears('[data-testid="db-show-as-error"]')) && (await evaluate(`document.querySelector('${DIVIDE}').value === '200'`))
        && (await ratioIs(cellOf(progress), 0.2)) && (await columnShowAs(progress))?.divide_by === 200)
      await typeDivide('50')
      check('★ 50 으로 — 80 은 가득(1 을 넘지 않는다)', (await ratioIs(cellOf(progress), 0.8)) && (await saved(progress, { type: 'bar', divide_by: 50, color: 'blue', show_number: true })),
        JSON.stringify(await gauge(progress)))
      await typeDivide('100')

      // ── 색 · 키보드 · 숫자 숨기기 ──
      await press('[data-testid="db-show-as-color-green"]')
      check('★ 색 — 초록', await waitFor(`(() => { const g = ${gaugeJs(cellOf(progress))}; return g?.color === 'rgb(70, 161, 113)' })()`, 8000), JSON.stringify(await gauge(progress)))
      await key('ArrowDown')
      check('★ 화살표로 색 사이를 옮긴다', await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-show-as-color-blue'`, 5000))
      await press('[data-testid="db-show-as-number-shown"]')
      check('★ 숫자를 끄면 화면에서만 빠진다 — 접근성 이름 · title 에는 남는다',
        await waitFor(`(() => { const g = ${gaugeJs(cellOf(progress))}; return g?.text === '' && g.role === 'img' && g.label === '40' && g.title === '40' })()`, 8000),
        JSON.stringify(await gauge(progress)))
      // 설정이 화면 안에 다 선다 — 굴려야 보이면 막대를 고른 사람이 나눌 값을 찾지 못한다
      check('★ 설정까지 굴리지 않고 보인다', await evaluate(`(() => {
          const box = document.querySelector('[data-testid="db-show-as-controls"]').getBoundingClientRect()
          const panel = document.querySelector('[data-testid="db-column-menu-panel"]')
          return box.top >= 0 && box.bottom <= innerHeight && panel.scrollHeight <= panel.clientHeight + 1
        })()`))
      await snap('ng1_picker.png')
      await press('[data-testid="db-show-as-number-shown"]')
      await key('Escape')
      check('Escape 로 닫힌다', await waitFor(`!document.querySelector('${LIST}')`, 5000))

      // ── 고리 ──
      await openMenu('점수')
      await press('[data-testid="db-show-as-ring"]')
      check('★ 고리 — 75 만큼의 호', (await ratioIs(cellOf(score), 0.75)) && (await gauge(score))?.type === 'ring' && (await gauge(score))?.width === 16, JSON.stringify(await gauge(score)))
      await press('[data-testid="db-show-as-color-orange"]')
      await saved(score, { type: 'ring', divide_by: 100, color: 'orange', show_number: true })
      await key('Escape')

      // ── 퍼센트 형식 — 기본 나눌 값은 1 · 넘치면 가득 ──
      await openMenu('달성률')
      await press('[data-testid="db-show-as-bar"]')
      check('★ 퍼센트 형식의 기본 나눌 값은 1 — 30% 는 0.3', (await ratioIs(cellOf(rate, third), 0.3))
        && (await evaluate(`document.querySelector('${DIVIDE}')?.value === '1'`)), JSON.stringify(await gauge(rate, third)))
      check('★ 120% 는 막대가 가득 · 글은 "120%"', (await gauge(rate))?.text === '120%' && (await gauge(rate))?.ratio > 0.98, JSON.stringify(await gauge(rate)))
      await press('[data-testid="db-show-as-color-purple"]')
      await saved(rate, { type: 'bar', divide_by: 1, color: 'purple', show_number: true })
      await press(cellOf(title, empty))
      check('★ 바깥을 누르면 닫힌다', await waitFor(`!document.querySelector('${LIST}')`, 5000))

      // ── percent_checked 롤업 — 숫자 형식은 없고 보이기만 ──
      await openTable()
      await press(menuOf('완료'))
      await appears('[data-testid="db-column-show-as"]')
      check('★ 비율 롤업에는 "숫자 형식" 없이 "보이기" 만', await evaluate(`!document.querySelector('[data-testid="db-column-number-format"]')`))
      await press('[data-testid="db-column-show-as"]')
      await press('[data-testid="db-show-as-bar"]')
      check('★ 체크 비율 50% 는 절반 · 나눌 값 칸은 없다', (await ratioIs(cellOf(checkedRatio), 0.5)) && (await gauge(checkedRatio))?.text === '50%'
        && (await evaluate(`!!document.querySelector('[data-testid="db-show-as-controls"]') && !document.querySelector('${DIVIDE}')`)), JSON.stringify(await gauge(checkedRatio)))
      await key('Escape')

      // ── 새로고침 · 형식 바꾸기 ──
      check('★ 새로 열어도 남는다', (await openTable()) && (await ratioIs(cellOf(progress), 0.4)) && (await ratioIs(cellOf(score), 0.75)) && (await ratioIs(cellOf(checkedRatio), 0.5)))
      check('★ 옆의 숫자는 게이지의 색에 물들지 않는다', await evaluate(`(() => { const td = document.querySelector('${cellOf(progress)}'); const g = td?.querySelector('[data-testid="db-gauge"]'); return !!g && getComputedStyle(g).color === getComputedStyle(td).color })()`))
      if (photos !== '') {
        // 비율 롤업까지 화면에 들어오게 연결 열을 잠깐 숨긴다
        await api('PATCH', `/views/${view}/columns/${relation.syncedPropertyId}`, { visible: false })
        await openTable()
        await snap('ng1_table.png')
        await api('PATCH', `/views/${view}/columns/${relation.syncedPropertyId}`, { visible: true })
        await openTable()
      }
      await press(menuOf('진행'))
      await press('[data-testid="db-column-number-format"]')
      await press('[data-testid="db-number-format-won"]')
      check('★ 숫자 형식을 바꿔도 막대는 남고 글이 따른다', await waitFor(`(() => { const g = ${gaugeJs(cellOf(progress))}; return g?.text === '₩40' && Math.abs(g.ratio - 0.4) < 0.02 })()`, 15000),
        JSON.stringify(await gauge(progress)))

      // ── 칸 고치기는 전처럼 ──
      await openTable()
      await press(cellOf(progress))
      await waitFor(`document.activeElement === document.querySelector('${cellOf(progress)}')`, 5000)
      await sleep(80)
      await enter()
      await appears(INPUT)
      await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 5000)
      check('★ 고치는 동안에는 숫자 입력칸', await evaluate(`document.querySelector('${INPUT}').value === '40'`))
      await evaluate(`document.querySelector('${INPUT}').select()`)
      await sleep(80)
      await typeText('60')
      await enter()
      check('★ 60 을 적으면 막대가 0.6', await ratioIs(cellOf(progress), 0.6), JSON.stringify(await gauge(progress)))

      // ── 보드 · 갤러리의 배지 ──
      // 보드는 묶을 속성이 있어야 한다 — 표의 열을 건드리지 않게 지금 더한다(세 행은 "없음" 열)
      const stage = await addProp(db, { name: '단계', type: 'select' })
      const board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '보드', groupBy: { property_id: stage } })).body.view
      const boardOpen = await openAt(board.id, '[data-testid="db-board-badge"] [data-testid="db-gauge"]')
      const badges = await evaluate(`[...document.querySelectorAll('[data-testid="db-board-badge"] [data-testid="db-gauge"]')].map((g) => ({ type: g.dataset.type, width: g.querySelector('[data-testid="db-gauge-track"]').getBoundingClientRect().width, text: g.textContent }))`)
      check('★ 보드의 배지 — 막대는 48px · 고리 · 비율 롤업도 · 빈 카드에는 없다', boardOpen && badges.filter((b) => b.type === 'bar').length >= 4
        && badges.filter((b) => b.type === 'bar').every((b) => Math.abs(b.width - 48) < 0.5) && badges.some((b) => b.type === 'ring' && b.text === '75') && badges.some((b) => b.text === '50%'),
        JSON.stringify(badges))
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await sleep(300)
      await snap('ng1_board_dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })
      // ── 표 머리가 없는 뷰는 "속성" 패널에서 ──
      await press('[data-testid="db-properties-button"]')
      await press(`[data-testid="db-property-show-as"][data-property-id="${score}"]`)
      await press('[data-testid="db-show-as-bar"]')
      check('★ "속성" 패널에서 고리를 막대로 — 고르개는 열린 채', (await saved(score, { type: 'bar', divide_by: 100, color: 'orange', show_number: true })) && (await appears(DIVIDE)),
        JSON.stringify(await columnShowAs(score)))
      // 나눌 값은 바깥을 눌러도(포커스를 잃어도) 저장된다
      await press(DIVIDE)
      await evaluate(`document.querySelector('${DIVIDE}').select()`)
      await sleep(80)
      await typeText('150')
      await press('[data-testid="db-show-as-number-shown"]')
      check('★ 나눌 값은 포커스를 잃을 때도 저장된다', await saved(score, { type: 'bar', divide_by: 150, color: 'orange', show_number: false }), JSON.stringify(await columnShowAs(score)))
      await api('PATCH', `/data-sources/${db.dataSourceId}/properties/${score}`, { showAs: { type: 'ring', divide_by: 100, color: 'orange', show_number: true } })
      const gallery = (await api('POST', `/databases/${db.id}/views`, { type: 'gallery', name: '갤러리' })).body.view
      check('★ 갤러리의 배지도', (await openAt(gallery.id, '[data-testid="db-gallery-badge"] [data-testid="db-gauge"]')), '')

      // ── 행 페이지 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${first}` })
      // 행 페이지의 속성 묶음에는 롤업이 서지 않는다(전부터) — 숫자 셋
      check('★ 행 페이지 — 막대 · 고리', (await appears('[data-testid="row-properties"] [data-testid="db-gauge"]'))
        && (await waitFor(`[...document.querySelectorAll('[data-testid="row-properties"] [data-testid="db-gauge"]')].map((g) => g.dataset.type + ':' + g.title).sort().join() === 'bar:120%,bar:₩60,ring:75'`, 20000)),
        await evaluate(`[...document.querySelectorAll('[data-testid="db-gauge"]')].map((g) => g.dataset.type + ':' + g.title).join()`))

      // ── 본문 안의 표 ──
      const host = (await api('POST', '/pages', { title: `NG1 본문 ${stamp}`, privateTop: true })).body.page.id
      const inline = (await api('POST', `/pages/${host}/databases`, { name: '본문 표' })).body.database
      const inlineProp = await addProp(inline, { name: '수량', type: 'number' })
      await api('PATCH', `/data-sources/${inline.dataSourceId}/properties/${inlineProp}`, { showAs: { type: 'bar', divide_by: 10 } })
      await rowIn(inline, await titlePropertyOf(inline), '하나', [numberCell(inlineProp, 3)])
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
      check('★ 본문 안의 표에도 막대', await ratioIs(`[data-block-id="${inline.id}"] td[data-property-id="${inlineProp}"]`, 0.3))
      await api('POST', `/pages/${host}/trash`, {})

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`NG1 보기만 ${stamp}`), 'member')
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      try {
        await browseAs(viewer.token)
        const seen = (await openTable()) && (await ratioIs(cellOf(progress), 0.6))
        const hasMenu = await evaluate(`!!document.querySelector('${menuOf('진행')}')`)
        if (hasMenu) {
          await press(menuOf('진행'))
          await appears('[data-testid="db-column-menu-panel"]')
        }
        check('★ 볼 수만 있는 사람 — 게이지는 보이고 고르개는 없다', seen
          && !(await evaluate(`!!document.querySelector('[data-testid="db-column-number-format"], [data-testid="db-column-show-as"], ${LIST}')`)), JSON.stringify({ seen, hasMenu }))
      } finally {
        await browseAs(session)
      }

      // ── 공개 표 · 공개 행 ──
      const publicToken = (await api('PUT', `/pages/${db.id}/publish`)).body?.token
      await send('Page.navigate', { url: `${BASE}/p/${publicToken}?v=${view}` })
      const publicRow = `[data-testid="public-db-row"][data-row-id="${first}"]`
      await appears(`${publicRow} [data-testid="db-gauge"]`)
      const publicGauges = await evaluate(`[...document.querySelectorAll('${publicRow} [data-testid="db-gauge"]')].map((g) => ({ type: g.dataset.type, title: g.title, width: g.querySelector('[data-testid="db-gauge-track"]').getBoundingClientRect().width }))`)
      check('★ 공개 표 — 숫자 속성 셋(롤업은 싣지 않는다)', publicGauges.map((g) => `${g.type}:${g.title}`).sort().join() === 'bar:120%,bar:₩60,ring:75'
        && publicGauges.filter((g) => g.type === 'bar').every((g) => g.width >= 39.5), JSON.stringify(publicGauges))
      await snap('ng1_public.png')
      await send('Page.navigate', { url: `${BASE}/p/${publicToken}?v=${board.id}` })
      check('★ 공개 보드의 카드 — 48px 막대', await waitFor(`(() => { const t = document.querySelector('[data-testid="public-board-column"] [data-testid="db-gauge"][data-type="bar"] [data-testid="db-gauge-track"]'); return !!t && Math.abs(t.getBoundingClientRect().width - 48) < 0.5 })()`, 15000))
      await send('Page.navigate', { url: `${BASE}/p/${publicToken}/${first}` })
      check('★ 공개 행에도', (await appears('[data-testid="public-row-properties"] [data-testid="db-gauge"][data-type="ring"]'))
        && (await ratioIs('[data-testid="public-row-properties"]', 0.6)), await evaluate(`document.querySelector('[data-testid="public-row-properties"]')?.textContent ?? '(없다)'`))
      await api('DELETE', `/pages/${db.id}/publish`)

      // ── CSV 는 원래 값 ──
      const csvRes = await fetch(`${BASE}/api/workspaces/${workspaceId}/views/${view}/export`, { headers: authed })
      const csv = await csvRes.text()
      check('★ CSV 는 원래 값', csvRes.status === 200 && csv.includes(',60,75,1.2,50%') && !csv.includes('₩') && !csv.includes('120%'), `${csvRes.status} ${csv.slice(0, 400)}`)
      check('★ 절 내내 화면 오류가 없다', pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore).join(' | '))
    } finally {
      await browseAs(session).catch(() => {})
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
      await api('POST', `/pages/${tasks.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
