import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, joinAs, json, key, must, resolveSessionContext, savePageBody,
    sectionIf, sectionThrew, send, session, src, textRun, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 자동 채우기 — 선택 · 숫자 · 날짜 (AF-3 · F-10-05)')) { try {
    // 정본 §3.10 [보강 AF-0] [AF-3]. 이 절이 만든 워크스페이스의 표 하나(제목 + 선택 "분류"(버그 · 기능 · 문의) · 숫자 "견적" · 날짜 "마감")에서
    // 한다 — 공급자는 러너가 띄운 가짜(값을 고르는 칸이면 페이지에 이름이 든 옵션 · 첫 수 · 첫 YYYY-MM-DD). 선택의 메뉴 → "AI 자동 채우기" →
    // 종류는 "분류 · 직접 지시" 둘뿐 → 분류로 켠다(머리 ✦) → 칸의 "AI 로 채우기" → 있는 옵션 "버그" 칩 + ✦ · 옵션은 셋 그대로. 숫자 · 날짜는
    // "핵심 정보 · 직접 지시" → 켜고 채우면 120000 · 2026년 3월 15일 + ✦ · 서버의 값은 화면이 쓰는 모양. 다크 · 375px 에서 패널이 화면 안 ·
    // 칸의 ✦ 셋이 그대로(data-theme 을 박는다). 끝에 브라우저 세션 · 화면 크기를 되돌린다.
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const dbMod = await import(src('database/database.ts'))
    const propMod = await import(src('database/property.ts'))
    const schemaMod = await import(src('database/property-schema.ts'))
    const optionMod = await import(src('database/property-options.ts'))
    const rowMod = await import(src('database/row.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`값 채우기의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `값 채우기 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const db = must(await dbMod.createDatabase(bossCtx, { name: `값 채우기 표 ${stamp}` }), '표')
    for (const [name, type] of [['분류', 'select'], ['견적', 'number'], ['마감', 'date']]) must(await propMod.addProperty(bossCtx, db.dataSourceId, { name, type }), name)
    const props = must(await schemaMod.getSchema(bossCtx, db.dataSourceId), '스키마').properties
    const titleId = props.find((p) => p.type === 'title').id
    const kindId = props.find((p) => p.name === '분류').id
    const amountId = props.find((p) => p.name === '견적').id
    const dueId = props.find((p) => p.name === '마감').id
    const opt = {}
    for (const name of ['버그', '기능', '문의']) opt[name] = must(await optionMod.addSelectOption(bossCtx, db.dataSourceId, kindId, { name }), name).option.id
    const row = must(await rowMod.createRow(bossCtx, db.dataSourceId, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('결제 버그 신고')] } }] }), '행').id
    const saved = await savePageBody(bossCtx, row, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('마감 2026-03-15 · 견적 120000')], properties: {}, format: {}, children: [] }] })
    if (!saved.ok) throw new Error(`행 본문 준비 실패: ${JSON.stringify(saved)}`)
    const cellSel = (prop) => `tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
    const cellText = (prop) => evaluate(`document.querySelector(${JSON.stringify(cellSel(prop))})?.textContent ?? null`)
    const hasMark = (prop) => evaluate(`!!document.querySelector(${JSON.stringify(`${cellSel(prop)} [data-testid="db-cell-ai-mark"]`)})`)
    const openDb = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/db/${db.id}` })
      return waitFor(`!!document.querySelector(${JSON.stringify(cellSel(kindId))})`, 15000)
    }
    const openPanel = async (prop) => {
      if (!(await clickUntil(`th[data-property-id="${prop}"] [data-testid="db-column-menu"]`, `!!document.querySelector('[data-testid="db-column-autofill"]')`))) return false
      await clickSelector('[data-testid="db-column-autofill"]')
      return waitFor(`!!document.querySelector('[data-testid="autofill-panel"]')`, 10000)
    }
    const kindsShown = () => evaluate(`[...document.querySelectorAll('[data-testid="autofill-panel"] [role="radiogroup"][aria-label="채우는 방식"] [role="radio"]')].map((b) => [b.textContent, b.getAttribute('aria-checked')])`)
    /** 패널을 열어 기본 종류로 켠다 → 머리 ✦(제목) · 칸의 단추. 보인 종류를 돌려준다. */
    const turnOn = async (prop, title) => {
      const opened = await openPanel(prop)
      const kinds = await kindsShown()
      const hint = await evaluate(`document.querySelector('[data-testid="autofill-kind-hint"]')?.textContent ?? null`)
      await clickSelector('[data-testid="autofill-save"]')
      const marked = await waitFor(`document.querySelector('th[data-property-id="${prop}"] [data-testid="db-column-ai"]')?.getAttribute('title') === ${JSON.stringify(title)}
          && !!document.querySelector(${JSON.stringify(`${cellSel(prop)} [data-testid="db-cell-autofill"]`)})`, 10000)
      return { opened, kinds, hint, marked }
    }

    try {
      const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))
      await browseAs(boss.token)
      check('전제 — 표가 그려졌다', await openDb())

      // ① 선택 — 종류는 분류 · 직접 지시 둘 → 분류로 켠다 → 칸을 채우면 있는 옵션 "버그" 칩 + ✦ · 옵션은 셋 그대로
      const kindOn = await turnOn(kindId, 'AI 자동 채우기: 분류')
      const storedKind = (await dbQuery(`SELECT config FROM property WHERE id = $1`, [kindId]))[0]?.config?.ai_autofill ?? null
      check('★ 선택 속성의 "AI 자동 채우기" — 종류는 "분류 · 직접 지시" 둘(분류가 기본 · 새 옵션은 만들지 않는다는 설명) · 켜기 → 머리 ✦("AI 자동 채우기: 분류") · 칸에 단추',
        kindOn.opened && JSON.stringify(kindOn.kinds) === JSON.stringify([['분류', 'true'], ['직접 지시', 'false']]) && String(kindOn.hint).includes('새 옵션은 만들지 않습니다')
          && kindOn.marked && storedKind?.kind === 'categorize',
        JSON.stringify({ kindOn, storedKind }))
      await clickSelector(`${cellSel(kindId)} [data-testid="db-cell-autofill"]`)
      const chipShown = await waitFor(`(document.querySelector(${JSON.stringify(`${cellSel(kindId)} [data-testid="db-option-chip"]`)})?.textContent ?? '') === '버그'
          && !!document.querySelector(${JSON.stringify(`${cellSel(kindId)} [data-testid="db-cell-ai-mark"]`)})`, 10000)
      const kindCell = (await dbQuery(`SELECT value, filled_by FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [row, kindId]))[0] ?? null
      const optionCount = (await dbQuery(`SELECT count(*)::int AS n FROM select_option WHERE property_id = $1`, [kindId]))[0].n
      check('★ 선택 칸 "AI 로 채우기" — 있는 옵션 "버그" 칩 + ✦("AI 로 채움") · 서버의 값은 그 옵션 id(filled_by ai) · 옵션은 셋 그대로',
        chipShown && kindCell?.value?.select?.id === opt['버그'] && kindCell?.filled_by === 'ai' && optionCount === 3,
        JSON.stringify({ chipShown, text: await cellText(kindId), kindCell, optionCount }))

      // ② 숫자 — 핵심 정보 · 직접 지시 → 채우면 120000 + ✦
      const amountOn = await turnOn(amountId, 'AI 자동 채우기: 핵심 정보')
      await clickSelector(`${cellSel(amountId)} [data-testid="db-cell-autofill"]`)
      const amountShown = await waitFor(`(document.querySelector(${JSON.stringify(cellSel(amountId))})?.textContent ?? '') === '120000'
          && !!document.querySelector(${JSON.stringify(`${cellSel(amountId)} [data-testid="db-cell-ai-mark"]`)})`, 10000)
      const amountCell = (await dbQuery(`SELECT value, filled_by, num_value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [row, amountId]))[0] ?? null
      check('★ 숫자 칸 — 종류는 "핵심 정보 · 직접 지시" · 채우면 120000 + ✦ · 서버의 값 {type:number, number:120000} · 사이드카',
        amountOn.opened && JSON.stringify(amountOn.kinds) === JSON.stringify([['핵심 정보', 'true'], ['직접 지시', 'false']]) && amountOn.marked && amountShown
          && amountCell?.value?.type === 'number' && amountCell.value.number === 120000 && Object.keys(amountCell.value).length === 2 && amountCell?.filled_by === 'ai' && Number(amountCell?.num_value) === 120000,
        JSON.stringify({ amountOn, amountShown, text: await cellText(amountId), amountCell }))

      // ③ 날짜 — 채우면 2026년 3월 15일 + ✦ · 리마인더 종과 함께
      const dueOn = await turnOn(dueId, 'AI 자동 채우기: 핵심 정보')
      await clickSelector(`${cellSel(dueId)} [data-testid="db-cell-autofill"]`)
      const dueShown = await waitFor(`(document.querySelector(${JSON.stringify(cellSel(dueId))})?.textContent ?? '').includes('2026년 3월 15일')
          && !!document.querySelector(${JSON.stringify(`${cellSel(dueId)} [data-testid="db-cell-ai-mark"]`)})`, 10000)
      const dueCell = (await dbQuery(`SELECT value, filled_by FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [row, dueId]))[0] ?? null
      const usage = await dbQuery(`SELECT feature, status FROM ai_usage WHERE workspace_id = $1 ORDER BY created_at`, [ws])
      check('★ 날짜 칸 — 채우면 "2026년 3월 15일" + ✦ · 서버의 값 {type:date, date:{start:2026-03-15}}(날짜만) · 응답은 칸마다 하나(셋 · autofill)',
        // jsonb 는 키 차례를 바꾼다 — 칸마다 본다(날짜만 · 끝 · 시간대 없음)
        dueOn.marked && dueShown && dueCell?.value?.type === 'date' && JSON.stringify(dueCell.value.date) === JSON.stringify({ start: '2026-03-15' }) && dueCell?.filled_by === 'ai'
          && usage.length === 3 && usage.every((u) => u.feature === 'autofill' && u.status === 'completed'),
        JSON.stringify({ dueShown, text: await cellText(dueId), dueCell, usage }))

      // ④ 다크 · 375px — 패널이 화면 안 · 종류 둘이 패널 안 · 칸의 ✦ 셋이 그대로 · 가로로 흐르지 않는다
      await key('Escape')
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      check('전제 — 폰 폭에서 표가 그려졌다', await openDb())
      await evaluate(`(() => { document.documentElement.dataset.theme = 'dark'; return true })()`)
      const marks = [await hasMark(kindId), await hasMark(amountId), await hasMark(dueId)]
      const phoneOpened = await openPanel(kindId)
      const phone = await evaluate(`(() => {
          const panel = document.querySelector('[data-testid="db-column-menu-panel"]')
          const r = panel?.getBoundingClientRect()
          const bg = panel ? getComputedStyle(panel).backgroundColor : ''
          const rgb = (bg.match(/\\d+(\\.\\d+)?/g) ?? []).slice(0, 3).map(Number)
          const radios = [...document.querySelectorAll('[data-testid="autofill-panel"] [role="radiogroup"][aria-label="채우는 방식"] [role="radio"]')].map((b) => b.getBoundingClientRect())
          const mark = document.querySelector(${JSON.stringify(`${cellSel(kindId)} [data-testid="db-cell-ai-mark"]`)})
          // Tailwind 4 의 색은 lab(L …) · oklch(L …) 로 읽힌다 — 밝기 L(lab 0~100 · oklch 0~1)을 본다 · rgb 면 세 값의 평균(0~255)
          const color = mark ? getComputedStyle(mark).color : ''
          const nums = (color.match(/\\d+(\\.\\d+)?/g) ?? []).map(Number)
          const light = color.startsWith('lab(') ? nums[0] > 60
            : color.startsWith('oklch(') || color.startsWith('oklab(') ? nums[0] > 0.6
            : nums.length >= 3 && (nums[0] + nums[1] + nums[2]) / 3 > 140
          return { left: r?.left ?? null, right: r?.right ?? null, width: innerWidth, bg, dark: rgb.length === 3 && rgb.every((c) => c < 90),
            radios: radios.length, radiosInside: radios.every((b) => b.left >= (r?.left ?? 0) - 0.5 && b.right <= (r?.right ?? 0) + 0.5),
            markLight: light, markColor: color,
            theme: document.documentElement.dataset.theme,
            pageScroll: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth }
        })()`)
      check('★ 다크 · 375px — 칸의 ✦ 셋(선택 · 숫자 · 날짜)이 그대로 · ✦ 는 밝은 보라 · 패널이 화면 안 · 바탕이 어둡다 · 종류 둘이 패널 안 · 가로로 흐르지 않는다',
        marks.every(Boolean) && phoneOpened && phone.left >= 0 && phone.right <= phone.width + 0.5 && phone.dark && phone.radios === 2 && phone.radiosInside
          && phone.markLight && phone.theme === 'dark' && phone.pageScroll <= 1,
        JSON.stringify({ marks, phone }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
