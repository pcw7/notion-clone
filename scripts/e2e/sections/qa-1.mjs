import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, joinAs, json, key, MOD, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('AI Q&A — 검색에서 묻기 · 범위 (QA-1 · F-10-06)')) { try {
    // 정본 §3.10 [보강 QA-0] · 10 F-10-06. 이 절이 만든 Plus 워크스페이스(팀스페이스 범위는 검색의 팀스페이스 필터와 같은 권리)에서 팀스페이스의
    // 멤버 한 사람이 묻는다. 공급자는 러너의 가짜 — `가짜 답: <질문>` 이라 질문에 `[1]` 을 넣으면 [1] 을 인용한 답이 된다. ① AI 가 꺼져 있으면
    // 검색 창에 "AI 에게 묻기" 가 없다 ② 켜면 결과 맨 아래 줄 — ↑ 한 번 · Enter → 채팅 화면이 새 대화로 묻는다(주소는 ?s=) · 인용한 칩이 그
    // 페이지를 연다 ③ 범위를 팀스페이스로 — 출처가 그 안에만(밖의 같은 낱말 페이지는 아니다) · 인용 없는 답은 "근거 없음" ④ 👍 → 👎 → 지우기
    // (DB 에 하나) ⑤ 검색 창에서 Shift + Ctrl/Cmd + J — 그 글을 묻는다 ⑥ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접 건다). 스스로 데이터를
    // 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 브라우저 세션 · 화면 크기를 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const teamMod = await import(new URL('../../../src/lib/workspace/teamspace.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`Q&A 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `Q&A ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    await setWorkspacePlan(ws, 'plus')
    const mate = await joinAs(ws, await createUser(`Q&A 멤버 ${stamp}`), 'member')
    const teamName = `Q&A 팀 ${stamp}`
    const made = await teamMod.createTeamspace(bossCtx, { name: teamName })
    if (!made.ok) throw new Error(`팀스페이스를 만들지 못했다: ${made.reason}`)
    const team = made.value.id
    const added = await teamMod.addTeamspaceMember(bossCtx, team, { type: 'user', id: mate.userId })
    if (!added.ok) throw new Error(`팀스페이스에 넣지 못했다: ${added.reason}`)
    const word = `두리안${stamp}`
    const mkPage = async (title, lines, at = {}) => {
      const id = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title, ...at }) })).json()).page.id
      const saved = await savePageBody(bossCtx, id, { blocks: lines.map((t) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(t)], properties: {}, format: {}, children: [] })) })
      if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
      return id
    }
    const inside = await mkPage(`두리안 팀 계획 ${stamp}`, [`${word} 출시는 금요일`], { teamspaceId: team })
    const outside = await mkPage(`두리안 전체 메모 ${stamp}`, [`${word} 출시 메모`])

    const here = () => evaluate('location.pathname + location.search')
    const ASK = '[data-testid="search-ask-ai"]'
    const answers = () => evaluate(`[...document.querySelectorAll('[data-testid="ai-chat-message"][data-role="assistant"]')].map((m) => ({
        id: m.querySelector('[data-testid="ai-chat-feedback-up"]') ? 'saved' : 'pending',
        status: m.dataset.status, grounded: m.dataset.grounded ?? null,
        text: m.querySelector('[data-testid="ai-chat-answer"]')?.textContent ?? '',
        ungrounded: !!m.querySelector('[data-testid="ai-chat-ungrounded"]'),
        sources: [...m.querySelectorAll('[data-testid="ai-chat-source"]')].map((a) => ({ page: a.dataset.pageId, cited: a.dataset.cited, href: a.getAttribute('href') })),
      }))`)
    /** 워크스페이스 첫 화면에서 검색 창을 열고 글을 친다 — 결과(또는 결과 없음)가 설 때까지. */
    const searchFor = async (text) => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}` })
      await waitHydrated('[data-testid="sidebar-workspace-switcher"]', 15000)
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('[data-testid="search-overlay"]')`)); i += 1) {
        await key('k', MOD)
        await waitFor(`!!document.querySelector('[data-testid="search-overlay"]')`, 1500)
      }
      await evaluate(`document.querySelector('[data-testid="search-input"]')?.focus()`)
      await typeText(text)
      return waitFor(`document.querySelector('[data-testid="search-input"]')?.value === ${JSON.stringify(text)}
          && (!!document.querySelector('[data-testid="search-hit"]') || !!document.querySelector('[data-testid="search-empty"]'))`, 10000)
    }
    const sessionsOf = () => dbQuery(`SELECT id, title, scope FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at`, [ws, mate.userId])

    try {
      await browseAs(mate.token)

      // ① AI 가 꺼져 있으면 — 검색 창에 "AI 에게 묻기" 줄이 없다
      const offShown = await searchFor(`${word} 출시`)
      const offRow = await evaluate(`!!document.querySelector('${ASK}')`)
      check('★ AI 가 꺼진 워크스페이스 — 검색 창에 "AI 에게 묻기" 줄이 없다(결과는 그대로)', offShown && !offRow, JSON.stringify({ offShown, offRow }))
      await key('Escape')
      const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))

      // ② 켜면 — 결과 맨 아래 줄 · ↑ 한 번(맨 위에서 돌아 맨 아래) · Enter → 채팅 화면이 새 대화의 첫 턴으로 묻는다
      const q1 = `[1] ${word} 출시는 언제?`
      await searchFor(q1)
      const rowText = await waitFor(`(document.querySelector('${ASK}')?.textContent ?? '').includes(${JSON.stringify(`AI 에게 묻기: “${q1}”`)})`, 8000)
      const lastOption = await evaluate(`(() => { const all = [...document.querySelectorAll('[data-testid="search-overlay"] [role="option"]')]; return all.at(-1)?.dataset.testid ?? null })()`)
      await key('ArrowUp')
      const picked = await waitFor(`document.querySelector('${ASK}')?.getAttribute('aria-selected') === 'true'`, 3000)
      check('★ 켜면 — 결과 맨 아래에 "AI 에게 묻기: “…”" · ↑ 한 번이면 그 줄이 골라진다', rowText && lastOption === 'search-ask-ai' && picked, JSON.stringify({ rowText, lastOption, picked }))
      await key('Enter')
      const landed = (await waitFor(`location.pathname === '/w/${ws}/ai'`, 10000)) && (await chatReady()) && (await chatSettled(1))
      const first = (await answers())[0]
      const madeSessions = await sessionsOf()
      check('★ Enter — 채팅 화면이 새 대화로 묻는다(질문 = 검색의 글 · 범위 워크스페이스 · 주소 ?s=) · 답이 [1] 을 인용해 근거가 있다',
        landed && first?.status === 'completed' && first.text === `가짜 답: ${q1}` && first.grounded === 'true' && !first.ungrounded
          && madeSessions.length === 1 && madeSessions[0].title === q1 && madeSessions[0].scope?.kind === 'workspace'
          && (await here()) === `/w/${ws}/ai?s=${madeSessions[0].id}`
          && first.sources.length >= 1 && first.sources.some((s) => s.cited === 'true'),
        JSON.stringify({ landed, first, madeSessions, at: await here() }))
      const chatId = madeSessions[0]?.id
      const cited = first?.sources.find((s) => s.cited === 'true')
      await clickSelector(`[data-testid="ai-chat-source"][data-cited="true"]`)
      const chipOpened = await waitFor(`location.pathname === '/w/${ws}/${cited?.page}'`, 10000)
      check('★ 인용한 출처 칩을 누르면 그 페이지가 열린다', chipOpened && [inside, outside].includes(cited?.page), JSON.stringify({ cited, at: await here() }))

      // ③ 범위를 팀스페이스로 — 출처가 그 안에만 · 인용 없는 답은 "근거 없음"(칩은 "찾아본 페이지")
      await send('Page.navigate', { url: `${BASE}/w/${ws}/ai?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      // 출처 고르기 창(QA-4) — 팀스페이스 줄을 켜고 "완료"
      await clickSelector('[data-testid="ai-chat-scope"]')
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-scope-teamspace-option"][data-teamspace-id="${team}"]')`, 3000)
      await clickSelector(`[data-testid="ai-chat-scope-teamspace-option"][data-teamspace-id="${team}"]`)
      await clickSelector('[data-testid="ai-chat-page-picker-cancel"]')
      await waitFor(`document.querySelector('[data-testid="ai-chat-scope"]')?.dataset.teamspaceIds === ${JSON.stringify(team)}`, 3000)
      const q2 = `${word} 출시는 무슨 요일?`
      await clickSelector('[data-testid="ai-chat-input"]')
      await typeText(q2)
      await waitFor(`document.querySelector('[data-testid="ai-chat-input"]')?.value === ${JSON.stringify(q2)}`, 3000)
      await clickSelector('[data-testid="ai-chat-send"]')
      await chatSettled(2)
      const scoped = (await answers())[1]
      const scopeRow = (await dbQuery(`SELECT scope FROM ai_chat_session WHERE id = $1`, [chatId]))[0]?.scope
      check('★ 팀스페이스 범위 — 출처가 그 안의 페이지만(밖의 같은 낱말 페이지는 아니다) · 인용 없는 답은 "근거 없음" · 대화가 범위를 남긴다',
        scoped?.status === 'completed' && scoped.sources.length === 1 && scoped.sources[0].page === inside && scoped.grounded === 'false' && scoped.ungrounded
          && scopeRow?.kind === 'teamspace' && scopeRow?.teamspaceId === team,
        JSON.stringify({ scoped, scopeRow }))
      await send('Page.navigate', { url: `${BASE}/w/${ws}/ai?s=${chatId}` })
      await chatReady()
      const kept = await waitFor(`(() => { const s = document.querySelector('[data-testid="ai-chat-scope"]'); return s?.dataset.kind === 'teamspace' && s.dataset.teamspaceIds === ${JSON.stringify(team)} })()`, 5000)
      check('다시 열면 범위 고르개가 그 팀스페이스다', kept)

      // ④ 피드백 — 👍 → 👎 → 같은 것을 다시 누르면 지운다(DB 에 하나 · 다시 열어도 남는다)
      const FIRST = '[data-testid="ai-chat-message"][data-role="assistant"]'
      const feedbackRow = async () => (await dbQuery(`SELECT feedback FROM ai_chat_message WHERE session_id = $1 AND role = 'assistant' ORDER BY seq LIMIT 1`, [chatId]))[0]?.feedback ?? null
      const waitFeedback = async (want) => {
        for (let i = 0; i < 40; i += 1) {
          if ((await feedbackRow()) === want) return true
          await sleep(100)
        }
        return false
      }
      await clickSelector(`${FIRST} [data-testid="ai-chat-feedback-up"]`)
      const upSaved = await waitFeedback('up')
      const upPressed = await evaluate(`document.querySelector('${FIRST} [data-testid="ai-chat-feedback-up"]')?.getAttribute('aria-pressed')`)
      await clickSelector(`${FIRST} [data-testid="ai-chat-feedback-down"]`)
      const downSaved = await waitFeedback('down')
      const pressedNow = await evaluate(`['up', 'down'].map((v) => document.querySelector('${FIRST} [data-testid="ai-chat-feedback-' + v + '"]')?.getAttribute('aria-pressed'))`)
      check('★ 👍 를 누르면 DB 에 up · 👎 로 바꾸면 down(하나만 눌린다)', upSaved && upPressed === 'true' && downSaved && JSON.stringify(pressedNow) === '["false","true"]',
        JSON.stringify({ upSaved, upPressed, downSaved, pressedNow }))
      await send('Page.navigate', { url: `${BASE}/w/${ws}/ai?s=${chatId}` })
      await chatReady()
      const reloaded = await waitFor(`document.querySelector('${FIRST} [data-testid="ai-chat-feedback-down"]')?.getAttribute('aria-pressed') === 'true'`, 8000)
      await clickSelector(`${FIRST} [data-testid="ai-chat-feedback-down"]`)
      const cleared = await waitFeedback(null)
      check('다시 열어도 👎 가 눌려 있고 · 다시 누르면 지운다', reloaded && cleared, JSON.stringify({ reloaded, cleared }))

      // ⑤ 검색 창에서 Shift + Ctrl/Cmd + J — 그 글을 묻는다(새 대화)
      const q3 = `${word} 담당은 누구?`
      await searchFor(q3)
      await waitFor(`!!document.querySelector('${ASK}')`, 8000)
      await key('j', MOD | 8)
      const viaKey = (await waitFor(`location.pathname === '/w/${ws}/ai'`, 10000)) && (await chatReady()) && (await chatSettled(1))
      const keyAnswer = (await answers())[0]
      const afterKey = await sessionsOf()
      check('★ 검색 창에서 Shift + Ctrl/Cmd + J — 그 글을 새 대화로 묻는다(빈 채팅 화면이 아니다)',
        viaKey && keyAnswer?.text === `가짜 답: ${q3}` && afterKey.length === 2 && afterKey[1].title === q3 && !(await evaluate(`!!document.querySelector('[data-testid="search-overlay"]')`)),
        JSON.stringify({ viaKey, keyAnswer, titles: afterKey.map((s) => s.title) }))

      // ⑥ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접) — 범위 고르개 · 칩 · 피드백이 화면 안 · 근거 없음 표지 · 피드백 색이 바뀐다
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${BASE}/w/${ws}/ai?s=${chatId}` })
      await chatReady()
      await chatSettled(2)
      await clickSelector(`${FIRST} [data-testid="ai-chat-feedback-up"]`)
      await waitFeedback('up')
      const fits = await evaluate(`(() => { const inner = innerWidth; const out = (sel) => [...document.querySelectorAll(sel)].map((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= -1 && r.right <= inner + 1 })
          return { inner, scroll: document.documentElement.scrollWidth, scope: out('[data-testid="ai-chat-scope"], [data-testid="ai-chat-mention-add"]'),
            feedback: out('[data-testid="ai-chat-feedback-up"], [data-testid="ai-chat-feedback-down"]'), chips: out('[data-testid="ai-chat-source"], [data-testid="ai-chat-ungrounded"]') } })()`)
      const colorAs = (theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const badge = document.querySelector('[data-testid="ai-chat-ungrounded"]'); const up = document.querySelector('${FIRST} [data-testid="ai-chat-feedback-up"]')
          const out = { badge: badge ? getComputedStyle(badge).backgroundColor : null, up: up ? getComputedStyle(up).backgroundColor : null, body: getComputedStyle(document.body).backgroundColor }
          root.dataset.theme = was ?? ''; if (was === undefined) delete root.dataset.theme; return out })()`)
      const light = await colorAs('light')
      const dark = await colorAs('dark')
      const allIn = (xs) => xs.length > 0 && xs.every(Boolean)
      check('★ 폰 폭(375) — 범위 고르개 · 칩 · 근거 없음 · 피드백이 화면 안(가로 스크롤 없음) · 어두운 테마에서 근거 없음 표지 · 누른 👍 의 색이 바뀐다',
        fits.scroll <= fits.inner + 1 && allIn(fits.scope) && allIn(fits.feedback) && allIn(fits.chips)
          && light.badge !== null && light.badge !== dark.badge && light.up !== dark.up && light.body !== dark.body,
        JSON.stringify({ fits, light, dark }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
