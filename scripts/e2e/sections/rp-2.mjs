export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, inflightCount, joinAs, json, key, resolveSessionContext, sectionIf,
    sectionThrew, send, session, src, textOf, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('반복 템플릿 — 화면 (RP-2 · F-08-04)')) { try {
    // 정본 §3.5 [보강 RP-0] · 65번 트랙 RP-2. 이 절이 만든 워크스페이스의 표 하나 · 템플릿 "주간 회의" 에서 한다. 브라우저 시간대를 서울로
    // 박는다(요약 · 미리보기의 시각이 그 시간대의 벽시계다). ① 소유자: `New ▾` → 템플릿 `•••` → 반복… → 매주 · 시작일 2030-01-07(월) · 08:30
    // → 미리보기 세 날 · 범위 밖 간격은 서버의 400 을 한국어로 → 저장 → 🔁 + "매주 월요일 오전 8:30" · 포커스는 그 `•••` ② 다시 열면 저장한
    // 값 · Esc 는 한 겹씩(반복 화면 → 목록 → 닫힘) · 포커스가 연 단추로 ③ 워커를 먼 "지금"(2030-01-08 — 공용 스케줄러의 처리기가 부르는
    // `runTemplateRepeats` 를 이 판에서 이 워크스페이스로만) → 표에 행 하나 ④ 멈춤(DB 로 no_permission — 진짜 멈춤은 db 시험 ⑤ ⑥) → 볼 수만
    // 있는 사람: 템플릿 패널에 🔁 요약 · 멈춘 까닭 · `New ▾` 없음 → 내용 편집: `New ▾` 에 요약 · 멈춤 · `•••`(반복…) 없음 ⑤ 375px · 어두운
    // 테마(data-theme 를 박는다): 반복 화면이 화면 안 · 색이 바뀐다 → 다시 저장하면 멈춤이 풀린다 → 반복 끄기 → 🔁 가 사라진다. 스스로 데이터를
    // 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 브라우저 세션 · 화면 · 테마 · 시간대를 되돌린다.
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const { grantAccess, revokeAccess } = await import(src('permissions/acl.ts'))
    const { createDatabase } = await import(src('database/database.ts'))
    const { createTemplate } = await import(src('database/template.ts'))
    const { runTemplateRepeats } = await import(src('database/template-repeat-run.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`RP-2 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `RP-2 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const made = await createDatabase(bossCtx, { name: `반복 표 ${stamp}` })
    if (!made.ok) throw new Error(`표 준비 실패: ${made.reason}`)
    const db = made.value
    const tpl = await createTemplate(bossCtx, db.dataSourceId, { title: '주간 회의' })
    if (!tpl.ok) throw new Error(`템플릿 준비 실패: ${tpl.reason}`)
    const T = tpl.value.id
    const mate = await joinAs(ws, await createUser(`RP-2 보는 사람 ${stamp}`), 'member')
    // 표를 모두에게서 닫고 소유자(전체) · 보는 사람(볼 수만)에게 — 워크스페이스의 기본 권한이 넓으면 "볼 수만" 이 아니다
    for (const r of [
      await grantAccess(bossCtx, db.id, { type: 'user', id: boss.userId }, 'full_access'),
      await revokeAccess(bossCtx, db.id, { type: 'workspace_everyone' }),
      await grantAccess(bossCtx, db.id, { type: 'user', id: mate.userId }, 'view'),
    ]) if (!r.ok) throw new Error(`권한 준비 실패: ${JSON.stringify(r)}`)

    const DB_URL = `${BASE}/w/${ws}/db/${db.id}`
    const MENU = '[data-testid="db-new-menu"]'
    const EDITOR = '[data-testid="db-template-repeat-editor"]'
    const ROW = (sel) => `${sel}[data-template-id="${T}"]`
    const LINE = `${ROW('[data-testid="db-new-template"]')} [data-testid="db-template-repeat-summary"]`
    const LINE_BOX = `${ROW('[data-testid="db-new-template"]')} [data-testid="db-template-repeat"]`
    const SUMMARY = '매주 월요일 오전 8:30'
    const PREVIEW = '다음: 2030년 1월 7일 (월) 오전 8:30 · 2030년 1월 14일 (월) 오전 8:30 · 2030년 1월 21일 (월) 오전 8:30'
    const PAUSED = '멈춤 — 정한 사람에게 이 표에 행을 만들 권한이 없습니다. 다시 정하면 이어집니다.'
    const has = (sel) => `!!document.querySelector(${JSON.stringify(sel)})`
    const focusIs = (testId, templateId = null) => waitFor(`document.activeElement?.dataset?.testid === ${JSON.stringify(testId)}
        && (${JSON.stringify(templateId)} === null || document.activeElement.dataset.templateId === ${JSON.stringify(templateId)})`, 3000)
    const openDb = async () => {
      await send('Page.navigate', { url: DB_URL })
      return waitFor(has('[data-testid="db-templates-button"]'), 15000)
    }
    // FL-4 — `▾` 에 React 가 붙기 전의 누름은 버려진다(서버가 그린 단추가 먼저 선다 · 첫 판 · 375px 로 다시 연 화면에서 목록이 열리지 않았다). 붙을 때까지 기다린 뒤 누른다
    const openList = async () => {
      await waitHydrated('[data-testid="db-add-row-menu"]', 15000)
      await clickSelector('[data-testid="db-add-row-menu"]')
      return waitFor(has(ROW('[data-testid="db-new-template"]')), 8000)
    }
    const MORE = ROW('[data-testid="db-new-template-more"]')
    const ITEM = ROW('[data-testid="db-new-template-repeat-open"]')
    // FL-4 — `•••` 의 상태를 한 줄로(실패 상세에 싣는다): 붙었나 · 크기 · 보이나 · 펼쳐졌나 · 하위 메뉴가 DOM 에 있나 · 포커스 · 목록이 열려 있나
    const moreState = () => evaluate(`(() => { const b = document.querySelector(${JSON.stringify(MORE)}); const a = document.activeElement
        const r = b?.getBoundingClientRect(); const s = b ? getComputedStyle(b) : null
        return { present: !!b, hydrated: !!b && Object.keys(b).some((k) => k.startsWith('__reactProps')), w: r ? Math.round(r.width) : null, h: r ? Math.round(r.height) : null,
          x: r ? Math.round(r.x) : null, y: r ? Math.round(r.y) : null, visibility: s?.visibility ?? null, expanded: b?.getAttribute('aria-expanded') ?? null,
          actions: !!document.querySelector('[data-testid="db-new-template-actions"]'), item: !!document.querySelector(${JSON.stringify(ITEM)}),
          listOpen: !!document.querySelector('[data-testid="db-new-menu"]'), active: a?.dataset?.testid ?? a?.tagName ?? null, inflight: ${inflightCount()} } })()`)
    const openEditor = async () => {
      // 누르기 전에 `•••` 가 붙었나 · 보이나(FL-4) — 못 서면 누르지 않고 상세를 싣는다
      const hydrated = await waitHydrated(MORE, 10000)
      const before = await moreState()
      // 첫 전제(`•••` 가 서 있다)가 없으면 누르지 않고 멈춘다 — 뒤 줄이 연쇄로 떨어지지 않게(상세는 `before`). 누름은 다시 하지 않는다(토글이라 두 번째가 닫는다)
      if (!before.present) return { itemFocused: false, ready: false, hydrated, before }
      await clickSelector(MORE)
      const actionsUp = await waitFor(has(ITEM), 5000)
      const itemFocused = await focusIs('db-new-template-repeat-open', T)
      const afterMore = itemFocused ? null : await moreState()
      if (!actionsUp) return { itemFocused, ready: false, hydrated, before, afterMore }
      await clickSelector(ITEM)
      const ready = await waitFor(`document.querySelector(${JSON.stringify(EDITOR)})?.dataset.loading === 'false'`, 10000)
      return ready && itemFocused ? { itemFocused, ready } : { itemFocused, ready, hydrated, before, afterMore, afterItem: await moreState() }
    }
    // FL-4 — 반복 화면이 열리지 않으면 이 절을 멈춘다(전제 실패 하나 · FL-2 와 같은 모양). 뒤 줄은 열린 화면을 전제하므로 이어 가면 연쇄로 떨어진다
    const mustOpen = (where, r) => {
      if (!r.ready) throw new Error(`★ 반복 화면이 열리지 않았다(${where}) — 이 절을 멈춘다(전제 실패 하나): ${JSON.stringify(r)}`)
      return r
    }
    // 칸의 값 — React 가 듣는 input · change 를 함께(날짜 · 시각 · 숫자 칸 · 고르개)
    const setField = (testId, value) => evaluate(`(() => {
        const el = document.querySelector('[data-testid="${testId}"]'); if (!el) return false
        const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)})
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }))
        return true })()`)
    const fieldsOf = () => evaluate(`Object.fromEntries(['frequency', 'interval', 'start', 'time'].map((k) => [k, document.querySelector('[data-testid="db-template-repeat-' + k + '"]')?.value ?? null]))`)
    const repeatRow = async () => (await dbQuery(
      `SELECT r.frequency, r.every_n, r.start_date::text AS start_date, r.time_of_day, r.time_zone, r.paused_reason
           FROM automation a JOIN template_repeat r ON r.id = a.id WHERE a.kind = 'template_repeat' AND a.host_page_id = $1`, [T]))[0] ?? null
    const tableRows = () => evaluate(`[...document.querySelectorAll('[data-testid="db-table"] tbody tr')].map((r) => r.textContent.trim().slice(0, 40))`)
    const fitsOf = (selector) => evaluate(`(() => { const inner = innerWidth; return { inner, scroll: document.documentElement.scrollWidth,
        all: [...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.testid ?? e.tagName, ok: r.width > 0 && r.left >= -1 && r.right <= inner + 1 } }) } })()`)
    const colorOf = (sel, theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
        const e = document.querySelector(${JSON.stringify(sel)}); const s = e ? getComputedStyle(e) : null
        const out = s ? { color: s.color, background: s.backgroundColor, border: s.borderTopColor } : null
        if (was === undefined) delete root.dataset.theme; else root.dataset.theme = was; return out })()`)

    try {
      await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Seoul' })
      await browseAs(boss.token)
      await openDb()

      // ① `New ▾` → `•••` → 반복… → 기본값 · 포커스
      await openList()
      const noRepeatYet = await evaluate(`!document.querySelector(${JSON.stringify(`${MENU} [data-testid="db-template-repeat"]`)})`)
      const opened = mustOpen('처음', await openEditor())
      const firstFocus = await focusIs('db-template-repeat-frequency')
      const defaults = await fieldsOf()
      const zoneText = await textOf('[data-testid="db-template-repeat-zone"]')
      check('★ `New ▾` → 템플릿 `•••` → 반복… — 메뉴 항목에 포커스 · 반복 화면이 열리고 빈도에 포커스 · 기본은 매주 1 · 오전 9시 · 시간대는 이 기기의 것(읽기만)',
        noRepeatYet && opened.itemFocused && opened.ready && firstFocus
          && defaults.frequency === 'weekly' && defaults.interval === '1' && defaults.time === '09:00' && zoneText === '시간대 Asia/Seoul',
        JSON.stringify({ noRepeatYet, opened, firstFocus, defaults, zoneText }))

      // 매주 · 시작일 2030-01-07(월) · 08:30 → 요약 · 미리보기 세 날
      await setField('db-template-repeat-frequency', 'weekly')
      await setField('db-template-repeat-start', '2030-01-07')
      await setField('db-template-repeat-time', '08:30')
      const previewShown = await waitFor(`document.querySelector('[data-testid="db-template-repeat-preview"]')?.textContent === ${JSON.stringify(PREVIEW)}`, 3000)
      const draftSummary = await textOf('[data-testid="db-template-repeat-draft-summary"]')
      check('★ 매주 · 시작일 · 시각을 고르면 요약 "매주 월요일 오전 8:30" 과 미리보기 세 날(일주일 간격 · 그 요일 · 그 시각)',
        previewShown && draftSummary === SUMMARY,
        JSON.stringify({ draftSummary, preview: await textOf('[data-testid="db-template-repeat-preview"]') }))

      // 범위 밖의 간격(매주 60) — 화면은 범위를 말하고, 저장하면 서버의 400 을 한국어로 · 저장되지 않는다
      await setField('db-template-repeat-interval', '60')
      const hinted = await waitFor(has('[data-testid="db-template-repeat-invalid"]'), 3000)
      await clickSelector('[data-testid="db-template-repeat-save"]')
      const refused = await waitFor(`(document.querySelector('[data-testid="db-template-repeat-error"]')?.textContent ?? '').startsWith('반복 규칙을 확인하세요')`, 8000)
      const invalidText = await textOf('[data-testid="db-template-repeat-invalid"]')
      const notStored = (await repeatRow()) === null
      check('★ 틀린 규칙 — 범위 안내("1 ~ 52주") · 저장하면 서버의 400 을 칸 아래에 한국어로 · 저장되지 않는다',
        hinted && refused && (invalidText ?? '').includes('1 ~ 52주') && notStored,
        JSON.stringify({ hinted, refused, error: await textOf('[data-testid="db-template-repeat-error"]'), invalidText, notStored }))

      await setField('db-template-repeat-interval', '1')
      const cleared = await waitFor(`!document.querySelector('[data-testid="db-template-repeat-error"]')`, 3000)
      await clickSelector('[data-testid="db-template-repeat-save"]')
      const saved = await waitFor(`!document.querySelector(${JSON.stringify(EDITOR)}) && (document.querySelector(${JSON.stringify(LINE)})?.textContent ?? '').includes(${JSON.stringify(SUMMARY)})`, 8000)
      const focusAfterSave = await focusIs('db-new-template-more', T)
      const lineText = await textOf(LINE)
      const stored = await repeatRow()
      check('★ 저장 — 목록으로 돌아와 그 템플릿 아래 🔁 + "매주 월요일 오전 8:30" · 포커스는 그 `•••` · 서버에 규칙(매주 1 · 2030-01-07 · 510분 · Asia/Seoul)',
        cleared && saved && focusAfterSave && (lineText ?? '').includes('🔁')
          && stored?.frequency === 'weekly' && stored.every_n === 1 && stored.start_date === '2030-01-07' && stored.time_of_day === 510
          && stored.time_zone === 'Asia/Seoul' && stored.paused_reason === null,
        JSON.stringify({ cleared, saved, focusAfterSave, lineText, stored }))

      // ② 닫고 다시 연다 — 새로 받은 목록에도 🔁 · 저장한 값 · Esc 는 한 겹씩
      await key('Escape')
      const listClosed = await waitFor(`!document.querySelector(${JSON.stringify(MENU)})`, 3000)
      const focusToggle = await focusIs('db-add-row-menu')
      await openList()
      const lineAgain = await textOf(LINE)
      const again = mustOpen('다시 열기', await openEditor())
      const savedFields = await fieldsOf()
      const setBy = await textOf('[data-testid="db-template-repeat-set-by"]')
      await key('Escape')
      const editorClosed = await waitFor(`!document.querySelector(${JSON.stringify(EDITOR)}) && !!document.querySelector(${JSON.stringify(MENU)})`, 3000)
      const focusMore = await focusIs('db-new-template-more', T)
      await key('Escape')
      const closedAgain = await waitFor(`!document.querySelector(${JSON.stringify(MENU)})`, 3000)
      check('★ 다시 열면(새로 받은 목록에도 🔁) 저장한 값 · 정한 사람 · Esc 는 한 겹씩 — 반복 화면 → 목록(포커스는 `•••`) → 닫힘(포커스는 ▾)',
        listClosed && focusToggle && (lineAgain ?? '').includes(SUMMARY) && again.ready
          && savedFields.frequency === 'weekly' && savedFields.interval === '1' && savedFields.start === '2030-01-07' && savedFields.time === '08:30'
          && (setBy ?? '').includes(`RP-2 소유자 ${stamp}`) && editorClosed && focusMore && closedAgain,
        JSON.stringify({ listClosed, focusToggle, lineAgain, again, savedFields, setBy, editorClosed, focusMore, closedAgain }))

      // ③ 워커를 먼 "지금"으로 한 판 → 표에 행 하나
      const tick = await runTemplateRepeats(new Date('2030-01-08T00:00:00Z'), { workspaces: [ws] })
      await openDb()
      const rowShown = await waitFor(`(() => { const rows = document.querySelectorAll('[data-testid="db-table"] tbody tr')
          return rows.length === 1 && rows[0].textContent.includes('주간 회의') })()`, 10000)
      check('★ 워커를 먼 "지금"(2030-01-08)으로 한 판 — 그 템플릿으로 행 하나가 표에 선다',
        tick.created === 1 && tick.failed === 0 && rowShown,
        JSON.stringify({ tick, rows: await tableRows() }))

      // ④ 멈춤 → 볼 수만 있는 사람 · 내용 편집
      await dbQuery(`UPDATE template_repeat SET paused_reason = 'no_permission', paused_at = now()
                        WHERE id = (SELECT id FROM automation WHERE kind = 'template_repeat' AND host_page_id = $1)`, [T])
      await browseAs(mate.token)
      await openDb()
      const noNewMenu = await evaluate(`!document.querySelector('[data-testid="db-add-row-menu"]')`)
      await clickSelector('[data-testid="db-templates-button"]')
      const PANEL_LINE = '[data-testid="db-templates-panel"] [data-testid="db-template-repeat"]'
      const panelShown = await waitFor(has(PANEL_LINE), 8000)
      const panel = await evaluate(`(() => { const l = document.querySelector(${JSON.stringify(PANEL_LINE)}); return l ? { paused: l.dataset.paused,
          summary: l.querySelector('[data-testid="db-template-repeat-summary"]')?.textContent ?? null, reason: l.querySelector('[data-testid="db-template-repeat-paused"]')?.textContent ?? null } : null })()`)
      const viewerControls = await evaluate(`document.querySelectorAll('[data-testid="db-new-template-more"], [data-testid="db-new-template-repeat-open"], [data-testid="db-template-delete"]').length`)
      check('★ 볼 수만 있는 사람 — 템플릿 패널에 🔁 요약과 멈춘 까닭("다시 정하면 이어집니다") · `New ▾` · 반복… · 버리기는 없다',
        noNewMenu && panelShown && panel?.paused === 'true' && (panel.summary ?? '').includes(SUMMARY) && (panel.reason ?? '').includes(PAUSED) && viewerControls === 0,
        JSON.stringify({ noNewMenu, panelShown, panel, viewerControls }))

      const upgraded = await grantAccess(bossCtx, db.id, { type: 'user', id: mate.userId }, 'edit_content')
      if (!upgraded.ok) throw new Error(`내용 편집 권한을 주지 못했다: ${JSON.stringify(upgraded)}`)
      await openDb()
      await openList()
      await waitFor(has(LINE_BOX), 8000) // 🔁 요약 줄은 지연 로드다(BD-5) — 목록의 행보다 한 박자 늦게 선다
      const editorView = await evaluate(`(() => { const l = document.querySelector(${JSON.stringify(LINE_BOX)})
          return { paused: l?.dataset.paused ?? null, text: l?.textContent ?? null, more: document.querySelectorAll('[data-testid="db-new-template-more"]').length } })()`)
      check('★ 내용 편집(행은 만들지만 구조는 못 고친다) — `New ▾` 에 🔁 요약 · 멈춘 까닭이 보이고 `•••`(반복…)는 없다',
        editorView.paused === 'true' && (editorView.text ?? '').includes(SUMMARY) && (editorView.text ?? '').includes(PAUSED) && editorView.more === 0,
        JSON.stringify(editorView))
      await key('Escape')

      // ⑤ 375px · 어두운 테마 — 소유자가 다시 정하면 이어진다 → 반복 끄기
      await browseAs(boss.token)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await openDb()
      await evaluate(`document.documentElement.dataset.theme = 'dark'`)
      await openList()
      await waitFor(has(LINE_BOX), 8000)
      const pausedInList = await evaluate(`document.querySelector(${JSON.stringify(LINE_BOX)})?.dataset.paused ?? null`)
      const narrow = mustOpen('375px', await openEditor())
      const editorPaused = await textOf('[data-testid="db-template-repeat-editor-paused"]')
      const fits = await fitsOf(`${MENU}, ${EDITOR}, ${EDITOR} select, ${EDITOR} input, [data-testid="db-template-repeat-save"], [data-testid="db-template-repeat-off"]`)
      const light = await colorOf(MENU, 'light')
      const dark = await colorOf(MENU, 'dark')
      const fieldLight = await colorOf('[data-testid="db-template-repeat-time"]', 'light')
      const fieldDark = await colorOf('[data-testid="db-template-repeat-time"]', 'dark')
      check('★ 375px · 어두운 테마 — 반복 화면(칸 · 저장 · 끄기)이 화면 안(가로 스크롤 없음) · 층과 칸의 색이 바뀐다 · 멈춘 까닭이 화면에도',
        narrow.ready && pausedInList === 'true' && (editorPaused ?? '').includes(PAUSED)
          && fits.scroll <= fits.inner + 1 && fits.all.length >= 8 && fits.all.every((x) => x.ok)
          && light !== null && light.background !== dark?.background && fieldLight !== null && fieldLight.background !== fieldDark?.background,
        JSON.stringify({ narrow, pausedInList, editorPaused, fits, light, dark, fieldLight, fieldDark }))

      await clickSelector('[data-testid="db-template-repeat-save"]')
      const resumed = await waitFor(`!document.querySelector(${JSON.stringify(EDITOR)}) && document.querySelector(${JSON.stringify(LINE_BOX)})?.dataset.paused === 'false'`, 8000)
      const resumedRow = await repeatRow()
      const pausedGone = await evaluate(`!document.querySelector(${JSON.stringify(`${MENU} [data-testid="db-template-repeat-paused"]`)})`)
      check('★ 다시 정하면 이어진다 — 저장하면 멈춤 표시가 사라지고 서버의 멈춘 까닭이 지워진다',
        resumed && pausedGone && resumedRow !== null && resumedRow.paused_reason === null,
        JSON.stringify({ resumed, pausedGone, resumedRow }))

      // ⑤-2 (RP-3) 멈추면 정한 사람의 인박스에 한 줄 — 템플릿 이름 · 까닭(failing) · 표로 가는 링크. 멈춤은 워커가 하는 일이라 같은 함수로 멈추고
      // 보고 나면 풀어 둔다(아래 "끄기"가 이어진다)
      const { pauseRepeatIn } = await import(src('database/template-repeat-run.ts'))
      const { withTransaction } = await import(src('db/tx.ts'))
      const repeatId = (await dbQuery(`SELECT id FROM automation WHERE kind = 'template_repeat' AND host_page_id = $1`, [T]))[0].id
      const pausedNow = await withTransaction((tx) => pauseRepeatIn(tx, repeatId, 'failing', new Date()))
      await send('Page.navigate', { url: `${BASE}/w/${ws}/inbox` })
      const inboxShown = await waitFor(`!!document.querySelector('[data-testid="inbox-item"]')`, 15000)
      const inboxItem = await evaluate(`(() => { const li = [...document.querySelectorAll('[data-testid="inbox-item"]')].find((x) => x.textContent.includes('반복'))
          return li ? { text: li.textContent, href: li.querySelector('a')?.getAttribute('href') ?? null } : null })()`)
      await dbQuery(`UPDATE template_repeat SET paused_reason = NULL, paused_at = NULL WHERE id = $1`, [repeatId])
      check('★ 멈추면 정한 사람의 인박스에 한 줄 — 템플릿 이름 · 까닭("여러 번 연달아 실패했습니다") · 표로 가는 링크',
        pausedNow && inboxShown && inboxItem !== null && inboxItem.text.includes('"주간 회의" 템플릿') && inboxItem.text.includes('여러 번 연달아 실패했습니다')
          && inboxItem.href === `/w/${ws}/db/${db.id}`,
        JSON.stringify({ pausedNow, inboxShown, inboxItem, expected: `/w/${ws}/db/${db.id}` }))
      await openDb()
      await openList()

      await openEditor()
      await clickSelector('[data-testid="db-template-repeat-off"]')
      const offShown = await waitFor(`!document.querySelector(${JSON.stringify(EDITOR)}) && !!document.querySelector(${JSON.stringify(ROW('[data-testid="db-new-template"]'))})
          && !document.querySelector(${JSON.stringify(`${MENU} [data-testid="db-template-repeat"]`)})`, 8000)
      const offRow = await repeatRow()
      const anchors = (await dbQuery(`SELECT count(*)::int AS n FROM automation WHERE host_page_id = $1`, [T]))[0].n
      const rowsKept = (await tableRows()).length
      check('★ 반복 끄기 — 목록으로 돌아와 🔁 가 사라지고 서버의 반복 · 닻이 지워진다(이미 만든 행은 남는다)',
        offShown && offRow === null && anchors === 0 && rowsKept === 1,
        JSON.stringify({ offShown, offRow, anchors, rowsKept }))
    } finally {
      await evaluate(`delete document.documentElement.dataset.theme`).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await send('Emulation.setTimezoneOverride', { timezoneId: '' }).catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
