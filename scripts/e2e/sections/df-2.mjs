import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickSelector, evaluate, key, pageErrors, photos, sectionIf, sectionThrew, send, snap, textRun,
    titlePropertyOf, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('수식 · 롤업의 표시 형식 (DF-2 · F-03-03 · F-04-12)')) { try {
    // 파생 값의 표시 형식(정본 [보강 DF-2]) — 롤업은 대상 속성의 형식을 물려받고, 수식은 결과가 수일 때 고른다. 차트 값 · 날짜 그룹의 머리 ·
    // 필터 칩도 따른다. CSV 는 원래 값이다. 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const todayInSeoul = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const tomorrow = (() => { const d = new Date(`${todayInSeoul}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) })()
    const shortTomorrow = (() => { const [y, m, d] = tomorrow.split('-').map(Number); return `${y}. ${m}. ${d}.` })()

    const tasks = (await api('POST', '/databases', { name: `DF2 작업 ${stamp}`, privateTop: true })).body.database
    const db = (await api('POST', '/databases', { name: `DF2 프로젝트 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const addProp = async (source, body) => (await api('POST', `/data-sources/${source.dataSourceId}/properties`, body)).body.property.id
    const rowIn = async (source, titleProp, title, cells = []) =>
      (await api('POST', `/views/${source.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }, ...cells] })).body.row.id

    const amount = await addProp(tasks, { name: '금액', type: 'number' })
    await api('PATCH', `/data-sources/${tasks.dataSourceId}/properties/${amount}`, { numberFormat: 'won' })
    const relation = (await api('POST', `/data-sources/${tasks.dataSourceId}/relations`, {
      name: '프로젝트', targetDataSourceId: db.dataSourceId, twoWay: { name: '작업들' },
    })).body

    const score = await addProp(db, { name: '점수', type: 'number' })
    const budget = await addProp(db, { name: '예산', type: 'number' })
    await api('PATCH', `/data-sources/${db.dataSourceId}/properties/${budget}`, { numberFormat: 'won' })
    const due = await addProp(db, { name: '마감', type: 'date' })
    const stage = await addProp(db, { name: '단계', type: 'select' })
    const doing = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options`, { name: '진행' })).body.option.id
    const rollup = (name, fn) => api('POST', `/data-sources/${db.dataSourceId}/rollups`, { name, relationPropertyId: relation.syncedPropertyId, targetPropertyId: amount, function: fn })
    const total = (await rollup('합계', 'sum')).body.property.id
    const counted = (await rollup('개수', 'count')).body.property.id
    const ratio = await addProp(db, { name: '비율', type: 'formula', expression: 'prop("점수") / 4' })
    const dueAgain = await addProp(db, { name: '마감 수식', type: 'formula', expression: 'prop("마감")' })

    const title = await titlePropertyOf(db)
    const stageCell = { propertyId: stage, value: { type: 'select', select: { id: doing } } }
    const first = await rowIn(db, title, '알파', [
      { propertyId: score, value: { type: 'number', number: 2 } },
      { propertyId: budget, value: { type: 'number', number: 1000000 } },
      { propertyId: due, value: { type: 'date', date: { start: '2026-03-05' } } },
      stageCell,
    ])
    await rowIn(db, title, '베타', [
      { propertyId: score, value: { type: 'number', number: 1 } },
      { propertyId: budget, value: { type: 'number', number: 500000 } },
      { propertyId: due, value: { type: 'date', date: { start: tomorrow } } },
      stageCell,
    ])
    const taskTitle = await titlePropertyOf(tasks)
    const work = []
    for (const [i, won] of [1200000, 300000].entries()) {
      work.push(await rowIn(tasks, taskTitle, `작업 ${i}`, [{ propertyId: amount, value: { type: 'number', number: won } }]))
    }
    await api('POST', `/rows/${first}/relations/${relation.syncedPropertyId}`, { add: work })

    const cellOf = (prop) => `tbody tr[data-row-id="${first}"] td[data-property-id="${prop}"]`
    const cellText = (prop) => evaluate(`(document.querySelector(${JSON.stringify(cellOf(prop))})?.textContent ?? '(없다)').trim()`)
    const cellIs = (prop, text) => waitFor(`(document.querySelector(${JSON.stringify(cellOf(prop))})?.textContent ?? '').trim() === ${JSON.stringify(text)}`, 15000)
    const appears = (sel) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, 15000)
    const textsJs = (testId) => `[...document.querySelectorAll('[data-testid="${testId}"]')].map((e) => e.textContent).join(' | ')`
    const textsHave = (testId, ...words) => waitFor(`(() => { const t = ${textsJs(testId)}; return ${JSON.stringify(words)}.every((w) => t.includes(w)) })()`, 20000)
    const openAt = async (target, ready) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${target}` })
      const ok = await appears(ready)
      const up = ok && (await waitSteady(ready)) && (await waitHydrated(ready))
      await sleep(80)
      return up
    }
    const openTable = () => openAt(view, cellOf(total))
    const press = async (sel) => {
      await appears(sel)
      await waitSteady(sel)
      await waitHydrated(sel)
      await clickSelector(sel)
    }
    const LIST = '[data-testid="db-number-format-list"]'
    const item = (name) => `[data-testid="db-number-format-${name}"]`
    const openNumberMenu = async (name) => {
      await press(`[data-testid="db-column-menu"][aria-label="${name} 속성 메뉴"]`)
      await press('[data-testid="db-column-number-format"]')
      return appears(LIST)
    }
    const isChecked = (sel) => waitFor(`document.querySelector('${sel}')?.getAttribute('aria-checked') === 'true'`, 8000)
    const pickFormat = async (name) => {
      await waitFor(`!document.querySelector('${item(name)}')?.hasAttribute('aria-disabled')`, 8000)
      await press(item(name))
      return waitFor(`!document.querySelector('${LIST}') || document.querySelector('${item(name)}')?.getAttribute('aria-checked') === 'true'`, 8000)
    }
    const setZone = (zone) => send('Emulation.setTimezoneOverride', { timezoneId: zone })
    const errorsBefore = pageErrors.length
    try {
      await setZone('Asia/Seoul')
      check('★ 원화 열의 합계 롤업은 고르지 않아도 ₩ · 개수는 그대로',
        (await openTable()) && (await cellIs(total, '₩1,500,000')) && (await cellText(counted)) === '2', `${await cellText(total)} / ${await cellText(counted)}`)
      check('★ 형식을 고르기 전의 수식은 원래 수', await cellIs(ratio, '0.5'), await cellText(ratio))

      // ── 롤업 — 숫자 · 대상 속성과 같게 ──
      const opened = await openNumberMenu('합계')
      check('★ 롤업의 고르개 맨 위는 "대상 속성과 같게" 이고 골라져 있다', opened && (await isChecked(item('inherit'))), await evaluate(textsJs('db-number-format-list')))
      await snap('df2_rollup_picker.png')
      await pickFormat('number')
      check('★ "숫자" 를 고르면 맨 수', await cellIs(total, '1500000'), await cellText(total))
      await key('Escape')
      check('새로 고쳐도 맨 수', (await openTable()) && (await cellIs(total, '1500000')), await cellText(total))
      await openNumberMenu('합계')
      await pickFormat('inherit')
      check('★ "대상 속성과 같게" 로 되돌리면 다시 ₩', await cellIs(total, '₩1,500,000'), await cellText(total))
      await key('Escape')

      // ── 개수에는 없다 ──
      await openTable()
      await press('[data-testid="db-column-menu"][aria-label="개수 속성 메뉴"]')
      await appears('[role^="menuitem"]')
      check('★ 개수 롤업의 메뉴에는 "숫자 형식" 이 없다', await evaluate(`!document.querySelector('[data-testid="db-column-number-format"]')`))
      await key('Escape')

      // ── 수식 ──
      await openTable()
      await openNumberMenu('비율')
      await pickFormat('percent')
      check('★ 수식에 퍼센트', await cellIs(ratio, '50%'), await cellText(ratio))
      await key('Escape')
      const edited = await api('PATCH', `/data-sources/${db.dataSourceId}/properties/${ratio}`, { expression: 'prop("점수") / 8' })
      check('★ 식을 고쳐도 형식은 남는다', edited.status === 200 && (await openTable()) && (await cellIs(ratio, '25%')), `${edited.status} ${await cellText(ratio)}`)

      // ── 날짜 — 수식의 결과 · 그룹의 머리 · 칩 ──
      await api('PATCH', `/views/${view}/columns/${due}`, { dateFormat: 'year_month_day' })
      await api('PATCH', `/views/${view}/columns/${dueAgain}`, { dateFormat: 'year_month_day' })
      check('★ 날짜가 나오는 수식도 뷰의 날짜 형식', (await openTable()) && (await cellIs(dueAgain, '2026/03/05')), await cellText(dueAgain))
      await api('PATCH', `/views/${view}`, { groupBy: { property_id: due, date_unit: 'day' } })
      await openTable()
      check('★ 날짜 그룹의 머리도 그 형식', await textsHave('db-group-label', '2026/03/05'), await evaluate(textsJs('db-group-label')))
      if (photos !== '') {
        // 화면에 롤업 · 수식 · 날짜 그룹이 함께 들어오게 사이 열을 잠깐 숨긴다
        const between = [relation.syncedPropertyId, score, budget, due, stage]
        for (const prop of between) await api('PATCH', `/views/${view}/columns/${prop}`, { visible: false })
        await openTable()
        await snap('df2_table.png')
        for (const prop of between) await api('PATCH', `/views/${view}/columns/${prop}`, { visible: true })
      }
      await api('PATCH', `/views/${view}/columns/${due}`, { dateFormat: 'relative' })
      await openTable()
      check('★ 상대 형식 — 머리는 "내일"', await textsHave('db-group-label', '내일'), await evaluate(textsJs('db-group-label')))
      await api('PATCH', `/views/${view}`, { groupBy: null, filter: { property_id: due, operator: 'equals', value: tomorrow } })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      check('★ 필터 칩의 상대 형식은 짧은 날짜 — "내일" 이 아니다',
        (await textsHave('db-filter-chip', shortTomorrow)) && !(await evaluate(textsJs('db-filter-chip'))).includes('내일'),
        await evaluate(textsJs('db-filter-chip')))
      await api('PATCH', `/views/${view}`, { filter: null })

      // ── 행 페이지 — 수식은 화면이 셈한다 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${first}` })
      check('★ 행 페이지의 수식도 퍼센트', await waitFor(`(document.querySelector('[data-testid="row-properties"]')?.textContent ?? '').includes('25%')`, 20000),
        await evaluate(`(document.querySelector('[data-testid="row-properties"]')?.textContent ?? '(없다)').slice(0, 300)`))

      // ── 보드의 배지 ──
      const board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '보드', groupBy: { property_id: stage } })).body.view
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${board.id}` })
      check('★ 보드의 배지 — 롤업은 ₩ · 수식은 %', await textsHave('db-board-badge', '₩1,500,000', '25%'), await evaluate(textsJs('db-board-badge')))

      // ── 차트의 값 ──
      const chart = (await api('POST', `/databases/${db.id}/views`, { type: 'chart', name: '차트' })).body.view
      await api('PATCH', `/views/${chart.id}`, { groupBy: { property_id: stage, calculation: { property_id: budget, function: 'sum' } }, chart: { kind: 'column', data_labels: true } })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${chart.id}` })
      check('★ 차트의 값 이름표 · 눈금도 ₩', (await textsHave('chart-label', '₩1,500,000')) && (await textsHave('db-chart', '₩0')), await evaluate(textsJs('db-chart')))
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('df2_chart_dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })
      await api('PATCH', `/views/${chart.id}`, { chart: { kind: 'donut' } })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${chart.id}` })
      check('★ 원형의 가운데 합계도 ₩', await textsHave('db-chart', '₩1,500,000'), await evaluate(textsJs('db-chart')))

      // ── 공개 화면 — 차트의 값도 ₩ · 날짜 보드의 머리는 "내일" 이 아니라 짧은 날짜(방문자의 오늘을 모른다) ──
      await api('PATCH', `/views/${chart.id}`, { chart: { kind: 'column', data_labels: true } })
      const byDay = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '날짜 보드', groupBy: { property_id: due, date_unit: 'day' } })).body.view
      await api('PATCH', `/views/${byDay.id}/columns/${due}`, { dateFormat: 'relative' })
      const publicToken = (await api('PUT', `/pages/${db.id}/publish`)).body?.token
      await send('Page.navigate', { url: `${BASE}/p/${publicToken}?v=${chart.id}` })
      check('★ 공개 차트의 값도 ₩', await textsHave('public-db-chart', '₩1,500,000', '₩0'), await evaluate(textsJs('public-db-chart')))
      await send('Page.navigate', { url: `${BASE}/p/${publicToken}?v=${byDay.id}` })
      check('★ 공개 보드의 날짜 머리 — 상대 형식은 짧은 날짜로',
        (await textsHave('public-board-column', shortTomorrow)) && !(await evaluate(textsJs('public-board-column'))).includes('내일'),
        await evaluate(textsJs('public-board-column')))
      await api('DELETE', `/pages/${db.id}/publish`)

      // ── CSV 는 원래 값 ──
      const csvRes = await fetch(`${BASE}/api/workspaces/${workspaceId}/views/${view}/export`, { headers: authed })
      const csv = await csvRes.text()
      check('★ CSV 는 원래 값', csvRes.status === 200 && csv.includes('1500000') && !csv.includes('₩') && !csv.includes('%'), `${csvRes.status} ${csv.slice(0, 400)}`)
      check('★ 절 내내 화면 오류가 없다', pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore).join(' | '))
    } finally {
      await setZone('').catch(() => {})
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
      await api('POST', `/pages/${tasks.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
