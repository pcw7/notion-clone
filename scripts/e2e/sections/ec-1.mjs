import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, click, clickSelector, clickUntil, createUser, evaluate, fulfillPaused, has, joinAs, key, move,
    pausedCount, press, rect, release, releasePaused, sectionIf, sectionThrew, send, session, textRun, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('카드에서 속성 고치기 (EC-1 · F-04-03 · F-04-05)')) { try {
    // 보드 · 갤러리 카드의 속성 배지는 읽기 전용이었다 — 값을 바꾸려면 카드를 열거나 표로 가야 했다. 카드에 연필(`db-card-edit`)이 서고 누르면 행 페이지의
    // 속성 묶음과 같은 레코드(`DatabaseTable variant="record"`)가 카드 곁에 뜬다(몸으로 포털 · 보드의 가로 스크롤 상자에 잘리지 않는다). ★ 보이는 속성이 빈 것까지
    // 서고(제목 · 그룹 속성은 뺀다) · 선택 값을 고르면 카드 배지가 바로 바뀌고 서버에 저장된다 · 비어 있던 텍스트에 적으면 배지가 새로 선다 · 관계는 칩이 선다.
    // Esc 는 칸 편집기부터 닫고 그다음이 팝오버(포커스는 카드로) · 연필을 누르는 일이 카드를 끌거나 열지 않고 닫은 뒤 끌기가 그대로 된다 · 갤러리에서도 열린다 ·
    // 볼 수만 있는 사람 · 잠긴 행에는 연필이 없다. 스스로 데이터를 만든다(API).
    const stamp = Date.now()
    // 개인 데이터베이스로 — 워크스페이스 전체에 열린 곳은 멤버가 기본으로 고칠 수 있어 "볼 수만 있는 사람" 이 되지 않는다(행 메뉴 RW-1 의 검사도 그렇다)
    const mkDb = async (name) => {
      const db = (await api('POST', '/databases', { name, privateTop: true })).body.database
      const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      return { db, view: db.defaultViewId, ds: db.dataSourceId, titleProp }
    }
    const titleCell = (x, title) => ({ propertyId: x.titleProp, value: { type: 'title', title: [textRun(title)] } })
    const until = async (fn, ms = 10000) => {
      const end = Date.now() + ms
      while (Date.now() < end) {
        if (await fn()) return true
        await sleep(100)
      }
      return false
    }
    const d = await mkDb(`EC-1 ${stamp}`)
    const target = await mkDb(`EC-1 대상 ${stamp}`)
    const addSelect = async (name, names) => {
      const id = (await api('POST', `/data-sources/${d.ds}/properties`, { name, type: 'select' })).body.property.id
      const opts = []
      for (const n of names) opts.push((await api('POST', `/data-sources/${d.ds}/properties/${id}/options`, { name: n })).body.option.id)
      return { id, opts }
    }
    const status = await addSelect('상태', ['대기', '진행'])
    const prio = await addSelect('우선순위', ['낮음', '높음'])
    const memo = (await api('POST', `/data-sources/${d.ds}/properties`, { name: '메모', type: 'rich_text' })).body.property.id
    const rel = (await api('POST', `/data-sources/${d.ds}/relations`, { name: '연결', targetDataSourceId: target.ds })).body?.property?.id
    const targetRow = (await api('POST', `/views/${target.view}/rows`, { cells: [titleCell(target, '연결 대상')] })).body.row.id
    const mkCard = async (title, extra = []) =>
      (await api('POST', `/views/${d.view}/rows`, { cells: [titleCell(d, title), { propertyId: status.id, value: { type: 'select', select: { id: status.opts[0] } } }, ...extra] })).body.row.id
    const A = await mkCard('카드 A', [{ propertyId: prio.id, value: { type: 'select', select: { id: prio.opts[0] } } }])
    const B = await mkCard('카드 B')
    const C = await mkCard('카드 C')
    const boardView = (await api('POST', `/databases/${d.db.id}/views`, { type: 'board', name: '보드', groupBy: { property_id: status.id } })).body.view.id
    const galleryView = (await api('POST', `/databases/${d.db.id}/views`, { type: 'gallery', name: '갤러리' })).body.view.id
    check('전제 — 속성 · 관계 · 카드 · 보드 · 갤러리 뷰를 만든다', [status.id, prio.id, memo, rel, targetRow, A, B, C, boardView, galleryView].every((x) => typeof x === 'string'))

    const CARD = (id) => `[data-testid="db-board-card"][data-row-id="${id}"]`
    const PENCIL = (id) => `${CARD(id)} [data-testid="db-card-edit"]`
    const POP = '[data-testid="db-card-edit-popover"]'
    const CELLP = (p) => `${POP} td[data-property-id="${p}"]`
    const popCols = () => evaluate(`[...document.querySelectorAll('${POP} td[data-property-id]')].map((td) => td.dataset.propertyId)`)
    const textOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`)
    const serverCell = async (id, p) => ((await api('GET', `/views/${d.view}/rows`)).body.rows.find((r) => r.id === id)?.properties ?? {})[p] ?? null
    const serverRel = async (id) => ((await api('GET', `/rows/${id}/relations/${rel}`)).body?.items ?? []).map((it) => it.title)
    /** 팝오버의 칸을 골라 편집을 연다(칸 선택 → Enter) */
    const editCell = async (p) => {
      await clickSelector(CELLP(p))
      await waitFor(`document.activeElement === document.querySelector('${CELLP(p)}')`, 3000)
      await key('Enter')
    }
    const ramp = async (x0, y0, x1, y1) => {
      for (let i = 1; i <= 8; i += 1) {
        await move(x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8, true)
        await sleep(16)
      }
    }
    const boardUrl = `${BASE}/w/${workspaceId}/db/${d.db.id}?v=${boardView}`
    await send('Page.navigate', { url: boardUrl })
    await waitFor(`!!document.querySelector('${CARD(A)}') && !!document.querySelector('${CARD(C)}')`, 15000)
    // 하이드레이션 전에 누르면 연필이 아니라 글자 선택이 대신 돈다(AS-1)
    await waitHydrated(PENCIL(A))
    await waitHydrated(CARD(A))

    // ── 연필 — 누르는 일이 카드를 끌거나 열지 않는다 ──
    const pr = await rect(PENCIL(A))
    const px = pr.x + pr.w / 2
    const py = pr.y + pr.h / 2
    await move(px, py)
    await press(px, py)
    await move(px + 30, py + 6, true)
    await move(px + 60, py + 10, true)
    const draggedByPencil = await has('[data-dragging]')
    await move(px, py, true)
    await release(px, py)
    check('★ 연필 단추를 누른 채 끌어도 카드가 끌리지 않는다(우리 끌기 상태 `data-dragging` 이 없다) · 그 누르기가 팝오버를 연다 · 카드를 열지 않는다',
      !draggedByPencil && (await waitFor(`!!document.querySelector('${POP}')`, 15000)) && (await evaluate('location.search')).includes(`v=${boardView}`) && !(await evaluate('location.search')).includes('peek='),
      JSON.stringify({ draggedByPencil, search: await evaluate('location.search') }))
    check('★ 팝오버에 보이는 속성이 — 값이 빈 것(메모 · 관계)까지 — 뷰 순서로 서고 제목 · 그룹 속성(상태)은 빠진다',
      JSON.stringify(await popCols()) === JSON.stringify([prio.id, memo, rel]) && (await textOf(`${CARD(A)}`)).includes('낮음') && !(await textOf(CARD(A))).includes('메모'),
      JSON.stringify(await popCols()))
    const popBox = await rect(POP)
    check('팝오버는 몸으로 나가 카드 곁에 서고(보드의 가로 상자 밖) 카드보다 넓다',
      (await evaluate(`document.querySelector('${POP}')?.parentElement === document.body`)) && popBox.w >= 300, JSON.stringify(popBox))

    // ── 선택 값을 고르면 카드 배지가 바뀌고 서버에 저장된다 ──
    await editCell(prio.id)
    await waitFor(`!!document.querySelector('[data-testid="db-select-editor"] [data-testid="db-option"][data-option-id="${prio.opts[1]}"]')`, 8000)
    check('전제 — 선택 편집기의 팝오버가 이 팝오버에 잘리지 않고 몸으로 선다', await evaluate(`document.querySelector('[data-testid="db-select-editor"]')?.parentElement === document.body`))
    await clickSelector(`[data-testid="db-select-editor"] [data-testid="db-option"][data-option-id="${prio.opts[1]}"]`)
    check('★ 선택 값을 "높음" 으로 고르면 카드 배지가 바로 "높음" 이 되고 서버에도 저장된다 · 팝오버는 열려 있다',
      (await waitFor(`(document.querySelector('${CARD(A)}')?.textContent ?? '').includes('높음')`, 8000))
        && (await until(async () => (await serverCell(A, prio.id))?.select?.id === prio.opts[1])) && (await has(POP)),
      JSON.stringify({ card: await textOf(CARD(A)), server: await serverCell(A, prio.id) }))

    // ── 비어 있던 텍스트에 적으면 배지가 새로 선다 ──
    await editCell(memo)
    await waitFor(`document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA'`, 5000)
    await typeText('카드에서 적은 메모')
    await key('Enter')
    check('★ 비어 있던 메모에 적으면 카드에 그 배지가 새로 서고 서버에도 저장된다',
      (await waitFor(`(document.querySelector('${CARD(A)}')?.textContent ?? '').includes('카드에서 적은 메모')`, 8000))
        && (await until(async () => JSON.stringify(await serverCell(A, memo)).includes('카드에서 적은 메모'))),
      JSON.stringify({ card: await textOf(CARD(A)), server: await serverCell(A, memo) }))

    // ── 관계 — 다른 표의 행을 이어 칩이 선다 ──
    await editCell(rel)
    await waitFor(`document.activeElement?.dataset?.testid === 'db-relation-input'`, 8000)
    await typeText('연결 대상')
    await waitFor(`!!document.querySelector('[data-testid="db-relation-candidate"][data-row-id="${targetRow}"]')`, 10000)
    await clickSelector(`[data-testid="db-relation-candidate"][data-row-id="${targetRow}"]`)
    await key('Escape')
    check('★ 관계 칸에서 다른 표의 행을 고르면 카드에 칩이 서고 서버에 연결이 저장된다 · Esc 는 편집기만 닫는다(팝오버는 그대로)',
      (await waitFor(`!!document.querySelector('${CARD(A)} [data-testid="db-relation-chip"]')`, 10000))
        && (await until(async () => (await serverRel(A)).join() === '연결 대상')) && (await has(POP)) && !(await has('[data-testid="db-relation-editor"]')),
      JSON.stringify({ chips: await textOf(`${CARD(A)} [data-testid="db-relation-chip"]`), server: await serverRel(A), pop: await has(POP) }))

    // ── Esc 두 번 — 칸 편집기가 먼저, 그다음 팝오버 · 포커스는 카드로 ──
    await editCell(prio.id)
    await waitFor(`!!document.querySelector('[data-testid="db-select-editor"]')`, 8000)
    await key('Escape')
    const firstEsc = (await waitFor(`!document.querySelector('[data-testid="db-select-editor"]')`, 4000)) && (await has(POP))
    await key('Escape')
    const secondEsc = await waitFor(`!document.querySelector('${POP}')`, 4000)
    check('★ Esc 첫 번째는 칸 편집기만 닫고 두 번째가 팝오버를 닫는다 · 포커스가 그 카드로 돌아온다',
      firstEsc && secondEsc && (await waitFor(`document.activeElement === document.querySelector('${CARD(A)}')`, 4000)),
      JSON.stringify({ firstEsc, secondEsc, active: await evaluate(`document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName`) }))

    // ── 닫은 뒤 카드 끌기가 그대로 된다(우리 끌기 상태가 서야 한다 — 글자 선택이 대신 굴리면 거짓 통과) ──
    const col2 = `[data-testid="db-board-column"][data-group-key="${status.opts[1]}"]`
    await waitHydrated(CARD(A))
    const ra = await rect(CARD(A))
    const dx = ra.x + ra.w / 2
    const dy = ra.y + ra.h / 2
    await move(dx, dy)
    await press(dx, dy)
    const target2 = await rect(col2)
    await ramp(dx, dy, target2.x + target2.w / 2, target2.y + 60)
    const dragOn = await waitFor(`!!document.querySelector('[data-row-id="${A}"][data-dragging]')`, 3000)
    await release(target2.x + target2.w / 2, target2.y + 60)
    check('★ 팝오버를 닫은 뒤에도 카드 끌기가 그대로 된다(`data-dragging` 이 서고 · 놓으면 서버에 "진행" 열로 저장된다)',
      dragOn && (await until(async () => (await serverCell(A, status.id))?.select?.id === status.opts[1])),
      JSON.stringify({ dragOn, status: await serverCell(A, status.id) }))

    // ── 키보드 — 카드 메뉴의 "속성 고치기" · "완료" · 바깥 누르기 ──
    await waitHydrated(`${CARD(B)} [data-testid="db-card-move"]`)
    await clickUntil(`${CARD(B)} [data-testid="db-card-move"]`, `!!document.querySelector('[data-testid="db-card-edit-menu"]')`)
    check('카드 메뉴에 "속성 고치기" 항목이 선다', await has('[data-testid="db-card-edit-menu"]'))
    await clickSelector('[data-testid="db-card-edit-menu"]')
    check('★ 메뉴의 "속성 고치기" 로도 같은 팝오버가 열린다(그 카드의 것)',
      (await waitFor(`!!document.querySelector('${POP}')`, 15000)) && (await evaluate(`document.querySelector('${POP}')?.getAttribute('aria-label')`)) === '카드 B 속성 고치기')
    await clickSelector('[data-testid="db-card-edit-done"]')
    check('머리의 "완료" 가 닫는다 · 포커스가 카드로 돌아온다',
      (await waitFor(`!document.querySelector('${POP}')`, 4000)) && (await waitFor(`document.activeElement === document.querySelector('${CARD(B)}')`, 4000)))
    await clickSelector(PENCIL(B))
    await waitFor(`!!document.querySelector('${POP}')`, 15000)
    // 열 머리의 카드 수 — 팝오버(카드 B 아래)에 가려지지 않고 눌러도 아무 일이 없는 곳
    const rc = await rect('[data-testid="db-board-count"]')
    await click(rc.x + rc.w / 2, rc.y + rc.h / 2)
    check('바깥을 누르면 닫힌다', await waitFor(`!document.querySelector('${POP}')`, 4000))
    await clickSelector(PENCIL(B))
    await waitFor(`!!document.querySelector('${POP}')`, 15000)
    await clickSelector('[data-testid="db-search-button"]')
    const searchFocused = await waitFor(`document.activeElement?.dataset?.testid === 'db-search-input'`, 4000)
    const closedBySearch = await waitFor(`!document.querySelector('${POP}')`, 4000)
    await sleep(300)
    check('★ 바깥의 다른 칸(찾기)을 눌러 닫으면 포커스는 그 칸에 남는다 — 카드가 빼앗지 않는다',
      searchFocused && closedBySearch && (await evaluate(`document.activeElement?.dataset?.testid`)) === 'db-search-input',
      JSON.stringify({ searchFocused, closedBySearch, active: await evaluate(`document.activeElement?.dataset?.testid ?? document.activeElement?.tagName`) }))

    // ── 저장이 가는 중에 닫았고 그 저장이 실패했다 — 닫힌 레코드 대신 카드가 되돌아가고 보드가 말한다 ──
    await clickSelector(PENCIL(B))
    await waitFor(`!!document.querySelector('${POP}')`, 15000)
    await send('Fetch.enable', { patterns: [{ urlPattern: `*/rows/${B}`, requestStage: 'Request' }] })
    try {
      await editCell(memo)
      await waitFor(`document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA'`, 5000)
      await typeText('저장되지 못한 메모')
      await clickSelector('[data-testid="db-card-edit-done"]')
      const closedEarly = await waitFor(`!document.querySelector('${POP}')`, 4000)
      const painted = await waitFor(`(document.querySelector('${CARD(B)}')?.textContent ?? '').includes('저장되지 못한 메모')`, 4000)
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      const held = await fulfillPaused(503, { message: '서버가 잠시 바쁩니다.' })
      const reverted = await waitFor(`!(document.querySelector('${CARD(B)}')?.textContent ?? '').includes('저장되지 못한 메모') && (document.querySelector('[data-testid="db-error"]')?.textContent ?? '').includes('처리하지 못했습니다')`, 6000)
      check('★ 저장이 가는 중에 "완료" 로 닫은 뒤 그 저장이 실패하면 카드의 값이 되돌아가고 보드가 까닭을 말한다',
        closedEarly && painted && held > 0 && reverted && (await serverCell(B, memo)) === null,
        JSON.stringify({ closedEarly, painted, held, card: await textOf(CARD(B)), error: await textOf('[data-testid="db-error"]'), server: await serverCell(B, memo) }))
    } finally {
      await send('Fetch.disable').catch(() => undefined)
      await releasePaused()
    }

    // ── 갤러리 ──
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${d.db.id}?v=${galleryView}` })
    const GCARD = (id) => `[data-testid="db-gallery-card"][data-row-id="${id}"]`
    await waitFor(`!!document.querySelector('${GCARD(B)}')`, 15000)
    await waitHydrated(`${GCARD(B)} [data-testid="db-card-edit"]`)
    await clickSelector(`${GCARD(B)} [data-testid="db-card-edit"]`)
    await waitFor(`!!document.querySelector('${POP}')`, 15000)
    await editCell(memo)
    await waitFor(`document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA'`, 5000)
    await typeText('갤러리에서 적은 메모')
    await key('Enter')
    check('★ 갤러리 — 연필 → 팝오버에 적으면 카드 배지가 서고 서버에도 저장된다',
      (await waitFor(`(document.querySelector('${GCARD(B)}')?.textContent ?? '').includes('갤러리에서 적은 메모')`, 8000))
        && (await until(async () => JSON.stringify(await serverCell(B, memo)).includes('갤러리에서 적은 메모'))),
      JSON.stringify({ card: await textOf(GCARD(B)), server: await serverCell(B, memo) }))
    await key('Escape')
    await waitFor(`!document.querySelector('${POP}')`, 4000)

    // ── 잠긴 행 · 볼 수만 있는 사람 ──
    const locked = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${C}/lock`, { method: 'PUT', headers: authed })
    await send('Page.navigate', { url: boardUrl })
    await waitFor(`!!document.querySelector('${CARD(C)}')`, 15000)
    await waitHydrated(CARD(C))
    check('★ 잠긴 행(카드 C)에는 연필이 없고 · 잠기지 않은 카드(B)에는 있다',
      locked.ok && !(await has(PENCIL(C))) && (await has(PENCIL(B))), String(locked.status))
    const viewer = await joinAs(workspaceId, await createUser(`카드 편집 보기 ${stamp % 100000}`), 'member')
    const granted = await api('POST', `/pages/${d.db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
    try {
      await browseAs(viewer.token)
      await send('Page.navigate', { url: boardUrl })
      await waitFor(`!!document.querySelector('${CARD(B)}')`, 15000)
      await waitHydrated(`${CARD(B)} [data-testid="db-card-move"]`)
      await clickUntil(`${CARD(B)} [data-testid="db-card-move"]`, `!!document.querySelector('[data-testid="db-row-menu"]')`)
      check('★ 볼 수만 있는 사람의 보드 카드에는 연필도 메뉴의 "속성 고치기" 도 없다',
        granted.status === 200 && !(await has('[data-testid="db-card-edit"]')) && (await has('[data-testid="db-row-menu"]')) && !(await has('[data-testid="db-card-edit-menu"]')),
        JSON.stringify({ granted: granted.status, pencil: await has('[data-testid="db-card-edit"]'), menu: await has('[data-testid="db-row-menu"]'), editItem: await has('[data-testid="db-card-edit-menu"]'), cards: await evaluate(`document.querySelectorAll('[data-testid="db-board-card"]').length`) }))
    } finally {
      await browseAs(session)
      await api('DELETE', `/pages/${C}/lock`).catch(() => {})
      // 이 절이 만든 개인 데이터베이스를 치운다 — 뒤 절이 개인 섹션이 비었다고 기대할 수 있다(FX-8)
      await api('POST', `/pages/${d.db.id}/trash`, {}).catch(() => {})
      await api('POST', `/pages/${target.db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
