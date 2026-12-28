export default async function run(e2e) {
  const {
    BASE, callJson, check, clickSelector, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('표 · 목록의 그룹 — 덩이 접기 (G-2a · F-04-04)')) { try {
    // 머리의 펼침 단추로 그 덩이의 표를 접는다 — 머리 · 개수는 남고 · 다른 덩이는 그대로 · 새로 읽어도 접힌 채(보는 사람의 이 기기 —
    // localStorage) · 다시 누르면 펼쳐진다. 자기 데이터를 스스로 만든다.
    const stamp = Date.now()
    const made = (await callJson('POST', '/databases', { name: `접는 그룹 ${stamp}` })).database
    const status = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '상태', type: 'status' })).property.id
    const props = (await callJson('GET', `/data-sources/${made.dataSourceId}/properties`)).schema.properties
    const opt = Object.fromEntries(props.find((p) => p.id === status).options.map((o) => [o.name, o.id]))
    const titleProp = props.find((p) => p.type === 'title').id
    const view = made.defaultViewId
    for (const [title, option] of [['하는 중', '진행 중'], ['끝난 것', '완료']]) {
      await callJson('POST', `/views/${view}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        { propertyId: status, value: { type: 'status', status: { id: opt[option] } } },
      ] })
    }
    await callJson('PATCH', `/views/${view}`, { groupBy: { property_id: status, hide_empty: true } })
    const page = `${BASE}/w/${workspaceId}/db/${made.id}?v=${view}`
    const doing = `[data-testid="db-group"][data-group-key="${opt['진행 중']}"]`
    const done = `[data-testid="db-group"][data-group-key="${opt['완료']}"]`
    const state = () => evaluate(`(() => ({
        doing: { expanded: document.querySelector('${doing} [data-testid="db-group-toggle"]')?.getAttribute('aria-expanded'),
          body: document.querySelector('${doing} [data-testid="db-group-body"]')?.hidden, count: document.querySelector('${doing} [data-testid="db-group-count"]')?.textContent },
        done: { expanded: document.querySelector('${done} [data-testid="db-group-toggle"]')?.getAttribute('aria-expanded'),
          body: document.querySelector('${done} [data-testid="db-group-body"]')?.hidden },
      }))()`)
    try {
      await send('Page.navigate', { url: page })
      await waitSteady(`${doing} [data-testid="db-group-toggle"]`)
      await clickSelector(`${doing} [data-testid="db-group-toggle"]`)
      await waitFor(`document.querySelector('${doing} [data-testid="db-group-body"]')?.hidden === true`, 5000)
      const folded = await state()
      check('★ 펼침 단추로 그 덩이의 표를 접는다 — 머리 · 개수는 남고 다른 덩이는 그대로',
        folded.doing.expanded === 'false' && folded.doing.body === true && folded.doing.count === '1' && folded.done.expanded === 'true' && folded.done.body === false,
        JSON.stringify(folded))
      await send('Page.reload')
      check('★ 새로 읽어도 접힌 채다(보는 사람의 이 기기)', await waitFor(`document.querySelector('${doing} [data-testid="db-group-body"]')?.hidden === true
          && document.querySelector('${done} [data-testid="db-group-body"]')?.hidden === false`, 15000), JSON.stringify(await state()))
      await waitSteady(`${doing} [data-testid="db-group-toggle"]`)
      await clickSelector(`${doing} [data-testid="db-group-toggle"]`)
      check('다시 누르면 펼쳐진다', await waitFor(`document.querySelector('${doing} [data-testid="db-group-body"]')?.hidden === false
          && document.querySelector('${doing} [data-testid="db-group-toggle"]')?.getAttribute('aria-expanded') === 'true'`, 5000), JSON.stringify(await state()))
    } finally {
      await evaluate(`(() => { try { localStorage.removeItem('nc:group-collapsed:${view}') } catch {} return true })()`).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
