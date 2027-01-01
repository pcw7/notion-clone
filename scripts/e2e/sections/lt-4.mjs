import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, has, joinAs, key, pageErrors, sectionIf, sectionThrew, send,
    session, setDark, snap, titlePropertyOf, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('관련 데이터베이스 탭에서 고치기 (LT-4 · F-16-08)')) { try {
    // 정본 [보강 LT-4]. 프로젝트 ↔ 할 일 양방향 relation · 프로젝트 A(할 일 t1 · t2) · B(없음) · 할 일의 열은 글 · 숫자 · 선택 · 체크박스 · 날짜 · URL · 수식.
    // 탭 표에서 고친 값은 서버에서 확인한다. 새 행 · 복제는 A 와 이어지고 · 관계를 끊은 행은 빠지고 · 남이 고친 값이 들어온다 ·
    // 읽기만 하는 사람은 칸이 안 열린다 · "내용" 탭에서는 요청 0 · 375px 에서 페이지가 옆으로 굴러가지 않는다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const errorsBefore = pageErrors.length
    const stamp = Date.now()
    const projects = (await api('POST', '/databases', { name: `고치기 프로젝트 ${stamp}` })).body.database
    const tasks = (await api('POST', '/databases', { name: `고치기 할 일 ${stamp}` })).body.database
    const ds = tasks.dataSourceId
    const prop = async (name, type, extra = {}) => (await api('POST', `/data-sources/${ds}/properties`, { name, type, ...extra })).body.property.id
    const note = await prop('메모', 'rich_text')
    const score = await prop('점수', 'number')
    const stage = await prop('단계', 'select')
    const done = await prop('완료', 'checkbox')
    const due = await prop('마감', 'date')
    const link = await prop('링크', 'url')
    const doing = (await api('POST', `/data-sources/${ds}/properties/${stage}/options`, { name: '진행' })).body.option.id
    const twoWay = (await api('POST', `/data-sources/${ds}/relations`, { name: '프로젝트', targetDataSourceId: projects.dataSourceId, twoWay: { name: '할 일들' } })).body
    const Q = twoWay.property.id
    const P = twoWay.syncedPropertyId
    const formula = (await api('POST', `/data-sources/${ds}/properties`, { name: '두 배', type: 'formula', expression: 'prop("점수") * 2' })).body.property?.id
    const rowIn = async (db, titleProp, title) =>
      (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
    const pTitle = await titlePropertyOf(projects)
    const tTitle = await titlePropertyOf(tasks)
    const rowA = await rowIn(projects, pTitle, '고치기 A')
    const rowB = await rowIn(projects, pTitle, '고치기 B')
    const t1 = await rowIn(tasks, tTitle, '할 일 t1')
    const t2 = await rowIn(tasks, tTitle, '할 일 t2')
    for (const id of [t1, t2]) await api('POST', `/rows/${id}/relations/${Q}`, { add: [rowA] })
    const made = await api('POST', `/data-sources/${projects.dataSourceId}/layout/tabs`, { version: '0', relationPropertyId: P })
    check('전제 — 탭이 선다 · 열 일곱(+수식)을 만들었다', made.status === 201 && [note, score, stage, done, due, link, doing, formula].every((x) => typeof x === 'string'), JSON.stringify({ made: made.status, formula }))

    const PANEL = '[data-testid="layout-tab-panel"]'
    const ROWS = `${PANEL} [data-testid="db-table"] tbody tr[data-row-id]`
    const CELL = (row, property) => `${PANEL} tr[data-row-id="${row}"] td[data-property-id="${property}"]`
    const textOf = (row, property) => evaluate(`document.querySelector(${JSON.stringify(CELL(row, property))})?.innerText.trim() ?? null`)
    const rowIds = () => evaluate(`[...document.querySelectorAll(${JSON.stringify(ROWS)})].map((e) => e.dataset.rowId)`)
    const requests = () => evaluate(`performance.getEntriesByType('resource').filter((e) => /\\/layout\\/tabs\\/[^/]+\\/rows/.test(e.name)).length`)
    const serverRows = async () => (await api('GET', `/views/${tasks.defaultViewId}/rows`)).body.rows
    const serverCell = async (row, property) => (await serverRows()).find((r) => r.id === row)?.properties[property]
    const until = async (probe) => {
      for (let i = 0; i < 40; i += 1) {
        if (await probe()) return true
        await sleep(200)
      }
      return false
    }
    const linked = async (row) => (await dbQuery(`SELECT 1 FROM relation_edge WHERE property_id = $1 AND from_page_id = $2 AND to_page_id = $3`, [Q, row, rowA])).length === 1
    const openTab = async (row) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${row}` })
      await waitHydrated('[data-testid="row-title"]', 20000)
      await waitFor(`!!document.querySelector('[data-testid="layout-tabs"]')`, 15000)
      await clickUntil('[data-testid="layout-tab"]', `!!document.querySelector('[data-testid="layout-tab-panel"]')`, 5, 4000)
      await waitFor(`!!document.querySelector(${JSON.stringify(`${PANEL} [data-testid="db-table"]`)})`, 15000)
    }
    /** 글 · 숫자 · URL 칸 — 고르고 Enter, 다 지우고 치고 Enter. */
    const typeCell = async (row, property, text) => {
      await waitHydrated(CELL(row, property), 15000)
      await clickSelector(CELL(row, property))
      if (!(await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 800))) await key('Enter')
      if (!(await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 5000))) return false
      await evaluate(`document.activeElement.select()`)
      await typeText(text)
      await key('Enter')
      return true
    }

    // ① "내용" 탭에 있는 동안은 요청 0
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${rowA}` })
    await waitHydrated('[data-testid="row-title"]', 20000)
    await waitFor(`!!document.querySelector('[data-testid="layout-tabs"]')`, 15000)
    await sleep(900)
    check('★ 탭을 고르기 전(“내용”)에는 탭 행 요청이 0이다', (await requests()) === 0, String(await requests()))

    // ② 탭 표 — 5번째 이후의 열까지
    await openTab(rowA)
    await waitFor(`document.querySelectorAll(${JSON.stringify(ROWS)}).length === 2`, 15000)
    const heads = await evaluate(`[...document.querySelectorAll(${JSON.stringify(`${PANEL} [data-testid="db-table"] thead th`)})].map((e) => e.innerText.trim())`)
    check('★ 보이는 열이 모두 선다 — 5번째 이후(마감 · 링크 · 프로젝트 · 두 배)도', ['메모', '점수', '단계', '완료', '마감', '링크', '프로젝트', '두 배'].every((n) => heads.some((h) => h.includes(n))), JSON.stringify(heads))
    check('속성 추가 단추는 없다(표의 구조는 탭에서 안 고친다)', !(await has(`${PANEL} [data-testid="db-add-column"]`)))
    await snap('lt4_light.png')

    // ③ 글 · 숫자 · 선택 · 체크박스를 고치고 서버에서 확인
    const typedNote = await typeCell(t1, note, '탭에서 적은 메모')
    check('★ 글 칸을 탭에서 고치면 서버에 남는다', typedNote && (await until(async () => JSON.stringify(await serverCell(t1, note) ?? '').includes('탭에서 적은 메모'))), JSON.stringify(await serverCell(t1, note)))
    const typedScore = await typeCell(t1, score, '21')
    check('★ 숫자 칸 — 서버에 21 · 수식 "두 배" 가 42 로 따라온다', typedScore && (await until(async () => (await serverCell(t1, score))?.number === 21)) && (await waitFor(`document.querySelector(${JSON.stringify(CELL(t1, formula))})?.innerText.trim() === '42'`, 5000)),
      JSON.stringify([await serverCell(t1, score), await textOf(t1, formula)]))
    await clickSelector(CELL(t1, stage))
    await sleep(300)
    await key('Enter')
    // 편집기는 처음 열 때 받는다 — 받는 동안 표가 숨으면(바깥에 기다림의 경계가 있으면) 여기서 떨어진다
    const opened = await waitFor(`!!document.querySelector('[data-testid="db-option"][data-option-id="${doing}"]')`, 8000)
    await snap('lt4_editing.png')
    if (opened) await clickSelector(`[data-testid="db-option"][data-option-id="${doing}"]`)
    check('★ 선택 칸 — 고른 옵션이 서버에 남는다', opened && (await until(async () => JSON.stringify(await serverCell(t1, stage) ?? '').includes(doing))), JSON.stringify({ opened, server: await serverCell(t1, stage) }))
    await key('Escape')
    await clickSelector(CELL(t1, done))
    check('★ 체크박스 칸 — 누르면 서버에 참', await until(async () => (await serverCell(t1, done))?.checkbox === true), JSON.stringify(await serverCell(t1, done)))

    // ④ 이름 고치기 · "열기" 는 전체 페이지
    const titled = await typeCell(t1, tTitle, '고친 이름')
    check('★ 이름 칸을 탭에서 고친다', titled && (await until(async () => (await serverRows()).find((r) => r.id === t1)?.title === '고친 이름')))
    check('이름의 "열기" 는 전체 페이지로 간다', (await evaluate(`document.querySelector(${JSON.stringify(`${PANEL} tr[data-row-id="${t1}"] [data-testid="db-row-open"]`)})?.getAttribute('href')`)) === `/w/${workspaceId}/${t1}`)

    // ⑤ 새로 만들기 · 복제 — 지금 행과 이어진다
    await clickSelector(`${PANEL} [data-testid="layout-tab-new-row"]`)
    await waitFor(`document.querySelectorAll(${JSON.stringify(ROWS)}).length === 3`, 15000)
    const created = (await rowIds()).find((id) => id !== t1 && id !== t2)
    check('★ "+ 새로 만들기" 의 행은 지금 행(A)과 이어진다', created !== undefined && (await until(() => linked(created))), String(created))
    await key('Escape')
    await evaluate(`(() => { const td = document.querySelector(${JSON.stringify(CELL(t1, note))}); const r = td.getBoundingClientRect()
      td.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.x + 5, clientY: r.y + 5 })) })()`)
    await waitFor(`!!document.querySelector('[data-testid="db-row-menu-duplicate"]')`, 8000)
    await clickSelector('[data-testid="db-row-menu-duplicate"]')
    await waitFor(`document.querySelectorAll(${JSON.stringify(ROWS)}).length === 4`, 15000)
    const copy = (await rowIds()).find((id) => ![t1, t2, created].includes(id))
    check('★ 복제한 행도 관계가 복사돼 A 의 탭에 선다 · 새로 읽어도 남는다', copy !== undefined && (await until(() => linked(copy))), String(copy))

    // ⑥ 다른 곳에서 고친 값이 들어온다 · 관계를 끊은 행은 빠진다
    // 한 칸을 치는 도중에 남의 변경이 온다 — 치던 글은 남아야 한다
    const INPUT = '[data-testid="db-cell-input"]'
    await clickSelector(CELL(t1, note))
    if (!(await waitFor(`document.activeElement?.matches('${INPUT}')`, 800))) await key('Enter')
    await waitFor(`document.activeElement?.matches('${INPUT}')`, 5000)
    await evaluate(`document.activeElement.select()`)
    await typeText('치는 중')
    await api('PATCH', `/rows/${t2}`, { cells: [{ propertyId: score, value: { type: 'number', number: 77 } }] })
    // 신호가 닿을 만큼 기다린다 — 이 표는 편집 중의 다시 읽기를 미룬다(그룹 · 트리 화면과 같다)
    await sleep(2500)
    const typing = await evaluate(`({ focused: !!document.activeElement?.matches('${INPUT}'), value: document.activeElement?.value ?? null })`)
    check('★ 남이 고쳐도 치던 칸은 지워지지 않는다', typing.focused && typing.value === '치는 중', JSON.stringify(typing))
    await key('Escape')
    check('★ 편집을 끝내면 남이 고친 값이 새로고침 없이 들어온다', await waitFor(`document.querySelector(${JSON.stringify(CELL(t2, score))})?.innerText.trim() === '77'`, 12000), String(await textOf(t2, score)))
    await api('POST', `/rows/${t2}/relations/${Q}`, { remove: [rowA] })
    check('★ 관계를 끊은 행은 다시 읽을 때 탭에서 빠진다', await waitFor(`!document.querySelector(${JSON.stringify(`${PANEL} tr[data-row-id="${t2}"]`)})`, 12000), JSON.stringify(await rowIds()))

    // ⑦ 빈 탭
    await openTab(rowB)
    check('★ 빈 탭 — "관련 항목이 없습니다" 와 "+ 새로 만들기"', (await waitFor(`!!document.querySelector('[data-testid="layout-tab-empty"]')`, 10000)) && (await has(`${PANEL} [data-testid="layout-tab-new-row"]`)))
    await snap('lt4_empty.png')

    // ⑧ 좁은 화면 · 어두운 화면
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await openTab(rowA)
      await waitFor(`document.querySelectorAll(${JSON.stringify(ROWS)}).length === 3`, 15000)
      const widths = await evaluate(`({ doc: document.documentElement.scrollWidth, view: window.innerWidth, frame: (() => { const f = document.querySelector(${JSON.stringify(`${PANEL} [data-testid="db-table-scroll"]`)}); return f ? { inner: f.scrollWidth, outer: f.clientWidth } : null })() })`)
      check('★ 375px — 페이지는 옆으로 굴러가지 않고 표만 제 틀 안에서 흐른다', widths.doc <= widths.view && widths.frame !== null && widths.frame.inner > widths.frame.outer, JSON.stringify(widths))
      await evaluate(`document.querySelector('[data-testid="layout-tabs"]').scrollIntoView()`)
      await snap('lt4_375.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
    try {
      await setDark(true)
      await openTab(rowA)
      await waitFor(`document.querySelectorAll(${JSON.stringify(ROWS)}).length === 3`, 15000)
      await snap('lt4_dark.png')
    } finally {
      await setDark(false)
    }

    // ⑨ 대상 표를 읽기만 하는 사람
    const mate = await joinAs(workspaceId, await createUser(`탭 읽기 ${stamp}`), 'member')
    for (const body of [
      { action: 'grant', principal: { type: 'user', id: e2e.ctx.userId }, level: 'full_access' },
      { action: 'revoke', principal: { type: 'workspace_everyone' } },
      { action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' },
    ]) await api('POST', `/pages/${tasks.id}/access`, body)
    try {
      await browseAs(mate.token)
      await openTab(rowA)
      await waitFor(`document.querySelectorAll(${JSON.stringify(ROWS)}).length === 3`, 15000)
      await waitHydrated(CELL(t1, note), 15000)
      await clickSelector(CELL(t1, note))
      await key('Enter')
      await clickSelector(CELL(t1, note))
      await sleep(600)
      check('★ 읽기만 하는 사람은 칸이 열리지 않고 "+ 새로 만들기" 도 없다', !(await has('[data-testid="db-cell-input"]')) && !(await has(`${PANEL} [data-testid="layout-tab-new-row"]`)) && (await textOf(t1, note)) === '탭에서 적은 메모', String(await textOf(t1, note)))
    } finally {
      await browseAs(session)
    }

    check('★ 콘솔 오류가 없다', pageErrors.length === errorsBefore, JSON.stringify(pageErrors.slice(errorsBefore)).slice(0, 400))
  } catch (thrown) { await sectionThrew(thrown) } }
}
