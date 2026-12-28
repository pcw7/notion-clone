export default async function run(e2e) {
  const { apiUrl, authed, BASE, check, click, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, workspaceId } = e2e

  if (sectionIf('하위 항목의 표시 범위 (P-1 · F-04-22 · F-03-18)')) { try {
    // 필터가 걸린 하위 항목 표 — 부모와 하위(기본)는 필터에 걸린 부모가 맞는 자식의 회색 맥락 행으로 서고(저절로 펴진다), 부모만은
    // 최상위에만 · 하위만은 자식에만 필터가 걸린다. 열 집계는 범위의 층에서. 정본 §3.5 [보강 P-1]. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const call = async (method, path, body) => {
      const r = await fetch(`${apiUrl}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const made = (await call('POST', '/databases', { name: `표시 범위 ${stamp}` })).body.database
    const view = made.defaultViewId
    const titleProp = (await call('GET', `/data-sources/${made.dataSourceId}/properties`)).body.schema.properties.find((p) => p.type === 'title').id
    const cell = (text) => ({ propertyId: titleProp, value: { type: 'title', title: [textRun(text)] } })
    const ids = {}
    for (const t of ['가', '나 끝', '다']) ids[t] = (await call('POST', `/views/${view}/rows`, { cells: [cell(t)] })).body.row.id
    await call('POST', `/data-sources/${made.dataSourceId}/sub-items`)
    for (const [t, parent] of [['가-1 끝', '가'], ['가-2', '가'], ['나-1', '나 끝']]) {
      ids[t] = (await call('POST', `/views/${view}/rows`, { cells: [cell(t)], parent: ids[parent] })).body.row.id
    }
    await call('PATCH', `/views/${view}`, { filter: { property_id: titleProp, operator: 'contains', value: '끝' } })
    await call('PATCH', `/views/${view}/columns/${titleProp}`, { calculation: 'count_all' })
    const ROWS = `[...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')]`
    const titleOf = `(tr) => (tr.querySelector('[data-testid="db-row-title"]')?.textContent ?? '').trim()`
    const shapeJs = `${ROWS}.map((tr) => (${titleOf})(tr) + ':' + tr.dataset.depth).join('|')`
    const greyJs = `${ROWS}.filter((tr) => tr.dataset.searchContext === 'true').map((tr) => (${titleOf})(tr)).join('|')`
    const togglesJs = `${ROWS}.filter((tr) => tr.querySelector('[data-testid="db-subitem-toggle"]')).map((tr) => (${titleOf})(tr)).join('|')`
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}` })
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length > 0`, 15000)
    }
    const clickToggle = async (rowId) => {
      const at = await evaluate(`(() => {
          const e = document.querySelector('tr[data-row-id="${rowId}"] [data-testid="db-subitem-toggle"]')
          if (!e) return null
          const r = e.getBoundingClientRect()
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })()`)
      if (at) await click(at.x, at.y)
      return at !== null
    }

    await open()
    check('★ 부모와 하위(기본) — 필터에 걸린 부모가 맞는 자식의 맥락 행으로 서고 저절로 펴진다 · 맞은 것이 없는 행은 서지 않는다',
      await waitFor(`${shapeJs} === ${JSON.stringify('가:0|가-1 끝:1|나 끝:0')}`, 15000), await evaluate(shapeJs))
    check('★ 필터에 걸린 조상만 회색 — 맞은 행(나 끝 · 가-1 끝)은 아니다', (await evaluate(greyJs)) === '가', await evaluate(greyJs))

    await call('PATCH', `/views/${view}`, { subItemFilterScope: 'parents' })
    await open()
    const parentsTop = await waitFor(`${shapeJs} === ${JSON.stringify('나 끝:0')}`, 15000)
    const parentsOpened = parentsTop && (await clickToggle(ids['나 끝'])) && (await waitFor(`${shapeJs} === ${JSON.stringify('나 끝:0|나-1:1')}`, 10000))
    check('★ 부모만 — 최상위에만 필터(가 · 다는 서지 않는다) · 펴면 자식은 필터와 상관없이 다 선다', parentsOpened, await evaluate(shapeJs))

    await call('PATCH', `/views/${view}`, { subItemFilterScope: 'sub_items' })
    await open()
    const subTop = await waitFor(`${shapeJs} === ${JSON.stringify('가:0|나 끝:0|다:0')}`, 15000)
    const subToggles = await evaluate(togglesJs)
    const subOpened = subTop && (await clickToggle(ids['가'])) && (await waitFor(`${shapeJs} === ${JSON.stringify('가:0|가-1 끝:1|나 끝:0|다:0')}`, 10000))
    check('★ 하위만 — 최상위는 다 서고 자식에만 필터(토글은 맞은 자식이 있는 가에만 · 펴면 가-1 끝만)',
      subOpened && subToggles === '가' && (await evaluate(greyJs)) === '', JSON.stringify({ shape: await evaluate(shapeJs), subToggles }))

    const countOf = async (scope) => {
      await call('PATCH', `/views/${view}`, { subItemFilterScope: scope })
      return (await call('GET', `/views/${view}/rows`)).body?.calculations?.[titleProp]?.value
    }
    const counts = [await countOf('both'), await countOf('parents'), await countOf('sub_items')]
    check('★ 열 집계는 범위의 층에서 — 부모와 하위 2 · 부모만 1(최상위) · 하위만 1(최상위가 아닌 행)', JSON.stringify(counts) === '[2,1,1]', JSON.stringify(counts))
    const read = (await call('GET', `/views/${view}`)).body?.view?.subItemFilterScope
    const wrong = await call('PATCH', `/views/${view}`, { subItemFilterScope: 'sideways' })
    check('범위를 읽는다 · 모르는 범위는 400(invalid_layout)', read === 'sub_items' && wrong.status === 400 && wrong.body?.error === 'invalid_layout',
      JSON.stringify({ read, wrong: [wrong.status, wrong.body?.error] }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
