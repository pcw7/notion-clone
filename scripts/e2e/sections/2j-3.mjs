export default async function run(e2e) {
  const {
    api, BASE, check, clickOn, evaluate, key, sectionIf, sectionThrew, send, setSelect, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('수식으로 거르기 · 정렬 — 화면 (2j-3 · F-03-13)')) { try {
    // 도구줄의 필터가 수식 컬럼을 고른다(연산자 · 값 입력은 결과 타입의 칸 것) · 머리 메뉴로 수식 정렬 · 정렬 칩이 도구줄에 남는다 ·
    // 새로고침해도 같은 결과(서버가 수식 값의 캐시로 거른다).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `수식 화면 거르기 ${stamp}` })).body.database
    const view = db.defaultViewId
    const props = `/data-sources/${db.dataSourceId}/properties`
    const qty = (await api('POST', props, { name: '수량', type: 'number' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    for (const [t, n] of [['가', 3], ['나', 30], ['다', 12]]) {
      await api('POST', `/views/${view}/rows`, {
        cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(t)] } }, { propertyId: qty, value: { type: 'number', number: n } }],
      })
    }
    const amount = (await api('POST', props, { name: '금액', type: 'formula', expression: 'prop("수량") * 10' })).body.property.id
    const titlesJs = `[...document.querySelectorAll('[data-testid="db-table"] tbody tr')].map((tr) => tr.querySelector('[data-testid="db-row-title"]')?.textContent ?? '').join(',')`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 3`, 15000)

    // ── 도구줄의 필터 — 수식을 고르고 "보다 큼 100" ──
    await clickOn('[data-testid="db-filter-button"]')
    if (!(await waitFor(`!!document.querySelector('[data-testid="db-filter-rule"]')`, 2000))) await clickOn('[data-testid="db-filter-add"]')
    await waitFor(`!!document.querySelector('[data-testid="db-filter-rule"] select[aria-label="필터 속성"]')`, 5000)
    check('★ 필터 속성에 수식이 선다',
      await evaluate(`[...document.querySelector('[data-testid="db-filter-rule"] select[aria-label="필터 속성"]').options].some((o) => o.value === ${JSON.stringify(amount)})`))
    await setSelect('[data-testid="db-filter-rule"] select[aria-label="필터 속성"]', amount)
    await waitFor(`[...(document.querySelector('[data-testid="db-filter-rule"] select[aria-label="필터 조건"]')?.options ?? [])].some((o) => o.value === 'greater_than')`, 5000)
    check('★ 연산자는 결과 타입(수)의 것 — "보다 큼"이 있고 "포함"이 없다',
      await evaluate(`(() => { const o = [...document.querySelector('[data-testid="db-filter-rule"] select[aria-label="필터 조건"]').options].map((x) => x.value); return o.includes('greater_than') && !o.includes('contains') })()`))
    await setSelect('[data-testid="db-filter-rule"] select[aria-label="필터 조건"]', 'greater_than')
    await evaluate(`(() => { const i = document.querySelector('[data-testid="db-filter-value"]'); i.focus(); i.select() })()`)
    await typeText('100')
    await key('Enter')
    check('★ 수식으로 거른다 — 금액 > 100 (나 · 다)', await waitFor(`${titlesJs} === '나,다'`, 10000), await evaluate(titlesJs))
    await key('Escape')
    // 표 변경 알림(2k-2)이 행을 먼저 맞춘다 — 저장이 부른 새로 세우기(서버 렌더 · 도구줄의 칩)가 끝난 뒤에 메뉴를 연다(열린 메뉴가 닫히지 않게)
    await waitFor(`document.querySelectorAll('[data-testid="db-filter-chip"]').length === 1`, 10000)

    // ── 머리 메뉴의 정렬 — 수식에도 선다 ──
    await clickOn(`th[data-property-id="${amount}"] [data-testid="db-column-menu"]`)
    check('★ 수식 머리 메뉴에 정렬이 선다', await waitFor(`!!document.querySelector('[data-testid="db-column-sort-asc"]')`, 3000))
    await clickOn('[data-testid="db-column-sort-asc"]')
    check('★ 수식으로 정렬한다 — 금액 오름차순(다 120 · 나 300)', await waitFor(`${titlesJs} === '다,나'`, 10000), await evaluate(titlesJs))

    // ── 정렬 칩이 도구줄에 남는다(서버 렌더가 수식 키를 버리지 않는다) ──
    // 정렬을 저장한 뒤의 새로 세우기가 열린 패널을 닫을 수 있다 — 그 규칙이 보일 때까지 다시 연다(#253 의 전체 판이 부하에서 찾았다)
    const sortRuleShown = `(document.querySelector('[data-testid="db-sort-rule"] select[aria-label="정렬 속성"]')?.value ?? '') === ${JSON.stringify(amount)}`
    for (let i = 0; i < 5 && !(await evaluate(sortRuleShown)); i += 1) {
      if (!(await evaluate(`!!document.querySelector('[data-testid="db-sort-rule"]')`))) await clickOn('[data-testid="db-sort-button"]')
      await waitFor(sortRuleShown, 1500)
    }
    check('★ 정렬 패널에 수식 정렬이 남는다',
      await waitFor(sortRuleShown, 5000),
      await evaluate(`document.querySelector('[data-testid="db-sort-rule"]')?.textContent ?? null`))
    await key('Escape')

    await send('Page.reload')
    check('새로고침해도 같다(서버가 수식 값의 캐시로 거르고 정렬한다)',
      await waitFor(`${titlesJs} === '다,나'`, 15000), await evaluate(titlesJs))
  } catch (thrown) { await sectionThrew(thrown) } }
}
