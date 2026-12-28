export default async function run(e2e) {
  const { BASE, callJson, check, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('표 · 목록의 그룹 — 덩이마다 열 집계 (G-2d · F-04-16 · F-04-04)')) { try {
    // 덩이 아래에 집계 줄이 서고 값은 그 그룹의 행의 것이다(뷰 전체의 값이 아니다) · 다른 사람이 칸을 고치면 그 덩이의 값이 따라간다(다시
    // 읽기 — 그룹 행 라우트의 첫 페이지가 싣는다). 정본 [보강 G-1] ⑨. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const made = (await callJson('POST', '/databases', { name: `덩이 집계 ${stamp}` })).database
    const status = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '상태', type: 'status' })).property.id
    const score = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '점수', type: 'number' })).property.id
    const props = (await callJson('GET', `/data-sources/${made.dataSourceId}/properties`)).schema.properties
    const opt = Object.fromEntries(props.find((p) => p.id === status).options.map((o) => [o.name, o.id]))
    const titleProp = props.find((p) => p.type === 'title').id
    const view = made.defaultViewId
    const ids = {}
    for (const [title, option, n] of [['가', '진행 중', 1], ['나', '진행 중', 2], ['라', '완료', 5]]) {
      ids[title] = (await callJson('POST', `/views/${view}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        { propertyId: status, value: { type: 'status', status: { id: opt[option] } } },
        { propertyId: score, value: { type: 'number', number: n } },
      ] })).row.id
    }
    await callJson('PATCH', `/views/${view}/columns/${score}`, { calculation: 'sum' })
    await callJson('PATCH', `/views/${view}`, { groupBy: { property_id: status, hide_empty: true } })
    const doing = `[data-testid="db-group"][data-group-key="${opt['진행 중']}"]`
    const done = `[data-testid="db-group"][data-group-key="${opt['완료']}"]`
    const valueOf = (chunk) => `(document.querySelector('${chunk} [data-testid="db-calc-cell"][data-property-id="${score}"] [data-testid="db-calc-value"]')?.textContent ?? null)`
    const values = () => evaluate(`({ doing: ${valueOf(doing)}, done: ${valueOf(done)} })`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${view}` })
    check('★ 덩이 아래에 집계 줄 — 그 그룹의 행의 합(3 · 5), 뷰 전체의 합(8)이 아니다',
      await waitFor(`${valueOf(doing)} === '3' && ${valueOf(done)} === '5'`, 15000), JSON.stringify(await values()))
    await waitHydrated(`${doing} [data-testid="db-calc-cell"]`)

    // 다른 곳(API)에서 가의 점수를 10 으로 — 표 변경 신호로 덩이가 다시 읽고 그 덩이의 합이 따라간다
    await callJson('PATCH', `/rows/${ids['가']}`, { cells: [{ propertyId: score, value: { type: 'number', number: 10 } }] })
    check('★ 칸이 바뀌면 그 덩이의 합이 따라간다(12) — 다른 덩이는 그대로(5)',
      await waitFor(`${valueOf(doing)} === '12' && ${valueOf(done)} === '5'`, 15000), JSON.stringify(await values()))
  } catch (thrown) { await sectionThrew(thrown) } }
}
