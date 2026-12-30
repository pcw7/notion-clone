export default async function run(e2e) {
  const {
    api, BASE, authed, browseAs, check, clickSelector, createUser, ctx, evaluate, joinAs, key, sectionIf, sectionThrew, send, session,
    setDark, snap, textRun, typeText, until, waitFor, workspaceId,
  } = e2e

  if (sectionIf('옵션을 이름순으로 (OP-2 · F-03-04)')) { try {
    // 선택 속성의 옵션 넷(다 · 10 · 2 · 가) → 고르개의 "이름순으로" → 2 · 10 · 가 · 다(고르개 · 서버 · 보드의 열 · 새로 읽어도) → 다시 누르면
    // 거꾸로 → 잠긴 뒤에 누르면 되돌리고 알린다 → 값만 고치는 사람에겐 단추가 없다 → 어두운 · 375px(정본 §3.5 [보강 OP-2]).
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now().toString(36)
    const db = (await api('POST', '/databases', { name: `옵션 이름순 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const stage = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })).body.property.id
    const names = {}
    const ids = {}
    for (const name of ['다', '10', '2', '가']) {
      const id = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options`, { name })).body.option.id
      names[id] = name
      ids[name] = id
    }
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const row = (await api('POST', `/views/${view}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun('행')] } },
      { propertyId: stage, value: { type: 'select', select: { id: ids['다'] } } },
    ] })).body.row.id
    const board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '보드', groupBy: { property_id: stage } })).body.view.id

    const CELL = `tr[data-row-id="${row}"] td[data-property-id="${stage}"]`
    const SORT = '[data-testid="db-option-sort"]'
    const serverNames = async () => ((await api('GET', `/views/${view}`)).body?.view?.columns?.find((c) => c.propertyId === stage)?.options ?? []).map((o) => o.name).join(' ')
    const listNames = async () => ((await evaluate(`[...document.querySelectorAll('[data-testid="db-select-editor"] [data-testid="db-option"]')].map((li) => li.dataset.optionId)`)) ?? [])
      .map((id) => names[id] ?? '?').join(' ')
    const sortText = () => evaluate(`document.querySelector('${SORT}')?.textContent ?? null`)
    const said = () => evaluate(`document.querySelector('[data-testid="db-table-status"]')?.textContent ?? ''`)
    const openPicker = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      await waitFor(`document.readyState === 'complete' && !!document.querySelector('${CELL} [data-testid="db-option-chip"]')`, 15000)
      for (let i = 0; i < 5; i += 1) {
        await clickSelector(CELL)
        await key('Enter')
        if (await waitFor(`document.querySelectorAll('[data-testid="db-select-editor"] [data-testid="db-option"]').length === 4`, 2000)) return true
      }
      return false
    }
    // 보드의 열 — 값 없음 열을 뺀 옵션 열의 차례
    const boardNames = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${board}` })
      await waitFor(`document.readyState === 'complete' && !!document.querySelector('[data-group-key="${ids['가']}"]')`, 15000)
      const keys = await evaluate(`[...new Set([...document.querySelectorAll('[data-group-key]')].map((el) => el.dataset.groupKey))]`)
      return (keys ?? []).map((k) => names[k]).filter(Boolean).join(' ')
    }

    check('전제 — 고르개에 "이름순으로" 단추가 선다(스키마를 고칠 수 있는 사람)', (await openPicker()) && (await sortText()) === '이름순으로',
      `${await listNames()} · ${await sortText()}`)

    await clickSelector('[data-testid="db-select-input"]')
    await typeText('1')
    check('찾는 말이 있으면 단추가 없다', await waitFor(`document.querySelectorAll('[data-testid="db-select-editor"] [data-testid="db-option"]').length === 1 && !document.querySelector('${SORT}')`, 3000))
    await key('Backspace')
    await waitFor(`!!document.querySelector('${SORT}')`, 3000)

    await clickSelector(SORT)
    check('★ 누르면 고르개가 2 · 10 · 가 · 다(숫자는 수로) — 열린 채다', await until(async () => (await listNames()) === '2 10 가 다'), await listNames())
    check('★ 서버도 같은 차례', await until(async () => (await serverNames()) === '2 10 가 다'), await serverNames())
    check('스크린리더에 알린다', await until(async () => (await said()) === '옵션을 이름순으로 늘어놓았습니다'), await said())
    check('단추는 다음에 할 일("이름 거꾸로")을 말하고 값은 그대로다',
      (await sortText()) === '이름 거꾸로' && (await evaluate(`document.querySelector('${CELL} [data-testid="db-option-chip"]')?.textContent === '다'`)),
      String(await sortText()))
    await snap('op2-picker.png')
    await key('Escape')

    check('★ 보드의 열도 새 차례', (await boardNames()) === '2 10 가 다', await boardNames())
    check('★ 새로 읽어도 그대로', (await openPicker()) && (await listNames()) === '2 10 가 다', await listNames())

    await clickSelector(SORT)
    check('★ 다시 누르면 거꾸로 — 다 · 가 · 10 · 2(서버도)',
      (await until(async () => (await serverNames()) === '다 가 10 2')) && (await listNames()) === '다 가 10 2' && (await sortText()) === '이름순으로',
      `${await serverNames()} · ${await listNames()}`)
    await key('Escape')
    check('보드의 열도 거꾸로', (await boardNames()) === '다 가 10 2', await boardNames())

    // 상태 속성 — 한 그룹에 옵션이 하나뿐이면 단추가 없고, 둘이 되면 그 그룹 안에서만 늘어선다
    const state = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '상태', type: 'status' })).body.property.id
    const stateNames = async () => ((await api('GET', `/views/${view}`)).body?.view?.columns?.find((c) => c.propertyId === state)?.options ?? []).map((o) => o.name)
    const STATE_CELL = `tr[data-row-id="${row}"] td[data-property-id="${state}"]`
    const openState = async (count) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      await waitFor(`document.readyState === 'complete' && !!document.querySelector('${STATE_CELL}')`, 15000)
      for (let i = 0; i < 5; i += 1) {
        await clickSelector(STATE_CELL)
        await key('Enter')
        if (await waitFor(`document.querySelectorAll('[data-testid="db-select-editor"] [data-testid="db-option"]').length === ${count}`, 2000)) return true
      }
      return false
    }
    const before = await stateNames()
    check('상태의 그룹마다 옵션이 하나면 단추가 없다', (await openState(before.length)) && (await sortText()) === null, `${before.join(' ')} · ${await sortText()}`)
    for (const name of ['하나', '가장 먼저']) await api('POST', `/data-sources/${db.dataSourceId}/properties/${state}/options`, { name, group: 'complete' })
    const grown = await stateNames()
    const last = [...grown.slice(before.length - 1)].sort((a, b) => a.localeCompare(b, 'ko'))
    const wanted = [...before.slice(0, -1), ...last].join(' ')
    check('전제 — 늘어놓기 전에는 만든 차례다', (await openState(before.length + 2)) && grown.join(' ') !== wanted, grown.join(' '))
    await clickSelector(SORT)
    check('★ 상태는 그룹 안에서만 늘어선다 — 앞 그룹은 제자리', await until(async () => (await stateNames()).join(' ') === wanted), `${(await stateNames()).join(' ')} ≠ ${wanted}`)
    await snap('op2-status.png')
    await key('Escape')

    // 연 뒤에 잠겼다 — 거절되면 되돌리고 알린다
    check('전제 — 고르개를 연다', await openPicker())
    await api('PUT', `/databases/${db.id}/lock`)
    try {
      await clickSelector(SORT)
      check('★ 거절되면 원래 차례로 되돌리고 까닭을 말한다',
        (await waitFor(`(document.querySelector('[data-testid="db-error"]')?.textContent ?? '').includes('잠겨')`, 8000)) &&
          (await until(async () => (await evaluate(`document.querySelector('[data-testid="db-select-editor"]') === null`)) || (await listNames()) === '다 가 10 2')) &&
          (await serverNames()) === '다 가 10 2',
        `${await listNames()} · ${await serverNames()}`)
    } finally {
      await api('DELETE', `/databases/${db.id}/lock`)
    }

    // 값만 고치는 사람 — 고르개는 열리고 단추는 없다
    const editor = await joinAs(workspaceId, await createUser(`옵션 값만 ${stamp}`), 'member')
    await aclMod.grantAccess(ctx, db.id, { type: 'user', id: editor.userId }, 'edit_content')
    const asEditor = { ...authed, cookie: `nc_session=${editor.token}` }
    const denied = await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options/sort`, { direction: 'asc' }, asEditor)
    check('★ 값만 고치는 사람의 요청은 거부된다', denied.status === 403, String(denied.status))
    try {
      await browseAs(editor.token)
      check('★ 값만 고치는 사람의 고르개에는 단추가 없다', (await openPicker()) && (await evaluate(`!document.querySelector('${SORT}')`)))
    } finally {
      await browseAs(session)
    }

    // 어두운 화면 · 375px
    try {
      await setDark(true)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      check('375px — 단추가 고르개와 화면 안에 선다', (await openPicker()) && (await evaluate(`(() => {
        const b = document.querySelector('${SORT}')?.getBoundingClientRect()
        const e = document.querySelector('[data-testid="db-select-editor"]')?.getBoundingClientRect()
        return !!b && !!e && b.left >= e.left && b.right <= e.right && b.left >= 0 && b.right <= innerWidth
      })()`)))
      await snap('op2-dark-375.png')
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
