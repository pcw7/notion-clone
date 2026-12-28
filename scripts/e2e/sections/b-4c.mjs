export default async function run(e2e) {
  const {
    BASE, callJson, check, clickSelector, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('그룹 패널의 하위 그룹 (B-4c · F-04-11)')) { try {
    // 보드의 그룹 패널에서 "하위 그룹"을 고르면 가로줄이 서고 · 가로줄을 숨기면 그 줄이 빠지고 아래에 그 수를 말하고 · "없음"이면 가로줄 없는
    // 보드로 돌아온다. 정본 [보강 B-4] ⑥. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const made = (await callJson('POST', '/databases', { name: `하위 그룹 패널 ${stamp}` })).database
    const status = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '상태', type: 'status' })).property.id
    const owner = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '담당', type: 'select' })).property.id
    const ga = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties/${owner}/options`, { name: '가' })).option.id
    const na = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties/${owner}/options`, { name: '나' })).option.id
    const props = (await callJson('GET', `/data-sources/${made.dataSourceId}/properties`)).schema.properties
    const opt = Object.fromEntries(props.find((p) => p.id === status).options.map((o) => [o.name, o.id]))
    const titleProp = props.find((p) => p.type === 'title').id
    for (const [title, ow] of [['A', ga], ['B', na]]) {
      await callJson('POST', `/views/${made.defaultViewId}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        { propertyId: status, value: { type: 'status', status: { id: opt['진행 중'] } } },
        { propertyId: owner, value: { type: 'select', select: { id: ow } } },
      ] })
    }
    const boardView = (await callJson('POST', `/databases/${made.id}/views`, { type: 'board', name: '보드' })).view.id
    await callJson('PATCH', `/views/${boardView}`, { groupBy: { property_id: status, hide_empty: true } })
    const lanesExpr = `JSON.stringify([...document.querySelectorAll('[data-testid="db-lane"]')].map((l) => l.dataset.laneKey))`
    const setSelect = (sel, value) => evaluate(`(() => { const s = document.querySelector('${sel}')
        const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
    const openPanel = async () => {
      await waitHydrated('[data-testid="db-group-button"]')
      if (!(await evaluate(`!!document.querySelector('[data-testid="db-sub-group-property"]')`))) await clickSelector('[data-testid="db-group-button"]')
      return waitFor(`!!document.querySelector('[data-testid="db-sub-group-property"]')`, 5000)
    }

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${boardView}` })
    await openPanel()
    await setSelect('[data-testid="db-sub-group-property"]', owner)
    check('★ 그룹 패널에서 "하위 그룹"을 고르면 가로줄이 선다(값 없음 · 가 · 나)',
      await waitFor(`${lanesExpr} === ${JSON.stringify(JSON.stringify(['', ga, na]))}`, 15000), await evaluate(lanesExpr))

    await openPanel()
    await waitFor(`!!document.querySelector('[data-testid="db-sub-group-visible"][data-lane-key="${na}"]')`, 5000)
    await clickSelector(`[data-testid="db-sub-group-visible"][data-lane-key="${na}"]`)
    check('가로줄을 숨기면 그 줄이 빠지고 아래에 그 수를 말한다',
      await waitFor(`${lanesExpr} === ${JSON.stringify(JSON.stringify(['', ga]))} && (document.querySelector('[data-testid="db-lane-hidden"]')?.textContent ?? '').includes('숨긴 가로줄 1개')`, 15000),
      await evaluate(lanesExpr))

    await openPanel()
    await setSelect('[data-testid="db-sub-group-property"]', '')
    check('★ "없음"이면 가로줄 없는 보드로 돌아온다',
      await waitFor(`!document.querySelector('[data-testid="db-lane"]') && document.querySelectorAll('[data-testid="db-board-column"]').length >= 1`, 15000),
      await evaluate(lanesExpr))
  } catch (thrown) { await sectionThrew(thrown) } }
}
