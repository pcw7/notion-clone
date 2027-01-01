import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, has, joinAs, sectionIf, sectionThrew, send, session,
    titlePropertyOf, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('관련 데이터베이스 탭 — 탭 바 · "+" 피커 · 탭 안의 표 · 탭 메뉴 · 보는 사람 기준 (LT-2 · F-16-08)')) { try {
    // 정본 [보강 LT-1] · [보강 LT-2]. 프로젝트 · 할 일 + 양방향 relation(프로젝트 쪽 "할 일들") · 한쪽 relation("참고") · 행 A · B · 할 일 a1 · a2(→A) · b1(→B).
    // 탭이 없으면 탭 바도 없다 → "+" 피커(양방향만 고른다) → 새 탭에 A 의 것만 → 다른 행(B)은 B 의 것만 → 이름 바꾸기 → 지우기(확인 창).
    // "내용" 탭에 있는 동안 탭 행 요청은 0. 대상 표를 볼 수 없는 사람에게는 탭 바가 없다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const stamp = Date.now()
    const projects = (await api('POST', '/databases', { name: `탭 프로젝트 ${stamp}` })).body.database
    // "할 일" 은 내 개인 최상위 — 같은 워크스페이스의 다른 멤버도 볼 수 없다(보는 사람 기준 시험)
    const tasks = (await api('POST', '/databases', { name: `탭 할 일 ${stamp}`, privateTop: true })).body.database
    const twoWay = (await api('POST', `/data-sources/${tasks.dataSourceId}/relations`, { name: '프로젝트', targetDataSourceId: projects.dataSourceId, twoWay: { name: '할 일들' } })).body
    const oneWay = (await api('POST', `/data-sources/${projects.dataSourceId}/relations`, { name: '참고', targetDataSourceId: tasks.dataSourceId })).body
    const rowIn = async (db, titleProp, title) =>
      (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
    const pTitle = await titlePropertyOf(projects)
    const tTitle = await titlePropertyOf(tasks)
    const rowA = await rowIn(projects, pTitle, '프로젝트 A')
    const rowB = await rowIn(projects, pTitle, '프로젝트 B')
    const a1 = await rowIn(tasks, tTitle, '할 일 a1')
    const a2 = await rowIn(tasks, tTitle, '할 일 a2')
    const b1 = await rowIn(tasks, tTitle, '할 일 b1')
    for (const [task, project] of [[a1, rowA], [a2, rowA], [b1, rowB]]) await api('POST', `/rows/${task}/relations/${twoWay.property.id}`, { add: [project] })

    const URL_A = `${BASE}/w/${workspaceId}/${rowA}`
    const URL_B = `${BASE}/w/${workspaceId}/${rowB}`
    const tabCount = async () => Number((await dbQuery(`SELECT count(*)::int AS n FROM layout_tab WHERE data_source_id = $1 AND kind = 'linked_view'`, [projects.dataSourceId]))[0].n)
    const tabNames = () => evaluate(`[...document.querySelectorAll('[data-testid="layout-tab"]')].map((e) => e.textContent.trim())`)
    // 탭 안은 데이터베이스 표 그대로다(LT-4)
    const TAB_ROWS = '[data-testid="layout-tab-panel"] [data-testid="db-table"] tbody tr[data-row-id]'
    const rowTitles = () => evaluate(`[...document.querySelectorAll('${TAB_ROWS} [data-testid="db-row-title"]')].map((e) => e.textContent.trim())`)
    // 탭 행 요청 — 이 페이지가 연 뒤로 부른 `…/layout/tabs/{id}/rows` 의 수(리소스 타이밍은 fetch 도 센다)
    const tabRowRequests = () => evaluate(`performance.getEntriesByType('resource').filter((e) => /\\/layout\\/tabs\\/[^/]+\\/rows/.test(e.name)).length`)
    const openRow = async (url) => {
      await send('Page.navigate', { url })
      await waitHydrated('[data-testid="row-title"]', 20000)
      await waitFor(`!!document.querySelector('[data-testid="layout-tab-add"]') || !!document.querySelector('[data-testid="layout-tabs"]')`, 15000)
    }

    // ① 탭이 없다 — 탭 바는 없고 "+ 관련 데이터베이스 탭" 단추만
    await openRow(URL_A)
    check('★ 탭이 없으면 탭 바가 없다 — 지금 화면 그대로(본문 · 속성) · 편집자에게는 "+" 단추만',
      !(await has('[data-testid="layout-tabs"]')) && (await has('[data-testid="layout-tab-add"]')) && (await has('[data-testid="row-properties"]')) && (await tabCount()) === 0)

    // ② 피커 — 양방향은 고를 수 있고 한쪽은 회색
    await clickUntil('[data-testid="layout-tab-add"]', `!!document.querySelector('[data-testid="layout-tab-picker"]')`, 5, 5000)
    await waitFor(`document.querySelectorAll('[data-testid="layout-tab-option"]').length === 2`, 15000)
    const options = await evaluate(`[...document.querySelectorAll('[data-testid="layout-tab-option"]')].map((e) => ({ name: e.querySelector('span')?.textContent, twoWay: e.dataset.twoWay, disabled: e.getAttribute('aria-disabled'), text: e.innerText }))`)
    check('★ 피커 — 양방향("할 일들")은 고를 수 있고 한쪽("참고")은 회색 + "양방향 관계만 탭이 됩니다"',
      options.find((o) => o.name === '할 일들')?.twoWay === 'true' && options.find((o) => o.name === '할 일들')?.disabled === 'false'
        && options.find((o) => o.name === '참고')?.twoWay === 'false' && options.find((o) => o.name === '참고')?.disabled === 'true'
        && /양방향 관계만 탭이 됩니다/.test(options.find((o) => o.name === '참고')?.text ?? ''), JSON.stringify(options))
    await clickSelector('[data-testid="layout-tab-option"][data-two-way="false"]')
    await sleep(400)
    check('회색 항목을 눌러도 탭이 생기지 않는다', (await tabCount()) === 0 && !(await has('[data-testid="layout-tabs"]')))

    // ③ 양방향을 고른다 → 탭 바가 서고 새 탭에 A 의 것만
    await clickSelector('[data-testid="layout-tab-option"][data-two-way="true"]')
    check('★ 고르면 탭 바가 서고 "내용" 다음에 새 탭이 선다 · DB 에 탭 하나',
      (await waitFor(`!!document.querySelector('[data-testid="layout-tabs"]') && document.querySelectorAll('[data-testid="layout-tab"]').length === 1`, 10000)) && (await tabCount()) === 1,
      JSON.stringify([await tabNames(), await tabCount()]))
    await waitFor(`document.querySelectorAll('${TAB_ROWS}').length === 2`, 10000)
    const inA = (await rowTitles()).sort()
    check('★ 새 탭은 곧바로 열려 A 의 할 일 a1 · a2 만 보인다(b1 은 없다) · 본문은 숨었다',
      JSON.stringify(inA) === JSON.stringify(['할 일 a1', '할 일 a2'])
        && (await evaluate(`document.querySelector('[data-testid="layout-tab-content-panel"]')?.dataset.active`)) === 'false'
        && (await evaluate(`document.querySelector('[data-testid="layout-tab"]')?.getAttribute('aria-selected')`)) === 'true', JSON.stringify(inA))

    // ④ 다른 행(B) — 새로 열면 "내용"이고, 그 동안 탭 행 요청은 0 · 탭을 고르면 B 의 것만
    await openRow(URL_B)
    await waitFor(`!!document.querySelector('[data-testid="layout-tabs"]')`, 10000)
    await sleep(900) // 디바운스(200ms)보다 넉넉히 — 잘못 질의하면 이 사이에 나간다
    const idle = await tabRowRequests()
    check('★ 비활성 탭은 질의하지 않는다 — "내용" 탭에 있는 동안 탭 행 요청이 0이다 · 본문이 보인다',
      idle === 0 && (await evaluate(`document.querySelector('[data-testid="layout-tab-content-panel"]')?.dataset.active`)) === 'true'
        && !(await has('[data-testid="layout-tab-panel"]')), `요청 ${idle}`)
    await clickUntil('[data-testid="layout-tab"]', `!!document.querySelector('[data-testid="layout-tab-panel"]')`, 5, 4000)
    await waitFor(`document.querySelectorAll('${TAB_ROWS}').length >= 1`, 10000)
    const inB = await rowTitles()
    check('★ B 행에서 그 탭을 고르면 b1 만 보인다(A 의 것이 섞이지 않는다)', JSON.stringify(inB) === JSON.stringify(['할 일 b1']), JSON.stringify(inB))
    check('탭 안의 이름 칸의 "열기" 는 행 페이지로 가는 링크다', (await evaluate(`document.querySelector('${TAB_ROWS} [data-testid="db-row-open"]')?.getAttribute('href')`)) === `/w/${workspaceId}/${b1}`)

    // ⑤ 이름 바꾸기 — 새로고침 뒤에도
    await clickUntil('[data-testid="layout-tab-menu"]', `!!document.querySelector('[data-testid="layout-tab-menu-panel"]')`, 5, 3000)
    await clickSelector('[data-testid="layout-tab-rename"]')
    await waitFor(`!!document.querySelector('[data-testid="layout-tab-rename-input"]')`, 5000)
    await evaluate(`document.querySelector('[data-testid="layout-tab-rename-input"]').select()`)
    await typeText('할 일 모음')
    await clickSelector('[data-testid="layout-tab-rename-save"]')
    await waitFor(`document.querySelector('[data-testid="layout-tab"]')?.textContent.trim() === '할 일 모음'`, 8000)
    await openRow(URL_B)
    await waitFor(`!!document.querySelector('[data-testid="layout-tab"]')`, 10000)
    check('★ 탭 이름을 바꾸면 새로고침 뒤에도 그 이름이다 · DB 도 같다',
      JSON.stringify(await tabNames()) === JSON.stringify(['할 일 모음'])
        && (await dbQuery(`SELECT name FROM layout_tab WHERE data_source_id = $1 AND kind = 'linked_view'`, [projects.dataSourceId]))[0]?.name === '할 일 모음')

    // ⑥ 보는 사람 기준 — "할 일" 을 볼 수 없는 멤버에게는 그 탭이 빠져 탭 바가 없다
    const viewer = await joinAs(workspaceId, await createUser(`탭 구경꾼 ${stamp}`), 'member')
    try {
      await browseAs(viewer.token)
      await send('Page.navigate', { url: URL_A })
      await waitHydrated('[data-testid="row-title"]', 20000)
      await sleep(600)
      check('★ 보는 사람 기준 — "할 일" 을 볼 수 없는 멤버에게는 탭이 빠져 탭 바가 없고 본문은 그대로다',
        !(await has('[data-testid="layout-tabs"]')) && (await has('[data-testid="row-properties"]')), await evaluate(`document.body.innerText.slice(0, 160)`))
    } finally {
      await browseAs(session)
    }

    // ⑦ 지우기 — 확인 창 · 지우면 탭 바가 사라진다
    await openRow(URL_A)
    await waitFor(`!!document.querySelector('[data-testid="layout-tab"]')`, 10000)
    await clickUntil('[data-testid="layout-tab"]', `!!document.querySelector('[data-testid="layout-tab-menu"]')`, 5, 4000)
    await clickUntil('[data-testid="layout-tab-menu"]', `!!document.querySelector('[data-testid="layout-tab-menu-panel"]')`, 5, 3000)
    await clickSelector('[data-testid="layout-tab-delete"]')
    await waitFor(`!!document.querySelector('[data-testid="layout-tab-delete-dialog"]')`, 5000)
    check('지우기는 화면 안의 확인 창을 먼저 연다 — 아직 지워지지 않았다', (await tabCount()) === 1 && (await has('[data-testid="layout-tab-delete-confirm"]')))
    await clickSelector('[data-testid="layout-tab-delete-confirm"]')
    check('★ 확인하면 탭이 지워지고 탭 바가 사라진다 · 본문이 그대로 남는다',
      (await waitFor(`!document.querySelector('[data-testid="layout-tabs"]') && !document.querySelector('[data-testid="layout-tab-delete-dialog"]')`, 10000))
        && (await tabCount()) === 0 && (await has('[data-testid="row-properties"]')), String(await tabCount()))
  } catch (thrown) { await sectionThrew(thrown) } }
}
