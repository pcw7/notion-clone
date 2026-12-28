import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, fakeAi, joinAs, json, pageErrors,
    resolveSessionContext, savePageBody, sectionIf, sectionThrew, send, session, textRun, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI Q&A — 블록 근거 · 빈 결과 (QA-2 · F-10-06)')) { try {
    // 정본 §3.10 [보강 QA-0] [QA-2]. 이 절이 만든 워크스페이스에서 멤버 한 사람이 묻는다. 공급자는 러너의 가짜 — `가짜 답: <질문>` 이라 질문에
    // `[2]` 를 넣으면 [2] 를 인용한 답이 된다. ① 한 페이지의 떨어진 두 구절이 [1] · [2] 로 따로 실리고 칩 · 답 글 안의 [2] 가 그 블록을
    // 가리킨다 → 글 안의 [2] 를 누르면 그 페이지가 열려 그 블록까지 내려가 골라져 있다(블록 링크 F-01-08 과 같은 장치) ② 출처의 블록이 그사이
    // 없어졌으면 페이지 머리로(오류 없음) ③ 글 없는 페이지를 범위로 물으면 "찾은 페이지가 없습니다" · 가짜 서버가 요청을 받지 않았다 · 원장은
    // failed ④ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접). 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 브라우저 세션 · 화면을 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`QA-2 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `QA-2 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const mate = await joinAs(ws, await createUser(`QA-2 멤버 ${stamp}`), 'member')
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    if (on.status !== 200) throw new Error(`AI 를 켜지 못했다: ${on.status}`)
    const word = `구아바${stamp}`
    const para = (text, id = randomUUID()) => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
    const mkPage = async (title, blocks) => {
      const id = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title }) })).json()).page.id
      const saved = await savePageBody(bossCtx, id, { blocks })
      if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
      return id
    }
    // 걸린 줄 둘 — 사이에 채움 예순 줄(화면 하나를 넘는다 · 떨어진 두 구절)
    const hitA = randomUUID()
    const hitB = randomUUID()
    const planTitle = `구아바 계획 ${stamp}`
    const plan = await mkPage(planTitle, [
      para(`${word} 출시는 금요일`, hitA),
      ...Array.from({ length: 60 }, (_, i) => para(`채움 줄 ${i}`)),
      para(`${word} 담당은 김 대리`, hitB),
      ...Array.from({ length: 4 }, (_, i) => para(`끝 줄 ${i}`)),
    ])
    const emptyTitle = `빈 범위 ${stamp}`
    const emptyPage = await mkPage(emptyTitle, [])

    const AI_URL = `${BASE}/w/${ws}/ai`
    const here = () => evaluate('location.pathname + location.hash')
    const lastAnswer = () => evaluate(`(() => { const all = [...document.querySelectorAll('[data-testid="ai-chat-message"][data-role="assistant"]')]; const m = all.at(-1); return m ? {
        status: m.dataset.status, text: m.querySelector('[data-testid="ai-chat-answer"]')?.textContent ?? '',
        chips: [...m.querySelectorAll('[data-testid="ai-chat-source"]')].map((a) => ({ text: a.textContent, href: a.getAttribute('href'), block: a.dataset.blockId ?? null, cited: a.dataset.cited })),
        cites: [...m.querySelectorAll('[data-testid="ai-chat-cite"]')].map((a) => ({ n: a.dataset.n, text: a.textContent, href: a.getAttribute('href') })),
        feedback: !!m.querySelector('[data-testid="ai-chat-feedback-up"]'), model: !!m.querySelector('[data-testid="ai-chat-model-used"]') } : null })()`)

    try {
      await browseAs(mate.token)

      // ① 떨어진 두 구절 — [1] · [2] 가 같은 페이지의 다른 블록 · 답 글 안의 [2] 가 그 블록으로
      await send('Page.navigate', { url: AI_URL })
      await chatReady()
      const q1 = `[2] ${word} 담당은?`
      await askChat(q1)
      await chatSettled(1)
      const first = await lastAnswer()
      const blockHref = (id) => `/w/${ws}/${plan}#${id}`
      check('★ 한 페이지의 떨어진 두 구절 — 칩 [1] · [2] 가 같은 페이지의 다른 블록 · 답 글은 그대로 · 글 안의 [2] 가 그 블록으로',
        first?.status === 'completed' && first.text === `가짜 답: ${q1}`
          && JSON.stringify(first.chips.map((c) => [c.text, c.href, c.cited])) === JSON.stringify([[`[1] ${planTitle}`, blockHref(hitA), 'false'], [`[2] ${planTitle}`, blockHref(hitB), 'true']])
          && first.cites.length === 1 && first.cites[0].n === '2' && first.cites[0].text === '[2]' && first.cites[0].href === blockHref(hitB),
        JSON.stringify(first))
      const sessionRow = (await dbQuery(`SELECT id FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]
      const chatId = sessionRow?.id

      // 글 안의 [2] 를 누르면 — 그 페이지 · 해시가 그 블록 · 그 블록이 골라져(하이라이트) 화면 안에 있고 머리의 [1] 줄은 위로 지나갔다
      await clickSelector('[data-testid="ai-chat-cite"][data-n="2"]')
      const landed = await waitFor(`location.pathname === '/w/${ws}/${plan}' && location.hash === '#${hitB}'`, 10000)
      const revealed = await waitFor(`(() => { const c = document.querySelector('[data-block-id="${hitB}"]'); if (!c || !c.classList.contains('blk-selected')) return false
          const r = c.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })()`, 15000)
      const where = await evaluate(`(() => { const a = document.querySelector('[data-block-id="${hitA}"]')?.getBoundingClientRect(); const b = document.querySelector('[data-block-id="${hitB}"]')?.getBoundingClientRect()
          return { aBottom: a?.bottom ?? null, bTop: b?.top ?? null, selected: [...document.querySelectorAll('.blk-selected')].map((e) => e.getAttribute('data-block-id')), inner: innerHeight } })()`)
      check('★ 글 안의 [2] 를 누르면 그 페이지가 열려 그 블록까지 내려가고 그 블록이 골라져 있다(머리의 [1] 줄은 화면 위로)',
        landed && revealed && where.aBottom !== null && where.aBottom < 0 && JSON.stringify(where.selected) === JSON.stringify([hitB]),
        JSON.stringify({ landed, revealed, where, at: await here() }))

      // ② 출처의 블록이 그사이 없어졌으면 — 페이지 머리로(아무것도 고르지 않는다 · 오류 없음)
      const ghost = randomUUID()
      await dbQuery(`UPDATE ai_chat_message SET sources = jsonb_set(sources, '{0,blockId}', to_jsonb($2::text)) WHERE session_id = $1 AND role = 'assistant'`, [chatId, ghost])
      const errorsBefore = pageErrors.length
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      await clickSelector(`[data-testid="ai-chat-source"][data-block-id="${ghost}"]`)
      const ghostLanded = await waitFor(`location.pathname === '/w/${ws}/${plan}' && location.hash === '#${ghost}' && !!document.querySelector('[data-block-id="${hitA}"]')`, 15000)
      await sleep(800)
      const top = await evaluate(`(() => { const a = document.querySelector('[data-block-id="${hitA}"]')?.getBoundingClientRect(); return { aTop: a?.top ?? null, inner: innerHeight, selected: document.querySelectorAll('.blk-selected').length } })()`)
      check('★ 그사이 없어진 블록을 가리키는 출처 — 페이지 머리가 보이고(첫 줄이 화면 안) 아무것도 고르지 않는다 · 오류 없음',
        ghostLanded && top.aTop !== null && top.aTop >= 0 && top.aTop < top.inner && top.selected === 0 && pageErrors.length === errorsBefore,
        JSON.stringify({ ghostLanded, top, errors: pageErrors.slice(errorsBefore) }))

      // ③ 글 없는 페이지를 범위로 물으면 — 찾은 것이 없다: 가짜 서버가 요청을 받지 않는다 · "찾은 페이지가 없습니다" · 원장은 failed
      await send('Page.navigate', { url: `${AI_URL}?page=${emptyPage}` })
      await chatReady()
      await waitFor(`document.querySelector('[data-testid="ai-chat-scope"]')?.dataset.kind === 'page'`, 8000)
      const calls = fakeAi.requests.length
      const q2 = `${word} 담당은?`
      await askChat(q2)
      await chatSettled(1)
      const empty = await lastAnswer()
      const emptyRows = await dbQuery(
        `SELECT m.status, m.content, u.status AS usage FROM ai_chat_message m JOIN ai_chat_session s ON s.id = m.session_id LEFT JOIN ai_usage u ON u.id = m.usage_id
            WHERE s.workspace_id = $1 AND s.user_id = $2 AND m.role = 'assistant' ORDER BY m.created_at DESC LIMIT 1`,
        [ws, mate.userId],
      )
      const emptyText = '찾은 페이지가 없습니다. 범위를 워크스페이스 전체로 넓히거나 다른 낱말로 다시 물어 보세요.'
      check('★ 글 없는 페이지를 범위로 — "찾은 페이지가 없습니다"(넓히기 안내) · 가짜 서버가 요청을 받지 않았다 · no_sources · 원장 failed · 피드백 · 모델 표시 없음',
        empty?.status === 'no_sources' && empty.text === emptyText && fakeAi.requests.length === calls && !empty.feedback && !empty.model && empty.chips.length === 0
          && emptyRows[0]?.status === 'no_sources' && emptyRows[0]?.content === emptyText && emptyRows[0]?.usage === 'failed',
        JSON.stringify({ empty, calls, now: fakeAi.requests.length, emptyRows }))
      const emptyChat = (await dbQuery(`SELECT id FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]?.id

      // ④ 폰 폭(375) · 어두운 테마 — 인용 · 칩 · 빈 결과의 알림이 화면 안(가로 스크롤 없음) · 테마마다 색이 바뀐다
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      const fitsOf = (sel) => evaluate(`(() => { const inner = innerWidth; return { inner, scroll: document.documentElement.scrollWidth,
          all: [...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= inner + 1 }) } })()`)
      const colorOf = (sel, theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const e = document.querySelector(${JSON.stringify(sel)}); const out = e ? { color: getComputedStyle(e).color, border: getComputedStyle(e).borderTopColor } : null
          if (was === undefined) delete root.dataset.theme; else root.dataset.theme = was; return out })()`)
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      const citeFits = await fitsOf('[data-testid="ai-chat-cite"], [data-testid="ai-chat-source"]')
      const citeLight = await colorOf('[data-testid="ai-chat-cite"]', 'light')
      const citeDark = await colorOf('[data-testid="ai-chat-cite"]', 'dark')
      await send('Page.navigate', { url: `${AI_URL}?s=${emptyChat}` })
      await chatReady()
      await chatSettled(1)
      const NOTICE = '[data-testid="ai-chat-message"][data-status="no_sources"] [data-testid="ai-chat-answer"]'
      const noticeFits = await fitsOf(NOTICE)
      const noticeLight = await colorOf(NOTICE, 'light')
      const noticeDark = await colorOf(NOTICE, 'dark')
      const allIn = (f) => f.scroll <= f.inner + 1 && f.all.length > 0 && f.all.every(Boolean)
      check('★ 폰 폭(375) — 글 안의 인용 · 칩 · 빈 결과의 알림이 화면 안(가로 스크롤 없음) · 어두운 테마에서 인용 · 알림의 색이 바뀐다',
        allIn(citeFits) && allIn(noticeFits) && citeLight !== null && citeLight.color !== citeDark?.color
          && noticeLight !== null && noticeLight.color !== noticeDark?.color && noticeLight.border !== noticeDark?.border,
        JSON.stringify({ citeFits, noticeFits, citeLight, citeDark, noticeLight, noticeDark }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
