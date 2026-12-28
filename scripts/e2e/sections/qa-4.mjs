import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, joinAs, json, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, textOf, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 채팅 — 출처 여러 개 (QA-4 · F-10-06)')) { try {
    // 정본 §3.10 [QA-4]. 이 절이 만든 워크스페이스에서 멤버 한 사람이 묻는다. 공급자는 러너의 가짜 — `가짜 답: <질문>` 이라 질문에 `[1][2]` 를
    // 넣으면 두 번호를 인용한 답이 된다. ① 입력 위의 범위 단추 → 출처 고르기 창 → 페이지 둘을 제목으로 찾아 고른다(칩 둘 · "2 / 10") →
    // "완료" → 단추가 "출처 2개" ② 묻는다 → 답이 고른 두 페이지를 모두 인용한다(고른 차례로 [1] [2]) · 대화가 범위를 남긴다(DB) · 이전 대화의
    // 행에 "출처 2개" ③ 다시 열면 고른 것이 그대로(단추 · 창의 칩) ④ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접) — 단추 · 창 · 칩 · 찾기 칸 ·
    // 행의 표지가 화면 안(가로 스크롤 없음) · 창 · 칩의 색이 바뀐다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 브라우저 세션 · 화면을
    // 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`QA-4 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `QA-4 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const mate = await joinAs(ws, await createUser(`QA-4 멤버 ${stamp}`), 'member')
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    if (on.status !== 200) throw new Error(`AI 를 켜지 못했다: ${on.status}`)
    const word = `망고스틴${stamp}`
    const mkPage = async (title, lines) => {
      const id = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title }) })).json()).page.id
      const saved = await savePageBody(bossCtx, id, { blocks: lines.map((t) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(t)], properties: {}, format: {}, children: [] })) })
      if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
      return id
    }
    const titleA = `망고스틴 가 묶음 ${stamp}`
    const titleB = `망고스틴 나 묶음 ${stamp}`
    const pageA = await mkPage(titleA, [`${word} 가 묶음은 월요일에 낸다`])
    const pageB = await mkPage(titleB, [`${word} 나 묶음은 목요일에 낸다`])
    await mkPage(`망고스틴 바깥 ${stamp}`, [`${word} 바깥 메모`])

    const AI_URL = `${BASE}/w/${ws}/ai`
    const scopeState = () => evaluate(`(() => { const s = document.querySelector('[data-testid="ai-chat-scope"]')
        return s ? { kind: s.dataset.kind, pages: s.dataset.pageIds, count: document.querySelector('[data-testid="ai-chat-scope-count"]')?.textContent ?? null } : null })()`)
    const chipIds = () => evaluate(`[...document.querySelectorAll('[data-testid="ai-chat-scope-chip"]')].map((c) => c.dataset.id)`)
    const openPicker = async () => {
      await clickSelector('[data-testid="ai-chat-scope"]')
      return waitFor(`!!document.querySelector('[data-testid="ai-chat-scope-popover"]')`, 3000)
    }
    const pickPage = async (title, id) => {
      await clickSelector('[data-testid="ai-chat-page-picker-input"]')
      await evaluate(`document.querySelector('[data-testid="ai-chat-page-picker-input"]').select()`)
      await typeText(title)
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-page-picker-option"][data-page-id="${id}"]')`, 8000)
      await clickSelector(`[data-testid="ai-chat-page-picker-option"][data-page-id="${id}"]`)
      return waitFor(`document.querySelector('[data-testid="ai-chat-page-picker-option"][data-page-id="${id}"]')?.dataset.checked === 'true'`, 3000)
    }
    const latestSession = async () => (await dbQuery(`SELECT id FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]?.id

    try {
      await browseAs(mate.token)

      // ① 범위 단추 → 출처 고르기 창 → 페이지 둘 → 칩 둘 · "2 / 10" → "완료" → "출처 2개"
      await send('Page.navigate', { url: AI_URL })
      await chatReady()
      const before = await scopeState()
      const popped = await openPicker()
      const gotA = await pickPage(titleA, pageA)
      const gotB = await pickPage(titleB, pageB)
      const picked = await chipIds()
      const tally = await textOf('[data-testid="ai-chat-scope-tally"]')
      await clickSelector('[data-testid="ai-chat-page-picker-cancel"]')
      const closed = await waitFor(`!document.querySelector('[data-testid="ai-chat-scope-popover"]')`, 3000)
      const after = await scopeState()
      check('★ 출처 고르기 — 페이지 둘을 제목으로 찾아 고르면 칩 둘(고른 차례) · "2 / 10" · "완료" 를 누르면 단추가 "출처 2개"',
        before?.kind === 'workspace' && popped && gotA && gotB && JSON.stringify(picked) === JSON.stringify([pageA, pageB]) && tally === '2 / 10'
          && closed && after?.kind === 'sources' && after.pages === `${pageA},${pageB}` && after.count === '출처 2개',
        JSON.stringify({ before, popped, gotA, gotB, picked, tally, closed, after }))

      // ② 묻는다 → 답이 두 페이지를 모두 인용한다 · 대화가 범위를 남긴다 · 행에 "출처 2개"
      await askChat(`[1][2] ${word} 언제 내나요?`)
      await chatSettled(1)
      const sources = await evaluate(`[...document.querySelectorAll('[data-testid="ai-chat-message"][data-role="assistant"] [data-testid="ai-chat-source"]')]
          .map((c) => ({ page: c.dataset.pageId, cited: c.dataset.cited }))`)
      const chatId = await latestSession()
      const row = (await dbQuery(`SELECT scope FROM ai_chat_session WHERE id = $1`, [chatId]))[0]?.scope
      const badge = await evaluate(`document.querySelector('[data-testid="ai-chat-session"][data-session-id="${chatId}"] [data-testid="ai-chat-session-scope"]')?.textContent ?? null`)
      check('★ 묻기 — 답이 고른 두 페이지를 모두 인용한다(고른 차례로 [1] [2]) · 대화가 범위를 남긴다 · 이전 대화의 행에 "출처 2개"',
        sources.length >= 2 && sources[0].page === pageA && sources[1].page === pageB && sources[0].cited === 'true' && sources[1].cited === 'true'
          && row?.kind === 'sources' && JSON.stringify(row.pageIds) === JSON.stringify([pageA, pageB]) && JSON.stringify(row.teamspaceIds) === '[]' && badge === '출처 2개',
        JSON.stringify({ sources, row, badge }))

      // ③ 다시 열면 — 고른 것이 그대로(단추 · 창의 칩 · 뺐다는 말 없음)
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      const reopened = await scopeState()
      await openPicker()
      const keptChips = await chipIds()
      const notice = await evaluate(`document.querySelector('[data-testid="ai-chat-scope-notice"]')?.textContent ?? null`)
      check('★ 다시 열면 고른 출처가 그대로 — 단추 "출처 2개" · 창의 칩 둘(고른 차례) · 뺐다는 말 없음',
        reopened?.kind === 'sources' && reopened.count === '출처 2개' && JSON.stringify(keptChips) === JSON.stringify([pageA, pageB]) && notice === null,
        JSON.stringify({ reopened, keptChips, notice }))

      // ④ 폰 폭(375) · 어두운 테마 — 단추 · 창 · 칩 · 찾기 칸 · 행의 표지가 화면 안 · 창 · 칩의 색이 바뀐다
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      await openPicker()
      const fits = await evaluate(`(() => { const inner = innerWidth; return { inner, scroll: document.documentElement.scrollWidth,
          all: [...document.querySelectorAll('[data-testid="ai-chat-scope"], [data-testid="ai-chat-scope-popover"], [data-testid="ai-chat-scope-chip"], [data-testid="ai-chat-page-picker-input"], [data-testid="ai-chat-session-scope"]')]
            .map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.testid, ok: r.width > 0 && r.left >= -1 && r.right <= inner + 1 } }) } })()`)
      const colorOf = (sel, theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const e = document.querySelector(${JSON.stringify(sel)}); const s = e ? getComputedStyle(e) : null
          const out = s ? { color: s.color, background: s.backgroundColor, border: s.borderTopColor } : null
          if (was === undefined) delete root.dataset.theme; else root.dataset.theme = was; return out })()`)
      const popLight = await colorOf('[data-testid="ai-chat-scope-popover"]', 'light')
      const popDark = await colorOf('[data-testid="ai-chat-scope-popover"]', 'dark')
      const chipLight = await colorOf('[data-testid="ai-chat-scope-chip"]', 'light')
      const chipDark = await colorOf('[data-testid="ai-chat-scope-chip"]', 'dark')
      const kinds = new Set(fits.all.map((f) => f.id))
      check('★ 폰 폭(375) — 범위 단추 · 고르기 창 · 칩 · 찾기 칸 · 행의 표지가 화면 안(가로 스크롤 없음) · 어두운 테마에서 창 · 칩의 색이 바뀐다',
        fits.scroll <= fits.inner + 1 && fits.all.every((f) => f.ok) && kinds.size === 5
          && popLight !== null && popLight.background !== popDark?.background && chipLight !== null && chipLight.background !== chipDark?.background && chipLight.color !== chipDark?.color,
        JSON.stringify({ fits, popLight, popDark, chipLight, chipDark }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
