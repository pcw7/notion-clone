import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, joinAs, json, key, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 채팅 — 대화 검색 · 고정 · 페이지로 (QA-3 · F-10-17)')) { try {
    // 정본 §3.10 [보강 QA-0] ⑩ [QA-3]. 이 절이 만든 워크스페이스에서 멤버 한 사람이 묻는다. 공급자는 러너의 가짜 — `가짜 답: <질문>` 이라 질문에
    // `[1]` 을 넣으면 [1] 을 인용한 답이 된다. ① 대화 둘 → 찾기 칸에 둘째 대화의 둘째 턴에만 있는 한국어 두 글자를 치면 그 대화 하나만 · 찾은
    // 말을 칠한 한 줄 · 누르면 그 대화가 열린다 ② 먼저 만든 대화를 행의 "고정" 으로 → 고정 칸의 맨 위(다시 불러도) · 머리의 단추가 눌려 있다
    // ③ 답의 "페이지로 저장" → 개인 페이지 → 새 페이지가 열려 답의 글과 인용 링크([1] → 그 블록)가 보이고, 그 링크를 따라가면 출처 페이지의
    // 그 블록이 골라져 있다 ④ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접) — 찾기 칸 · 고정 칸 · 저장 패널이 화면 안 · 칠한 말 · 패널의 색이
    // 바뀐다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 브라우저 세션 · 화면을 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`QA-3 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `QA-3 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const mate = await joinAs(ws, await createUser(`QA-3 멤버 ${stamp}`), 'member')
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    if (on.status !== 200) throw new Error(`AI 를 켜지 못했다: ${on.status}`)
    const word = `두리안${stamp}`
    const hit = randomUUID()
    const planTitle = `두리안 계획 ${stamp}`
    const plan = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title: planTitle }) })).json()).page.id
    const planSaved = await savePageBody(bossCtx, plan, {
      blocks: [
        { id: hit, type: 'paragraph', title: [textRun(`${word} 출시는 금요일`)], properties: {}, format: {}, children: [] },
        ...Array.from({ length: 40 }, (_, i) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(`채움 줄 ${i}`)], properties: {}, format: {}, children: [] })),
      ],
    })
    if (!planSaved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(planSaved)}`)

    const AI_URL = `${BASE}/w/${ws}/ai`
    const rowsOf = (list) => evaluate(`[...document.querySelectorAll('[data-testid="${list}"] [data-testid="ai-chat-session"]')].map((li) => li.dataset.sessionId)`)
    const firstRow = () => evaluate(`document.querySelector('[data-testid="ai-chat-session"]')?.dataset.sessionId ?? null`)
    const searchFor = async (q) => {
      await clickSelector('[data-testid="ai-chat-search"]')
      await evaluate(`(() => { const e = document.querySelector('[data-testid="ai-chat-search"]'); e.select() })()`)
      await typeText(q)
      await waitFor(`document.querySelector('[data-testid="ai-chat-search-results"]')?.getAttribute('aria-busy') === 'false'`, 8000)
      return evaluate(`[...document.querySelectorAll('[data-testid="ai-chat-search-result"]')].map((b) => ({ id: b.dataset.sessionId,
          marks: [...b.querySelectorAll('[data-testid="ai-chat-search-mark"]')].map((m) => m.textContent),
          snippet: b.querySelector('[data-testid="ai-chat-search-snippet"]')?.textContent ?? null }))`)
    }
    const latestSession = async () => (await dbQuery(`SELECT id FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]?.id

    try {
      await browseAs(mate.token)

      // ① 대화 둘 — A: 인용이 있는 답 · B: 둘째 턴에만 "결재" → 찾기 칸에 "결재"(한국어 두 글자) → B 하나만 · 칠한 말 · 누르면 B 가 열린다
      await send('Page.navigate', { url: AI_URL })
      await chatReady()
      const qA = `[1] ${word} 출시는?`
      await askChat(qA)
      await chatSettled(1)
      const chatA = await latestSession()
      await clickSelector('[data-testid="ai-chat-new"]')
      await askChat('키위 일정')
      await chatSettled(1)
      const chatB = await latestSession()
      await askChat(`결재${stamp} 서류는 어디에 두나요`)
      await chatSettled(2)
      const found = await searchFor('결재')
      check('★ 찾기 — 둘째 턴에만 있는 한국어 두 글자로 그 대화 하나만(제목이 아니라 글에서) · 걸린 줄에 칠한 말',
        found.length === 1 && found[0].id === chatB && found[0].snippet?.includes(`결재${stamp}`) && found[0].marks.length > 0 && found[0].marks.every((m) => m === '결재'),
        JSON.stringify({ found, chatA, chatB }))
      const byTitle = await searchFor(word)
      check('찾기 — 제목의 낱말로는 그 낱말이 제목인 대화 하나만', byTitle.length === 1 && byTitle[0].id === chatA, JSON.stringify(byTitle))
      await searchFor('결재')
      await clickSelector(`[data-testid="ai-chat-search-result"][data-session-id="${chatB}"]`)
      const openedB = await waitFor(`location.search === '?s=${chatB}' && document.querySelector('[data-testid="ai-chat-title"]')?.textContent === '키위 일정'`, 8000)
      check('찾은 대화를 누르면 그 대화가 열린다', openedB, await evaluate('location.search'))
      await clickSelector('[data-testid="ai-chat-search"]')
      await key('Escape')
      await waitFor(`!document.querySelector('[data-testid="ai-chat-search-results"]') && !!document.querySelector('[data-testid="ai-chat-sessions"]')`, 3000)

      // ② 고정 — 먼저 만든 A 를 행의 "고정" 으로 → 고정 칸의 맨 위 · 다시 불러도 · A 를 열면 머리의 단추가 눌려 있다
      const beforePin = await rowsOf('ai-chat-sessions')
      await clickSelector(`[data-testid="ai-chat-session"][data-session-id="${chatA}"] [data-testid="ai-chat-pin"]`)
      const pinnedUi = await waitFor(`document.querySelector('[data-testid="ai-chat-pinned"] [data-testid="ai-chat-session"]')?.dataset.sessionId === '${chatA}'`, 8000)
      check('★ 고정 — 행의 "고정" 을 누르면 그 대화가 고정 칸으로(맨 위) · 최근 칸에서는 빠진다',
        pinnedUi && JSON.stringify(beforePin) === JSON.stringify([chatB, chatA]) && (await firstRow()) === chatA && JSON.stringify(await rowsOf('ai-chat-sessions')) === JSON.stringify([chatB]),
        JSON.stringify({ beforePin, pinned: await rowsOf('ai-chat-pinned'), recent: await rowsOf('ai-chat-sessions') }))
      await send('Page.navigate', { url: `${AI_URL}?s=${chatA}` })
      await chatReady()
      await chatSettled(1)
      const headerPressed = await evaluate(`document.querySelector('[data-testid="ai-chat-header-pin"]')?.getAttribute('aria-pressed')`)
      check('고정 — 다시 불러도 고정 칸의 맨 위 · 그 대화를 열면 머리의 고정 단추가 눌려 있다',
        (await firstRow()) === chatA && JSON.stringify(await rowsOf('ai-chat-pinned')) === JSON.stringify([chatA]) && headerPressed === 'true',
        JSON.stringify({ first: await firstRow(), headerPressed }))

      // ③ 답의 "페이지로 저장" → 개인 페이지 → 새 페이지가 열린다(답의 글 · [1] 이 그 블록의 링크) → 링크를 따라가면 그 블록이 골라져 있다
      await clickSelector('[data-testid="ai-chat-message"][data-role="assistant"] [data-testid="ai-chat-save-page"]')
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-save-panel"]')`, 3000)
      await clickSelector('[data-testid="ai-chat-save-private"]')
      const landed = await waitFor(`/^\\/w\\/${ws}\\/[0-9a-f-]{36}$/.test(location.pathname)`, 15000)
      const newPage = (await evaluate('location.pathname')).split('/').pop()
      const citeHref = `/w/${ws}/${plan}#${hit}`
      const shown = await waitFor(`(() => { const ed = document.querySelector('.blk-editor'); return !!ed && ed.textContent.includes(${JSON.stringify(`가짜 답: ${qA}`)})
          && !!ed.querySelector('a[href="${citeHref}"]') })()`, 15000)
      const link = await evaluate(`(() => { const a = document.querySelector('.blk-editor a[href="${citeHref}"]'); return a ? { text: a.textContent, href: a.getAttribute('href') } : null })()`)
      const rowOfNew = (await dbQuery(`SELECT parent_type, owner_user_id, properties->'title' AS title FROM block WHERE id = $1`, [newPage]))[0]
      check('★ 페이지로 저장 — 새 개인 페이지가 열려 답의 글이 보이고 [1] 이 그 출처 블록의 링크다(제목 = 대화 제목)',
        landed && shown && link?.text === '[1]' && rowOfNew?.parent_type === 'workspace' && rowOfNew?.owner_user_id === mate.userId
          && JSON.stringify(rowOfNew?.title ?? '').includes(word),
        JSON.stringify({ landed, shown, link, rowOfNew, at: await evaluate('location.pathname') }))
      await send('Page.navigate', { url: `${BASE}${citeHref}` })
      const followed = await waitFor(`location.pathname === '/w/${ws}/${plan}' && location.hash === '#${hit}'
          && !!document.querySelector('[data-block-id="${hit}"]')?.classList.contains('blk-selected')`, 15000)
      check('★ 새 페이지의 인용 링크를 따라가면 출처 페이지가 열리고 그 블록이 골라져 있다', followed, JSON.stringify(await evaluate(`({ at: location.pathname + location.hash,
          selected: [...document.querySelectorAll('.blk-selected')].map((e) => e.getAttribute('data-block-id')) })`)))

      // ④ 폰 폭(375) · 어두운 테마 — 찾기 칸 · 고정 칸 · 저장 패널이 화면 안(가로 스크롤 없음) · 칠한 말 · 패널 · 눌린 고정 단추의 색이 바뀐다
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${AI_URL}?s=${chatA}` })
      await chatReady()
      await chatSettled(1)
      await clickSelector('[data-testid="ai-chat-message"][data-role="assistant"] [data-testid="ai-chat-save-page"]')
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-save-panel"]')`, 3000)
      const fitsOf = (sel) => evaluate(`(() => { const inner = innerWidth; return { inner, scroll: document.documentElement.scrollWidth,
          all: [...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= inner + 1 }) } })()`)
      const colorOf = (sel, theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const e = document.querySelector(${JSON.stringify(sel)}); const s = e ? getComputedStyle(e) : null
          const out = s ? { color: s.color, background: s.backgroundColor, border: s.borderTopColor } : null
          if (was === undefined) delete root.dataset.theme; else root.dataset.theme = was; return out })()`)
      const panelFits = await fitsOf('[data-testid="ai-chat-save-panel"], [data-testid="ai-chat-save-private"], [data-testid="ai-chat-pinned"], [data-testid="ai-chat-header-pin"]')
      const panelLight = await colorOf('[data-testid="ai-chat-save-panel"]', 'light')
      const panelDark = await colorOf('[data-testid="ai-chat-save-panel"]', 'dark')
      const pinLight = await colorOf('[data-testid="ai-chat-header-pin"]', 'light')
      const pinDark = await colorOf('[data-testid="ai-chat-header-pin"]', 'dark')
      await searchFor('결재')
      const searchFits = await fitsOf('[data-testid="ai-chat-search"], [data-testid="ai-chat-search-result"]')
      const markLight = await colorOf('[data-testid="ai-chat-search-mark"]', 'light')
      const markDark = await colorOf('[data-testid="ai-chat-search-mark"]', 'dark')
      const allIn = (f) => f.scroll <= f.inner + 1 && f.all.length > 0 && f.all.every(Boolean)
      check('★ 폰 폭(375) — 찾기 칸 · 결과 · 고정 칸 · 저장 패널 · 머리의 고정 단추가 화면 안(가로 스크롤 없음) · 어두운 테마에서 칠한 말 · 저장 패널 · 눌린 고정 단추의 색이 바뀐다',
        allIn(panelFits) && allIn(searchFits) && panelLight !== null && panelLight.background !== panelDark?.background && panelLight.border !== panelDark?.border
          && markLight !== null && markLight.background !== markDark?.background && pinLight !== null && pinLight.color !== pinDark?.color,
        JSON.stringify({ panelFits, searchFits, panelLight, panelDark, markLight, markDark, pinLight, pinDark }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
