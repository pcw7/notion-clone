export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, clickUntil, evaluate, sectionIf, sectionThrew, send, setSelect, src, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('DB 자동화 — 모두 · 여러 옵션 (DA-1)')) { try {
    // 편집기에서 트리거 둘(단계가 바뀌면 — 조건 "A 또는 B" · 행 추가)에 모드 "모두"를 고르고 저장한다 → 서버가 모드 all · or 조건 · 다시 열면
    // 그대로 · 목록 요약은 "그리고". 실제 실행: 행을 만들고 같은 창에서 단계를 A 로 바꾸면 돈다(행만 추가하면 안 돈다). 자기 데이터를 스스로 만든다.
    const stamp = Date.now()
    const fill = async (selector, text) => {
      const found = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.focus(); el.select(); return true })()`)
      if (found) await typeText(text)
    }
    const db = (await api('POST', '/databases', { name: `자동화 모두 ${stamp}` })).body.database
    const ds = db.dataSourceId
    const prop = async (name, type) => (await api('POST', `/data-sources/${ds}/properties`, { name, type })).body.property.id
    const stage = await prop('단계', 'select')
    const mark = await prop('표시', 'checkbox')
    await api('PATCH', `/views/${db.defaultViewId}/columns/${mark}`, { visible: false })
    const opt = async (name) => (await api('POST', `/data-sources/${ds}/properties/${stage}/options`, { name })).body.option.id
    const optA = await opt('A')
    const optB = await opt('B')
    const optC = await opt('C')
    const EDITOR = '[data-testid="db-automation-editor"]'
    const name = `모두 ${stamp}`
    const listed = async () => (await api('GET', `/data-sources/${ds}/automations`)).body?.automations ?? []

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector('[data-testid="db-automations-button"]')`, 15000)
    await clickSelector('[data-testid="db-automations-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-automations-new"]')`, 8000)
    await clickSelector('[data-testid="db-automations-new"]')
    await waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-automation-trigger-type"]')`, 5000)
    check('트리거가 하나면 모드 고르개가 없다',
      !(await evaluate(`!!document.querySelector('${EDITOR} [data-testid="db-automation-trigger-mode"]')`)))
    await fill(`${EDITOR} [data-testid="db-automation-editor-name"]`, name)
    // 첫 트리거는 행 추가 그대로 · 둘째 트리거 = 단계가 바뀌면 (A 또는 B)
    await clickSelector(`${EDITOR} [data-testid="db-automation-add-trigger"]`)
    await waitFor(`document.querySelectorAll('${EDITOR} [data-testid="db-automation-trigger"]').length === 2`, 3000)
    const second = `${EDITOR} [data-testid="db-automation-trigger"]:nth-child(2)`
    await setSelect(`${second} [data-testid="db-automation-trigger-type"]`, 'edited')
    await waitFor(`!!document.querySelector('${second} [data-testid="db-automation-trigger-property"]')`, 3000)
    await setSelect(`${second} [data-testid="db-automation-trigger-property"]`, stage)
    await clickSelector(`${second} [data-testid="db-automation-condition-add"]`)
    await waitFor(`!!document.querySelector('${second} [data-testid="db-automation-condition-operator"]')`, 3000)
    await setSelect(`${second} [data-testid="db-automation-condition-operator"]`, 'equals')
    await waitFor(`!!document.querySelector('${second} [data-testid="db-filter-value"]')`, 3000)
    await setSelect(`${second} [data-testid="db-filter-value"]`, optA)
    await waitFor(`!!document.querySelector('${second} [data-testid="db-automation-condition-more-add"]')`, 3000)
    await clickSelector(`${second} [data-testid="db-automation-condition-more-add"]`)
    await waitFor(`!!document.querySelector('${second} [data-testid="db-automation-condition-more"]')`, 3000)
    await setSelect(`${second} [data-testid="db-automation-condition-more"]`, optB)
    // 모드 — 기본은 하나라도 · "모두"로
    const modeDefault = await evaluate(`document.querySelector('${EDITOR} [data-testid="db-automation-trigger-mode"]')?.value`)
    await setSelect(`${EDITOR} [data-testid="db-automation-trigger-mode"]`, 'all')
    // 액션 — 숨긴 "표시"를 체크
    await clickUntil(`${EDITOR} [data-testid="db-automation-add-action"]`, `!!document.querySelector('${EDITOR} [data-testid="db-automation-property"]')`)
    await waitFor(`[...(document.querySelector('${EDITOR} [data-testid="db-automation-property"]')?.options ?? [])].some((o) => o.value === '${mark}')`, 5000)
    await setSelect(`${EDITOR} [data-testid="db-automation-property"]`, mark)
    await waitFor(`document.querySelector('${EDITOR} [data-testid="db-automation-value"]')?.type === 'checkbox'`, 3000)
    await clickSelector(`${EDITOR} [data-testid="db-automation-value"]`)
    await clickSelector(`${EDITOR} [data-testid="db-automation-editor-save"]`)
    const closed = await waitFor(`!document.querySelector('${EDITOR}') && !!document.querySelector('[data-testid="db-automation-item"]')`, 8000)
    const made = (await listed())[0]
    const edited = made?.triggers?.find((t) => t.type === 'property_edited')
    check('편집기의 모드 기본은 "하나라도"', modeDefault === 'any', String(modeDefault))
    check('★ 저장한다 — 모드 all · 단계 트리거의 조건이 A 또는 B(or 잎 둘 · 같은 속성)(서버)',
      closed && made?.triggerMode === 'all' && made.triggers.length === 2
        && Array.isArray(edited?.condition?.or) && edited.condition.or.length === 2
        && edited.condition.or.every((l) => l.property_id === stage && l.operator === 'equals')
        && JSON.stringify(edited.condition.or.map((l) => l.value).sort()) === JSON.stringify([optA, optB].sort()),
      JSON.stringify(made))
    const item = `[data-testid="db-automation-item"][data-automation-id="${made?.id}"]`
    const summary = String(await evaluate(`document.querySelector('${item} [data-testid="db-automation-triggers"]')?.textContent ?? ''`))
    check('★ 목록 요약은 "그리고" 로 잇고 · 옵션은 "또는" 으로 말한다', summary.includes(' 그리고 ') && summary.includes('A') && summary.includes(' 또는 ') && summary.includes('B'), summary)

    // 다시 열면 그대로
    await clickSelector(`${item} [data-testid="db-automation-edit"]`)
    await waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-automation-trigger-mode"]')`, 5000)
    const reopened = await evaluate(`(() => {
        const e = document.querySelector('${EDITOR}')
        return JSON.stringify({
          mode: e.querySelector('[data-testid="db-automation-trigger-mode"]')?.value,
          first: e.querySelector('[data-testid="db-filter-value"]')?.value,
          more: [...e.querySelectorAll('[data-testid="db-automation-condition-more"]')].map((s) => s.value),
        })
      })()`)
    const re = JSON.parse(reopened)
    check('★ 다시 열면 모드 "모두" · 고른 두 옵션이 그대로', re.mode === 'all' && [re.first, ...re.more].sort().join() === [optA, optB].sort().join(), reopened)
    await clickSelector(`${EDITOR} [data-testid="db-automation-editor-cancel"]`)
    await waitFor(`!document.querySelector('${EDITOR}')`, 3000)

    // 실행 — 행만 추가하면 안 돌고 · 같은 창에서 단계를 A 로 바꾸면 돈다(C 는 or 에 없다)
    const { runAutomationDispatch } = await import(src('automation/dispatch.ts'))
    const markOf = async (row) => (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows?.find((r) => r.id === row)?.properties?.[mark]?.checkbox === true
    const pickStage = (id) => ({ cells: [{ propertyId: stage, value: { type: 'select', select: { id } } }] })
    const onlyAdded = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })).body.row.id
    const viaC = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })).body.row.id
    await api('PATCH', `/rows/${viaC}`, pickStage(optC))
    const viaA = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })).body.row.id
    await api('PATCH', `/rows/${viaA}`, pickStage(optA))
    await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [workspaceId] })
    check('★ 모두 — 행만 추가하면 · 단계가 C(or 에 없음)면 돌지 않고, 같은 창에서 A 로 바꾸면 돈다',
      !(await markOf(onlyAdded)) && !(await markOf(viaC)) && (await markOf(viaA)),
      JSON.stringify([await markOf(onlyAdded), await markOf(viaC), await markOf(viaA)]))
  } catch (thrown) { await sectionThrew(thrown) } }
}
