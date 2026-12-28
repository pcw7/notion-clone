export default async function run(e2e) {
  const { api, check, sectionIf, sectionThrew } = e2e

  if (sectionIf('본문 모듈 · 상세 패널 — 서버 (3c-1 · F-16-04 · F-16-05)')) { try {
    // 레이아웃 적용(PUT …/layout)이 본문 줄(main — 속성 묶음은 'property_group')과 패널(panel)을 받는다 — 그 순서로 선다 · 관계형을
    // 패널에 놓으면 400 panel_type · 한 속성을 두 자리에 놓으면 400. 자리 옮기기 · 지운 속성 · 행 페이지는 DB 검사가 본다.
    const stamp = Date.now()
    const table = (await api('POST', '/databases', { name: `모듈 ${stamp}` })).body.database
    const target = (await api('POST', '/databases', { name: `모듈 대상 ${stamp}` })).body.database
    const memo = (await api('POST', `/data-sources/${table.dataSourceId}/properties`, { name: '메모', type: 'rich_text' })).body?.property?.id
    const qty = (await api('POST', `/data-sources/${table.dataSourceId}/properties`, { name: '수량', type: 'number' })).body?.property?.id
    const rel = (await api('POST', `/data-sources/${table.dataSourceId}/relations`, { name: '관계', targetDataSourceId: target.dataSourceId })).body?.property?.id
    const layoutUrl = `/data-sources/${table.dataSourceId}/layout`

    const placed = await api('PUT', layoutUrl, { version: '0', order: [], hidden: [], main: [memo, 'property_group'], panel: [qty] })
    check('★ 본문 줄 · 패널을 적용하면 그 순서로 선다(속성 묶음도 줄의 한 자리)',
      placed.status === 200 && JSON.stringify(placed.body?.layout?.main) === JSON.stringify([memo, 'property_group'])
        && JSON.stringify(placed.body?.layout?.panel) === JSON.stringify([qty]),
      JSON.stringify([placed.status, placed.body?.layout?.main, placed.body?.layout?.panel]))
    const relInPanel = await api('PUT', layoutUrl, { version: '1', order: [], hidden: [], panel: [qty, rel] })
    const twice = await api('PUT', layoutUrl, { version: '1', order: [], hidden: [], main: ['property_group', qty], panel: [qty] })
    check('★ 관계형을 패널에 놓으면 400 panel_type · 한 속성을 두 자리에 놓으면 400 invalid_layout',
      relInPanel.status === 400 && relInPanel.body?.error === 'panel_type' && twice.status === 400 && twice.body?.error === 'invalid_layout',
      JSON.stringify({ rel: [relInPanel.status, relInPanel.body?.error, rel], twice: [twice.status, twice.body?.error] }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
