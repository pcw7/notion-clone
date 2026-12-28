export default async function run(e2e) {
  const { BASE, callJson, check, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, workspaceId } = e2e

  if (sectionIf('뷰 검색 — 고유 ID · 숫자 (V-1 · F-04-27)')) { try {
    // 검색어가 `접두사-번호` 면 그 번호의 행(대소문자 무시 · 다른 접두사는 아니다) · 수면 숫자 칸의 같은 값(42 는 420 이 아니다).
    // 정본 §3.6 [보강] 뷰 검색 ⑤. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const made = (await callJson('POST', '/databases', { name: `검색 번호 ${stamp}` })).database
    await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '번호', type: 'unique_id', prefix: 'TSK' })
    const score = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '점수', type: 'number' })).property.id
    const titleProp = (await callJson('GET', `/data-sources/${made.dataSourceId}/properties`)).schema.properties.find((p) => p.type === 'title').id
    const ids = {}
    for (const [title, n] of [['하나', null], ['둘', null], ['셋', 42], ['넷', 420]]) {
      ids[title] = (await callJson('POST', `/views/${made.defaultViewId}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        ...(n === null ? [] : [{ propertyId: score, value: { type: 'number', number: n } }]),
      ] })).row.id
    }
    const shown = () => evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId))`)
    const rowsFor = async (q, names) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?q=${encodeURIComponent(q)}` })
      const want = JSON.stringify(names.map((n) => ids[n]).sort())
      return waitFor(`JSON.stringify([...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId).sort()) === ${JSON.stringify(want)}
          && document.readyState === 'complete'`, 15000)
    }
    const named = async () => { const got = JSON.parse(await shown()); return Object.keys(ids).filter((n) => got.includes(ids[n])).join(',') }

    check('★ "TSK-2" 로 찾으면 2번 행(둘)만', await rowsFor('TSK-2', ['둘']), await named())
    check('대소문자 무시 — "tsk-2" 도 둘', await rowsFor('tsk-2', ['둘']), await named())
    check('★ "42" 로 찾으면 점수 42 인 행(셋)만 — 420 은 아니다', await rowsFor('42', ['셋']), await named())
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?q=${encodeURIComponent('ABC-2')}` })
    check('다른 접두사("ABC-2")는 맞는 행이 없다',
      await waitFor(`!!document.querySelector('[data-testid="db-search-empty"]') && !document.querySelector('[data-testid="db-table"] tbody tr[data-row-id]')`, 15000),
      await named())
  } catch (thrown) { await sectionThrew(thrown) } }
}
