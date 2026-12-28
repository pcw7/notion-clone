export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, textRun, until, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('status 옵션의 그룹 바꾸기 (10n-20 · F-03-05)')) { try {
    // status 칸의 고르개 → 옵션 ··· → 고치기 판의 그룹 단추: 지금 그룹이 눌려 있고, 다른 그룹을 누르면 그 옵션이 새 그룹의 맨 뒤에 선다
    // (목록의 그룹 머리 아래) · 칸의 칩은 그대로 · 서버의 옵션 목록도 그 자리 · 다시 열어도 그 자리 · select 칸의 고치기 판에는 그룹 단추가
    // 없다. 정본 §3.5 [보강] 옵션 고치기 · 지우기 ⑧. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `옵션 그룹 ${stamp}` })).body.database
    const view = db.defaultViewId
    const progress = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '진행', type: 'status' })).body.property.id
    const stage = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })).body.property.id
    const extra = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${progress}/options`, { name: '검토 대기', group: 'todo' })).body.option.id
    const plain = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options`, { name: '가' })).body.option.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const row = (await api('POST', `/views/${view}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(`그룹 ${stamp}`)] } },
      { propertyId: progress, value: { type: 'status', status: { id: extra } } },
      { propertyId: stage, value: { type: 'select', select: { id: plain } } },
    ] })).body.row.id
    const CELL = (prop) => `tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
    const chipOf = (prop) => `document.querySelector('${CELL(prop)} [data-testid="db-option-chip"]')`
    const MENU = (opt) => `[data-testid="db-option"][data-option-id="${opt}"] [data-testid="db-option-menu"]`
    // 고르개의 목록 — 그룹 머리는 '#' 를 붙여서
    const listed = () => evaluate(`[...document.querySelectorAll('[data-testid="db-select-editor"] [role="listbox"] > li')].map((li) =>
        li.dataset.testid === 'db-status-group' ? '#' + li.textContent : (li.querySelector('[data-testid="db-option-chip"]')?.textContent ?? '?')).join(' · ')`)
    const openEditor = async (prop, menus) => {
      let opened = false
      for (let i = 0; i < 5 && !opened; i += 1) {
        await clickSelector(CELL(prop))
        await key('Enter')
        opened = await waitFor(`document.querySelectorAll('[data-testid="db-select-editor"] [data-testid="db-option-menu"]').length === ${menus}`, 2000)
      }
      return opened
    }
    const serverOptions = async () =>
      ((await api('GET', `/views/${view}`)).body?.view?.columns?.find((c) => c.propertyId === progress)?.options ?? []).map((o) => `${o.name}:${o.group}`).join(' · ')
    const BEFORE = '#할 일 · 시작 전 · 검토 대기 · #진행 중 · 진행 중 · #완료 · 완료'
    const AFTER = '#할 일 · 시작 전 · #진행 중 · 진행 중 · #완료 · 완료 · 검토 대기'

    // 표 변경 신호(SSE)를 막는다 — 옮긴 옵션을 새 그룹의 끝에 다시 끼우는 것은 화면이 직접 한다. 신호의 다시 읽기(스키마 판이 올랐다)도
    // 서버 차례로 같은 일을 하므로 열어 두면 화면 쪽을 빼도 이 절이 통과한다. 다시 열기 전에 푼다.
    await send('Network.setBlockedURLs', { urls: ['*/changes*'] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!${chipOf(progress)} && !!${chipOf(stage)}`, 15000)
    await waitHydrated('[data-testid="db-add-column"]', 20000) // 서버가 그린 표 — React 가 붙기 전의 클릭은 버려진다(10n-11)
    check('전제 — status 고르개가 열리고 옵션 넷이 그룹 머리 아래에 선다', (await openEditor(progress, 4)) && (await listed()) === BEFORE, await listed())

    await clickSelector(MENU(extra))
    await waitFor(`!!document.querySelector('[data-testid="db-option-edit"]')`, 3000)
    check('★ 고치기 판에 그룹 단추 셋 — 지금 그룹(할 일)이 눌려 있다',
      await waitFor(`(() => { const b = [...document.querySelectorAll('[data-testid="db-option-group"]')]
          return b.map((x) => x.dataset.group + ':' + x.getAttribute('aria-pressed')).join(',') === 'todo:true,in_progress:false,complete:false' })()`, 3000),
      String(await evaluate(`[...document.querySelectorAll('[data-testid="db-option-group"]')].map((x) => x.dataset.group + ':' + x.getAttribute('aria-pressed')).join(',')`)))
    await clickSelector('[data-testid="db-option-group"][data-group="complete"]')
    check('누르면 그 그룹이 눌린다', await waitFor(`document.querySelector('[data-testid="db-option-group"][data-group="complete"]')?.getAttribute('aria-pressed') === 'true'`, 8000))
    await clickSelector('[data-testid="db-option-edit-back"]')
    check('★ 목록으로 돌아오면 그 옵션이 완료 그룹의 맨 뒤에 선다', await until(async () => (await listed()) === AFTER, 5000), await listed())
    check('칸의 칩은 그대로 — 셀은 옵션 id 를 든다', await evaluate(`${chipOf(progress)}?.textContent === '검토 대기'`))
    check('★ 서버 — 옵션 목록도 그 자리(완료 그룹의 맨 뒤)',
      await until(async () => (await serverOptions()).endsWith('완료:complete · 검토 대기:complete')), await serverOptions())
    await key('Escape')

    await send('Network.setBlockedURLs', { urls: [] })
    await send('Page.reload', {})
    await waitFor(`!!${chipOf(progress)}`, 15000)
    await waitHydrated('[data-testid="db-add-column"]', 20000)
    check('다시 열어도 그 자리다', (await openEditor(progress, 4)) && (await listed()) === AFTER, await listed())
    await key('Escape')

    check('전제 — select 고르개가 열린다', await openEditor(stage, 1))
    await clickSelector(MENU(plain))
    check('select 의 고치기 판에는 그룹 단추가 없다 — 그룹은 status 에만 있다',
      (await waitFor(`!!document.querySelector('[data-testid="db-option-edit"]')`, 3000)) && (await evaluate(`!document.querySelector('[data-testid="db-option-group"]')`)))
    await key('Escape')
  } catch (thrown) { await sectionThrew(thrown) } }
}
