import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, fakeAi, joinAs, json, key, must, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, src, textRun, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 자동 채우기 — 설정 · 수동 (AF-1 · F-10-05)')) { try {
    // 정본 §3.10 [보강 AF-0] · 10 F-10-05. 이 절이 만든 Free 워크스페이스(체험 20)의 표 하나(제목 + 텍스트 속성 "요약" · 행 셋)에서 한다. 공급자는
    // 러너가 띄운 가짜 — 자동 채우기면 `요약: <제목> / <본문 첫 줄>` · 0.06초마다 한 조각. 속성 메뉴 → "AI 자동 채우기" → 요약으로 켠다(머리에 ✦) →
    // 한 칸 "AI 로 채우기"(값 · ✦ "AI 로 채움" · 응답 하나) → "모든 행 채우기"(빈 칸만 · 진행 → 끝의 한 줄 · 채운 칸에 ✦) → 남은 응답 둘로 만든 한도
    // (체험 몫을 미리 쓴 줄)에서 "2행 채움 · 2행 남음 — 한도 도달" → 다크 · 375px 에서 패널이 화면 안. 끝에 브라우저 세션 · 화면 크기를 되돌린다.
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const dbMod = await import(src('database/database.ts'))
    const propMod = await import(src('database/property.ts'))
    const schemaMod = await import(src('database/property-schema.ts'))
    const rowMod = await import(src('database/row.ts'))
    const { aiQuotaViewFor } = await import(src('ai/usage.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`자동 채우기의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `자동 채우기 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const db = must(await dbMod.createDatabase(bossCtx, { name: `자동 채우기 표 ${stamp}` }), '표')
    must(await propMod.addProperty(bossCtx, db.dataSourceId, { name: '요약', type: 'rich_text' }), '요약 속성')
    const props = must(await schemaMod.getSchema(bossCtx, db.dataSourceId), '스키마').properties
    const titleId = props.find((p) => p.type === 'title').id
    const ai = props.find((p) => p.name === '요약').id
    const mkRow = async (title, body) => {
      const id = must(await rowMod.createRow(bossCtx, db.dataSourceId, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] }), '행').id
      if (body !== undefined) {
        const saved = await savePageBody(bossCtx, id, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun(body)], properties: {}, format: {}, children: [] }] })
        if (!saved.ok) throw new Error(`행 본문 준비 실패: ${JSON.stringify(saved)}`)
      }
      return id
    }
    const r1 = await mkRow('출시 계획', '결정: 화요일에 낸다')
    const r2 = await mkRow('디자인 검토')
    const r3 = await mkRow('고객 인터뷰')
    const cellSel = (row) => `tr[data-row-id="${row}"] td[data-property-id="${ai}"]`
    const cellText = (row) => evaluate(`document.querySelector(${JSON.stringify(cellSel(row))})?.textContent ?? null`)
    const hasMark = (row) => evaluate(`!!document.querySelector(${JSON.stringify(`${cellSel(row)} [data-testid="db-cell-ai-mark"]`)})`)
    const openDb = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/db/${db.id}` })
      return waitFor(`!!document.querySelector(${JSON.stringify(cellSel(r1))})`, 15000)
    }
    // 머리 메뉴 단추는 하이드레이션 전에 누르면 버려진다 — 항목이 설 때까지 다시 누른다(열린 메뉴에서는 항목이 곧바로 선다)
    const openPanel = async () => {
      if (!(await clickUntil(`th[data-property-id="${ai}"] [data-testid="db-column-menu"]`, `!!document.querySelector('[data-testid="db-column-autofill"]')`))) return false
      await clickSelector('[data-testid="db-column-autofill"]')
      return waitFor(`!!document.querySelector('[data-testid="autofill-panel"]')`, 10000)
    }
    const resultText = () => evaluate(`document.querySelector('[data-testid="autofill-result"]')?.textContent ?? null`)

    try {
      const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))
      await browseAs(boss.token)
      check('전제 — 표가 그려졌다', await openDb())

      // ① 속성 메뉴 → AI 자동 채우기 → 요약으로 켠다 → 머리에 ✦ · 칸에 단추
      const opened = await openPanel()
      const defaults = await evaluate(`(() => ({
          kinds: [...document.querySelectorAll('[data-testid="autofill-panel"] [role="radiogroup"][aria-label="채우는 방식"] [role="radio"]')].map((b) => [b.textContent, b.getAttribute('aria-checked')]),
          save: document.querySelector('[data-testid="autofill-save"]')?.textContent ?? null,
          bulk: !!document.querySelector('[data-testid="autofill-bulk"]'),
        }))()`)
      await clickSelector('[data-testid="autofill-save"]')
      const marked = await waitFor(`document.querySelector('th[data-property-id="${ai}"] [data-testid="db-column-ai"]')?.getAttribute('title') === 'AI 자동 채우기: 요약'
          && !!document.querySelector(${JSON.stringify(`${cellSel(r1)} [data-testid="db-cell-autofill"]`)})`, 10000)
      const stored = (await dbQuery(`SELECT config FROM property WHERE id = $1`, [ai]))[0]?.config?.ai_autofill ?? null
      check('★ 속성 메뉴 → "AI 자동 채우기" — 종류 넷(요약이 기본) · 켜기 → 머리에 ✦("AI 자동 채우기: 요약") · 칸에 단추 · 서버의 속성 config',
        opened && JSON.stringify(defaults.kinds) === JSON.stringify([['요약', 'true'], ['번역', 'false'], ['핵심 정보', 'false'], ['직접 지시', 'false']])
          && defaults.save === '켜기' && defaults.bulk === false && marked && stored?.kind === 'summary' && stored?.set_by === boss.userId,
        JSON.stringify({ opened, defaults, marked, stored }))

      // ② 한 칸 — AI 로 채우기 → 값 · ✦ · 응답 하나(기능 autofill · 그 행)
      const callsBefore = fakeAi.requests.length
      await clickSelector(`${cellSel(r1)} [data-testid="db-cell-autofill"]`)
      const filledOne = await waitFor(`(document.querySelector(${JSON.stringify(cellSel(r1))})?.textContent ?? '') === '요약: 출시 계획 / 결정: 화요일에 낸다'
          && !!document.querySelector(${JSON.stringify(`${cellSel(r1)} [data-testid="db-cell-ai-mark"]`)})`, 10000)
      const oneUsage = await dbQuery(`SELECT feature, status, page_id FROM ai_usage WHERE workspace_id = $1`, [ws])
      const oneCell = (await dbQuery(`SELECT filled_by FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [r1, ai]))[0]?.filled_by ?? null
      const sentOne = fakeAi.requests.slice(callsBefore).map((r) => (r.body.messages ?? []).map((m) => m.content).join('\n'))
      check('★ 한 칸 "AI 로 채우기" — 값이 칸에 · ✦("AI 로 채움") · 서버의 칸은 filled_by ai · 응답 하나(autofill · 그 행) · 보낸 것은 그 행뿐',
        filledOne && oneCell === 'ai' && oneUsage.length === 1 && oneUsage[0].feature === 'autofill' && oneUsage[0].status === 'completed' && oneUsage[0].page_id === r1
          && sentOne.length === 1 && sentOne[0].includes('Title: 출시 계획') && !sentOne[0].includes('디자인 검토') && !sentOne[0].includes('고객 인터뷰'),
        JSON.stringify({ filledOne, text: await cellText(r1), oneCell, oneUsage, sentOne }))

      // ③ 모든 행 채우기 — 빈 칸만 · 진행이 선다 → 끝의 한 줄 · 채운 칸에 ✦
      check('전제 — 패널을 다시 연다(모든 행 채우기가 선다)', (await openPanel()) && (await waitFor(`!!document.querySelector('[data-testid="autofill-run-all"]')`, 5000)))
      await evaluate(`(() => {
          window.__autofillSeen = []
          new MutationObserver(() => {
            const t = document.querySelector('[data-testid="autofill-progress-text"]')?.textContent
            if (t && document.querySelector('[data-testid="autofill-cancel"]')) window.__autofillSeen.push(t)
          }).observe(document.body, { subtree: true, childList: true, characterData: true })
        })()`)
      const onlyEmpty = await evaluate(`document.querySelector('[data-testid="autofill-only-empty"]')?.checked ?? null`)
      await clickSelector('[data-testid="autofill-run-all"]')
      const bulkDone = await waitFor(`(document.querySelector('[data-testid="autofill-result"]')?.textContent ?? '') !== ''`, 15000)
      const bulkText = await resultText()
      const seen = await evaluate('window.__autofillSeen')
      const marks = [await hasMark(r2), await hasMark(r3)]
      const texts = [await cellText(r2), await cellText(r3)]
      check('★ "모든 행 채우기"(빈 칸만이 기본) — 도는 동안 진행 · 멈추기가 서고 · 끝의 한 줄 "2행 채움 · 1행 건너뜀 — 끝났습니다." · 채운 칸이 곧바로 서고 ✦',
        onlyEmpty === true && bulkDone && bulkText === '2행 채움 · 1행 건너뜀 — 끝났습니다.' && seen.length >= 1 && seen.some((t) => t.includes('/ 3행'))
          && marks.every(Boolean) && texts[0] === '요약: 디자인 검토' && texts[1] === '요약: 고객 인터뷰',
        JSON.stringify({ onlyEmpty, bulkDone, bulkText, seen: seen.slice(-3), marks, texts }))

      // ④ 한도 — 행 넷을 더하고 남은 응답을 둘로 만든다(체험 몫을 미리 쓴 줄) → 둘을 채우고 멈춘다
      for (let i = 1; i <= 4; i += 1) await mkRow(`추가 행 ${i}`)
      const left = (await aiQuotaViewFor(ws)).remaining
      await dbQuery(
        `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
           SELECT gen_random_uuid(), $1, $2, 'ask', 'completed', 'trial', 'seed', now(), now() FROM generate_series(1, $3::int)`,
        [ws, boss.userId, left - 2],
      )
      await clickSelector('[data-testid="autofill-run-all"]')
      const limitDone = await waitFor(`(document.querySelector('[data-testid="autofill-result"]')?.textContent ?? '').includes('한도 도달')`, 15000)
      const limitText = await resultText()
      const autofills = (await dbQuery(`SELECT count(*)::int AS n FROM ai_usage WHERE workspace_id = $1 AND feature = 'autofill' AND status <> 'failed'`, [ws]))[0].n
      const run = (await dbQuery(`SELECT status, rows_total, rows_filled, rows_skipped, error FROM automation_run WHERE workspace_id = $1 AND run_kind = 'ai_autofill' ORDER BY started_at DESC LIMIT 1`, [ws]))[0]
      check('★ 한도 — 남은 응답 둘이면 둘을 채우고 멈춘다: "2행 채움 · 3행 건너뜀 · 2행 남음 — 한도 도달. 체험 응답을 모두 썼습니다 …" · 실행 기록 partial(limit)',
        left !== null && limitDone && String(limitText).startsWith('2행 채움 · 3행 건너뜀 · 2행 남음 — 한도 도달.') && String(limitText).includes('체험 응답을 모두 썼습니다')
          && autofills === 5 && run?.status === 'partial' && run.rows_total === 7 && run.rows_filled === 2 && run.rows_skipped === 3 && run.error?.reason === 'limit',
        JSON.stringify({ left, limitDone, limitText, autofills, run }))

      // ⑤ 다크 · 375px — 패널이 화면 안 · 어두운 바탕 · 페이지가 가로로 흐르지 않는다
      await key('Escape')
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      check('전제 — 폰 폭에서 표가 그려졌다', await openDb())
      await evaluate(`(() => { document.documentElement.dataset.theme = 'dark'; return true })()`)
      const phoneOpened = await openPanel()
      const phone = await evaluate(`(() => {
          const panel = document.querySelector('[data-testid="db-column-menu-panel"]')
          const r = panel?.getBoundingClientRect()
          const bg = panel ? getComputedStyle(panel).backgroundColor : ''
          const rgb = (bg.match(/\\d+(\\.\\d+)?/g) ?? []).slice(0, 3).map(Number)
          const inner = document.querySelector('[data-testid="autofill-panel"]')
          const ink = inner ? getComputedStyle(inner).color : null
          return { left: r?.left ?? null, right: r?.right ?? null, width: innerWidth, bg, dark: rgb.length === 3 && rgb.every((c) => c < 90), ink,
            pageScroll: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
            mark: !!document.querySelector(${JSON.stringify(`${cellSel(r1)} [data-testid="db-cell-ai-mark"]`)}) }
        })()`)
      check('★ 다크 · 375px — 패널이 화면 안(좌우) · 바탕이 어둡다 · 페이지가 가로로 흐르지 않는다 · 칸의 ✦ 가 그대로',
        phoneOpened && phone.left >= 0 && phone.right <= phone.width + 0.5 && phone.dark && phone.pageScroll <= 1 && phone.mark,
        JSON.stringify(phone))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
