import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, createUser, evaluate, has, joinAs, key, readRes, sectionIf, sectionThrew, send, session,
    snap, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('비었을 때 속성 숨기기 (HE-1 · F-16-03)')) { try {
    // 편집 모드에서 "비었을 때 숨기기"를 고르면 빈 행에서는 "숨긴 속성" 에, 채운 행에서는 위에 선다. 여는 때 한 번 정한다 — 펴서 채워도 ·
    // 서버가 다시 그려도 · 보이는 칸을 비워도 자리와 포커스가 그대로이고, 다시 열면 다시 정한다. 되돌리기 · 볼 수만 있는 사람 · 390px.
    // 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const post = async (path, body) => readRes(await fetch(`${apiUrl}${path}`, { method: 'POST', headers: authed, body: JSON.stringify(body) }))
    const created = (await post('/databases', { name: `빈속성${stamp}`, privateTop: true })).body?.database
    const dbId = created?.id
    const ds = created?.dataSourceId
    const viewId = created?.defaultViewId
    const memo = (await post(`/data-sources/${ds}/properties`, { name: '메모', type: 'rich_text' })).body?.property?.id
    const qty = (await post(`/data-sources/${ds}/properties`, { name: '수량', type: 'number' })).body?.property?.id
    const flag = (await post(`/data-sources/${ds}/properties`, { name: '확인', type: 'checkbox' })).body?.property?.id
    const titleId = (await readRes(await fetch(`${apiUrl}/views/${viewId}`, { headers: authed }))).body?.view?.columns?.find((c) => c.type === 'title')?.propertyId
    const makeRow = async (title, cells = []) => (await post(`/views/${viewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }, ...cells] })).body?.row?.id
    const bare = await makeRow('빈 행')
    const full = await makeRow('채운 행', [
      { propertyId: memo, value: { type: 'rich_text', rich_text: [textRun('적힘')] } },
      { propertyId: qty, value: { type: 'number', number: 5 } },
    ])
    const idsOf = (testId) => evaluate(`[...document.querySelectorAll('[data-testid="${testId}"] td[data-property-id]')].map((td) => td.getAttribute('data-property-id'))`)
    const toggleText = () => evaluate(`document.querySelector('[data-testid="row-hidden-toggle"]')?.textContent ?? null`)
    const shape = async () => JSON.stringify([await idsOf('row-visible-properties'), await idsOf('row-hidden-properties'), await toggleText()])
    const expect = (visible, hidden) => JSON.stringify([visible, hidden, hidden.length === 0 ? null : `▸ 숨긴 속성 ${hidden.length}개`])
    const openRow = async (rowId) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${rowId}` })
      return (await waitFor(`location.pathname.endsWith('${rowId}') && !!document.querySelector('[data-testid="row-title"]')`, 15000))
        && waitHydrated('[data-testid="row-properties"] td[data-property-id]')
    }
    const enter = () => key('Enter')
    const editCell = async (table, propertyId) => {
      await clickSelector(`[data-testid="${table}"] td[data-property-id="${propertyId}"]`)
      await enter()
      return waitFor(`!!document.querySelector('[data-testid="db-cell-input"]')`, 3000)
    }
    const cellOf = async (rowId, propertyId) =>
      ((await readRes(await fetch(`${apiUrl}/views/${viewId}/rows`, { headers: authed }))).body?.rows ?? []).find((r) => r.id === rowId)?.properties?.[propertyId] ?? null
    const eventually = async (read, ok) => {
      let value = await read()
      for (let i = 0; i < 24 && !ok(value); i += 1) { await sleep(250); value = await read() }
      return value
    }
    /** 서버가 다시 그리게 한다(남의 값이 온 뒤의 갱신과 같은 길) — 그 응답이 온 것까지 기다린다. */
    const rerender = async () => {
      await evaluate(`(() => {
          if (!window.__he1Fetch) {
            window.__he1Fetch = window.fetch
            window.fetch = (...args) => window.__he1Fetch(...args).then(async (res) => {
              if ((res.headers.get('content-type') ?? '').includes('x-component')) { await res.clone().text(); window.__he1Seen += 1 }
              return res
            })
          }
          window.__he1Seen = 0
          window.next.router.refresh()
          return true
        })()`)
      const seen = await waitFor(`window.__he1Seen > 0`, 15000)
      await sleep(1200)
      return seen
    }
    const focusedCell = () => evaluate(`(() => {
        const td = document.activeElement?.closest('td[data-property-id]')
        return JSON.stringify([td?.closest('[data-testid="row-hidden-properties"], [data-testid="row-visible-properties"]')?.getAttribute('data-testid') ?? null, td?.getAttribute('data-property-id') ?? null])
      })()`)
    const item = (id, testId) => `[data-testid="row-layout-item"][data-property-id="${id}"] [data-testid="${testId}"]`
    const choose = (id, value) => evaluate(`(() => {
        const s = document.querySelector(${JSON.stringify(item(id, 'row-layout-visibility'))})
        if (!s) return false
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)})
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
    const labelOf = (id) => evaluate(`document.querySelector(${JSON.stringify(item(id, 'row-layout-visibility'))})?.getAttribute('aria-label') ?? null`)
    const openEditor = async () => {
      for (let i = 0; i < 6; i += 1) {
        if (await has('[data-testid="row-layout-editor"]')) return true
        await clickSelector('[data-testid="row-layout-edit"]')
        if (await waitFor(`!!document.querySelector('[data-testid="row-layout-editor"]')`, 1500)) return true
      }
      return false
    }

    try {
      // ① 고르기 → 적용
      await openRow(bare)
      check('전제 — 처음에는 셋이 모두 보인다', (await shape()) === expect([memo, qty, flag], []), await shape())
      await openEditor()
      check('고르개의 이름이 지금 상태를 읽어 준다', (await labelOf(memo)) === '메모 표시 — 항상 보이기', String(await labelOf(memo)))
      await choose(memo, 'empty')
      await choose(qty, 'empty')
      await evaluate(`document.querySelector(${JSON.stringify(item(flag, 'row-layout-visibility'))}).focus()`)
      await key('ArrowDown')
      check('★ 키보드로 고른다 — 아래 화살표가 다음 상태로', (await labelOf(flag)) === '확인 표시 — 비었을 때 숨기기' && (await labelOf(memo)) === '메모 표시 — 비었을 때 숨기기', String(await labelOf(flag)))
      await snap('editor.png')
      await clickSelector('[data-testid="row-layout-apply"]')
      check('★ 빈 행 — 빈 둘은 "숨긴 속성 2개" 에 · 체크박스는 비지 않아 위에 남는다',
        await waitFor(`!document.querySelector('[data-testid="row-layout-editor"]')`, 15000)
          && (await eventually(shape, (s) => s === expect([flag], [memo, qty]))) === expect([flag], [memo, qty]),
        await shape())
      const rows = (await dbQuery(`SELECT count(*)::int AS n FROM layout_module WHERE data_source_id = $1 AND hide_when_empty`, [ds]))[0]?.n
      check('서버 — 비었을 때 숨기기 행 셋', rows === 3, String(rows))
      await snap('bare-collapsed.png')

      await openRow(full)
      check('★ 채운 행 — 모두 위에 선다 · "숨긴 속성" 이 없다', (await shape()) === expect([memo, qty, flag], []), await shape())

      // ② 펴서 채워도 자리 · 포커스가 그대로
      await openRow(bare)
      await clickSelector('[data-testid="row-hidden-toggle"]')
      const opened = await editCell('row-hidden-properties', qty)
      await typeText('7')
      await enter()
      const saved = await eventually(() => cellOf(bare, qty), (v) => v?.number === 7)
      const inHidden = JSON.stringify(['row-hidden-properties', qty])
      check('숨긴 속성에 값을 적는다', opened && saved?.number === 7, JSON.stringify(saved))
      const focusedBefore = await focusedCell()
      const refreshed = await rerender()
      check('★ 채운 뒤 서버가 다시 그려도 그 자리 · 포커스도 그 칸에',
        refreshed && focusedBefore === inHidden && (await focusedCell()) === inHidden
          && JSON.stringify(await idsOf('row-hidden-properties')) === JSON.stringify([memo, qty])
          && JSON.stringify(await idsOf('row-visible-properties')) === JSON.stringify([flag]),
        JSON.stringify([refreshed, focusedBefore, await focusedCell(), await shape()]))
      // 치는 중 — 입력칸과 친 글자가 남는다
      await editCell('row-hidden-properties', memo)
      await typeText('치는 중')
      // 그사이 남이 그 칸을 채운다 — 비어서 숨었던 것이 차도 치던 자리는 옮기지 않는다
      const other = await fetch(`${apiUrl}/rows/${bare}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ cells: [{ propertyId: memo, value: { type: 'rich_text', rich_text: [textRun('남의 값')] } }] }) })
      await rerender()
      const typing = await evaluate(`(() => { const e = document.activeElement; return e?.getAttribute('data-testid') === 'db-cell-input' ? (e.value ?? e.textContent) : null })()`)
      check('★ 남의 값이 와 다시 그려도 치던 칸의 포커스와 글자를 잃지 않는다',
        other.ok && typeof typing === 'string' && typing.includes('치는 중') && JSON.stringify(await idsOf('row-hidden-properties')) === JSON.stringify([memo, qty]),
        JSON.stringify([other.status, typing, await shape()]))
      await snap('bare-filling.png')
      await key('Escape')

      await openRow(bare)
      check('★ 다시 열면 채운 속성은 위로 올라온다', (await shape()) === expect([memo, qty, flag], []), await shape())
      // 뒤의 검사를 위해 메모를 다시 비운다
      await fetch(`${apiUrl}/rows/${bare}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ cells: [{ propertyId: memo, value: { type: 'rich_text', rich_text: [] } }] }) })

      // ③ 보이는 칸을 비워도 그대로
      await openRow(full)
      await editCell('row-visible-properties', qty)
      await evaluate(`document.querySelector('[data-testid="db-cell-input"]').select()`)
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await enter()
      const cleared = await eventually(() => cellOf(full, qty), (v) => (v?.number ?? null) === null)
      await rerender()
      check('★ 보이는 칸을 비워도 사라지지 않는다',
        (cleared?.number ?? null) === null && (await shape()) === expect([memo, qty, flag], []),
        JSON.stringify([cleared, await shape()]))
      await openRow(full)
      check('다시 열면 비운 칸은 "숨긴 속성" 으로', (await shape()) === expect([memo, flag], [qty]), await shape())

      // ④ 되돌리기 — 직전 레이아웃(비었을 때 숨기기 없음)
      await openRow(bare)
      await clickSelector('[data-testid="row-layout-undo"]')
      check('★ "직전 레이아웃으로 되돌리기" — 표시가 풀려 모두 위에 선다',
        (await eventually(shape, (s) => s === expect([memo, qty, flag], []))) === expect([memo, qty, flag], []), await shape())
      const version = (await dbQuery(`SELECT version::text AS v FROM page_layout WHERE data_source_id = $1`, [ds]))[0]?.v
      const again = await fetch(`${apiUrl}/data-sources/${ds}/layout`, { method: 'PUT', headers: authed, body: JSON.stringify({ version, order: [], hidden: [], hideEmpty: [memo, qty] }) })

      // ⑤ 볼 수만 있는 사람
      // 옆 보기 — 같은 묶음. 행 페이지와 같은 답이고, 펴서 채워도 자리와 포커스가 그대로다
      await fetch(`${apiUrl}/views/${viewId}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ openPagesIn: 'side_peek' }) })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}?v=${viewId}` })
      const opener = `tr[data-row-id="${bare}"] [data-testid="db-row-open"]`
      await waitHydrated(opener, 15000)
      await clickSelector(opener)
      await waitHydrated('[data-testid="row-peek"] [data-testid="row-hidden-toggle"]', 15000)
      const peekIds = (box) => evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid="row-peek"] [data-testid="${box}"] td[data-property-id]')].map((e) => e.getAttribute('data-property-id')))`)
      const peekFirst = [await peekIds('row-visible-properties'), await peekIds('row-hidden-properties')]
      await clickSelector('[data-testid="row-peek"] [data-testid="row-hidden-toggle"]')
      const memoCell = `[data-testid="row-peek"] [data-testid="row-hidden-properties"] td[data-property-id="${memo}"]`
      await clickSelector(memoCell)
      if (!(await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-cell-input'`, 1500))) await key('Enter')
      await waitFor(`document.activeElement?.getAttribute('data-testid') === 'db-cell-input'`, 3000)
      await typeText('피크에서')
      await enter()
      const peekSaved = await eventually(() => cellOf(bare, memo), (v) => JSON.stringify(v ?? null).includes('피크에서'))
      await rerender()
      const peekAfter = await peekIds('row-hidden-properties')
      check('★ 옆 보기에서도 같다 — 빈 속성은 "숨긴 속성" 에 · 펴서 채워도 그 자리',
        peekFirst[1] === JSON.stringify([memo]) && !peekFirst[0].includes(memo) && JSON.stringify(peekSaved ?? null).includes('피크에서') && peekAfter === JSON.stringify([memo]),
        JSON.stringify([peekFirst, peekSaved, peekAfter]))
      await fetch(`${apiUrl}/rows/${bare}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ cells: [{ propertyId: memo, value: { type: 'rich_text', rich_text: [] } }] }) })

      const viewer = await joinAs(workspaceId, await createUser(`보는 사람 ${stamp}`), 'member')
      const granted = await post(`/pages/${dbId}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await send('Network.setCookie', { name: 'nc_session', value: viewer.token, domain: 'localhost', path: '/', httpOnly: true })
      await openRow(bare)
      await clickSelector('[data-testid="row-hidden-toggle"]')
      check('★ 볼 수만 있는 사람도 같다 — 빈 속성은 "숨긴 속성 1개" · 펼쳐 본다 · 편집 단추는 없다',
        again.ok && granted.status === 200 && JSON.stringify(await idsOf('row-hidden-properties')) === JSON.stringify([memo])
          && (await toggleText())?.includes('숨긴 속성 1개') === true && !(await has('[data-testid="row-layout-edit"]'))
          && (await evaluate(`document.querySelector('[data-testid="row-hidden-properties"]')?.offsetParent !== null`)),
        JSON.stringify([again.status, granted.status, await shape()]))
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })

      // ⑥ 390px
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await openRow(bare)
      await openEditor()
      const narrow = await evaluate(`(() => {
          const editor = document.querySelector('[data-testid="row-layout-editor"]')
          const edge = editor.getBoundingClientRect().right
          const out = [...editor.querySelectorAll('li > *')].filter((e) => e.getBoundingClientRect().right > edge + 0.5).length
          const page = document.documentElement
          return JSON.stringify([out, editor.scrollWidth - editor.clientWidth, page.scrollWidth - page.clientWidth, window.innerWidth])
        })()`)
      check('★ 390px — 줄이 편집 상자를 넘지 않는다 · 문서도 가로로 넘치지 않는다', narrow === JSON.stringify([0, 0, 0, 390]), narrow)
      await snap('editor-390.png')
      await clickSelector('[data-testid="row-layout-cancel"]')
      await snap('bare-390.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride', {})
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
