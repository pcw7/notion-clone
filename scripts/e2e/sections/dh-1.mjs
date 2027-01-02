export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, createUser, evaluate, has, joinAs, key, pressLockToggle, sectionIf, sectionThrew, send, setDark, snap,
    session, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('데이터베이스 머리의 "···" · 행 페이지 레이아웃의 입구 (DH-1)')) { try {
    // 풀페이지 데이터베이스의 머리에는 공유 · "···" 만 · 나머지는 메뉴 안 · "행 페이지 레이아웃" 은 첫 행을 편집 모드로 연다(`?layout=edit` 는 지워진다).
    // 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const viewer = await joinAs(workspaceId, await createUser(`보기만${stamp}`), 'member')
    const makeDb = async (name, withProperty) => {
      const db = (await api('POST', '/databases', { name: `${name}${stamp}`, privateTop: true })).body.database
      if (withProperty) await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수량', type: 'number' })
      return db
    }
    const db = await makeDb('머리 표', true)
    const titleId = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const addRow = async (title) => (await api('POST', `/views/${db.defaultViewId}/rows`, {
      cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }],
    })).body.row.id
    const first = await addRow('첫 행')
    await addRow('둘째 행')
    await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
    // 차트 뷰(행을 그리지 않는다) — 묶을 속성이 있어야 만들어진다
    await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })
    const chart = (await api('POST', `/databases/${db.id}/views`, { type: 'chart' })).body.view.id
    const empty = await makeDb('빈 표', true)
    const titleOnly = await makeDb('제목만', false)

    const LIST = '[data-testid="page-menu-list"]'
    const MENU = '[data-testid="page-menu"]'
    const ITEM = '[data-testid="db-row-layout"]'
    const EDITOR = '[data-testid="row-layout-editor"]'
    const dbPath = `/w/${workspaceId}/db/${db.id}`
    const open = async (path, ready = MENU) => {
      await send('Page.navigate', { url: `${BASE}${path}` })
      return (await waitFor(`location.pathname === ${JSON.stringify(path.split('?')[0])} && !!document.querySelector('${ready}')`, 15000)) && waitHydrated(ready, 15000)
    }
    const openMenu = async () => {
      for (let i = 0; i < 5; i += 1) {
        if (await evaluate(`document.querySelector('${LIST}')?.hidden === false`)) return true
        await clickSelector(MENU)
        if (await waitFor(`document.querySelector('${LIST}')?.hidden === false`, 1500)) return true
      }
      return false
    }
    // 보이는 줄의 이름 — 숨은 패널(오프라인 창)은 뺀다
    const rowsShown = () => evaluate(`[...document.querySelectorAll('${LIST} button, ${LIST} a')]
        .filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible').map((e) => e.textContent.trim())`)
    // 머리에 보이는 것 — 경로 칸의 짝(오른쪽 묶음)
    const head = () => evaluate(`(() => {
        const box = document.querySelector('${MENU}').parentElement.parentElement
        const shown = [...box.querySelectorAll('button, a')].filter((b) => !b.closest('${LIST}') && b.getClientRects().length > 0)
        return shown.map((b) => { const r = b.getBoundingClientRect(); return { text: b.getAttribute('data-testid') || b.textContent.trim(), top: Math.round(r.top + r.height / 2), right: Math.round(r.right) } })
      })()`)
    const activeIsMenu = `document.activeElement?.getAttribute('data-testid') === 'page-menu'`

    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      check('전제 — 데이터베이스 화면이 선다', await open(dbPath))
      const bar = await head()
      check('★ 머리에는 공유와 "···" 만 선다', bar.length === 2 && bar[0].text === '공유' && bar[1].text === 'page-menu', JSON.stringify(bar))

      await openMenu()
      const labels = await rowsShown()
      check('★ 메뉴의 항목과 차례 — 레이아웃 · 잠그기 · 옮기기 · 복제 · 내보내기 · 오프라인 · 휴지통',
        JSON.stringify(labels) === JSON.stringify(['행 페이지 레이아웃', '잠그기', '옮기기', '복제', '내보내기', '오프라인으로 쓰기', '휴지통으로 이동']), JSON.stringify(labels))
      await snap('dh-1-menu.png')
      await setDark(true)
      await snap('dh-1-menu-dark.png')
      await setDark(false)
      await key('Escape')
      await waitFor(`document.querySelector('${LIST}').hidden`, 3000)

      for (const [row, panel] of [['move-open', 'move-picker'], ['export-button', 'export-panel'], ['db-duplicate', 'db-duplicate-menu'], ['db-offline-button', 'db-offline-panel']]) {
        await openMenu()
        await clickSelector(`[data-testid="${row}"]`)
        const swapped = await waitFor(`(() => { const list = document.querySelector('${LIST}'); const p = document.querySelector('[data-testid="${panel}"]')
            return !!p && list.hasAttribute('data-holding') && getComputedStyle(p).visibility === 'visible' && p.getBoundingClientRect().height > 0
              && getComputedStyle(document.querySelector('[data-testid="${row}"]')).visibility === 'hidden' })()`, 10000)
        if (row === 'db-duplicate') await snap('dh-1-duplicate.png')
        await key('Escape')
        const closed = await waitFor(`document.querySelector('${LIST}').hidden && ${activeIsMenu}`, 3000)
        check(`★ ${row} — 패널이 메뉴 자리에 뜨고 Esc 로 닫히며 포커스가 "···" 로`, swapped && closed, JSON.stringify({ swapped, closed }))
      }

      // 행 페이지 레이아웃 → 편집기가 열린 행 페이지
      await openMenu()
      await clickSelector(ITEM)
      const opened = await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}/${first}`)} && !!document.querySelector('${EDITOR}') && location.search === ''`, 20000)
      check('★ "행 페이지 레이아웃" — 첫 행이 편집 모드로 열리고 주소에 layout 이 없다', opened, String(await evaluate('location.pathname + location.search')))
      await snap('dh-1-editor.png')
      await waitHydrated('[data-testid="row-layout-cancel"]')
      await clickSelector('[data-testid="row-layout-cancel"]')
      const cancelled = await waitFor(`!document.querySelector('${EDITOR}') && location.pathname === ${JSON.stringify(`/w/${workspaceId}/${first}`)}`, 5000)
      check('취소하면 행 페이지에 남는다', cancelled)
      await evaluate('history.back()')
      check('★ 뒤로 가면 표로 돌아간다', await waitFor(`location.pathname === ${JSON.stringify(dbPath)} && !!document.querySelector('[data-testid="db-table"]')`, 15000),
        String(await evaluate('location.pathname')))

      // 주소로 직접 — 새로 연 화면에서도
      await open(`/w/${workspaceId}/${first}?layout=edit`, '[data-testid="row-title"]')
      check('★ `?layout=edit` 로 새로 열어도 편집기가 서고 값은 지워진다', await waitFor(`!!document.querySelector('${EDITOR}') && location.search === ''`, 20000),
        String(await evaluate('location.pathname + location.search')))

      // 375px
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await open(dbPath)
      const narrow = await head()
      const overflow = await evaluate('document.documentElement.scrollWidth - window.innerWidth')
      check('★ 375px — 공유와 "···" 이 한 줄에 서고 가로로 넘치지 않는다',
        narrow.length === 2 && Math.abs(narrow[0].top - narrow[1].top) <= 2 && narrow[1].right <= 375 && overflow <= 0, JSON.stringify({ narrow, overflow }))
      await openMenu()
      await snap('dh-1-375.png')
      await setDark(true)
      await snap('dh-1-375-dark.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // 잠그면 밖에 표시 · 레이아웃 항목이 없다
      await open(dbPath)
      const locked = await pressLockToggle('잠그기', `!!document.querySelector('[data-testid="page-locked"]')`)
      const outside = await evaluate(`!document.querySelector('[data-testid="page-locked"]')?.closest('${LIST}')`)
      check('★ 잠그면 "잠김" 이 메뉴 밖에 서고 "행 페이지 레이아웃" 이 사라진다', locked && outside && (await waitFor(`!document.querySelector('${ITEM}')`, 5000)))
      await snap('dh-1-locked.png')
      await pressLockToggle('잠금 풀기', `!document.querySelector('[data-testid="page-locked"]')`)

      // 빈 표 · 제목만 있는 표
      await open(`/w/${workspaceId}/db/${empty.id}`)
      await openMenu()
      check('★ 행이 없으면 항목은 흐리고 까닭을 말한다',
        await evaluate(`document.querySelector('${ITEM}')?.disabled === true && document.querySelector('${LIST}').textContent.includes('행이 하나 있어야 미리보기를 보며 고칠 수 있습니다')`))
      await snap('dh-1-empty.png')
      await send('Page.navigate', { url: `${BASE}${dbPath}?v=${chart}` })
      await waitFor(`location.search === '?v=${chart}' && !!document.querySelector('${ITEM}')`, 15000)
      await waitHydrated(MENU, 15000)
      await openMenu()
      check('★ 행을 그리지 않는 뷰(차트)에서는 "행이 없다" 고 하지 않고 행이 보이는 뷰를 가리킨다',
        await evaluate(`(() => { const t = document.querySelector('${LIST}').textContent
          return document.querySelector('${ITEM}')?.disabled === true && t.includes('행이 보이는 뷰(표 · 목록 등)에서 열 수 있습니다') && !t.includes('행이 하나 있어야') })()`))
      await open(`/w/${workspaceId}/db/${titleOnly.id}`)
      check('속성이 제목뿐인 표(행 페이지에 "레이아웃 편집"이 없다)에는 항목도 없다', !(await has(ITEM)) && (await has('[data-testid="move-open"]')))

      // 보기만 하는 사람
      await send('Network.setCookie', { name: 'nc_session', value: viewer.token, domain: 'localhost', path: '/', httpOnly: true })
      try {
        await open(dbPath)
        await openMenu()
        const theirs = await rowsShown()
        check('★ 보기만 하는 사람의 메뉴 — 레이아웃 · 잠그기 · 휴지통이 없다',
          theirs.includes('옮기기') && theirs.includes('복제') && theirs.includes('내보내기') && !theirs.some((t) => ['행 페이지 레이아웃', '잠그기', '휴지통으로 이동'].includes(t)),
          JSON.stringify(theirs))
        await open(`/w/${workspaceId}/${first}?layout=edit`, '[data-testid="row-title"]')
        await waitHydrated('[data-testid="row-properties"] td[data-property-id]')
        check('★ 고칠 수 없는 사람이 `?layout=edit` 로 열면 그냥 행 페이지다',
          (await waitFor(`location.search === ''`, 5000)) && !(await has(EDITOR)) && (await has('[data-testid="row-properties"]')))
      } finally {
        await send('Network.setCookie', { name: 'nc_session', value: session,domain: 'localhost', path: '/', httpOnly: true })
      }
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
