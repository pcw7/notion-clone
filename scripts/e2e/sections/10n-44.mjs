export default async function run(e2e) {
  const {
    api, BASE, check, clickOn, evaluate, key, sectionIf, sectionThrew, send, setSelect, tableRowIds, textRun, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('relation 으로 거르기 (10n-44 · F-04-09 · F-03-10)')) { try {
    // 필터 패널에서 관계형 속성을 고르면 연산자가 "비어 있음 · 비어 있지 않음" 둘(값 칸 없음) — 비어 있지 않음은 이어진 행만 · 비어 있음은
    // 아무것도 없거나 휴지통의 행만 이어진 행 · 칩 · 정렬 목록에는 서지 않는다. 정본 [보강] relation_edge — [보강 10n-44] · 0113.
    const stamp = Date.now()
    const projects = (await api('POST', '/databases', { name: `관계 거르기 프로젝트 ${stamp}` })).body.database
    const tasks = (await api('POST', '/databases', { name: `관계 거르기 작업 ${stamp}` })).body.database
    const titleProp = (await api('GET', `/views/${projects.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const relation = (await api('POST', `/data-sources/${projects.dataSourceId}/relations`, { name: '작업들', targetDataSourceId: tasks.dataSourceId })).body?.property?.id
    const row = async (t) => (await api('POST', `/views/${projects.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(t)] } }] })).body.row.id
    const ids = { 가: await row('가'), 나: await row('나'), 다: await row('다') }
    const task = async () => (await api('POST', `/views/${tasks.defaultViewId}/rows`, { cells: [] })).body.row.id
    const [live, dropped] = [await task(), await task()]
    await api('POST', `/rows/${ids['가']}/relations/${relation}`, { add: [live] })
    await api('POST', `/rows/${ids['다']}/relations/${relation}`, { add: [dropped] })
    await api('DELETE', `/rows/${dropped}`)
    check('전제 — 관계와 행 셋(이어진 · 빈 · 휴지통의 행만 이어진)', typeof relation === 'string')
    const rowsAre = (names) => waitFor(`(() => { const got = [...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId)
        const want = ${JSON.stringify(names.map((n) => ids[n]))}
        return got.length === want.length && want.every((id) => got.includes(id)) })()`, 8000)
    const RULE = '[data-testid="db-filter-rule"]'
    const OP = `${RULE} select[aria-label="필터 조건"]`
    const opLabels = () => evaluate(`[...document.querySelectorAll('${OP} option')].map((o) => o.textContent).join(',')`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${projects.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length === 3`, 15000)
    await waitHydrated('[data-testid="db-filter-button"]', 20000) // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
    await clickOn('[data-testid="db-filter-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-filter-panel"]')`, 3000)
    await clickOn('[data-testid="db-filter-add"]')
    await waitFor(`!!document.querySelector('${RULE}')`, 3000)
    await setSelect(`${RULE} select[aria-label="필터 속성"]`, relation)
    check('★ 관계형 속성의 연산자는 "비어 있음 · 비어 있지 않음" 이 먼저(포함 · 포함하지 않음은 10n-45) — 첫 연산자에는 값 칸이 없다',
      (await waitFor(`[...document.querySelectorAll('${OP} option')].map((o) => o.textContent).join(',').startsWith('비어 있음,비어 있지 않음')`, 5000))
        && (await evaluate(`!document.querySelector('${RULE} [data-testid="db-filter-value"]')`)),
      String(await opLabels()))
    await setSelect(OP, 'is_not_empty')
    check('★ 비어 있지 않음 — 이어진 행(가)만', await rowsAre(['가']), JSON.stringify(await tableRowIds()))
    await setSelect(OP, 'is_empty')
    check('★ 비어 있음 — 아무것도 없는 나 · 휴지통의 행만 이어진 다', await rowsAre(['나', '다']), JSON.stringify(await tableRowIds()))
    check('칩은 속성과 연산자로 말한다', await waitFor(`[...document.querySelectorAll('[data-testid="db-filter-chip"]')].some((e) => e.textContent.includes('작업들') && e.textContent.includes('비어 있음'))`, 5000),
      String(await evaluate(`[...document.querySelectorAll('[data-testid="db-filter-chip"]')].map((e) => e.textContent).join(' | ')`)))
    await key('Escape')
    await waitHydrated('[data-testid="db-sort-button"]', 20000)
    await clickOn('[data-testid="db-sort-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-sort-panel"]')`, 3000)
    await clickOn('[data-testid="db-sort-add"]')
    check('정렬 목록에는 관계형 속성이 없다 — 거를 수만 있다(제목은 있다)',
      await waitFor(`(() => { const values = [...document.querySelectorAll('[data-testid="db-sort-rule"] option')].map((o) => o.value)
          return values.includes('${titleProp}') && !values.includes('${relation}') })()`, 3000),
      String(await evaluate(`[...document.querySelectorAll('[data-testid="db-sort-rule"] option')].map((o) => o.textContent).join(',')`)))
    await key('Escape')
  } catch (thrown) { await sectionThrew(thrown) } }
}
