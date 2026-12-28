export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, clickUntil, evaluate, sectionIf, sectionThrew, send, setSelect, src, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('DB 자동화 — relation 이 바뀌면 (DA-2)')) { try {
    // 편집기의 "속성이 바뀌면" 속성 목록에 relation 이 보이고(조건 칸은 없다) 저장되며, 실제로 연결하면 도는지 — 연결은 relation_edge 에 직접
    // 쓰여 셀 쓰기 길을 지나지 않으므로 라우팅이 따로다. 자기 데이터를 스스로 만든다.
    const stamp = Date.now()
    const fill = async (selector, text) => {
      const found = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.focus(); el.select(); return true })()`)
      if (found) await typeText(text)
    }
    const host = (await api('POST', '/databases', { name: `관련 자동화 ${stamp}` })).body.database
    const other = (await api('POST', '/databases', { name: `관련 대상 ${stamp}` })).body.database
    const rel = (await api('POST', `/data-sources/${host.dataSourceId}/relations`, { name: '관련', targetDataSourceId: other.dataSourceId })).body.property.id
    const mark = (await api('POST', `/data-sources/${host.dataSourceId}/properties`, { name: '표시', type: 'checkbox' })).body.property.id
    await api('PATCH', `/views/${host.defaultViewId}/columns/${mark}`, { visible: false })
    const hostRow = (await api('POST', `/views/${host.defaultViewId}/rows`, { cells: [] })).body.row.id
    const otherRow = (await api('POST', `/views/${other.defaultViewId}/rows`, { cells: [] })).body.row.id
    const EDITOR = '[data-testid="db-automation-editor"]'
    const name = `관련 ${stamp}`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${host.id}` })
    await waitFor(`!!document.querySelector('[data-testid="db-automations-button"]')`, 15000)
    await clickSelector('[data-testid="db-automations-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-automations-new"]')`, 8000)
    await clickSelector('[data-testid="db-automations-new"]')
    await waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-automation-trigger-type"]')`, 5000)
    await fill(`${EDITOR} [data-testid="db-automation-editor-name"]`, name)
    const first = `${EDITOR} [data-testid="db-automation-trigger"]:nth-child(1)`
    await setSelect(`${first} [data-testid="db-automation-trigger-type"]`, 'edited')
    await waitFor(`!!document.querySelector('${first} [data-testid="db-automation-trigger-property"]')`, 3000)
    const listsRelation = await evaluate(`[...(document.querySelector('${first} [data-testid="db-automation-trigger-property"]')?.options ?? [])].some((o) => o.value === '${rel}')`)
    check('★ "속성이 바뀌면" 의 속성 목록에 relation 이 보인다', listsRelation === true)
    await setSelect(`${first} [data-testid="db-automation-trigger-property"]`, rel)
    await waitFor(`document.querySelector('${first} [data-testid="db-automation-trigger-property"]')?.value === '${rel}'`, 3000)
    check('relation 을 고르면 조건 칸이 없다(+ 조건 단추도 없다)',
      !(await evaluate(`!!document.querySelector('${first} [data-testid="db-automation-condition-add"]') || !!document.querySelector('${first} [data-testid="db-automation-condition"]')`)))
    await clickUntil(`${EDITOR} [data-testid="db-automation-add-action"]`, `!!document.querySelector('${EDITOR} [data-testid="db-automation-property"]')`)
    await waitFor(`[...(document.querySelector('${EDITOR} [data-testid="db-automation-property"]')?.options ?? [])].some((o) => o.value === '${mark}')`, 5000)
    await setSelect(`${EDITOR} [data-testid="db-automation-property"]`, mark)
    await waitFor(`document.querySelector('${EDITOR} [data-testid="db-automation-value"]')?.type === 'checkbox'`, 3000)
    await clickSelector(`${EDITOR} [data-testid="db-automation-value"]`)
    await clickSelector(`${EDITOR} [data-testid="db-automation-editor-save"]`)
    const closed = await waitFor(`!document.querySelector('${EDITOR}') && !!document.querySelector('[data-testid="db-automation-item"]')`, 8000)
    const made = ((await api('GET', `/data-sources/${host.dataSourceId}/automations`)).body?.automations ?? [])[0]
    check('★ 저장한다 — 트리거는 relation 속성 · 조건 없음(서버)',
      closed && made?.triggers?.length === 1 && made.triggers[0].type === 'property_edited'
        && made.triggers[0].propertyId === rel && made.triggers[0].condition === null, JSON.stringify(made?.triggers))
    const item = `[data-testid="db-automation-item"][data-automation-id="${made?.id}"]`
    const summary = String(await evaluate(`document.querySelector('${item} [data-testid="db-automation-triggers"]')?.textContent ?? ''`))
    check('목록 요약은 지금처럼 "‘관련’이 바뀌면"', summary.includes('관련') && summary.includes('바뀌면'), summary)

    // 실행 — 연결하면 돈다(표시가 체크된다)
    const { runAutomationDispatch } = await import(src('automation/dispatch.ts'))
    const markOf = async () => (await api('GET', `/views/${host.defaultViewId}/rows`)).body?.rows?.find((r) => r.id === hostRow)?.properties?.[mark]?.checkbox === true
    const before = await markOf()
    await api('POST', `/rows/${hostRow}/relations/${rel}`, { add: [otherRow] })
    await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [workspaceId] })
    check('★ relation 을 연결하면 자동화가 돈다', before === false && (await markOf()) === true, String(before))
  } catch (thrown) { await sectionThrew(thrown) } }
}
