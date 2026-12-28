export default async function run(e2e) {
  const {
    api, BASE, check, clickOn, evaluate, key, sectionIf, sectionThrew, send, setSelect, tableRowIds, textRun, typeText, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('필터 그룹 · 또는 (FG-1 · F-04-09)')) { try {
    // 필터 패널이 트리를 편집한다 — 규칙 둘 + "또는" → 둘 중 하나라도 맞는 행 · "필터 그룹 더하기"로 A 그리고 (B 또는 C) → 새로고침 뒤에도 같은 트리 ·
    // 같은 행 · 깊이 상한(하위 그룹)에서 그룹 더하기가 꺼진다 · API 로 저장한 OR 필터(전에는 편집 불가)를 패널이 편집한다. 정본 §3.5 [보강 FG-1].
    // 자기 데이터베이스를 스스로 만든다(행 넷 · 단계(선택) · 수량(숫자)) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `필터 그룹 ${stamp}` })).body.database
    const viewId = db.defaultViewId
    const titleProp = (await api('GET', `/views/${viewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const stage = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })).body.property.id
    const qty = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
    const optA = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options`, { name: '가' })).body.option.id
    const optB = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options`, { name: '나' })).body.option.id
    const ids = {}
    for (const [title, opt, n] of [['하나', optA, 1], ['둘', optB, 5], ['셋', optA, 10], ['넷', optB, 20]]) {
      ids[title] = (await api('POST', `/views/${viewId}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        { propertyId: stage, value: { type: 'select', select: { id: opt } } },
        { propertyId: qty, value: { type: 'number', number: n } },
      ] })).body.row.id
    }
    check('전제 — 단계 · 수량 속성과 행 넷', typeof stage === 'string' && typeof qty === 'string' && Object.keys(ids).length === 4)
    const named = async () => { const got = await tableRowIds(); return Object.keys(ids).filter((n) => got.includes(ids[n])).join(',') }
    const rowsAre = (names) => waitFor(`(() => { const got = [...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId)
        const want = ${JSON.stringify(names.map((n) => ids[n]))}
        return got.length === want.length && want.every((id) => got.includes(id)) })()`, 10000)
    const storedFilter = async () => (await api('GET', `/views/${viewId}`)).body.view.filter
    const ROOT = '[data-testid="db-filter-root"] > ul > li'
    const SUB = '[data-testid="db-filter-group"] > ul > li'
    const openPanel = async () => {
      await waitHydrated('[data-testid="db-filter-button"]', 20000)
      await clickOn('[data-testid="db-filter-button"]')
      return waitFor(`!!document.querySelector('[data-testid="db-filter-panel"]')`, 8000)
    }
    // 규칙 하나를 채운다 — 속성 · 연산자 · 값(select 는 옵션 id · number 는 글자)
    const fill = async (rule, property, operator, value, isSelect) => {
      await setSelect(`${rule} select[aria-label="필터 속성"]`, property)
      await waitFor(`!!document.querySelector('${rule} select[aria-label="필터 조건"] option[value="${operator}"]')`, 3000)
      await setSelect(`${rule} select[aria-label="필터 조건"]`, operator)
      await waitFor(`!!document.querySelector('${rule} [data-testid="db-filter-value"]')`, 3000)
      if (isSelect) await setSelect(`${rule} select[data-testid="db-filter-value"]`, value)
      else {
        await clickOn(`${rule} input[data-testid="db-filter-value"]`)
        await typeText(String(value))
        await key('Enter')
      }
    }
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length === 4`, 15000)
    check('패널을 열면 그룹 더하기가 켜져 있다', await openPanel() && await waitFor(`!!document.querySelector('[data-testid="db-filter-add-group"]') && !document.querySelector('[data-testid="db-filter-add-group"]').disabled`, 5000))

    // ── ① 규칙 둘 + 또는 ──
    await clickOn('[data-testid="db-filter-add"]')
    await waitFor(`document.querySelectorAll('${ROOT}').length === 1`, 3000)
    await clickOn('[data-testid="db-filter-add"]')
    await waitFor(`document.querySelectorAll('${ROOT}').length === 2`, 3000)
    await fill(`${ROOT}:nth-child(1)`, qty, 'greater_than', 8, false)
    check('수량 > 8 — 셋 · 넷', await rowsAre(['셋', '넷']), await named())
    await fill(`${ROOT}:nth-child(2)`, stage, 'equals', optB, true)
    check('★ 그리고 — 두 조건을 모두 만족하는 넷만', await rowsAre(['넷']), await named())
    check('둘째 줄 앞에 그리고 · 또는 고르개가 서고 첫 줄 앞은 "조건"이다',
      await evaluate(`document.querySelector('${ROOT}:nth-child(1)')?.textContent.startsWith('조건') && document.querySelector('${ROOT}:nth-child(2) select[aria-label="그리고 또는"]')?.value === 'and'`))
    await setSelect(`${ROOT}:nth-child(2) select[aria-label="그리고 또는"]`, 'or')
    check('★ 또는 — 두 조건 중 하나라도 맞는 행(둘 · 셋 · 넷)', await rowsAre(['둘', '셋', '넷']), await named())
    check('칩은 "… 또는 …" 한 줄이다', await waitFor(`[...document.querySelectorAll('[data-testid="db-filter-chip"]')].length === 1 && document.querySelector('[data-testid="db-filter-chip"]').textContent.includes(' 또는 ')`, 5000),
      String(await evaluate(`[...document.querySelectorAll('[data-testid="db-filter-chip"]')].map((e) => e.textContent).join(' | ')`)))
    check('저장된 모양 — 루트 or · 규칙 둘', JSON.stringify((await storedFilter())?.op) === '"or"' && (await storedFilter())?.children?.length === 2, JSON.stringify(await storedFilter()))

    // ── ② A 그리고 (B 또는 C) ──
    await clickOn(`${ROOT}:nth-child(2) [data-testid="db-filter-remove"]`)
    await clickOn(`${ROOT}:nth-child(1) [data-testid="db-filter-remove"]`)
    check('규칙을 모두 지우면 필터가 없어진다', await rowsAre(['하나', '둘', '셋', '넷']) && (await storedFilter()) === null, JSON.stringify(await storedFilter()))
    await clickOn('[data-testid="db-filter-add"]')
    await waitFor(`document.querySelectorAll('${ROOT}').length === 1`, 3000)
    await fill(`${ROOT}:nth-child(1)`, stage, 'equals', optA, true)
    check('단계 = 가 — 하나 · 셋', await rowsAre(['하나', '셋']), await named())
    await clickOn('[data-testid="db-filter-add-group"]')
    check('필터 그룹 더하기 — 빈 하위 그룹이 선다(규칙이 없으니 저장은 그대로)', await waitFor(`document.querySelectorAll('[data-testid="db-filter-subgroup"]').length === 1`, 3000) && await rowsAre(['하나', '셋']), await named())
    // 규칙을 모두 지워도 루트의 "또는" 은 초안에 남는다(①에서 골랐다) — 둘째 줄(하위 그룹) 앞의 고르개로 그리고 로 돌린다
    check('둘째 항목(하위 그룹) 앞에도 그리고 · 또는 고르개가 선다', await waitFor(`document.querySelector('${ROOT}:nth-child(2) > select[aria-label="그리고 또는"]')?.value === 'or'`, 3000))
    await setSelect(`${ROOT}:nth-child(2) > select[aria-label="그리고 또는"]`, 'and')
    await clickOn('[data-testid="db-filter-group-add-rule"]')
    await clickOn('[data-testid="db-filter-group-add-rule"]')
    await waitFor(`document.querySelectorAll('${SUB}').length === 2`, 3000)
    await fill(`${SUB}:nth-child(1)`, qty, 'equals', 1, false)
    await fill(`${SUB}:nth-child(2)`, qty, 'greater_than', 15, false)
    check('그룹 안은 그리고 — (수량 = 1 그리고 수량 > 15)는 어느 행도 못 맞혀 전체가 비다', await rowsAre([]), await named())
    await setSelect(`${SUB}:nth-child(2) select[aria-label="그리고 또는"]`, 'or')
    check('★ 하위 그룹을 또는으로 — 가 그리고 (수량 1 또는 수량 > 15) = 하나만', await rowsAre(['하나']), await named())
    {
      const f = await storedFilter()
      check('저장된 모양 — and[규칙, or[규칙, 규칙]]',
        f?.op === 'and' && f.children?.length === 2 && f.children[1]?.op === 'or' && f.children[1].children?.length === 2 && f.children[0]?.property_id === stage,
        JSON.stringify(f))
    }
    check('칩 — 위 항목마다 한 줄 · 하위 그룹은 괄호', await waitFor(`(() => { const t = [...document.querySelectorAll('[data-testid="db-filter-chip"]')].map((e) => e.textContent)
        return t.length === 2 && t[1].startsWith('(') && t[1].includes(' 또는 ') })()`, 5000),
      String(await evaluate(`[...document.querySelectorAll('[data-testid="db-filter-chip"]')].map((e) => e.textContent).join(' | ')`)))
    check('★ 층은 그룹만 센다 — 루트와 2층 그룹에서는 그룹 더하기가 켜져 있다',
      await evaluate(`document.querySelector('[data-testid="db-filter-group-add-group"]')?.disabled === false && document.querySelector('[data-testid="db-filter-add-group"]')?.disabled === false`))
    // 그룹 안의 그룹 안의 그룹(3층) — 그 안의 규칙(수량 = 10)까지 저장된다
    await clickOn('[data-depth="2"] [data-testid="db-filter-group-add-group"]')
    check('2층 그룹 안에 3층 그룹이 선다', await waitFor(`document.querySelectorAll('[data-depth="3"]').length === 1`, 3000))
    await clickOn('[data-depth="3"] [data-testid="db-filter-group-add-rule"]')
    await waitFor(`document.querySelectorAll('[data-depth="3"] > ul > li').length === 1`, 3000)
    await fill('[data-depth="3"] > ul > li:nth-child(1)', qty, 'equals', 10, false)
    check('★ 3층 그룹의 규칙까지 거른다 — 가 그리고 (수량 1 또는 수량 > 15 또는 (수량 = 10)) = 하나 · 셋', await rowsAre(['하나', '셋']), await named())
    {
      const f = await storedFilter()
      const third = f?.children?.[1]?.children?.[2]
      check('저장된 모양 — 그룹 3겹(루트 · 2층 · 3층)과 3층 안의 규칙', third?.op === 'and' && third.children?.length === 1 && third.children[0]?.value === 10, JSON.stringify(f))
    }
    check('★ 3층 그룹에서는 그룹 더하기가 꺼진다 · 2층 그룹에서는 켜져 있다',
      await evaluate(`document.querySelector('[data-depth="3"] > div > [data-testid="db-filter-group-add-group"]')?.disabled === true
          && document.querySelector('[data-depth="2"] > div > [data-testid="db-filter-group-add-group"]')?.disabled === false`))

    // ── ③ 새로고침 뒤에도 같은 트리 · 같은 행 ──
    await send('Page.reload', {})
    check('새로고침 뒤에도 같은 행(하나 · 셋 — 3층 그룹의 수량 = 10 까지)', await rowsAre(['하나', '셋']), await named())
    check('패널을 다시 열면 같은 트리 — 2층 · 3층 그룹 · 2층 안의 항목 셋(규칙 둘 + 그룹) · 또는 · 3층 안의 규칙 하나', await openPanel() && await waitFor(`document.querySelectorAll('[data-testid="db-filter-subgroup"]').length === 2
        && document.querySelectorAll('[data-depth="2"] > ul > li').length === 3 && document.querySelectorAll('[data-depth="3"] > ul > li').length === 1
        && document.querySelector('[data-depth="2"] > ul > li:nth-child(2) select[aria-label="그리고 또는"]')?.value === 'or'
        && document.querySelector('[data-depth="3"] > div > [data-testid="db-filter-group-add-group"]')?.disabled === true`, 8000))
    await clickOn(`${ROOT}:nth-child(2) > [data-testid="db-filter-group-remove"]`)
    check('그룹 지우기 — 단계 = 가 만 남는다', await rowsAre(['하나', '셋']), await named())
    await key('Escape')

    // ── ④ API 로 저장한 OR 필터(전에는 편집 불가)를 패널이 편집한다 ──
    const orFilter = { op: 'or', children: [
      { property_id: qty, operator: 'equals', value: 5 },
      { property_id: qty, operator: 'equals', value: 20 },
    ] }
    const patched = await api('PATCH', `/views/${viewId}`, { filter: orFilter })
    check('전제 — API 가 OR 필터를 저장한다', patched.status === 200, String(patched.status))
    await send('Page.reload', {})
    check('OR 필터의 행(둘 · 넷)', await rowsAre(['둘', '넷']), await named())
    check('★ 패널이 OR 필터를 규칙 줄로 편다 — 편집 불가 문구가 없다',
      await openPanel() && await waitFor(`document.querySelectorAll('${ROOT}').length === 2 && !document.querySelector('[data-testid="db-filter-not-editable"]')
          && document.querySelector('${ROOT}:nth-child(2) select[aria-label="그리고 또는"]')?.value === 'or'`, 8000))
    check('★ 열기만 해서는 저장된 필터가 안 바뀐다 — 그대로 or', (await storedFilter())?.op === 'or' && (await storedFilter())?.children?.length === 2, JSON.stringify(await storedFilter()))
    await setSelect(`${ROOT}:nth-child(2) select[aria-label="그리고 또는"]`, 'and')
    check('그리고 로 바꾸면 수량 5 이고 20 인 행은 없다', await rowsAre([]), await named())
    check('저장된 루트가 and 로 바뀐다', await waitFor(`true`, 100) && (await storedFilter())?.op === 'and', JSON.stringify(await storedFilter()))
    await key('Escape')
  } catch (thrown) { await sectionThrew(thrown) } }
}
