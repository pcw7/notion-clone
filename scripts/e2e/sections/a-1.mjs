export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, setSelect, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('자동화 조건의 상대 날짜 (A-1 · F-08-09)')) { try {
    // 자동화 편집기에서 날짜 속성의 조건을 고르면 상대 날짜(지난 1주 안 · 다음 1주 안 …)가 선다 · 그 조건의 자동화를 저장하면 받는다
    // (워커는 저장한 사람의 시간대로 판정 — automation-relative.db.test.ts). 정본 §3.5 [보강 R-1] ④ · 0118.
    const stamp = Date.now()
    const call = async (method, path, body) => {
      const r = await fetch(`${apiUrl}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const db = (await call('POST', '/databases', { name: `상대 날짜 자동화 ${stamp}` })).body.database
    const ds = db.dataSourceId
    const due = (await call('POST', `/data-sources/${ds}/properties`, { name: '마감', type: 'date' })).body.property.id
    const done = (await call('POST', `/data-sources/${ds}/properties`, { name: '완료', type: 'checkbox' })).body.property.id
    const EDITOR = '[data-testid="db-automation-editor"]'
    const OP = `${EDITOR} [data-testid="db-automation-condition-operator"]`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitHydrated('[data-testid="db-automations-button"]', 20000)
    await clickSelector('[data-testid="db-automations-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-automations-new"]')`, 8000)
    await clickSelector('[data-testid="db-automations-new"]')
    await waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-automation-trigger-type"]')`, 5000)
    await setSelect(`${EDITOR} [data-testid="db-automation-trigger-type"]`, 'edited')
    await waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-automation-trigger-property"]')`, 3000)
    await setSelect(`${EDITOR} [data-testid="db-automation-trigger-property"]`, due)
    await clickSelector(`${EDITOR} [data-testid="db-automation-condition-add"]`)
    const offered = await waitFor(`(() => { const values = [...document.querySelectorAll('${OP} option')].map((o) => o.value)
        return ['past_week', 'this_week', 'next_week', 'next_month'].every((v) => values.includes(v)) })()`, 5000)
    check('★ 날짜 속성의 조건 고르개에 상대 날짜가 선다(지난 1주 안 · 이번 주 · 다음 1주 안 …)', offered,
      String(await evaluate(`[...document.querySelectorAll('${OP} option')].map((o) => o.textContent).join(',')`)))
    await key('Escape')
    const made = await call('POST', `/data-sources/${ds}/automations`, {
      name: `다음 주 마감 ${stamp}`,
      triggers: [{ type: 'property_edited', propertyId: due, condition: { property_id: due, operator: 'next_week' } }],
      actions: [{ type: 'edit_property', config: { v: 1, cells: [{ propertyId: done, value: { type: 'checkbox', checkbox: true } }] } }],
    })
    check('★ "다음 1주 안" 조건의 자동화를 저장하면 받는다(201 — 처음엔 invalid_condition 이었다)', made.status === 201, JSON.stringify(made.body))
  } catch (thrown) { await sectionThrew(thrown) } }
}
