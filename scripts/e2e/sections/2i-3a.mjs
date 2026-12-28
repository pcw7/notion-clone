import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickOn, evaluate, key, sectionIf, sectionThrew, send, setSelect, textRun, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('수식 속성 — 화면 (2i-3a · F-03-12)')) { try {
    // 속성 추가 폼의 "수식"으로 만들면 표가 다시 서고 값이 칸에 그려진다(화면이 그 행의 칸으로 계산한다 — 숨긴 속성도 읽는다).
    // 칸을 고치면 새로고침 없이 따라 바뀐다. 틀린 식은 폼이 이유와 자리를 말한다. 행 페이지도 같은 값. 읽던 속성이 지워지면 "수식 오류".
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `수식 화면 ${stamp}` })).body.database
    const view = db.defaultViewId
    const props = `/data-sources/${db.dataSourceId}/properties`
    const qty = (await api('POST', props, { name: '수량', type: 'number' })).body.property.id
    const price = (await api('POST', props, { name: '단가', type: 'number' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const rowOf = async (title, cells) =>
      (await api('POST', `/views/${view}/rows`, {
        cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }, ...cells],
      })).body.row.id
    const first = await rowOf('가', [{ propertyId: qty, value: { type: 'number', number: 3 } }, { propertyId: price, value: { type: 'number', number: 50 } }])
    const second = await rowOf('나', [{ propertyId: price, value: { type: 'number', number: 10 } }])
    // 단가는 숨긴다 — 표는 보이는 컬럼만 받지만 수식은 숨긴 속성도 읽어야 한다
    await api('PATCH', `/views/${view}/columns/${price}`, { visible: false })

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 2`, 15000)

    // ── 만들기 ──
    await waitHydrated('[data-testid="db-add-column"]') // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
    await clickOn('[data-testid="db-add-column"]')
    await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
    await typeText('금액')
    await setSelect('select[aria-label="속성 유형"]', 'formula')
    await waitFor(`!!document.querySelector('[data-testid="db-formula-expression"]')`, 3000)
    await evaluate(`document.querySelector('[data-testid="db-formula-expression"]').focus()`)
    await typeText('prop("수량") * prop("단가")')
    await clickOn('[data-testid="db-add-column-form"] button[type="submit"]')
    const amount = await (async () => {
      for (let i = 0; i < 40; i += 1) {
        const c = (await api('GET', `/views/${view}`)).body?.view?.columns?.find((x) => x.name === '금액')
        if (c) return c.propertyId
        await sleep(150)
      }
      return null
    })()
    const formulaCell = (rowId) => `tr[data-row-id="${rowId}"] td[data-property-id="${amount}"]`
    const formulaText = (rowId) => evaluate(`document.querySelector('${formulaCell(rowId)} [data-testid="db-formula"]')?.textContent.trim() ?? null`)
    check('★ 만들면 표가 다시 서고 값이 칸에 그려진다 — 숨긴 단가도 읽는다(3 × 50)',
      amount !== null && (await waitFor(`!document.querySelector('[data-testid="db-add-column-form"]') && (document.querySelector('${formulaCell(first)} [data-testid="db-formula"]')?.textContent.trim() ?? null) === '150'`, 15000)),
      JSON.stringify({ amount, text: await formulaText(first) }))
    check('★ 빈 칸을 읽으면 빈 칸이다(0 이 아니다) · 머리가 "수식"이라고 말한다',
      (await formulaText(second)) === null
        && (await evaluate(`[...document.querySelectorAll('[data-testid="db-table"] thead th[data-property-id]')].some((th) => th.textContent.includes('금액') && th.textContent.includes('수식'))`)),
      JSON.stringify({ second: await formulaText(second) }))
    check('수식 칸은 읽기 전용이다', await evaluate(`document.querySelector('${formulaCell(first)}')?.getAttribute('aria-readonly') === 'true'`))

    // ── 칸을 고치면 따라 바뀐다(왕복 없이) ──
    await clickOn(`tr[data-row-id="${first}"] td[data-property-id="${qty}"]`)
    await key('Enter')
    if (await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 5000)) {
      await evaluate(`document.querySelector('[data-testid="db-cell-input"]').select()`)
      await typeText('4')
      await key('Enter')
    }
    check('★ 수량을 4 로 고치면 새로고침 없이 200',
      await waitFor(`(document.querySelector('${formulaCell(first)} [data-testid="db-formula"]')?.textContent.trim() ?? null) === '200'`, 8000),
      await formulaText(first))

    // ── 틀린 식은 폼이 말한다 ──
    await clickOn('[data-testid="db-add-column"]')
    await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
    await typeText('틀림')
    await setSelect('select[aria-label="속성 유형"]', 'formula')
    await waitFor(`!!document.querySelector('[data-testid="db-formula-expression"]')`, 3000)
    await evaluate(`document.querySelector('[data-testid="db-formula-expression"]').focus()`)
    await typeText('prop("수량") +')
    // 2i-3b 부터는 치는 동안 화면이 같은 함수로 검사한다 — 이유와 자리를 말하고 "추가"를 막는다(서버의 같은 답은 고리 · 깊이에서 본다)
    check('★ 틀린 식 — 이유와 자리(몇 번째 글자)를 말하고 "추가"가 막힌다',
      await waitFor(`(document.querySelector('[data-testid="db-add-column-form"] [data-testid="db-formula-check"]')?.textContent ?? '').includes('13번째 글자')
          && document.querySelector('[data-testid="db-add-column-form"] button[type="submit"]')?.disabled === true`, 8000),
      await evaluate(`document.querySelector('[data-testid="db-add-column-form"] [data-testid="db-formula-check"]')?.textContent ?? null`))
    await key('Escape')

    // ── 행 페이지 — 같은 값 ──
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${first}` })
    check('★ 행 페이지의 속성 묶음에도 같은 값(200)',
      await waitFor(`(document.querySelector('[data-testid="row-properties"] td[data-property-id="${amount}"] [data-testid="db-formula"]')?.textContent.trim() ?? null) === '200'`, 15000),
      await evaluate(`document.querySelector('[data-testid="row-properties"] td[data-property-id="${amount}"]')?.textContent ?? null`))

    // ── 읽던 속성이 지워지면 말한다 ──
    await api('DELETE', `${props}/${price}`)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 2`, 15000)
    check('★ 읽던 속성(단가)이 지워지면 "수식 오류" — 조용히 비우지 않는다',
      await waitFor(`!!document.querySelector('${formulaCell(first)} [data-testid="db-formula-error"]') && !!document.querySelector('${formulaCell(second)} [data-testid="db-formula-error"]')`, 8000),
      await evaluate(`document.querySelector('${formulaCell(first)}')?.textContent ?? null`))
  } catch (thrown) { await sectionThrew(thrown) } }
}
