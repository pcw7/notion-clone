import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, check, clickSelector, createUser, evaluate, fakeAi, joinAs, json, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, textOf, textRun, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 조사 — 화면 (RS-2 · F-10-10)')) { try {
    // 정본 §3.10 [보강 RS-2]. 이 절이 만든 Free 워크스페이스(체험 20)에서 멤버 한 사람이 "조사" 를 켜고 묻는다. 공급자는 러너의 가짜 — 확장 답은 질문의
    // 낱말 · `[bad]` 는 JSON 아님, 종합은 `가짜 답: <질문>`(질문의 `[n]` 을 그대로 인용한다). 근거 페이지는 낱말이 둘(자두 · 깃발) — 열두 개를 만든다.
    // ① 켜면 자리 글 · "응답 2회" 줄 → 보낸다 → 단계 줄이 차례로(관찰자가 기록) → `[n]` 칩 · 출처 칩 9개 이상 → 접힌 요약 → 보낸 뒤 꺼진다(원장이 research 둘)
    // ② 다음 질문은 보통 대화(원장 chat · 단계 줄 없음) ③ "답을 페이지로" 가 조사 답에도 ④ 근거가 없는 질문 → 근거 없음 · write 단계 없음 ⑤ 그림을 붙이면 단추가
    // 잠긴다 ⑥ 남은 몫 1 → 한도 오류 · 공급자 호출 0 · 질문이 입력창에 돌아온다 ⑦ 확장 답이 `[bad]` 여도 답이 온다(원래 질문 하나). 스스로 데이터를 만든다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`RS-2 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `RS-2 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const mate = await joinAs(ws, await createUser(`RS-2 멤버 ${stamp}`), 'member')
    const word = `자두${stamp}`
    const flag = `깃발${stamp}`
    const mkPage = async (title, lines) => {
      const id = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title }) })).json()).page.id
      const saved = await savePageBody(bossCtx, id, { blocks: lines.map((t) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(t)], properties: {}, format: {}, children: [] })) })
      if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
      return id
    }
    for (let i = 1; i <= 6; i += 1) await mkPage(`자두 기록 ${i} ${stamp}`, [`${word} 항목 ${i} 번 일정`])
    for (let i = 1; i <= 6; i += 1) await mkPage(`깃발 기록 ${i} ${stamp}`, [`${flag} 항목 ${i} 번 일정`])

    const AI_URL = `${BASE}/w/${ws}/ai`
    const pressed = () => evaluate(`document.querySelector('[data-testid="ai-chat-research"]')?.getAttribute('aria-pressed') ?? null`)
    const placeholder = () => evaluate(`document.querySelector('[data-testid="ai-chat-input"]')?.placeholder ?? null`)
    const note = () => textOf('[data-testid="ai-chat-research-note"]')
    const assistants = () => evaluate(`[...document.querySelectorAll('[data-testid="ai-chat-message"][data-role="assistant"]')].map((m) => ({
        status: m.dataset.status,
        text: m.querySelector('[data-testid="ai-chat-answer"]')?.textContent ?? '',
        cites: [...m.querySelectorAll('[data-testid="ai-chat-cite"]')].map((c) => c.dataset.n),
        sources: m.querySelectorAll('[data-testid="ai-chat-source"]').length,
        summary: m.querySelector('[data-testid="ai-research-summary"]')?.textContent ?? null,
        stepsLeft: m.querySelectorAll('[data-testid="ai-research-steps"]').length,
      }))`)
    const settled = (n) => waitFor(`document.querySelectorAll('[data-testid="ai-chat-message"][data-role="assistant"]:not([data-status="streaming"])').length === ${n}`, 20000)
    // 단계 줄은 답 글이 오면 접힌다 — 그 사이를 관찰자가 기록한다(켜 둔 뒤 보내기 전에 건다)
    // 기록은 **변경 기록(MutationRecord)마다** 한다(FL-2) — 콜백이 도는 때의 DOM 만 읽으면, React 가 한 작업 안에서 "찾는 중" → 다음 단계로 잇달아
    // 그릴 때(부하에서 스트림 조각이 한 번에 온다) 사라진 가운데 단계를 못 본다. 지운 노드는 글이 그대로 남아 있고 · 글자 바뀜은 옛 값(oldValue)이 남는다.
    // `log` 는 실패 상세용 — 단계 · 질의가 기록된 시각(보내기 뒤 ms)
    const watchSteps = () => evaluate(`(() => {
        const rs = (window.__rs = { steps: [], queries: [], log: [], t0: Date.now() })
        const addStep = (t) => { if (t !== '' && !rs.steps.includes(t)) { rs.steps.push(t); rs.log.push(Date.now() - rs.t0 + 'ms ' + t) } }
        const addQuery = (t) => { if (t !== '' && !rs.queries.includes(t)) rs.queries.push(t) }
        const scan = (root) => {
          if (root.nodeType !== 1) return
          const steps = root.matches('[data-testid="ai-research-step"]') ? [root] : []
          for (const s of root.querySelectorAll('[data-testid="ai-research-step"]')) steps.push(s)
          for (const s of steps) addStep(s.querySelector('span')?.textContent ?? '')
          const queries = root.matches('[data-testid="ai-research-query"]') ? [root] : []
          for (const q of root.querySelectorAll('[data-testid="ai-research-query"]')) queries.push(q)
          for (const q of queries) addQuery(q.textContent ?? '')
        }
        const seen = (records) => {
          for (const r of records ?? []) {
            for (const n of r.addedNodes) scan(n)
            for (const n of r.removedNodes) scan(n)
            // 제자리에서 글만 바뀐 단계 — 바뀌기 전의 값
            if (r.type === 'characterData' && r.oldValue && r.target.parentElement?.closest('[data-testid="ai-research-step"]')) addStep(r.oldValue)
          }
          scan(document.body)
        }
        window.__rsObs?.disconnect()
        window.__rsObs = new MutationObserver(seen)
        window.__rsObs.observe(document.body, { subtree: true, childList: true, characterData: true, characterDataOldValue: true })
      })()`)
    const seenSteps = () => evaluate(`window.__rs ?? { steps: [], queries: [] }`)
    const ledger = () => dbQuery(`SELECT feature, status FROM ai_usage WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at`, [ws, mate.userId])
    const turnOn = async () => { await clickSelector('[data-testid="ai-chat-research"]'); await waitFor(`document.querySelector('[data-testid="ai-chat-research"]')?.getAttribute('aria-pressed') === 'true'`, 3000) }

    try {
      const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))
      await browseAs(mate.token)
      await send('Page.navigate', { url: AI_URL })
      await chatReady()

      // ① 켠다 → 자리 글 · 응답 2회 줄 → 보낸다 → 단계 → 답 · 칩 · 출처 · 접힌 요약 → 꺼진다
      const offPlaceholder = await placeholder()
      const offNote = await note()
      await turnOn()
      const onPlaceholder = await placeholder()
      const onNote = await note()
      check('★ "조사" 를 켜면 자리 글이 "조사할 질문을 적어 주세요" · 곁에 "조사는 응답 2회를 씁니다" 한 줄(꺼져 있을 땐 둘 다 없다)',
        offNote === null && /무엇이든/.test(offPlaceholder ?? '') && onPlaceholder === '조사할 질문을 적어 주세요' && onNote === '조사는 응답 2회를 씁니다',
        JSON.stringify({ offPlaceholder, offNote, onPlaceholder, onNote }))
      await watchSteps()
      const q1 = `${word} ${flag} 요약 [1] [9]`
      await askChat(q1)
      await settled(1)
      const first = (await assistants())[0]
      const seen = await seenSteps()
      const queriesAt = seen.steps.findIndex((t) => /^찾는 중 — 질의 \d+개$/.test(t))
      const writeAt = seen.steps.findIndex((t) => /^보고서를 쓰는 중 — 페이지 \d+개$/.test(t))
      check('★ 단계 줄이 차례로 — "질문을 나누는 중…" → "찾는 중 — 질의 N개"(질의 칩) → "보고서를 쓰는 중 — 페이지 N개"',
        seen.steps[0] === '질문을 나누는 중…' && queriesAt === 1 && writeAt === 2 && seen.queries.length >= 1,
        JSON.stringify(seen))
      const writePages = Number((seen.steps[writeAt] ?? '').match(/페이지 (\d+)개/)?.[1] ?? -1)
      const queryCount = Number((seen.steps[queriesAt] ?? '').match(/질의 (\d+)개/)?.[1] ?? -1)
      check('★ 답 — `[n]` 인용 칩 · 출처 칩 9개 이상(보통의 8 을 넘는다) · 단계 줄은 접힌 요약 "질의 N개 · 페이지 N개로 조사함"으로 남는다',
        first?.status === 'completed' && first.text.startsWith('가짜 답: ') && first.cites.includes('1') && first.cites.includes('9')
          && first.sources >= 9 && first.sources === writePages && first.stepsLeft === 0 && first.summary === `질의 ${queryCount}개 · 페이지 ${writePages}개로 조사함`,
        JSON.stringify({ first, writePages, queryCount }))
      const rows1 = await ledger()
      check('★ 보낸 뒤 단추가 꺼져 있다 · 자리 글 · 응답 줄이 보통으로 돌아온다(한 번 쓰는 모드)',
        (await pressed()) === 'false' && /무엇이든/.test((await placeholder()) ?? '') && (await note()) === null,
        JSON.stringify({ pressed: await pressed(), placeholder: await placeholder(), note: await note() }))
      check('★ 서버 셈 — 조사는 research 응답 둘(completed)', rows1.length === 2 && rows1.every((r) => r.feature === 'research' && r.status === 'completed'), JSON.stringify(rows1))

      // ② 다음 질문은 보통 대화 — 원장 chat · 단계 줄 없음 · 공급자 호출 하나
      const beforeChat = fakeAi.requests.length
      await askChat(`${word} 일정 [1]`)
      await settled(2)
      const second = (await assistants())[1]
      const rows2 = await ledger()
      check('★ 다음 질문은 보통 대화 — 원장에 chat 하나 · 공급자 호출 하나 · 단계 줄 · 요약이 없다',
        second?.status === 'completed' && second.summary === null && second.stepsLeft === 0
          && fakeAi.requests.length === beforeChat + 1 && rows2.filter((r) => r.feature === 'chat').length === 1 && rows2.filter((r) => r.feature === 'research').length === 2,
        JSON.stringify({ second, calls: fakeAi.requests.length - beforeChat, rows2 }))

      // ③ 조사 답도 "답을 페이지로"
      await clickSelector('[data-testid="ai-chat-message"][data-role="assistant"] [data-testid="ai-chat-save-page"]')
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-save-panel"]')`, 3000)
      await clickSelector('[data-testid="ai-chat-save-private"]')
      const landed = await waitFor(`/^\\/w\\/${ws}\\/[0-9a-f-]{36}$/.test(location.pathname)`, 15000)
      const shown = await waitFor(`(document.querySelector('.blk-editor')?.textContent ?? '').includes('가짜 답: ')`, 15000)
      check('★ "답을 페이지로" 가 조사 답에도 된다 — 새 개인 페이지가 열려 답의 글이 보인다', landed && shown, JSON.stringify({ landed, shown, at: await evaluate('location.pathname') }))

      // ④ 근거가 없을 질문 — 근거 없음 · write 단계 없음 · 요약은 질의 수만
      await send('Page.navigate', { url: AI_URL })
      await chatReady()
      await turnOn()
      await watchSteps()
      // 숫자가 없는 낱말 — 판의 stamp 숫자가 다른 페이지와 겹쳐 걸리지 않게
      await askChat('쾡쿵쾡쿵 뿛뿛')
      await settled(1)
      const none = (await assistants())[0]
      const noneSeen = await seenSteps()
      const noneFoot = await textOf('[data-testid="ai-chat-remaining"]')
      check('★ 근거가 없을 질문 — "근거 없음"(no_sources) · "보고서를 쓰는 중" 단계가 없다 · 요약은 "질의 N개로 찾아봄" · 응답을 쓰지 않았다는 한 줄',
        none?.status === 'no_sources' && noneSeen.steps.some((t) => /^찾는 중 — 질의 \d+개$/.test(t)) && !noneSeen.steps.some((t) => t.startsWith('보고서를 쓰는 중'))
          && /^질의 \d+개로 찾아봄$/.test(none.summary ?? '') && /응답을 쓰지 않았습니다/.test(noneFoot ?? ''),
        JSON.stringify({ none, noneSeen, noneFoot }))

      // ⑤ 확장 답이 `[bad]`(JSON 아님) 여도 답이 온다 — 질의는 원래 질문 하나
      await turnOn()
      await watchSteps()
      await askChat(`${word} 요약 [bad] [1]`)
      await settled(2)
      const bad = (await assistants())[1]
      const badSeen = await seenSteps()
      check('★ 확장 답이 JSON 이 아니어도(`[bad]`) 답이 온다 — 질의는 원래 질문 하나 · 질의 칩 없음 · 요약 "질의 1개 · 페이지 N개로 조사함"',
        bad?.status === 'completed' && /^질의 1개 · 페이지 \d+개로 조사함$/.test(bad.summary ?? '') && badSeen.queries.length === 0 && badSeen.steps.some((t) => t === '찾는 중 — 질의 1개'),
        JSON.stringify({ bad, badSeen }))

      // ⑥ 그림을 붙이면 "조사" 단추가 잠긴다(켜 둔 것도 꺼진 듯 — 서버가 400 으로 거부하므로 보내지 않는다)
      await send('Page.navigate', { url: AI_URL })
      await chatReady()
      await turnOn()
      await evaluate(`(async () => {
          const c = document.createElement('canvas'); c.width = 40; c.height = 30
          const g = c.getContext('2d'); g.fillStyle = '#d33'; g.fillRect(0, 0, 40, 30)
          const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
          const dt = new DataTransfer()
          dt.items.add(new File([blob], 'image.png', { type: 'image/png' }))
          const input = document.querySelector('[data-testid="ai-chat-input"]')
          input.focus()
          const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
          if (ev.clipboardData === null) Object.defineProperty(ev, 'clipboardData', { value: dt })
          input.dispatchEvent(ev)
        })()`)
      const locked = await waitFor(`document.querySelector('[data-testid="ai-chat-file"][data-state="ready"]') !== null && document.querySelector('[data-testid="ai-chat-research"]')?.disabled === true`, 15000)
      check('★ 그림을 붙이면 "조사" 단추가 잠긴다 · 까닭 한 줄 · 눌린 표시도 풀린다 · 자리 글은 보통',
        locked && (await note()) === '그림이 붙어 있으면 조사할 수 없습니다' && (await pressed()) === 'false' && /무엇이든/.test((await placeholder()) ?? ''),
        JSON.stringify({ locked, note: await note(), pressed: await pressed(), placeholder: await placeholder() }))

      // 붙인 그림을 빼면(×) 단추가 풀린다 — 초안은 서버에 남아 다시 열어도 붙어 있으므로 여기서 치운다
      await clickSelector('[data-testid="ai-chat-file-remove"]')
      const freed = await waitFor(`document.querySelector('[data-testid="ai-chat-file"]') === null && document.querySelector('[data-testid="ai-chat-research"]')?.disabled === false`, 10000)
      check('그림을 빼면 "조사" 단추가 다시 풀린다 · 까닭 한 줄이 사라지고 켜 둔 응답 줄로 돌아온다', freed && (await note()) === '조사는 응답 2회를 씁니다', JSON.stringify({ freed, note: await note() }))

      // ⑦ 남은 몫 1 — 조사는 응답 둘이 필요하다 → 한도 오류 · 공급자 호출 0 · 질문은 입력창에 돌아온다 · 켠 채로
      await send('Page.navigate', { url: AI_URL })
      await chatReady()
      const used = (await dbQuery(`SELECT count(*)::int AS n FROM ai_usage WHERE workspace_id = $1 AND status <> 'failed'`, [ws]))[0].n
      await dbQuery(
        `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
           SELECT gen_random_uuid(), $1, $2, 'chat', 'completed', 'trial', 'seed', now(), now() FROM generate_series(1, $3::int)`,
        [ws, boss.userId, 20 - used - 1],
      )
      await turnOn()
      const beforeLimit = fakeAi.requests.length
      const q7 = `${word} 한도 [1]`
      await askChat(q7)
      const limited = await waitFor(`/모두 썼습니다/.test(document.querySelector('[data-testid="ai-chat-error"]')?.textContent ?? '')`, 15000)
      check('★ 남은 몫 1 — 한도 오류("체험 응답을 모두 썼습니다") · 공급자 호출 0 · 질문이 입력창에 돌아오고 "조사" 는 켜진 채',
        limited && fakeAi.requests.length === beforeLimit && (await evaluate(`document.querySelector('[data-testid="ai-chat-input"]')?.value`)) === q7 && (await pressed()) === 'true',
        JSON.stringify({ limited, calls: fakeAi.requests.length - beforeLimit, input: await evaluate(`document.querySelector('[data-testid="ai-chat-input"]')?.value`), pressed: await pressed() }))
    } finally {
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
