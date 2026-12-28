export default async function run(e2e) {
  const { api, BASE, check, clickOn, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('열 집계 — 화면 (2d-2 · F-04-16)')) { try {
    // 표 아래 집계 줄 — "계산"을 눌러 그 타입의 함수를 고르면 값이 서고(필터를 지난 행 전부), 바꾸면 바뀌고, "없음"이면 지워진다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `열 집계 화면 ${stamp}` })).body.database
    const num = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '금액', type: 'number' })).body.property.id
    for (const n of [10, 20, 60]) {
      await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: num, value: { type: 'number', number: n } }] })
    }
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 3`, 15000)
    const cell = `td[data-testid="db-calc-cell"][data-property-id="${num}"]`
    const calcText = () => evaluate(`document.querySelector('${cell} [data-testid="db-calc-button"]')?.textContent ?? '(없음)'`)
    const pick = async (testId) => {
      await clickOn(`${cell} [data-testid="db-calc-button"]`)
      // 메뉴는 몸으로 내보낸 층이다(10j-3b) — 여는 단추만 칸 안에 있다
      await waitFor(`!!document.querySelector('[data-testid="db-calc-menu"]')`, 3000)
      await clickOn(`[data-testid="db-calc-menu"] [data-testid="${testId}"]`)
    }

    check('계산이 없는 열은 "계산"만 있다', (await calcText()) === '계산', await calcText())
    await clickOn(`${cell} [data-testid="db-calc-button"]`)
    check('★ 숫자 열의 목록에 평균 · 합계가 있다 — 체크 계열은 없다',
      await waitFor(`!!document.querySelector('[data-testid="db-calc-menu"] [data-testid="db-calc-average"]') && !document.querySelector('[data-testid="db-calc-menu"] [data-testid="db-calc-checked"]')`, 3000),
      await evaluate(`JSON.stringify({ menu: !!document.querySelector('[data-testid="db-calc-menu"]'),
          items: [...document.querySelectorAll('[data-testid="db-calc-menu"] [role="menuitemradio"]')].map((b) => b.dataset.testid),
          expanded: document.querySelector('${cell} [data-testid="db-calc-button"]')?.getAttribute('aria-expanded') ?? null,
          layers: document.querySelectorAll('[data-anchored-layer]').length })`))
    await clickOn(`[data-testid="db-calc-menu"] [data-testid="db-calc-average"]`)
    check('★ 평균을 고르면 아래 줄에 "평균 30" — 필터를 지난 행 전부의 값', await waitFor(`(document.querySelector('${cell} [data-testid="db-calc-button"]')?.textContent ?? '') === '평균30'`, 10000), await calcText())
    await pick('db-calc-sum')
    check('합계로 바꾸면 "합계 90"', await waitFor(`(document.querySelector('${cell} [data-testid="db-calc-button"]')?.textContent ?? '') === '합계90'`, 10000), await calcText())
    await pick('db-calc-none')
    check('"없음"이면 지워진다', await waitFor(`(document.querySelector('${cell} [data-testid="db-calc-button"]')?.textContent ?? '') === '계산'`, 10000), await calcText())
  } catch (thrown) { await sectionThrew(thrown) } }
}
