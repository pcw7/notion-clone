import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, fakeAi, joinAs, json, must, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, src, textRun, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 자동 채우기 — Custom Agent (AF-4 · F-10-05)')) { try {
    // 정본 §3.10 [AF-4]. 이 절이 만든 워크스페이스의 표 하나(제목 + 텍스트 "요약" + 선택 "우선순위"(높음 · 보통) + 텍스트 "메모")에서 한다 —
    // 공급자는 러너가 띄운 가짜(에이전트면 대상마다 값을 지은 JSON — 텍스트 `에이전트(<이름>): <제목>` · 선택은 페이지에 이름이 든 옵션).
    // 속성 메뉴 → "AI 자동 채우기" → 방식 "에이전트" → 지시 · 함께 채울 속성(우선순위) → 켜기(서버 설정 · 머리 ✦) → 칸의 단추 한 번 → 두 칸이
    // 함께 채워지고 ✦ 둘 · 응답 하나 → "페이지를 고칠 때" 로 저장 → 일시정지 → 메모를 고쳐도 묶음이 쌓이지 않는다 · 활동에 수동 실행 → 다크 ·
    // 375px 에서 패널(방식 · 활동)이 화면 안. data-theme 을 박는다. 끝에 브라우저 세션 · 화면 크기를 되돌린다.
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const dbMod = await import(src('database/database.ts'))
    const propMod = await import(src('database/property.ts'))
    const schemaMod = await import(src('database/property-schema.ts'))
    const optionMod = await import(src('database/property-options.ts'))
    const rowMod = await import(src('database/row.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`에이전트의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `에이전트 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const db = must(await dbMod.createDatabase(bossCtx, { name: `에이전트 표 ${stamp}` }), '표')
    const ds = db.dataSourceId
    for (const [name, type] of [['요약', 'rich_text'], ['우선순위', 'select'], ['메모', 'rich_text']]) must(await propMod.addProperty(bossCtx, ds, { name, type }), name)
    const props = must(await schemaMod.getSchema(bossCtx, ds), '스키마').properties
    const titleId = props.find((p) => p.type === 'title').id
    const host = props.find((p) => p.name === '요약').id
    const priority = props.find((p) => p.name === '우선순위').id
    const memo = props.find((p) => p.name === '메모').id
    for (const name of ['높음', '보통']) must(await optionMod.addSelectOption(bossCtx, ds, priority, { name }), `옵션 ${name}`)
    const r1 = must(await rowMod.createRow(bossCtx, ds, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('결제 오류')] } }] }), '행').id
    const seeded = await savePageBody(bossCtx, r1, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('고객이 급하다고 함 — 높음')], properties: {}, format: {}, children: [] }] })
    if (!seeded.ok) throw new Error(`행 본문 준비 실패: ${JSON.stringify(seeded)}`)
    const cellSel = (row, prop) => `tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
    const cellText = (row, prop) => evaluate(`document.querySelector(${JSON.stringify(cellSel(row, prop))})?.textContent ?? null`)
    const hasMark = (row, prop) => evaluate(`!!document.querySelector(${JSON.stringify(`${cellSel(row, prop)} [data-testid="db-cell-ai-mark"]`)})`)
    const openDb = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/db/${db.id}` })
      return waitFor(`!!document.querySelector(${JSON.stringify(cellSel(r1, host))})`, 15000)
    }
    const openPanel = async () => {
      if (!(await clickUntil(`th[data-property-id="${host}"] [data-testid="db-column-menu"]`, `!!document.querySelector('[data-testid="db-column-autofill"]')`))) return false
      await clickSelector('[data-testid="db-column-autofill"]')
      return waitFor(`!!document.querySelector('[data-testid="autofill-panel"]')`, 10000)
    }
    const setInput = (selector, value) => evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) return false
        el.focus()
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
    const storedOf = async () => (await dbQuery(`SELECT config FROM property WHERE id = $1`, [host]))[0]?.config?.ai_autofill ?? null
    const waitStored = async (ok) => {
      for (let i = 0; i < 40; i += 1) {
        const stored = await storedOf()
        if (ok(stored)) return stored
        await sleep(150)
      }
      return storedOf()
    }
    const eventsOf = async (row) => (await dbQuery(`SELECT count(*)::int AS n FROM automation_event WHERE page_id = $1`, [row]))[0].n

    try {
      const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))
      await browseAs(boss.token)
      check('전제 — 표가 그려졌다', await openDb())

      // ① 패널 → 방식 "에이전트" → 지시 · 함께 채울 속성(우선순위) → 켜기 → 서버 설정(kind agent · 대상 · 지시) · 머리 ✦ "AI 자동 채우기: 에이전트"
      const opened = await openPanel()
      const modes = await evaluate(`[...document.querySelectorAll('[data-testid="autofill-mode"] [role="radio"]')].map((b) => [b.textContent, b.getAttribute('aria-checked')])`)
      await clickSelector('[data-testid="autofill-mode-agent"]')
      const fields = await waitFor(`!!document.querySelector('[data-testid="autofill-agent-instruction"]') && !!document.querySelector('[data-testid="autofill-agent-target-${priority}"]')`, 5000)
      const typed = await setInput('[data-testid="autofill-agent-instruction"]', '한 문장으로 요약하고, 급하면 우선순위를 높음으로')
      await clickSelector(`[data-testid="autofill-agent-target-${priority}"]`)
      const ticked = await waitFor(`document.querySelector('[data-testid="autofill-agent-target-${priority}"]')?.checked === true`, 3000)
      const triggers = await evaluate(`[...document.querySelectorAll('[data-testid="autofill-trigger"] [role="radio"]')].map((b) => b.textContent)`)
      await clickSelector('[data-testid="autofill-save"]')
      const stored = await waitStored((s) => s?.kind === 'agent')
      const headMark = await waitFor(`document.querySelector('th[data-property-id="${host}"] [data-testid="db-column-ai"]')?.getAttribute('title') === 'AI 자동 채우기: 에이전트'`, 10000)
      check('★ 패널의 방식 "에이전트" — 지시 · 함께 채울 속성 고르기 · 언제에 "예약" 까지 넷 · 켜면 서버 설정 kind agent · 대상 [우선순위] · 머리 ✦("AI 자동 채우기: 에이전트")',
        opened && JSON.stringify(modes) === JSON.stringify([['기본', 'true'], ['✦ 에이전트', 'false']]) && fields && typed && ticked
          && JSON.stringify(triggers) === JSON.stringify(['수동', '페이지를 만들 때', '페이지를 고칠 때', '예약'])
          && stored?.kind === 'agent' && JSON.stringify(stored?.targets) === JSON.stringify([priority]) && stored?.instruction === '한 문장으로 요약하고, 급하면 우선순위를 높음으로'
          && stored?.daily_cap === 50 && headMark,
        JSON.stringify({ opened, modes, fields, typed, ticked, triggers, stored, headMark }))

      // ② 칸의 단추 한 번 → 두 칸이 함께(요약 · 우선순위 "높음") · ✦ 둘 · 공급자 한 번 · 응답(예약) 하나
      const callsBefore = fakeAi.requests.length
      const button = await waitFor(`!!document.querySelector(${JSON.stringify(`${cellSel(r1, host)} [data-testid="db-cell-autofill"]`)})`, 10000)
      await clickSelector(`${cellSel(r1, host)} [data-testid="db-cell-autofill"]`)
      const both = await waitFor(`(document.querySelector(${JSON.stringify(cellSel(r1, host))})?.textContent ?? '').includes('에이전트(요약): 결제 오류')
          && (document.querySelector(${JSON.stringify(cellSel(r1, priority))})?.textContent ?? '').includes('높음')
          && !!document.querySelector(${JSON.stringify(`${cellSel(r1, host)} [data-testid="db-cell-ai-mark"]`)})
          && !!document.querySelector(${JSON.stringify(`${cellSel(r1, priority)} [data-testid="db-cell-ai-mark"]`)})`, 15000)
      const usage = await dbQuery(`SELECT feature, page_id FROM ai_usage WHERE workspace_id = $1`, [ws])
      const cells = await dbQuery(`SELECT property_id, filled_by FROM page_property_value WHERE page_id = $1 AND property_id = ANY($2::text[]) ORDER BY property_id`, [r1, [host, priority]])
      check('★ 칸의 단추 한 번 — 요약 · 우선순위("높음")가 함께 채워지고 ✦ 둘 · 공급자 한 번 · 응답(예약) 하나 · 두 칸 모두 filled_by ai',
        button && both && fakeAi.requests.length === callsBefore + 1 && usage.length === 1 && usage[0].feature === 'autofill' && usage[0].page_id === r1
          && cells.length === 2 && cells.every((c) => c.filled_by === 'ai') && (await hasMark(r1, host)) && (await hasMark(r1, priority)),
        JSON.stringify({ button, both, host: await cellText(r1, host), priority: await cellText(r1, priority), calls: fakeAi.requests.length - callsBefore, usage, cells }))

      // ③ "페이지를 고칠 때" 로 저장 → 일시정지 → 메모를 고쳐도 묶음이 쌓이지 않는다 · 활동에 수동 실행(채움) · 멈춘 까닭
      check('전제 — 패널을 다시 연다', await openPanel())
      await waitFor(`document.querySelector('[data-testid="autofill-mode-agent"]')?.getAttribute('aria-checked') === 'true'`, 5000)
      await clickSelector('[data-testid="autofill-trigger-edit"]')
      await waitFor(`document.querySelector('[data-testid="autofill-trigger-edit"]')?.getAttribute('aria-checked') === 'true'`, 3000)
      await clickSelector('[data-testid="autofill-save"]')
      const editStored = await waitStored((s) => s?.trigger === 'edit')
      check('전제 — 설정이 trigger edit 로 바뀌었다(대상 · 지시는 그대로)', editStored?.trigger === 'edit' && JSON.stringify(editStored?.targets) === JSON.stringify([priority]), JSON.stringify(editStored))
      check('전제 — 패널을 또 연다', await openPanel())
      const pauseShown = await waitFor(`document.querySelector('[data-testid="autofill-pause"]')?.textContent === '일시정지'`, 10000)
      await clickSelector('[data-testid="autofill-pause"]')
      const resumeShown = await waitFor(`document.querySelector('[data-testid="autofill-pause"]')?.textContent === '다시 시작'`, 10000)
      const anchor = (await dbQuery(`SELECT enabled, disabled_reason FROM automation WHERE kind = 'ai_autofill' AND host_property_id = $1`, [host]))[0] ?? null
      const edited = await rowMod.updateCells(bossCtx, r1, { cells: [{ propertyId: memo, value: { type: 'rich_text', rich_text: [textRun('고객에게 연락함')] } }] })
      const queued = await eventsOf(r1)
      const activity = await evaluate(`(() => {
          const items = [...document.querySelectorAll('[data-testid="autofill-activity-item"]')]
          return { n: items.length, first: items[0]?.textContent ?? null, origin: items[0]?.dataset.origin ?? null, status: items[0]?.dataset.status ?? null,
            warning: document.querySelector('[data-testid="autofill-status-warning"]')?.textContent ?? null }
        })()`)
      check('★ 일시정지 — 단추가 "다시 시작" 으로 · 닻이 paused 로 꺼진다 · 메모를 고쳐도 묶음이 쌓이지 않는다 · 활동의 첫 줄은 수동 실행(채움) · 멈춘 까닭을 말한다',
        pauseShown && resumeShown && anchor?.enabled === false && anchor?.disabled_reason === 'paused' && edited.ok && queued === 0
          && activity.n === 1 && activity.origin === 'user' && activity.status === 'success' && String(activity.first).includes('수동') && String(activity.first).endsWith('채움')
          && String(activity.warning).startsWith('자동 실행을 멈췄습니다'),
        JSON.stringify({ pauseShown, resumeShown, anchor, edited: edited.ok, queued, activity }))

      // ④ 다크 · 375px — 패널(방식 · 언제 · 활동)이 화면 안 · 어두운 바탕 · 페이지가 가로로 흐르지 않는다
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      check('전제 — 폰 폭에서 표가 그려졌다', await openDb())
      await evaluate(`(() => { document.documentElement.dataset.theme = 'dark'; return true })()`)
      const phoneOpened = await openPanel()
      await waitFor(`!!document.querySelector('[data-testid="autofill-activity-item"]')`, 10000)
      const phone = await evaluate(`(() => {
          const panel = document.querySelector('[data-testid="db-column-menu-panel"]')
          const r = panel?.getBoundingClientRect()
          const bg = panel ? getComputedStyle(panel).backgroundColor : ''
          const rgb = (bg.match(/\\d+(\\.\\d+)?/g) ?? []).slice(0, 3).map(Number)
          const inside = (el) => { const b = el?.getBoundingClientRect(); return !!b && b.left >= (r?.left ?? 0) - 0.5 && b.right <= (r?.right ?? 0) + 0.5 }
          const radios = [...document.querySelectorAll('[data-testid="autofill-mode"] [role="radio"], [data-testid="autofill-trigger"] [role="radio"]')]
          return { left: r?.left ?? null, right: r?.right ?? null, width: innerWidth, bg, dark: rgb.length === 3 && rgb.every((c) => c < 90),
            radios: radios.length, radiosInside: radios.every(inside),
            activityInside: inside(document.querySelector('[data-testid="autofill-activity"]')),
            instructionInside: inside(document.querySelector('[data-testid="autofill-agent-instruction"]')),
            agent: document.querySelector('[data-testid="autofill-mode-agent"]')?.getAttribute('aria-checked') ?? null,
            theme: document.documentElement.dataset.theme,
            pageScroll: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth }
        })()`)
      check('★ 다크 · 375px — 패널이 화면 안 · 바탕이 어둡다 · 방식 둘 · 언제 넷이 패널 안 · 지시 · 활동이 패널 안 · 가로로 흐르지 않는다',
        phoneOpened && phone.left >= 0 && phone.right <= phone.width + 0.5 && phone.dark && phone.radios === 6 && phone.radiosInside
          && phone.activityInside && phone.instructionInside && phone.agent === 'true' && phone.theme === 'dark' && phone.pageScroll <= 1,
        JSON.stringify(phone))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
