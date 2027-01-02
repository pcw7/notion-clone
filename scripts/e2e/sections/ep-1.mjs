import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, clickUntil, evaluate, key, saveBody, sectionIf, sectionThrew, send, setDark, setSelect, snap, src, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('조건에 맞는 행 고치기 — 버튼 · DB 자동화 (EP-1 · F-08-07)')) { try {
    // 설정에서 표 · 조건("이 페이지") · 값을 골라 저장 → 누르면 이어진 행만 바뀌고 몇 개인지 말한다 → 다시 열면 그대로 → 조건의 속성을 지우고
    // 누르면 실패의 글 · 행은 그대로 → 같은 액션을 DB 자동화로. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    try {
      const projects = (await api('POST', '/databases', { name: `프로젝트 ${stamp}` })).body.database
      const tasks = (await api('POST', '/databases', { name: `할 일 ${stamp}` })).body.database
      const prop = async (ds, name, type) => (await api('POST', `/data-sources/${ds}/properties`, { name, type })).body.property.id
      const button = await prop(projects.dataSourceId, '끝내기', 'button')
      const start = await prop(projects.dataSourceId, '시작', 'checkbox')
      const done = await prop(tasks.dataSourceId, '완료', 'checkbox')
      // 짝을 지워도 상대 표의 이름은 남을 수 있다 — 두 번째는 다른 이름으로
      const relate = async (name = '프로젝트', paired = '작업들') =>
        (await api('POST', `/data-sources/${tasks.dataSourceId}/relations`, { name, targetDataSourceId: projects.dataSourceId, twoWay: { name: paired } })).body
      const made = await relate()
      const rel = made.property.id
      const addRow = async (db) => (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })).body.row.id
      const p1 = await addRow(projects)
      const p2 = await addRow(projects)
      const [t1, t2, t3] = [await addRow(tasks), await addRow(tasks), await addRow(tasks)]
      const link = async (property, project, ids) => api('POST', `/rows/${project}/relations/${property}`, { add: ids })
      await link(made.syncedPropertyId, p1, [t1, t2])
      await link(made.syncedPropertyId, p2, [t3])
      const checkedRows = async () =>
        ((await api('GET', `/views/${tasks.defaultViewId}/rows`)).body?.rows ?? []).filter((r) => r.properties[done]?.checkbox === true).map((r) => r.id).sort().join()
      const uncheck = async () => {
        for (const id of [t1, t2, t3]) await api('PATCH', `/rows/${id}`, { cells: [{ propertyId: done, value: { type: 'checkbox', checkbox: false } }] })
      }

      const EDITOR = '[data-testid="db-button-editor"]'
      const PANEL = '[data-testid="db-filter-panel"]'
      const MENU = `th:has([data-testid="db-column-menu"][aria-label="끝내기 속성 메뉴"]) [data-testid="db-column-menu"]`
      const CELL = `tr[data-row-id="${p1}"] [data-testid="db-button-cell"]`
      const RESULT = `tr[data-row-id="${p1}"] [data-testid="db-button-result"]`
      const textOf = (selector) => evaluate(`document.querySelector('${selector}')?.textContent ?? null`)
      const openTable = async () => {
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${projects.id}` })
        await waitFor(`!!document.querySelector('${CELL}')`, 15000)
      }
      const openEditor = async () => {
        for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('[data-testid="db-column-button"]')`)); i += 1) {
          await clickSelector(MENU)
          await waitFor(`!!document.querySelector('[data-testid="db-column-button"]')`, 2000)
        }
        await clickSelector('[data-testid="db-column-button"]')
        await waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-button-add-edit-rows-action"]')`, 8000)
      }
      const press = async () => {
        await openTable()
        await clickSelector(CELL)
        await waitFor(`!!document.querySelector('${RESULT}')?.textContent`, 15000)
        return textOf(RESULT)
      }
      /** 조건 패널이 편집기에 잘리지 않는가 — 그 자리의 맨 위 요소가 패널 안이다. */
      const reachable = (selector) =>
        evaluate(`(() => { const el = document.querySelector('${selector}'); if (!el) return false; const r = el.getBoundingClientRect()
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.left >= 0 && r.right <= innerWidth && !!hit && el.contains(hit) })()`)

      // ① 설정 — 표 · "모든 행" 경고 · 조건(이 페이지) · 값
      await openTable()
      await openEditor()
      await clickSelector(`${EDITOR} [data-testid="db-button-action-remove"]`).catch(() => undefined)
      await clickSelector(`${EDITOR} [data-testid="db-button-add-edit-rows-action"]`)
      await waitFor(`[...(document.querySelector('${EDITOR} [data-testid="db-button-target"]')?.options ?? [])].some((o) => o.value === '${tasks.dataSourceId}')`, 8000)
      await setSelect(`${EDITOR} [data-testid="db-button-target"]`, tasks.dataSourceId)
      await waitFor(`document.querySelector('${EDITOR} [data-testid="db-button-condition"]')?.disabled === false`, 8000)
      check('★ 조건이 없으면 "이 표의 모든 행을 고칩니다"', (await textOf(`${EDITOR} [data-testid="db-button-condition-all"]`)) === '이 표의 모든 행을 고칩니다')
      await clickUntil(`${EDITOR} [data-testid="db-button-condition"]`, `!!document.querySelector('${PANEL}')`)
      await clickSelector(`${PANEL} [data-testid="db-filter-add"]`)
      await waitFor(`!!document.querySelector('${PANEL} [aria-label="필터 속성"]')`, 5000)
      await setSelect(`${PANEL} [aria-label="필터 속성"]`, rel)
      await setSelect(`${PANEL} [aria-label="필터 조건"]`, 'contains')
      await clickUntil(`${PANEL} [data-testid="db-filter-value"]`, `!!document.querySelector('[data-testid="db-filter-current-page"]')`)
      check('★ 관계 "포함"의 고르개에 "이 페이지"가 눌리는 자리에 선다', await reachable('[data-testid="db-filter-current-page"]'))
      await clickSelector('[data-testid="db-filter-current-page"]')
      await waitFor(`document.querySelector('${PANEL} [data-testid="db-filter-value"]')?.textContent === '이 페이지'`, 5000)
      check('★ 조건 패널이 편집기에 잘리지 않는다', await reachable(`${PANEL} [data-testid="db-filter-add"]`))
      await snap('ep1-condition-light.png')
      await key('Escape')
      const afterEscape = await evaluate(`({ panel: !!document.querySelector('${PANEL}'), editor: !!document.querySelector('${EDITOR}') })`)
      check('★ Esc 는 조건 패널만 닫는다 — 버튼 설정은 남는다', !afterEscape.panel && afterEscape.editor, JSON.stringify(afterEscape))
      check('조건 수가 단추에 서고 "모든 행" 경고는 사라진다',
        (await textOf(`${EDITOR} [data-testid="db-button-condition"]`)) === '조건 1개' && (await textOf(`${EDITOR} [data-testid="db-button-condition-all"]`)) === null)
      await waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-button-add-value"]')`, 5000)
      await clickSelector(`${EDITOR} [data-testid="db-button-add-value"]`)
      await waitFor(`[...(document.querySelector('${EDITOR} [data-testid="db-button-property"]')?.options ?? [])].some((o) => o.value === '${done}')`, 5000)
      await setSelect(`${EDITOR} [data-testid="db-button-property"]`, done)
      await waitFor(`document.querySelector('${EDITOR} [data-testid="db-button-value"]')?.type === 'checkbox'`, 3000)
      await clickSelector(`${EDITOR} [data-testid="db-button-value"]`)
      await snap('ep1-editor-light.png')
      await setDark(true)
      await snap('ep1-editor-dark.png')
      await setDark(false)
      await clickSelector(`${EDITOR} [data-testid="db-button-save"]`)
      await waitFor(`!document.querySelector('${EDITOR}')`, 8000)
      const saved = (await api('GET', `/data-sources/${projects.dataSourceId}/properties/${button}/actions`)).body?.actions ?? []
      check('★ 저장 — 표 · "이 페이지" 조건 · 값(적어 둔 속성 모양은 싣지 않는다)',
        saved.length === 1 && saved[0].type === 'edit_pages_in' && saved[0].config.dataSourceId === tasks.dataSourceId && !('filterTypes' in saved[0].config) &&
          JSON.stringify(saved[0].config.filter).includes('current_page') && saved[0].config.cells[0]?.propertyId === done,
        JSON.stringify(saved))

      // ② 누르면 이어진 행만
      const said = await press()
      check('★ 누르면 이 프로젝트의 행만 바뀌고 몇 개인지 말한다', said === '행 2개를 고쳤습니다' && (await checkedRows()) === [t1, t2].sort().join(),
        JSON.stringify([said, await checkedRows()]))
      await snap('ep1-result-light.png')
      await setDark(true)
      await snap('ep1-result-dark.png')
      await setDark(false)

      // ③ 다시 열면 그대로
      await openEditor()
      await waitFor(`document.querySelector('${EDITOR} [data-testid="db-button-condition"]')?.disabled === false`, 8000)
      const reopened = await evaluate(`({ target: document.querySelector('${EDITOR} [data-testid="db-button-target"]')?.value,
        condition: document.querySelector('${EDITOR} [data-testid="db-button-condition"]')?.textContent,
        property: document.querySelector('${EDITOR} [data-testid="db-button-property"]')?.value })`)
      await clickUntil(`${EDITOR} [data-testid="db-button-condition"]`, `!!document.querySelector('${PANEL}')`)
      const value = await textOf(`${PANEL} [data-testid="db-filter-value"]`)
      check('★ 다시 열면 표 · 조건("이 페이지") · 값이 그대로', reopened.target === tasks.dataSourceId && reopened.condition === '조건 1개' && reopened.property === done && value === '이 페이지',
        JSON.stringify([reopened, value]))

      // ④ 375px
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 700, deviceScaleFactor: 1, mobile: false })
      await openTable()
      await openEditor()
      await waitFor(`document.querySelector('${EDITOR} [data-testid="db-button-condition"]')?.disabled === false`, 8000)
      await snap('ep1-editor-375.png')
      const fits = await evaluate(`(() => { const s = document.querySelector('${EDITOR} [data-testid="db-button-save"]').getBoundingClientRect()
        const p = document.querySelector('[data-testid="db-column-menu-panel"]').getBoundingClientRect()
        return { save: s.right, left: p.left, right: p.right, width: innerWidth } })()`)
      check('★ 375px — 버튼 설정이 화면 안에 든다("저장"의 오른쪽 끝)', fits.save <= fits.width && fits.left >= 0 && fits.right <= fits.width, JSON.stringify(fits))
      await clickUntil(`${EDITOR} [data-testid="db-button-condition"]`, `!!document.querySelector('${PANEL}')`)
      check('★ 375px — 조건 패널의 "조건 추가"가 눌리는 자리에 선다', await reachable(`${PANEL} [data-testid="db-filter-add"]`))
      await snap('ep1-condition-375.png')
      await setDark(true)
      await snap('ep1-condition-375-dark.png')
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')

      // ⑤ 조건의 속성을 지우면 — 실패의 글 · 한 행도 안 바뀐다
      await uncheck()
      await api('DELETE', `/data-sources/${tasks.dataSourceId}/properties/${rel}`)
      const failed = await press()
      check('★ 조건이 쓰는 속성을 지운 뒤 누르면 실패를 말하고 한 행도 안 바뀐다',
        failed === '실행하지 못했습니다 — 조건이 쓰는 속성이 바뀌었습니다 — 버튼 설정에서 조건을 다시 정하세요. 아무것도 바뀌지 않았습니다.' && (await checkedRows()) === '',
        JSON.stringify([failed, await checkedRows()]))
      await snap('ep1-failed-light.png')

      // ⑥ 같은 액션을 DB 자동화로 — 트리거된 프로젝트의 행만
      const again = await relate('새 프로젝트', '새 작업들')
      await link(again.syncedPropertyId, p1, [t1, t2])
      await link(again.syncedPropertyId, p2, [t3])
      const auto = (await api('POST', `/data-sources/${projects.dataSourceId}/automations`, {
        name: `시작하면 ${stamp}`,
        triggers: [{ type: 'property_edited', propertyId: start, condition: null }],
        actions: [{ type: 'edit_pages_in', config: { v: 1, dataSourceId: tasks.dataSourceId,
          filter: { property_id: again.property.id,operator: 'contains', value: { $context: 'current_page' } },
          cells: [{ propertyId: done, value: { type: 'checkbox', checkbox: true } }] } }],
      })).body.automation
      await api('PATCH', `/rows/${p2}`, { cells: [{ propertyId: start, value: { type: 'checkbox', checkbox: true } }] })
      const { runAutomationDispatch } = await import(src('automation/dispatch.ts'))
      await runAutomationDispatch(new Date(Date.now() + 10_000), { workspaces: [workspaceId] })
      check('★ DB 자동화 — 트리거된 프로젝트의 행만 바뀐다', (await checkedRows()) === t3, JSON.stringify([await checkedRows(), t3]))
      await openTable()
      await clickSelector('[data-testid="db-automations-button"]')
      const ITEM = `[data-testid="db-automation-item"][data-automation-id="${auto?.id}"]`
      await waitFor(`!!document.querySelector('${ITEM} [data-testid="db-automation-runs-button"]')`, 8000)
      await clickSelector(`${ITEM} [data-testid="db-automation-runs-button"]`)
      await waitFor(`!!document.querySelector('${ITEM} [data-testid="db-automation-step"]')`, 8000)
      const step = await textOf(`${ITEM} [data-testid="db-automation-step"]`)
      check('★ 실행 기록도 같은 글', step === '1. 조건에 맞는 행 고치기 — 행 1개를 고쳤습니다', String(step))
      await snap('ep1-runs-light.png')

      // ⑦ 같은 조건 칸이 서는 다른 두 화면 — Esc 는 조건 패널만 닫는다(닫는 자리가 화면마다 다르다)
      const escapes = async (root, p) => {
        await waitFor(`!!document.querySelector('${root} [data-testid="${p}-add-edit-rows-action"]')`, 8000)
        await clickSelector(`${root} [data-testid="${p}-add-edit-rows-action"]`)
        await waitFor(`[...(document.querySelector('${root} [data-testid="${p}-target"]')?.options ?? [])].some((o) => o.value === '${tasks.dataSourceId}')`, 8000)
        await setSelect(`${root} [data-testid="${p}-target"]`, tasks.dataSourceId)
        await waitFor(`document.querySelector('${root} [data-testid="${p}-condition"]')?.disabled === false`, 8000)
        await clickUntil(`${root} [data-testid="${p}-condition"]`, `!!document.querySelector('${PANEL}')`)
        await waitFor(`!!document.activeElement?.closest('${PANEL}')`, 5000)
        await key('Escape')
        return evaluate(`({ panel: !!document.querySelector('${PANEL}'), editor: !!document.querySelector('${root}') })`)
      }
      await openTable()
      await clickSelector('[data-testid="db-automations-button"]')
      await waitFor(`!!document.querySelector('[data-testid="db-automations-new"]')`, 8000)
      await clickSelector('[data-testid="db-automations-new"]')
      const inAutomation = await escapes('[data-testid="db-automation-editor"]', 'db-automation')
      check('★ DB 자동화 편집기 — Esc 는 조건 패널만 닫는다', !inAutomation.panel && inAutomation.editor, JSON.stringify(inAutomation))

      const line = randomUUID()
      const page = (await api('POST', '/pages', { title: `조건 버튼 ${stamp}` })).body.page.id
      await saveBody(page, { blocks: [{ id: line, type: 'button', title: [], properties: { label: '끝내기' }, format: {}, children: [] }] })
      const SETTINGS_OPEN = `[data-block-id="${line}"] [data-testid="blk-button-settings"]`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitHydrated(SETTINGS_OPEN, 15000)
      await clickSelector(SETTINGS_OPEN)
      const inBlock = await escapes('[data-testid="button-block-settings"]', 'button-block')
      check('★ 버튼 블록 설정 — Esc 는 조건 패널만 닫는다', !inBlock.panel && inBlock.editor, JSON.stringify(inBlock))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await setDark(false).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
