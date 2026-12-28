export default async function run(e2e) {
  const { api, BASE, check, clickOn, evaluate, key, sectionIf, sectionThrew, send, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('상태의 그룹마다 집계 (CG-1 · F-03-05)')) { try {
    // 표 아래 줄 — 상태 열의 계산 목록에 "그룹마다 세기 · 그룹마다 비율" 이 선다(선택 열에는 없다) · 고르면 "할 일 N · 진행 중 M · 완료 K" ·
    // 한 행의 상태를 완료로 바꾸면 따라 바뀐다(옵션의 그룹을 따른다) · 빈 상태는 안 센다 · 다시 열어도 남는다. 정본 §3.6 [보강 CG-1]. 자기 데이터를 스스로 만든다(API).
    const db = (await api('POST', '/databases', { name: `그룹마다 집계 ${Date.now()}` })).body.database
    const progress = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '진행', type: 'status' })).body.property.id
    const stage = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })).body.property.id
    const options = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.propertyId === progress).options
    const opt = (name) => options.find((o) => o.name === name).id
    const rowIds = []
    for (const id of [opt('완료'), opt('진행 중'), opt('시작 전'), opt('시작 전'), null]) {
      rowIds.push((await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: progress, value: { type: 'status', status: id === null ? null : { id } } }] })).body.row.id)
    }
    const cell = (prop) => `td[data-testid="db-calc-cell"][data-property-id="${prop}"]`
    const button = (prop) => `${cell(prop)} [data-testid="db-calc-button"]`
    const calcText = (prop) => evaluate(`document.querySelector('${button(prop)}')?.textContent ?? '(없음)'`)
    const hasText = (prop, text) => waitFor(`(document.querySelector('${button(prop)}')?.textContent ?? '').includes(${JSON.stringify(text)})`, 10000)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 5`, 15000)
    await waitHydrated(button(progress), 20000)
    await clickOn(button(stage))
    check('선택 열의 목록에는 "그룹마다 세기 · 비율" 이 없다', (await waitFor(`!!document.querySelector('[data-testid="db-calc-menu"]')`, 3000))
      && (await evaluate(`!document.querySelector('[data-testid="db-calc-menu"] [data-testid="db-calc-count_per_group"]') && !document.querySelector('[data-testid="db-calc-menu"] [data-testid="db-calc-percent_per_group"]')`)))
    await key('Escape')
    await waitFor(`!document.querySelector('[data-testid="db-calc-menu"]')`, 3000)
    await clickOn(button(progress))
    check('★ 상태 열의 목록에 "그룹마다 세기" · "그룹마다 비율" 이 선다', await waitFor(`(document.querySelector('[data-testid="db-calc-menu"] [data-testid="db-calc-count_per_group"]')?.textContent ?? '') === '그룹마다 세기'
        && (document.querySelector('[data-testid="db-calc-menu"] [data-testid="db-calc-percent_per_group"]')?.textContent ?? '') === '그룹마다 비율'`, 3000))
    await clickOn('[data-testid="db-calc-menu"] [data-testid="db-calc-count_per_group"]')
    check('★ 그룹마다 세기 — "할 일 2 · 진행 중 1 · 완료 1" (빈 상태는 안 센다)', await hasText(progress, '할 일 2 · 진행 중 1 · 완료 1'), await calcText(progress))
    await api('PATCH', `/rows/${rowIds[2]}`, { cells: [{ propertyId: progress, value: { type: 'status', status: { id: opt('완료') } } }] })
    await send('Page.reload', {})
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 5`, 15000)
    check('★ 한 행의 상태를 완료로 바꾸면 따라 바뀐다 — "할 일 1 · 진행 중 1 · 완료 2" · 다시 열어도 함수가 남는다', await hasText(progress, '할 일 1 · 진행 중 1 · 완료 2'), await calcText(progress))
    await waitHydrated(button(progress), 20000)
    await clickOn(button(progress))
    await waitFor(`!!document.querySelector('[data-testid="db-calc-menu"] [data-testid="db-calc-percent_per_group"]')`, 3000)
    await clickOn('[data-testid="db-calc-menu"] [data-testid="db-calc-percent_per_group"]')
    check('★ 그룹마다 비율 — 다섯 중 "할 일 20% · 진행 중 20% · 완료 40%"', await hasText(progress, '할 일 20% · 진행 중 20% · 완료 40%'), await calcText(progress))
    check('좁은 칸이면 말줄임 — title 에 전체 값이 있다', await evaluate(`(document.querySelector('${button(progress)}')?.title ?? '').includes('할 일 20% · 진행 중 20% · 완료 40%')`))
  } catch (thrown) { await sectionThrew(thrown) } }
}
