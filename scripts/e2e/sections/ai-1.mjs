import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    AI_PORT, BASE, browseAs, check, clickSelector, createUser, evaluate, FAKE_AI_KEY, FAKE_AI_MODEL, fakeAi, joinAs, json, rawFetch,
    sectionIf, sectionThrew, send, session, src, textOf, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('AI 기반 — 스위치 · 한도 · 스트리밍 (AI-1 · F-10-12)')) { try {
    // 설정 → 워크스페이스 → AI(정본 §3.10 [보강 AI-1]). 이 절이 만든 Free 워크스페이스(체험 20)에서 진행한다. 공급자는 러너가 띄운 가짜
    // (127.0.0.1:AI_PORT) — 진짜를 부르지 않는다. 기본 끔이라 부르면 403 → 소유자가 켜면(알림에 host · 감사 한 줄) 응답이 SSE 로 흐르고
    // 끝 사건에 사용량 · 남은 수, 설정의 쓴 양이 오른다. 멤버는 스위치가 없고 PUT 은 403. 멈추면 stopped(셈에 든다) · 공급자의 429 는
    // 503 ai_busy(셈에서 빠진다). 체험을 다 쓰면 429 ai_limit_reached · 운영자 보충 하나로 한 번 더 · 그 뒤 다시 429. 끝에 브라우저 세션을 되돌린다.
    const { createSseParser } = await import(src('ai/sse.ts'))
    const { grantAiResponses } = await import(src('ai/usage.ts'))
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`AI 의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `AI 기반 ${stamp}` }) })).json()).workspaceId
    const mate = await joinAs(ws, await createUser(`AI 의 멤버 ${stamp}`), 'member')
    const asMate = { ...json, cookie: `nc_session=${mate.token}` }
    const AI = `${BASE}/w/${ws}/settings?s=workspace.ai`
    const host = `127.0.0.1:${AI_PORT}`
    const trialLine = () => textOf('[data-testid="ai-usage"] li[data-line="trial"]')
    /** 응답 하나 — rawFetch 로(덮어쓴 fetch 는 본문을 미리 끝까지 읽어 스트림 · 멈추기를 볼 수 없다). */
    const complete = (headers, body, init = {}) =>
      rawFetch(`${BASE}/api/workspaces/${ws}/ai/complete`, { method: 'POST', headers, body: JSON.stringify(body), ...init })
    const sse = async (res) => {
      const p = createSseParser()
      return [...p.push(await res.text()), ...p.end()]
    }
    const openPanel = async () => {
      await send('Page.navigate', { url: AI })
      return waitFor(`!!document.querySelector('[data-testid="ai-panel"]')`, 15000)
    }

    try {
      const off = await complete(asBoss, { feature: 'ask', prompt: '켜기 전' })
      const offBody = await off.json()
      check('★ 기본 끔 — 켜기 전에 부르면 403 ai_disabled', off.status === 403 && offBody.error === 'ai_disabled', JSON.stringify([off.status, offBody]))

      await browseAs(boss.token)
      await openPanel()
      const nav = await evaluate(`[...document.querySelectorAll('[data-testid="settings-nav-link"]')].map((a) => a.dataset.section)`)
      check('★ 소유자의 내비에 "AI" 절 — 사이트 다음 · 요금제 앞 · 제목 AI',
        nav.indexOf('workspace.ai') > 0 && nav.indexOf('workspace.ai') === nav.indexOf('workspace.sites') + 1
          && nav.indexOf('workspace.plan') === nav.indexOf('workspace.ai') + 1 && (await textOf('[data-testid="settings-title"]')) === 'AI',
        JSON.stringify(nav))
      const disclosure = String(await textOf('[data-testid="ai-disclosure"]'))
      check('★ 스위치는 꺼져 있고 알림이 글이 가는 곳(공급자의 host)과 무료 등급의 정책을 말한다 · 체험 0 / 20회',
        (await evaluate(`document.querySelector('[data-testid="ai-switch"]')?.checked`)) === false
          && disclosure.includes(host) && disclosure.includes('페이지의 글') && disclosure.includes('무료 등급')
          && (await trialLine()) === '체험 0 / 20회 (다시 채워지지 않습니다)',
        JSON.stringify([disclosure, await trialLine()]))

      // 서버가 그린 스위치는 React 가 붙기 전에 먼저 서고, 그 전의 클릭은 버려진다 — 전체 판의 부하에서 첫 클릭이 먹지 않았고(감사 `[]`) 뒤 아홉 줄이
      // `403 ai_disabled` 로 연쇄했다(FL-1). 붙기를 기다리고 누른 뒤 서버 상태(켜짐 · 감사 한 줄)가 설 때까지 기다린다. 그래도 켜지지 않으면
      // **이 절을 멈춘다**(전제 하나가 곧 절의 실패 하나 — 클릭을 다시 누르면 늦게 온 첫 응답과 겹쳐 도로 끌 수 있다).
      const switchHydrated = await waitHydrated('[data-testid="ai-switch"]', 15000)
      await evaluate(`(() => {
          window.__aiWrites = []
          const original = window.fetch
          window.fetch = async (...args) => {
            const response = await original(...args)
            const method = String(args[1]?.method ?? 'GET')
            if (method !== 'GET' && String(args[0]).includes('/ai')) window.__aiWrites.push({ method, status: response.status, at: Date.now() })
            return response
          }
          return true
        })()`)
      const hydratedAtClick = await evaluate(`(() => { const e = document.querySelector('[data-testid="ai-switch"]'); return !!e && Object.keys(e).some((k) => k.startsWith('__reactProps')) })()`)
      const clickedAt = Date.now()
      await clickSelector('[data-testid="ai-switch"]')
      const on = await waitFor(`document.querySelector('[data-testid="ai-panel"]')?.dataset.enabled === 'true'`, 10000)
      let audit = []
      for (const end = Date.now() + 10000; Date.now() < end; await sleep(150)) {
        audit = await dbQuery(`SELECT value_before, value_after, actor_user_id FROM audit_event WHERE workspace_id = $1 AND setting_key = 'ai.enabled'`, [ws])
        if (audit.length >= 1) break
      }
      if (!on || audit.length === 0) {
        const state = await evaluate(`(() => { const e = document.querySelector('[data-testid="ai-switch"]'); return {
            checked: e?.checked ?? null, ariaChecked: e?.getAttribute('aria-checked') ?? null, enabled: document.querySelector('[data-testid="ai-panel"]')?.dataset.enabled ?? null,
            writes: window.__aiWrites ?? null } })()`).catch((e) => ({ error: String(e) }))
        throw new Error(`★ 소유자가 켜지 못했다 — 이 절을 멈춘다(전제 실패 하나): ${JSON.stringify({
          switchHydrated, hydratedAtClick, sinceClickMs: Date.now() - clickedAt, on, audit, ...state,
        })}`)
      }
      check('★ 소유자가 켠다 — 스위치가 켜지고 감사 한 줄(ai.enabled false → true · 소유자)',
        on && audit.length === 1 && audit[0].value_before === false && audit[0].value_after === true && audit[0].actor_user_id === boss.userId,
        JSON.stringify(audit))

      const prompt = `노션 AI 처럼 ${stamp}`
      const res = await complete(asBoss, { feature: 'ask', prompt })
      const events = await sse(res)
      const pieces = events.filter((e) => e.event === 'delta').map((e) => JSON.parse(e.data).text)
      const done = events.at(-1)
      const doneData = done?.event === 'done' ? JSON.parse(done.data) : null
      check('★ 부르면 SSE 로 글이 조각조각 흐르고 끝 사건에 사용량 · 남은 수(19)',
        res.status === 200 && (res.headers.get('content-type') ?? '').startsWith('text/event-stream') && pieces.length >= 2
          && pieces.join('') === `가짜 답: ${prompt}` && doneData?.status === 'completed' && doneData.remaining === 19
          && doneData.usage?.outputTokens === pieces.length,
        JSON.stringify({ status: res.status, pieces, done }))
      const seen = fakeAi.requests.at(-1)
      check('공급자가 받은 것 — 가짜 키 · 가짜 모델 · 출력 상한(진짜 공급자를 부르지 않았다)',
        seen?.authorization === `Bearer ${FAKE_AI_KEY}` && seen.body.model === FAKE_AI_MODEL && seen.body.stream === true && typeof seen.body.max_tokens === 'number',
        JSON.stringify(seen?.body ?? null))
      await openPanel()
      check('★ 설정의 쓴 양이 오른다 — 체험 1 / 20회', (await trialLine()) === '체험 1 / 20회 (다시 채워지지 않습니다)', String(await trialLine()))

      await browseAs(mate.token)
      await openPanel()
      const mateView = await evaluate(`({
          sw: !!document.querySelector('[data-testid="ai-switch"]'),
          state: document.querySelector('[data-testid="ai-state"]')?.textContent ?? '',
          usage: document.querySelector('[data-testid="ai-usage"] li[data-line="trial"]')?.textContent ?? '',
        })`)
      const matePut = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asMate, body: JSON.stringify({ enabled: false }) })
      check('★ 멤버 — 스위치 없음 · "켜져 있습니다 · 소유자만" · 쓴 양은 본다 · 끄려 하면 403',
        mateView.sw === false && mateView.state.includes('켜져 있습니다') && mateView.state.includes('소유자만')
          && mateView.usage.startsWith('체험 1 / 20회') && matePut.status === 403,
        JSON.stringify([mateView, matePut.status]))

      const stopper = new AbortController()
      const slow = await complete(asMate, { feature: 'ask', prompt: '[slow] 멈출 답' }, { signal: stopper.signal })
      const reader = slow.body.getReader()
      const firstChunk = new TextDecoder().decode((await reader.read()).value)
      stopper.abort()
      await reader.cancel().catch(() => undefined)
      let stopped = ''
      for (let i = 0; i < 100 && stopped !== 'stopped'; i += 1) {
        await sleep(50)
        stopped = (await dbQuery(`SELECT status FROM ai_usage WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]?.status ?? ''
      }
      check('★ 멈추면(연결을 닫는다) 그 응답은 stopped — 셈에 든다', firstChunk.includes('event: delta') && stopped === 'stopped', JSON.stringify([firstChunk.slice(0, 80), stopped]))

      const busy = await complete(asBoss, { feature: 'ask', prompt: '[429] 바쁜 때' })
      const busyBody = await busy.json()
      check('★ 공급자가 바쁘면(429) 503 ai_busy · 7초 뒤 · 공급자의 말은 싣지 않는다',
        busy.status === 503 && busyBody.error === 'ai_busy' && busyBody.retryAfter === 7 && busy.headers.get('retry-after') === '7'
          && !JSON.stringify(busyBody).includes('sk-live'),
        JSON.stringify([busy.status, busyBody]))

      // 지금까지 센 것 — 완료 1 · 멈춤 1(바쁨은 빠졌다). 체험 20 을 다 쓰게 18 을 더한다
      await dbQuery(
        `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
           SELECT gen_random_uuid(), $1, $2, 'ask', 'completed', 'trial', 'seed', now(), now() FROM generate_series(1, 18)`,
        [ws, boss.userId],
      )
      const limited = await complete(asBoss, { feature: 'ask', prompt: '한도 뒤' })
      const limitedBody = await limited.json()
      check('★ 체험 20 을 다 쓰면 429 ai_limit_reached — 어느 한도(trial) · 풀리지 않는다(null)',
        limited.status === 429 && limitedBody.error === 'ai_limit_reached' && limitedBody.limit === 'trial' && limitedBody.resetsAt === null,
        JSON.stringify([limited.status, limitedBody]))
      const granted = await grantAiResponses(ws, { responses: 1, reason: `e2e ${stamp}` })
      const viaGrant = await complete(asBoss, { feature: 'ask', prompt: '보충으로' })
      const viaGrantDone = (await sse(viaGrant)).at(-1)
      const again = await complete(asBoss, { feature: 'ask', prompt: '보충 뒤' })
      const againBody = await again.json()
      check('★ 운영자 보충 하나 — 한 번 더 되고(남은 0) 그 뒤 다시 429',
        granted.ok && granted.value.balance === 1 && viaGrant.status === 200 && viaGrantDone?.event === 'done'
          && JSON.parse(viaGrantDone.data).remaining === 0 && again.status === 429 && againBody.limit === 'trial',
        JSON.stringify([granted, viaGrant.status, viaGrantDone, again.status, againBody]))

      await browseAs(boss.token)
      await openPanel()
      check('설정의 쓴 양 — 체험 20 / 20회', (await trialLine()) === '체험 20 / 20회 (다시 채워지지 않습니다)', String(await trialLine()))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
