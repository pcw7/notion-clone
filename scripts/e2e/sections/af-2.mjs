import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, fakeAi, joinAs, json, key, must, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, src, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 자동 채우기 — 자동 실행 (AF-2 · F-10-05)')) { try {
    // 정본 §3.10 [보강 AF-0] [AF-2]. 이 절이 만든 워크스페이스의 표 하나(제목 + 텍스트 속성 "요약")에서 한다 — 공급자는 러너가 띄운 가짜(자동
    // 채우기면 `요약: <제목> / <본문 첫 줄>`). 패널에서 "페이지를 만들 때" 로 켠다(서버의 설정 · 닻) → 행을 만든다(앱의 HTTP) → 상태 한 줄
    // "다음 실행 대기 1행" → 워커의 한 판(디스패처를 이 프로세스에서 · 시각은 창(60초) 뒤 — 진짜 60초를 기다리지 않는다) → 칸이 채워지고 ✦ ·
    // 예약은 켠 사람의 것 → "페이지를 고칠 때" 로 바꾼다 → 행 페이지의 본문을 친다(협업) → 묶음 → 한 판 → 새 본문으로 다시 채워진다 → 다크 ·
    // 375px 에서 패널(언제 · 상태)이 화면 안. data-theme 을 박는다. 끝에 브라우저 세션 · 화면 크기를 되돌린다.
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const dbMod = await import(src('database/database.ts'))
    const propMod = await import(src('database/property.ts'))
    const schemaMod = await import(src('database/property-schema.ts'))
    const { runAutofillDispatch } = await import(src('ai/autofill-dispatch.ts'))
    const { readAiConfig } = await import(src('ai/config.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`자동 실행의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `자동 실행 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const db = must(await dbMod.createDatabase(bossCtx, { name: `자동 실행 표 ${stamp}` }), '표')
    must(await propMod.addProperty(bossCtx, db.dataSourceId, { name: '요약', type: 'rich_text' }), '요약 속성')
    const props = must(await schemaMod.getSchema(bossCtx, db.dataSourceId), '스키마').properties
    const titleId = props.find((p) => p.type === 'title').id
    const ai = props.find((p) => p.name === '요약').id
    const cellSel = (row) => `tr[data-row-id="${row}"] td[data-property-id="${ai}"]`
    const cellText = (row) => evaluate(`document.querySelector(${JSON.stringify(cellSel(row))})?.textContent ?? null`)
    const hasMark = (row) => evaluate(`!!document.querySelector(${JSON.stringify(`${cellSel(row)} [data-testid="db-cell-ai-mark"]`)})`)
    const openDb = async (row = null) => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/db/${db.id}` })
      return waitFor(row === null ? `!!document.querySelector('th[data-property-id="${ai}"]')` : `!!document.querySelector(${JSON.stringify(cellSel(row))})`, 15000)
    }
    const openPanel = async () => {
      if (!(await clickUntil(`th[data-property-id="${ai}"] [data-testid="db-column-menu"]`, `!!document.querySelector('[data-testid="db-column-autofill"]')`))) return false
      await clickSelector('[data-testid="db-column-autofill"]')
      return waitFor(`!!document.querySelector('[data-testid="autofill-panel"]')`, 10000)
    }
    const chooseTrigger = async (trigger) => {
      await clickSelector(`[data-testid="autofill-trigger-${trigger}"]`)
      await waitFor(`document.querySelector('[data-testid="autofill-trigger-${trigger}"]')?.getAttribute('aria-checked') === 'true'`, 3000)
      await clickSelector('[data-testid="autofill-save"]')
      // 저장하면 서버 렌더를 다시 받고 메뉴가 닫힌다
      for (let i = 0; i < 40; i += 1) {
        const stored = (await dbQuery(`SELECT config FROM property WHERE id = $1`, [ai]))[0]?.config?.ai_autofill ?? null
        if (stored?.trigger === trigger) return stored
        await sleep(150)
      }
      return (await dbQuery(`SELECT config FROM property WHERE id = $1`, [ai]))[0]?.config?.ai_autofill ?? null
    }
    /** 워커의 한 판 — 창(60초)이 끝난 뒤의 시각으로, 이 워크스페이스의 묶음만. */
    const tick = () => runAutofillDispatch(new Date(Date.now() + 61_000), { workspaces: [ws], config: readAiConfig() })
    const eventsOf = async (row) => (await dbQuery(`SELECT count(*)::int AS n FROM automation_event WHERE page_id = $1`, [row]))[0].n

    try {
      const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))
      await browseAs(boss.token)
      check('전제 — 표가 그려졌다', await openDb())

      // ① 패널 — "언제 채울까요" 셋(수동이 기본) → "페이지를 만들 때" 로 켠다 → 서버의 설정 · 닻(켠 사람)
      const opened = await openPanel()
      const triggers = await evaluate(`[...document.querySelectorAll('[data-testid="autofill-trigger"] [role="radio"]')].map((b) => [b.textContent, b.getAttribute('aria-checked')])`)
      const stored = await chooseTrigger('create')
      const anchor = (await dbQuery(`SELECT enabled, created_by FROM automation WHERE kind = 'ai_autofill' AND host_property_id = $1`, [ai]))[0] ?? null
      const headMark = await waitFor(`!!document.querySelector('th[data-property-id="${ai}"] [data-testid="db-column-ai"]')`, 10000)
      check('★ 패널의 "언제 채울까요" — 수동 · 페이지를 만들 때 · 페이지를 고칠 때(수동이 기본) · "만들 때" 로 켜면 서버 설정 trigger create · 닻은 켠 사람',
        opened && JSON.stringify(triggers) === JSON.stringify([['수동', 'true'], ['페이지를 만들 때', 'false'], ['페이지를 고칠 때', 'false']])
          && stored?.trigger === 'create' && stored?.kind === 'summary' && anchor?.enabled === true && anchor?.created_by === boss.userId && headMark,
        JSON.stringify({ opened, triggers, stored, anchor, headMark }))

      // ② 행을 만든다(앱의 HTTP) → 묶음 하나 · 상태 한 줄 "다음 실행 대기 1행"
      const made = await (await fetch(`${BASE}/api/workspaces/${ws}/views/${db.defaultViewId}/rows`, {
        method: 'POST', headers: asBoss, body: JSON.stringify({ cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('출시 계획')] } }] }),
      })).json()
      const row = made.row?.id
      const body = randomUUID()
      const seeded = await savePageBody(bossCtx, row, { blocks: [{ id: body, type: 'paragraph', title: [textRun('결정: 화요일')], properties: {}, format: {}, children: [] }] })
      check('전제 — 행과 본문을 만들었다', typeof row === 'string' && seeded.ok, JSON.stringify({ made, seeded }))
      const queued = await eventsOf(row)
      check('전제 — 표가 새 행과 함께 다시 그려졌다', await openDb(row))
      const statusOpened = await openPanel()
      const statusShown = await waitFor(`(document.querySelector('[data-testid="autofill-status-text"]')?.textContent ?? '').startsWith('다음 실행 대기 1행')`, 10000)
      const statusText = await evaluate(`document.querySelector('[data-testid="autofill-status-text"]')?.textContent ?? null`)
      check('★ 행을 만들면 묶음 하나 — 패널의 상태 "다음 실행 대기 1행 · 아직 실행 없음"',
        queued === 1 && statusOpened && statusShown && statusText === '다음 실행 대기 1행 · 아직 실행 없음', JSON.stringify({ queued, statusOpened, statusText }))
      await key('Escape')

      // ③ 워커의 한 판 → 칸이 채워지고 ✦ · 예약은 켠 사람의 것 · 실행 기록 origin automation
      const callsBefore = fakeAi.requests.length
      const first = await tick()
      check('전제 — 다시 그린다', await openDb(row))
      const filled = await waitFor(`(document.querySelector(${JSON.stringify(cellSel(row))})?.textContent ?? '') === '요약: 출시 계획 / 결정: 화요일'`, 10000)
      const usage = await dbQuery(`SELECT user_id, feature, page_id FROM ai_usage WHERE workspace_id = $1`, [ws])
      const runs = await dbQuery(`SELECT origin, actor_id, status FROM automation_run WHERE workspace_id = $1 AND run_kind = 'ai_autofill'`, [ws])
      check('★ 워커의 한 판(창 뒤) — 칸이 "요약: 출시 계획 / 결정: 화요일" · ✦ · 공급자 한 번 · 예약은 켠 사람(autofill · 그 행) · 실행 기록 origin automation',
        first.ran === 1 && filled && (await hasMark(row)) && fakeAi.requests.length === callsBefore + 1
          && usage.length === 1 && usage[0].user_id === boss.userId && usage[0].feature === 'autofill' && usage[0].page_id === row
          && runs.length === 1 && runs[0].origin === 'automation' && runs[0].actor_id === boss.userId && runs[0].status === 'success',
        JSON.stringify({ first, text: await cellText(row), usage, runs }))

      // ④ "페이지를 고칠 때" 로 바꾼다 → 행 페이지의 본문을 친다(협업) → 묶음 → 한 판 → 새 본문으로 다시 채워진다
      check('전제 — 패널을 다시 연다', await openPanel())
      const editStored = await chooseTrigger('edit')
      check('전제 — 설정이 trigger edit 로 바뀌었다', editStored?.trigger === 'edit', JSON.stringify(editStored))
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${row}` })
      const pageReady = await waitFor(`!!document.querySelector('[data-block-id="${body}"] p') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'
          && document.querySelector('section[aria-label="본문"]')?.dataset.online === 'true'`, 15000)
      let caret = false
      for (let i = 0; i < 6 && !caret; i += 1) {
        await clickSelector(`[data-block-id="${body}"] p`)
        await key('End')
        caret = await evaluate(`(() => {
            const n = window.getSelection()?.anchorNode
            const el = n?.nodeType === 1 ? n : n?.parentElement
            return document.activeElement === document.querySelector('.blk-editor') && el?.closest('[data-block-id]')?.getAttribute('data-block-id') === '${body}'
          })()`)
        if (!caret) await sleep(200)
      }
      await typeText(' → 수요일')
      let edited = 0
      for (let i = 0; i < 60 && edited === 0; i += 1) {
        edited = await eventsOf(row)
        if (edited === 0) await sleep(200)
      }
      check('★ "고칠 때" — 행 페이지의 본문을 치면(협업) 묶음이 쌓인다', pageReady && caret && edited === 1, JSON.stringify({ pageReady, caret, edited }))
      const second = await tick()
      check('전제 — 표로 돌아간다', await openDb(row))
      const refilled = await waitFor(`(document.querySelector(${JSON.stringify(cellSel(row))})?.textContent ?? '') === '요약: 출시 계획 / 결정: 화요일 → 수요일'`, 10000)
      check('★ 한 판 → 새 본문으로 다시 채워진다("요약: 출시 계획 / 결정: 화요일 → 수요일") · ✦ · 공급자 두 번째',
        second.ran === 1 && refilled && (await hasMark(row)) && fakeAi.requests.length === callsBefore + 2 && (await eventsOf(row)) === 0,
        JSON.stringify({ second, text: await cellText(row) }))

      // ⑤ 다크 · 375px — 패널(언제 · 상태)이 화면 안 · 어두운 바탕 · 페이지가 가로로 흐르지 않는다
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      check('전제 — 폰 폭에서 표가 그려졌다', await openDb(row))
      await evaluate(`(() => { document.documentElement.dataset.theme = 'dark'; return true })()`)
      const phoneOpened = await openPanel()
      await waitFor(`!!document.querySelector('[data-testid="autofill-status-text"]')`, 10000)
      const phone = await evaluate(`(() => {
          const panel = document.querySelector('[data-testid="db-column-menu-panel"]')
          const r = panel?.getBoundingClientRect()
          const bg = panel ? getComputedStyle(panel).backgroundColor : ''
          const rgb = (bg.match(/\\d+(\\.\\d+)?/g) ?? []).slice(0, 3).map(Number)
          const radios = [...document.querySelectorAll('[data-testid="autofill-trigger"] [role="radio"]')].map((b) => b.getBoundingClientRect())
          return { left: r?.left ?? null, right: r?.right ?? null, width: innerWidth, bg, dark: rgb.length === 3 && rgb.every((c) => c < 90),
            radiosInside: radios.length === 3 && radios.every((b) => b.left >= (r?.left ?? 0) - 0.5 && b.right <= (r?.right ?? 0) + 0.5),
            checked: document.querySelector('[data-testid="autofill-trigger-edit"]')?.getAttribute('aria-checked') ?? null,
            status: document.querySelector('[data-testid="autofill-status-text"]')?.textContent ?? null,
            theme: document.documentElement.dataset.theme,
            pageScroll: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth }
        })()`)
      check('★ 다크 · 375px — 패널이 화면 안 · 바탕이 어둡다 · "언제" 셋이 패널 안 ("고칠 때" 선택) · 상태 "마지막 실행 …(채움)" · 가로로 흐르지 않는다',
        phoneOpened && phone.left >= 0 && phone.right <= phone.width + 0.5 && phone.dark && phone.radiosInside && phone.checked === 'true'
          && String(phone.status).startsWith('다음 실행 대기 0행 · 마지막 실행 ') && String(phone.status).endsWith('(채움)') && phone.theme === 'dark' && phone.pageScroll <= 1,
        JSON.stringify(phone))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
