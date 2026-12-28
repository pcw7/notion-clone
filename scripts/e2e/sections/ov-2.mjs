import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, has, joinAs, key, move, para, press, pressEnter,
    rect, release, saveBody, sectionIf, sectionThrew, send, session, snap, textOf, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('나만 보는 뷰 — 화면 (OV-2 · F-04-01 · F-04-17)')) { try {
    // 서버(OV-1)가 닫은 나만 보는 뷰를 화면이 쓴다 — 볼 수만 있는 사람도 "+" 로 자기 뷰를 만들고(자물쇠 탭 · 남에게는 안 보인다) 뷰의 설정(필터 · 속성 숨기기 ·
    // 카드 차례)은 고치되 표의 구조(속성 · 소스 · 템플릿)의 문은 열리지 않는다. 구조를 고치는 사람은 "+" 창에서 모두에게 보이기 · 나만 보기를 고르고, 내 뷰를
    // 모두에게 보일 때는 한 번 더 묻는다(되돌릴 수 없다). 정본 §3.5 [보강 OV-2]. 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const activeId = () => evaluate(`document.activeElement?.dataset?.testid ?? null`)
    const TAB = '[data-testid="db-view-tab"]'
    const tabsNow = () =>
      evaluate(`[...document.querySelectorAll('${TAB}')].map((t) => ({ id: t.dataset.viewId, personal: t.dataset.personal === 'true', current: t.hasAttribute('aria-current'), lock: !!t.querySelector('[data-testid="db-view-tab-lock"]'), text: t.textContent }))`)
    const openDb = async (db, viewId) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}${viewId ? `?v=${viewId}` : ''}` })
      await waitFor(`!!document.querySelector('[data-testid="db-view-tabs"]')`, 20000)
      await waitHydrated('[data-testid="db-view-tabs"] a')
    }
    const menuTestIds = () => evaluate(`[...document.querySelectorAll('[data-testid="db-view-menu-panel"] [role^="menuitem"], [data-testid="db-view-menu-panel"] button')].map((e) => e.dataset.testid).filter(Boolean)`)
    const openViewMenu = () => clickUntil('[data-testid="db-view-menu"]', `!!document.querySelector('[data-testid="db-view-menu-panel"]')`)
    const openAdd = () => clickUntil('[data-testid="db-view-add"]', `!!document.querySelector('[data-testid="db-view-add-panel"]')`)
    const closeLayer = async () => { await key('Escape'); await sleep(200) }
    const viewOf = async (id, headers) => (await api('GET', `/views/${id}`, undefined, headers)).body?.view ?? null
    const titleOf = async (one) => (await viewOf(one.defaultViewId)).columns.find((c) => c.type === 'title').propertyId
    const dragFrom = async (sx, sy, tx, ty) => {
      await move(sx, sy)
      await press(sx, sy)
      for (let i = 1; i <= 12; i += 1) {
        await move(sx + ((tx - sx) * i) / 12, sy + ((ty - sy) * i) / 12, true)
        await sleep(16)
      }
      await release(tx, ty)
    }

    // ── 준비 — 주인(나) · 볼 수만 있는 멤버 · 표(제목 · 상태 · 수량 · 행 넷) ──
    const member = await joinAs(workspaceId, await createUser(`나만 뷰 ${stamp % 100000}`), 'member')
    const asMember = { ...authed, cookie: `nc_session=${member.token}` }
    const db = (await api('POST', '/databases', { name: `OV-2 ${stamp}`, privateTop: true })).body.database
    const granted = await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: member.userId }, level: 'view' })
    const ds = db.dataSourceId
    const titleProp = await titleOf(db)
    const status = (await api('POST', `/data-sources/${ds}/properties`, { name: '상태', type: 'select' })).body.property.id
    const qty = (await api('POST', `/data-sources/${ds}/properties`, { name: '수량', type: 'number' })).body.property.id
    const opt = {}
    for (const name of ['대기', '진행']) opt[name] = (await api('POST', `/data-sources/${ds}/properties/${status}/options`, { name })).body.option.id
    const mk = async (title, state, n) =>
      (await api('POST', `/views/${db.defaultViewId}/rows`, {
        cells: [
          { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
          { propertyId: status, value: { type: 'select', select: { id: opt[state] } } },
          { propertyId: qty, value: { type: 'number', number: n } },
        ],
      })).body.row.id
    const rowGa = await mk('가 행', '대기', 1)
    const rowNa = await mk('나 행', '대기', 2)
    const rowDa = await mk('다 행', '대기', 3)
    const rowRa = await mk('라 행', '진행', 4)
    check('전제 — 멤버는 보기만 · 표 · 속성 · 행을 만든다', granted.status === 200 && [status, qty, rowGa, rowNa, rowDa, rowRa].every((x) => typeof x === 'string'), String(granted.status))
    const sharedFirst = db.defaultViewId
    const trashAll = async () => {
      await browseAs(session)
      await api('DELETE', `/databases/${db.id}/lock`).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
    const extras = []
    try {
      // ═ ★ 볼 수만 있는 멤버가 "+" 로 나만 보는 보드를 만든다 ═
      await browseAs(member.token)
      await openDb(db)
      check('볼 수만 있는 사람에게도 "+" 가 선다 — 창에는 고르기 없이 "나만 보는 뷰 추가" 한 줄만(폼 · 대시보드 항목 없음)',
        (await openAdd()) && !(await has('[data-testid="db-view-add-audience"]')) && (await textOf('[data-testid="db-view-add-personal-note"]')).includes('나만 보는 뷰 추가')
          && !(await has('[data-testid="db-view-add-form"]')) && !(await has('[data-testid="db-view-add-dashboard"]')) && (await has('[data-testid="db-view-add-board"]')))
      await snap('ov2-add-viewonly.png')
      await clickSelector('[data-testid="db-view-add-board"]')
      const madeBoard = await waitFor(`[...document.querySelectorAll('${TAB}')].some((t) => t.dataset.personal === 'true')`, 15000)
      const memberTabs = await tabsNow()
      const mineBoard = memberTabs.find((t) => t.personal)
      check('★ 만든 탭은 자물쇠가 달리고(스크린리더용 "나만 보기" 글) 공유 탭 뒤에 선다 · 만든 뷰로 옮겨 있다',
        madeBoard && mineBoard !== undefined && mineBoard.lock && mineBoard.text.includes('나만 보기') && mineBoard.current && memberTabs.findIndex((t) => t.personal) === memberTabs.length - 1,
        JSON.stringify(memberTabs))
      await snap('ov2-tabs-personal.png')
      const boardId = mineBoard?.id
      const memberList = await api('GET', `/databases/${db.id}/views`, undefined, asMember)
      const ownerList = await api('GET', `/databases/${db.id}/views`)
      check('★ 내 목록에는 있고 주인의 목록 응답에는 없다', JSON.stringify(memberList.body).includes(boardId) && !JSON.stringify(ownerList.body).includes(boardId), JSON.stringify(ownerList.body).slice(0, 200))
      await browseAs(session)
      await openDb(db, boardId)
      const ownerTabs = await tabsNow()
      check('★ 주인이 그 `?v=` 로 와도 남의 뷰는 열리지 않는다 — 첫 공유 뷰가 선다 · 자물쇠 탭은 하나도 없다',
        ownerTabs.every((t) => !t.personal) && ownerTabs.find((t) => t.current)?.id === sharedFirst, JSON.stringify(ownerTabs))

      // ═ ★ 내 뷰의 설정 — 속성 숨기기 · 필터는 남고 · 공유 뷰는 그대로 · 구조의 문은 닫혀 있다 ═
      await browseAs(member.token)
      await openDb(db, boardId)
      await waitFor(`!!document.querySelector('[data-testid="db-board-card"]')`, 15000)
      check('내 보드에는 속성 · 필터 · 정렬 단추가 선다(구조의 문은 없다)',
        (await has('[data-testid="db-properties-button"]')) && (await has('[data-testid="db-filter-button"]')) && !(await has('[data-testid="db-sources-button"]')))
      await clickUntil('[data-testid="db-properties-button"]', `!!document.querySelector('[data-testid="db-properties-panel"]')`)
      await clickSelector(`[data-testid="db-property-toggle"][data-property-id="${qty}"]`)
      check('★ 속성을 숨기면 내 뷰에 저장된다 — 공유 뷰의 수량은 그대로 보인다',
        await waitFor(`!!document.querySelector('[data-testid="db-property-toggle"][data-property-id="${qty}"]') && document.querySelector('[data-testid="db-property-toggle"][data-property-id="${qty}"]').checked === false`, 8000)
          && (await waitFor('true', 100)) && ((await viewOf(boardId, asMember))?.columns.find((c) => c.propertyId === qty)?.visible === false)
          && (await viewOf(sharedFirst)).columns.find((c) => c.propertyId === qty)?.visible === true)
      check('속성 창에는 하위 항목 · 의존 스위치(표의 구조)가 없다', !(await has('[data-testid="db-subitems-switch"]')) && !(await has('[data-testid="db-dependencies-switch"]')))
      await closeLayer()
      await clickUntil('[data-testid="db-filter-button"]', `!!document.querySelector('[data-testid="db-filter-panel"]')`)
      await clickSelector('[data-testid="db-filter-add"]')
      await waitFor(`!!document.querySelector('[data-testid="db-filter-value"]')`, 5000)
      await clickSelector('[data-testid="db-filter-value"]')
      await typeText('가')
      await key('Enter')
      check('★ 필터를 걸면 내 뷰에 저장되고(카드 하나) 공유 뷰에는 필터가 없다',
        await waitFor(`document.querySelectorAll('[data-testid="db-board-card"]').length === 1`, 10000) && (await viewOf(boardId, asMember))?.filter !== null && (await viewOf(sharedFirst)).filter === null)
      await send('Page.reload')
      await waitFor(`!!document.querySelector('[data-testid="db-board-card"]')`, 15000)
      check('★ 새로고침해도 내 필터 · 숨긴 속성이 남는다',
        (await evaluate(`document.querySelectorAll('[data-testid="db-board-card"]').length`)) === 1
          && ((await viewOf(boardId, asMember))?.columns.find((c) => c.propertyId === qty)?.visible === false))
      // 구조의 문 — 개인 표 뷰에서(속성 칸 · 소스 · 템플릿)
      const mineTable = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '내 표', personal: true }, asMember)).body.view.id
      await openDb(db, mineTable)
      await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr[data-row-id]')`, 15000)
      // 템플릿 창은 보는 사람에게도 열린다(목록) — 만들기 · 고치기의 문(`db-template-new`)이 닫혀 있어야 한다
      await clickUntil('[data-testid="db-templates-button"]', `!!document.querySelector('[data-testid="db-templates-panel"]')`)
      const templateDoor = await has('[data-testid="db-template-new"]')
      await closeLayer()
      check('★ 구조의 문 — 속성 추가 칸 · 데이터 소스 · 템플릿 만들기는 내 표에서도 열리지 않는다(뷰의 도구는 선다)',
        !(await has('[data-testid="db-add-column"]')) && !(await has('[data-testid="db-sources-button"]')) && !templateDoor
          && (await has('[data-testid="db-filter-button"]')) && (await has('[data-testid="db-properties-button"]')))

      // ═ 같은 칼럼 안의 차례는 되고 · 다른 칼럼으로는 못 간다 ═
      const mineBoard2 = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '내 보드 2', personal: true }, asMember)).body.view.id
      await openDb(db, mineBoard2)
      await waitFor(`document.querySelectorAll('[data-testid="db-board-card"]').length === 4`, 15000)
      const cardIds = () => evaluate(`[...document.querySelectorAll('[data-testid="db-board-card"]')].map((c) => c.dataset.rowId)`)
      const before = await cardIds()
      const second = before[1]
      await waitHydrated(`[data-testid="db-board-card"][data-row-id="${second}"] [data-testid="db-card-move"]`)
      await clickUntil(`[data-testid="db-board-card"][data-row-id="${second}"] [data-testid="db-card-move"]`, `!!document.querySelector('[data-testid="db-card-move-menu"]')`)
      check('★ 카드 메뉴에는 같은 칼럼의 위로 · 아래로만 있고 다른 칼럼으로 옮기는 항목은 없다',
        (await has('[data-testid="db-card-move-up"]')) && !(await has('[data-testid="db-card-move-to"]')) && !(await has('[data-testid="db-card-move-lane"]')))
      await clickSelector('[data-testid="db-card-move-up"]')
      const reordered = await waitFor(`(() => { const ids = [...document.querySelectorAll('[data-testid="db-board-card"]')].map((c) => c.dataset.rowId); return ids[0] === ${JSON.stringify(second)} })()`, 10000)
      await send('Page.reload')
      await waitFor(`document.querySelectorAll('[data-testid="db-board-card"]').length === 4`, 15000)
      check('★ 같은 칼럼 안에서 위로 옮기면 내 뷰의 차례로 남는다(새로고침 뒤에도)', reordered && (await cardIds())[0] === second, JSON.stringify([before, await cardIds()]))
      const lastCol = await rect(`[data-testid="db-board-card"][data-row-id="${rowRa}"]`)
      const nowCard = await rect(`[data-testid="db-board-card"][data-row-id="${rowGa}"]`)
      await dragFrom(nowCard.x + nowCard.w / 2, nowCard.y + nowCard.h / 2, lastCol.x + lastCol.w / 2, lastCol.y + lastCol.h / 2)
      await sleep(1200)
      const rowsNow = (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows ?? []
      check('★ 다른 칼럼으로 끌어도 옮겨지지 않는다 — 놓을 자리가 서지 않는다(행의 상태는 그대로)',
        rowsNow.find((r) => r.id === rowGa)?.properties?.[status]?.select?.id === opt['대기'], JSON.stringify(rowsNow.find((r) => r.id === rowGa)?.properties?.[status]))

      // ═ "내 뷰로 복제" — 내가 건 개인 필터가 따라간다 ═
      await openDb(db)
      await clickUntil('[data-testid="db-filter-button"]', `!!document.querySelector('[data-testid="db-filter-panel"]')`)
      await clickSelector('[data-testid="db-filter-add"]')
      await waitFor(`!!document.querySelector('[data-testid="db-filter-value"]')`, 5000)
      await clickSelector('[data-testid="db-filter-value"]')
      await typeText('나')
      await key('Enter')
      const personalChip = await waitFor(`!!document.querySelector('[data-testid="db-personal"]')`, 10000)
      await closeLayer()
      check('공유 뷰에서 볼 수만 있는 사람이 건 필터는 나만 보는 필터 칩으로 선다', personalChip)
      await openViewMenu()
      const sharedMenuForViewer = await menuTestIds()
      check('★ 공유 탭의 메뉴 — 볼 수만 있는 사람에게는 "내 뷰로 복제"만(이름 · 종류 · 옮기기 · 지우기 · 복제는 없다)',
        sharedMenuForViewer.includes('db-view-duplicate-mine') && !sharedMenuForViewer.some((id) => /rename|type-|delete|move-|publish/.test(id)) && !sharedMenuForViewer.includes('db-view-duplicate'), JSON.stringify(sharedMenuForViewer))
      await clickSelector('[data-testid="db-view-duplicate-mine"]')
      const dupArrived = await waitFor(`new URLSearchParams(location.search).get('v') !== null && new URLSearchParams(location.search).get('v') !== ${JSON.stringify(sharedFirst)}`, 15000)
      const dupId = await evaluate(`new URLSearchParams(location.search).get('v')`)
      const dupView = dupId ? await viewOf(dupId, asMember) : null
      check('★ 복제하면 내 뷰가 새로 생기고 내가 건 개인 필터가 그 뷰의 필터로 따라온다', dupArrived && dupView?.personalView === true && dupView.filter !== null, JSON.stringify({ dupId, personalView: dupView?.personalView, filter: dupView?.filter }))

      // ═ 내 탭의 메뉴 — 이름 · 종류 · 복제 · 지우기(모두에게 보이기는 구조 권한이 있어야) ═
      await waitFor(`!!document.querySelector('[data-testid="db-view-menu"]')`, 8000)
      await openViewMenu()
      const mineMenuForViewer = await menuTestIds()
      await snap('ov2-menu-mine-viewer.png')
      check('★ 내 탭의 메뉴(볼 수만 있는 사람) — 이름 · 종류 · 복제 · 지우기가 있고 "모두에게 보이기"는 없다',
        mineMenuForViewer.includes('db-view-rename') && mineMenuForViewer.includes('db-view-duplicate-mine') && mineMenuForViewer.includes('db-view-delete') && !mineMenuForViewer.includes('db-view-publish')
          && mineMenuForViewer.some((id) => id.startsWith('db-view-type-')), JSON.stringify(mineMenuForViewer))
      await closeLayer()
      // 지우기 — 공유 뷰가 하나뿐이어도 내 탭은 늘 지울 수 있고 "마지막 뷰" 글은 없다
      await openViewMenu()
      await clickSelector('[data-testid="db-view-delete"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-delete-ask"]')`, 4000)
      const lastNote = await has('[data-testid="db-view-delete-with-source-note"]')
      await clickSelector('[data-testid="db-view-delete-confirm"]')
      check('★ 내 뷰는 지워지고(공유 뷰는 하나뿐이어도) "마지막 뷰" 안내는 서지 않는다',
        !lastNote && (await waitFor(`!new URLSearchParams(location.search).get('v') || new URLSearchParams(location.search).get('v') === ''`, 15000)) && !(await api('GET', `/databases/${db.id}/views`, undefined, asMember)).body?.views?.some?.((v) => v.id === dupId))

      // ═ 주인 — 만들 때 고르기 · 모두에게 보이기(한 번 더 묻는다) ═
      await browseAs(session)
      await openDb(db)
      await openAdd()
      const radios = await evaluate(`[...document.querySelectorAll('[data-testid="db-view-add-panel"] [role="menuitemradio"]')].map((e) => e.dataset.testid + ':' + e.getAttribute('aria-checked'))`)
      check('★ 구조를 고치는 사람의 "+" 창 맨 위에는 모두에게 보이기(처음 값) · 나만 보기 고르기가 선다 — 폼 항목도 있다',
        JSON.stringify(radios) === JSON.stringify(['db-view-add-audience-shared:true', 'db-view-add-audience-personal:false']) && (await has('[data-testid="db-view-add-form"]')), JSON.stringify(radios))
      await snap('ov2-add-owner.png')
      await clickSelector('[data-testid="db-view-add-audience-personal"]')
      check('나만 보기를 고르면 폼 항목이 사라진다', !(await has('[data-testid="db-view-add-form"]')) && (await evaluate(`document.querySelector('[data-testid="db-view-add-audience-personal"]').getAttribute('aria-checked')`)) === 'true')
      await closeLayer()
      await openAdd()
      check('★ 창을 닫았다 열면 고르기는 처음 값(모두에게)으로 돌아간다',
        (await evaluate(`document.querySelector('[data-testid="db-view-add-audience-shared"]').getAttribute('aria-checked')`)) === 'true' && (await has('[data-testid="db-view-add-form"]')))
      await clickSelector('[data-testid="db-view-add-audience-personal"]')
      await clickSelector('[data-testid="db-view-add-list"]')
      await waitFor(`[...document.querySelectorAll('${TAB}')].some((t) => t.dataset.personal === 'true')`, 15000)
      const ownerMine = (await tabsNow()).find((t) => t.personal)
      check('★ 나만 보기로 만들면 내 탭(자물쇠)이고 멤버의 목록에는 보이지 않는다',
        ownerMine !== undefined && ownerMine.lock && !JSON.stringify((await api('GET', `/databases/${db.id}/views`, undefined, asMember)).body).includes(ownerMine.id))
      await openViewMenu()
      const ownerMineMenu = await menuTestIds()
      check('내 탭의 메뉴(구조를 고치는 사람)에는 "모두에게 보이기"가 있다', ownerMineMenu.includes('db-view-publish'), JSON.stringify(ownerMineMenu))
      await clickSelector('[data-testid="db-view-publish"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-publish-ask"]')`, 4000)
      const askText = await textOf('[data-testid="db-view-publish-ask"]')
      await snap('ov2-publish-ask.png')
      check('★ 모두에게 보이기는 메뉴 안에서 한 번 더 묻는다 — 되돌릴 수 없다는 글 · 두 단추',
        askText.includes('모두가 이 뷰를 보게 됩니다. 다시 나만 보기로 되돌릴 수는 없습니다.') && (await has('[data-testid="db-view-publish-confirm"]')) && (await has('[data-testid="db-view-publish-cancel"]')), askText)
      await clickSelector('[data-testid="db-view-publish-cancel"]')
      check('취소하면 그대로 내 뷰다', !(await has('[data-testid="db-view-publish-ask"]')) && (await tabsNow()).find((t) => t.id === ownerMine.id)?.personal === true)
      await clickSelector('[data-testid="db-view-publish"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-publish-confirm"]')`, 4000)
      await clickSelector('[data-testid="db-view-publish-confirm"]')
      const shared = await waitFor(`(() => { const t = [...document.querySelectorAll('${TAB}')].find((e) => e.dataset.viewId === ${JSON.stringify(ownerMine.id)}); return !!t && t.dataset.personal !== 'true' })()`, 15000)
      check('★ 확인하면 자물쇠가 사라지고 멤버의 목록에도 생긴다(되돌릴 길은 화면에 없다)',
        shared && JSON.stringify((await api('GET', `/databases/${db.id}/views`, undefined, asMember)).body).includes(ownerMine.id))

      // ═ 키보드만으로 — "+" → 나만 보기 → 종류 ═
      await openDb(db)
      const tabsBefore = (await tabsNow()).length
      await evaluate(`document.querySelector('[data-testid="db-view-add"]').focus()`)
      await pressEnter()
      await waitFor(`!!document.querySelector('[data-testid="db-view-add-panel"]')`, 5000)
      await waitFor(`document.activeElement?.dataset?.testid === 'db-view-add-audience-shared'`, 3000)
      const startedAt = await activeId()
      await key('ArrowDown')
      const onPersonal = await activeId()
      await pressEnter()
      await sleep(200)
      const kept = await evaluate(`document.querySelector('[data-testid="db-view-add-audience-personal"]').getAttribute('aria-checked')`)
      let reached = false
      for (let i = 0; i < 12 && !reached; i += 1) {
        await key('ArrowDown')
        reached = (await activeId()) === 'db-view-add-gallery'
      }
      await pressEnter()
      const keyboardMade = await waitFor(`document.querySelectorAll('${TAB}').length === ${tabsBefore + 1}`, 15000)
      const keyboardTab = (await tabsNow()).find((t) => t.current)
      check('★ 키보드만으로 만든다 — 방향키가 고르기를 지나 종류까지 닿고 Enter 로 나만 보는 뷰가 생긴다',
        startedAt === 'db-view-add-audience-shared' && onPersonal === 'db-view-add-audience-personal' && kept === 'true' && reached && keyboardMade && keyboardTab?.personal === true,
        JSON.stringify({ startedAt, onPersonal, kept, reached, keyboardTab }))

      // ═ 탭 옮기기 · 끌기는 무리를 넘지 않는다 ═
      const dbMove = (await api('POST', '/databases', { name: `OV-2 탭 ${stamp}`, privateTop: true })).body.database
      extras.push(dbMove.id)
      const sA = dbMove.defaultViewId
      const sB = (await api('POST', `/databases/${dbMove.id}/views`, { type: 'list', name: '공유 둘' })).body.view.id
      const pA = (await api('POST', `/databases/${dbMove.id}/views`, { type: 'table', name: '내 하나', personal: true })).body.view.id
      const pB = (await api('POST', `/databases/${dbMove.id}/views`, { type: 'table', name: '내 둘', personal: true })).body.view.id
      const order = async () => (await tabsNow()).map((t) => t.id)
      await openDb(dbMove, sB)
      await openViewMenu()
      const lastShared = await menuTestIds()
      await closeLayer()
      await openDb(dbMove, pA)
      await openViewMenu()
      const firstMine = await menuTestIds()
      check('★ 메뉴의 옮기기는 무리의 끝에서 서지 않는다 — 공유의 끝에는 오른쪽이 · 내 탭의 처음에는 왼쪽이 없다',
        !lastShared.includes('db-view-move-right') && lastShared.includes('db-view-move-left') && !firstMine.includes('db-view-move-left') && firstMine.includes('db-view-move-right'), JSON.stringify({ lastShared, firstMine }))
      await clickSelector('[data-testid="db-view-move-right"]')
      const swapped = await waitFor(`(() => { const ids = [...document.querySelectorAll('${TAB}')].map((t) => t.dataset.viewId); return ids.join() === ${JSON.stringify([sA, sB, pB, pA].join())} })()`, 15000)
      check('내 탭을 오른쪽으로 옮기면 내 탭끼리만 자리를 바꾼다', swapped, JSON.stringify(await order()))
      // 끌기 — 공유 탭(첫째)을 맨 오른쪽(내 탭 위)에 놓아도 공유 무리의 끝에 선다
      await waitHydrated(`${TAB}[data-view-id="${sA}"]`)
      const from = await rect(`${TAB}[data-view-id="${sA}"]`)
      const to = await rect(`${TAB}[data-view-id="${pA}"]`)
      await dragFrom(from.x + from.w / 2, from.y + from.h / 2, to.x + to.w - 3, to.y + to.h / 2)
      const dragged = await waitFor(`(() => { const ids = [...document.querySelectorAll('${TAB}')].map((t) => t.dataset.viewId); return ids.join() === ${JSON.stringify([sB, sA, pB, pA].join())} })()`, 15000)
      check('★ 공유 탭을 내 탭들 위로 끌어도 공유 무리의 맨 뒤에 선다 — 내 탭 앞이나 사이로 들어가지 않는다', dragged, JSON.stringify(await order()))

      // ═ 잠긴 데이터베이스 — 공유 뷰의 설정은 닫히고 내 뷰의 설정은 열린다 ═
      const lockPut = await api('PUT', `/databases/${db.id}/lock`)
      await openDb(db)
      const lockedShared = {
        properties: await has('[data-testid="db-properties-button"]'),
        note: await has('[data-testid="db-view-add-personal-note"]') || (await openAdd()) && (await has('[data-testid="db-view-add-personal-note"]')),
        chooser: await has('[data-testid="db-view-add-audience"]'),
      }
      await closeLayer()
      const mineLocked = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '잠겨도 내 뷰', personal: true })).body?.view?.id
      await openDb(db, mineLocked)
      await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
      check('★ 잠긴 데이터베이스 — 공유 뷰에는 속성 단추가 없고 "+" 는 나만 보는 뷰만(고르기 없음) · 내 뷰에는 속성 단추가 선다',
        lockPut.status === 200 && !lockedShared.properties && lockedShared.note && !lockedShared.chooser && mineLocked !== undefined && (await has('[data-testid="db-properties-button"]')),
        JSON.stringify({ put: lockPut.status, lockedShared, mineLocked }))
      await api('DELETE', `/databases/${db.id}/lock`)

      // ═ 따라온다 — 다른 탭 · 기기에서 내 뷰를 만들고 · 고치고 · 지운다 ═
      await openDb(db)
      await sleep(1500)
      const followId = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '따라올 뷰', personal: true })).body.view.id
      const appeared = await waitFor(`[...document.querySelectorAll('${TAB}')].some((t) => t.dataset.viewId === ${JSON.stringify(followId)} && t.dataset.personal === 'true')`, 15000)
      await api('PATCH', `/views/${followId}`, { name: '바뀐 이름' })
      const renamed = await waitFor(`[...document.querySelectorAll('${TAB}')].some((t) => t.dataset.viewId === ${JSON.stringify(followId)} && t.textContent.includes('바뀐 이름'))`, 15000)
      await api('DELETE', `/views/${followId}`)
      const gone = await waitFor(`![...document.querySelectorAll('${TAB}')].some((t) => t.dataset.viewId === ${JSON.stringify(followId)})`, 15000)
      check('★ 내 다른 탭 · 기기의 변화가 새로고침 없이 따라온다 — 만들기 · 이름 바꾸기 · 지우기', appeared && renamed && gone, JSON.stringify({ appeared, renamed, gone }))

      // ═ 본문 안의 데이터베이스 — 내 탭을 골라 고친다 ═
      const page = (await api('POST', '/pages', { title: `OV-2 본문 ${stamp}`, privateTop: true })).body.page.id
      extras.push(page)
      const inl = (await api('POST', `/pages/${page}/databases`, { name: '본문 표' })).body.database
      const inlQty = (await api('POST', `/data-sources/${inl.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
      const inlTitle = await titleOf(inl)
      await api('POST', `/views/${inl.defaultViewId}/rows`, { cells: [{ propertyId: inlTitle, value: { type: 'title', title: [textRun('본문 행')] } }] })
      await saveBody(page, { blocks: [para('앞 문단'), { id: inl.id, type: 'database', title: [], properties: {}, format: {}, children: [] }, para('뒤 문단')] })
      await api('POST', `/pages/${page}/access`, { action: 'grant', principal: { type: 'user', id: member.userId }, level: 'view' })
      const inlMine = (await api('POST', `/databases/${inl.id}/views`, { type: 'table', name: '본문 내 뷰', personal: true }, asMember)).body?.view?.id
      const BOX = `[data-block-id="${inl.id}"] .blk-database-preview`
      await browseAs(member.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.querySelector('${BOX}')?.dataset.state === 'ready'`, 20000)
      const inlTabs = await evaluate(`[...document.querySelectorAll('${BOX} ${TAB}')].map((t) => ({ id: t.dataset.viewId, personal: t.dataset.personal === 'true', lock: !!t.querySelector('[data-testid="db-view-tab-lock"]') }))`)
      check('★ 본문 안 — 볼 수만 있는 사람에게도 탭 줄과 "+" 가 서고 내 탭에는 자물쇠가 있다',
        inlTabs.length === 2 && inlTabs.some((t) => t.personal && t.lock) && (await has(`${BOX} [data-testid="db-view-add"]`)), JSON.stringify(inlTabs))
      await snap('ov2-inline.png')
      await clickUntil(`${BOX} ${TAB}[data-view-id="${inlMine}"]`, `document.querySelector('${BOX} ${TAB}[data-view-id="${inlMine}"]')?.hasAttribute('aria-current')`)
      await waitFor(`!!document.querySelector('${BOX} [data-testid="inline-db-tools"]')`, 10000)
      await clickUntil(`${BOX} [data-testid="inline-db-tools"]`, `!!document.querySelector('${BOX} [data-testid="db-properties-button"]')`)
      await clickUntil(`${BOX} [data-testid="db-properties-button"]`, `!!document.querySelector('[data-testid="db-properties-panel"]')`)
      await clickSelector(`[data-testid="db-property-toggle"][data-property-id="${inlQty}"]`)
      check('★ 본문 안에서 내 탭을 골라 속성을 숨기면 내 뷰에 저장된다(공유 뷰는 그대로)',
        await waitFor('true', 100) && (await (async () => { for (let i = 0; i < 40; i += 1) { if ((await viewOf(inlMine, asMember))?.columns.find((c) => c.propertyId === inlQty)?.visible === false) return true; await sleep(250) } return false })())
          && (await viewOf(inl.defaultViewId)).columns.find((c) => c.propertyId === inlQty)?.visible === true)

      // ═ 제안 모드에서는 내 뷰도 고치지 못한다 — 서버가 아니라 화면이 닫는다. 댓글 권한은 본문에서 늘 제안 모드다(표는 볼 수만 있다) ═
      const MENUS = `document.querySelectorAll('${BOX} [data-testid="db-column-menu"]').length`
      const menusBefore = await evaluate(MENUS)
      await api('POST', `/pages/${page}/access`, { action: 'grant', principal: { type: 'user', id: member.userId }, level: 'comment' })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.querySelector('${BOX}')?.dataset.state === 'ready'`, 20000)
      await clickUntil(`${BOX} ${TAB}[data-view-id="${inlMine}"]`, `document.querySelector('${BOX} ${TAB}[data-view-id="${inlMine}"]')?.hasAttribute('aria-current')`)
      await sleep(600)
      const suggestDoors = { before: menusBefore, menus: await evaluate(MENUS), add: await has(`${BOX} [data-testid="db-view-add"]`), menu: await has(`${BOX} [data-testid="db-view-menu"]`), rows: await evaluate(`document.querySelectorAll('${BOX} [data-row-id]').length`) }
      // DD-1 — 뷰 메뉴는 "뷰 링크 복사"만 남는다
      await clickSelector(`${BOX} [data-testid="db-view-menu"]`)
      await waitFor(`!!document.querySelector('[data-testid="db-view-menu-panel"]')`, 3000)
      const suggestItems = await evaluate(`[...document.querySelectorAll('[data-testid="db-view-menu-panel"] [role="menuitem"]')].map((e) => e.dataset.testid).join()`)
      await key('Escape')
      check('★ 본문 안 — 제안만 할 수 있는 사람은 내 탭을 고를 수는 있고 열 메뉴 · "+" 가 없고 뷰 메뉴는 링크 복사뿐이다',
        suggestDoors.before > 0 && suggestDoors.rows === 1 && suggestDoors.menus === 0 && !suggestDoors.add && suggestDoors.menu && suggestItems === 'db-view-copy-link', JSON.stringify({ suggestDoors, suggestItems }))
      await browseAs(session)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.querySelector('${BOX}')?.dataset.state === 'ready'`, 20000)
      check('본문 안 — 주인에게 남의 나만 보는 뷰는 보이지 않는다', (await evaluate(`[...document.querySelectorAll('${BOX} ${TAB}')].filter((t) => t.dataset.personal === 'true').length`)) === 0)
    } finally {
      await trashAll()
      for (const one of extras) await api('POST', `/pages/${one}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
