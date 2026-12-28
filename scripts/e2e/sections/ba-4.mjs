export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, clickText, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session, typeText,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 로 속성 · 뷰 추가 — 화면 (BA-4 · F-10-15)')) { try {
    // 정본 [보강 BA-4]. 새 Free 워크스페이스 · 소유자. 공급자는 러너의 가짜 — 기본은 새 프로퍼티 둘(우선순위 · 시작일) + 시작일의 캘린더 뷰 + 있는 이름 하나(빠진다) ·
    // `[nothing]` 은 있는 이름뿐. 꺼져 있으면 진입점이 없다 → 켜면 데이터베이스 화면의 도구줄 줄에 "AI로 속성 · 뷰 추가" → 제안 → 미리보기(더할 프로퍼티 · 더할 뷰 ·
    // "이미 있어 뺀 것") → 하나 지우고 하나 이름 고쳐 추가 → 같은 주소 · 표 머리에 고친 이름 · 있던 열은 그대로 · 새 뷰 탭. 더할 것이 없음 · 보기만 하는 멤버 · 끄기.
    const stamp = Date.now()
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const boss = await joinAs(workspaceId, await createUser(`AI 더하기의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `AI 더하기 ${stamp}` }) })).json()).workspaceId
    const api = `${BASE}/api/workspaces/${ws}`
    const DIALOG = '[data-testid="ai-build-dialog"]'
    const ENTRY = '[data-testid="ai-extend-open"]'
    const phaseIs = (p) => waitFor(`document.querySelector('${DIALOG}')?.dataset.phase === '${p}'`, 20000)
    const textsOf = (sel) => evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent.trim())`)
    const textOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent?.trim() ?? null`)
    const typeInto = async (sel, text) => {
      await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.select() })()`)
      await typeText(text)
    }
    const propose = async () => {
      const enabled = await waitFor(`document.querySelector('[data-testid="ai-build-propose"]')?.disabled === false`, 5000)
      if (!enabled) throw new Error('제안 받기가 풀리지 않았다')
      await clickSelector('[data-testid="ai-build-propose"]')
    }
    const makeDb = async (name, extra = {}) => {
      const created = (await (await fetch(`${api}/databases`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name, ...extra }) })).json()).database
      for (const [pname, type] of [['메모', 'text'], ['점수', 'number']]) {
        await fetch(`${api}/data-sources/${created.dataSourceId}/properties`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: pname, type }) })
      }
      return created.id
    }
    const openDb = async (id) => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/db/${id}` })
      return waitFor(`!!document.querySelector('[data-testid="db-toolbar"]')`, 20000)
    }
    const headsNow = () => textsOf('th[data-property-id]')

    try {
      await browseAs(boss.token)
      const dbId = await makeDb(`더하기 ${stamp}`)
      // ① 꺼짐 — 진입점이 없다(기본 끔)
      await openDb(dbId)
      check('★ AI 가 꺼져 있으면 데이터베이스 화면에 "AI로 속성 · 뷰 추가"가 없다', !(await evaluate(`!!document.querySelector('${ENTRY}')`)))
      const on = await fetch(`${api}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))

      // ② 진입 → 입력 → 제안
      await openDb(dbId)
      const entryText = await textsOf(ENTRY)
      check('★ 켜져 있으면 도구줄 줄에 "AI로 속성 · 뷰 추가"가 선다', entryText.length === 1 && entryText[0].includes('AI로 속성 · 뷰 추가'), JSON.stringify(entryText))
      await waitFor(`document.querySelectorAll('th[data-property-id]').length >= 3`, 15000)
      const headsBefore = await headsNow()
      await clickSelector(ENTRY)
      check('창이 열리고 더하기 모드의 입력 단계다', await waitFor(`document.querySelector('${DIALOG}')?.dataset.phase === 'input' && document.querySelector('${DIALOG}')?.dataset.mode === 'extend'`, 10000))
      const title = await textOf(`${DIALOG} h2`)
      const chips = await textsOf('[data-testid="ai-build-example"]')
      check('창의 제목과 예시 칩이 더하기 것이다', title === 'AI로 속성 · 뷰 추가' && chips.length === 3 && !chips.includes('프로젝트 관리'), JSON.stringify({ title, chips }))
      await clickSelector('[data-testid="ai-build-example"]')
      await propose()
      check('제안이 오면 미리보기 단계다', await phaseIs('preview'))

      const propNames = await evaluate(`[...document.querySelectorAll('[data-testid="ai-build-prop-name"]')].map((e) => e.value)`)
      const propTypes = await textsOf('[data-testid="ai-build-prop-type"]')
      const viewRows = await textsOf('[data-testid="ai-build-view"]')
      const propHead = await textOf('[data-testid="ai-build-props-head"]')
      const viewHead = await textOf('[data-testid="ai-build-views-head"]')
      const removers = await evaluate(`document.querySelectorAll('[data-testid="ai-build-prop-remove"]').length`)
      const hasName = await evaluate(`!!document.querySelector('[data-testid="ai-build-name"]')`)
      check('★ 미리보기 — "더할 프로퍼티" · "더할 뷰" 머리 · 새 프로퍼티(이름 · 타입 라벨) · 새 뷰 · 이름 칸 없음 · 모두 지울 수 있다',
        propHead === '더할 프로퍼티' && viewHead === '더할 뷰' && JSON.stringify(propNames) === JSON.stringify(['우선순위', '시작일'])
          && propTypes[0] === '선택' && viewRows.length === 1 && viewRows[0].includes('시작일 캘린더') && viewRows[0].includes('캘린더') && removers === 2 && !hasName,
        JSON.stringify({ propHead, viewHead, propNames, propTypes, viewRows, removers, hasName }))
      const droppedHead = await textOf('[data-testid="ai-build-dropped"] > p')
      const droppedItems = await textsOf('[data-testid="ai-build-dropped-item"]')
      check('★ "이미 있어 뺀 것" — 있는 이름이 까닭과 함께 나오고 프로퍼티 표에는 없다',
        droppedHead === '이미 있어 뺀 것' && droppedItems.length === 1 && droppedItems[0].includes('점수') && droppedItems[0].includes('이미 있어') && !propNames.includes('점수'),
        JSON.stringify({ droppedHead, droppedItems }))

      // ③ 새 프로퍼티 하나 지우기 · 하나 이름 고치기 → 추가
      await clickSelector('[data-testid="ai-build-prop"][data-prop="우선순위"] [data-testid="ai-build-prop-remove"]')
      await typeInto('[data-testid="ai-build-prop"][data-prop="시작일"] [data-testid="ai-build-prop-name"]', '착수일')
      const afterEdit = await evaluate(`[...document.querySelectorAll('[data-testid="ai-build-prop-name"]')].map((e) => e.value)`)
      check('전제 — 지운 줄은 사라지고 고친 이름이 칸에 있다', JSON.stringify(afterEdit) === JSON.stringify(['착수일']), JSON.stringify(afterEdit))
      const pathBefore = await evaluate(`location.pathname`)
      await clickSelector('[data-testid="ai-build-apply"]')
      const closed = await waitFor(`!document.querySelector('${DIALOG}')`, 20000)
      const grown = await waitFor(`[...document.querySelectorAll('th[data-property-id]')].some((th) => th.textContent.includes('착수일'))`, 20000)
      const heads = await headsNow()
      check('★ 추가하면 같은 주소에 머물고 표 머리에 고친 이름이 있고 지운 것은 없다',
        closed && grown && (await evaluate(`location.pathname`)) === pathBefore && !heads.some((h) => h.includes('우선순위')),
        JSON.stringify({ closed, grown, heads, pathBefore }))
      check('★ 있던 열은 이름 · 순서 그대로다(새 열은 뒤에 붙는다)',
        JSON.stringify(heads.slice(0, headsBefore.length)) === JSON.stringify(headsBefore) && heads.length === headsBefore.length + 1,
        JSON.stringify({ headsBefore, heads }))
      const tabsFound = await waitFor(`[...document.querySelectorAll('[data-testid="db-view-tab"]')].some((t) => t.textContent.includes('시작일 캘린더'))`, 15000)
      check('★ 새 뷰가 탭에 보인다(화면을 새로 그렸다)', tabsFound, JSON.stringify(await textsOf('[data-testid="db-view-tab"]')))
      const run = (await dbQuery(`SELECT kind, status, target_id FROM ai_build_run WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 1`, [ws]))[0]
      check('제안 기록은 더하기 · 적용됨 · 그 데이터베이스다', run?.kind === 'extend' && run?.status === 'applied' && run?.target_id === dbId, JSON.stringify(run))

      // ④ [nothing] — 오류 모양이 아니다 · 입력 그대로
      await clickSelector(ENTRY)
      await phaseIs('input')
      await typeInto('[data-testid="ai-build-prompt"]', '[nothing] 더할 것이 없는 설명')
      await propose()
      const noteShown = await waitFor(`!!document.querySelector('[data-testid="ai-build-error"]')`, 20000)
      const noteText = await textOf('[data-testid="ai-build-error"]')
      const kept = await evaluate(`document.querySelector('[data-testid="ai-build-prompt"]').value`)
      check('★ 더할 것이 없으면 안내 문구가 서고 입력 단계에 설명이 그대로 남는다',
        noteShown && noteText === '더할 것이 없습니다 — 설명을 바꿔 보세요.' && kept === '[nothing] 더할 것이 없는 설명' && (await evaluate(`document.querySelector('${DIALOG}').dataset.phase`)) === 'input',
        JSON.stringify({ noteText, kept }))
      await clickText('닫기', `${DIALOG} button`)
      await waitFor(`!document.querySelector('${DIALOG}')`, 5000)

      // ⑤ 보기만 하는 멤버 — 진입점이 없다(AI 는 켜져 있다)
      const viewerDb = await makeDb(`보기만 ${stamp}`, { privateTop: true })
      const viewer = await joinAs(ws, await createUser(`AI 더하기의 읽는 사람 ${stamp}`), 'member')
      const grant = await fetch(`${api}/pages/${viewerDb}/access`, { method: 'POST', headers: asBoss, body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' }) })
      check('전제 — 멤버에게 보기만 준다', grant.status === 200 || grant.status === 201, String(grant.status))
      await browseAs(viewer.token)
      const seen = await openDb(viewerDb)
      await waitFor(`document.querySelectorAll('th[data-property-id]').length >= 3`, 15000)
      check('★ 보기만 하는 멤버에게는 AI 가 켜져 있어도 진입점이 없다', seen && !(await evaluate(`!!document.querySelector('${ENTRY}')`)))

      // ⑥ 끄면(소유자) 진입점이 없다
      await browseAs(boss.token)
      const off = await fetch(`${api}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: false }) })
      await openDb(dbId)
      await waitFor(`document.querySelectorAll('th[data-property-id]').length >= 3`, 15000)
      check('★ 소유자가 AI 를 끄면 데이터베이스 화면의 진입점이 사라진다', off.status === 200 && !(await evaluate(`!!document.querySelector('${ENTRY}')`)), String(off.status))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
