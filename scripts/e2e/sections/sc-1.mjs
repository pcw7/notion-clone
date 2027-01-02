import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, joinAs, json, key, move,
    resolveSessionContext, savePageBody, sectionIf, sectionThrew, send, session, setDark, SHIFT, snap, textRun, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 출처 미리보기 — 올려놓으면 그 구절 (SC-1 · F-10-06)')) { try {
    // 정본 §3.10 [보강 SC-1]. 이 절이 만든 워크스페이스에서 멤버 한 사람이 묻는다(공급자는 러너의 가짜 — 질문의 `[1]` 이 답의 인용이 된다).
    // 인용 · 칩에 올려놓기 → 제목 · 앞뒤 블록 · 떠나면 접힘 · 창 위로 옮기면 남음 · 만지는 화면 · 키보드 포커스와 Esc · 누르면 전처럼 그 블록 ·
    // 지워진 블록 · 권한을 잃은 뒤. 스스로 데이터를 만든다. 끝에 브라우저 세션 · 화면을 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { grantAccess, revokeAccess, stopInheriting } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`SC-1 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `SC-1 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const mate = await joinAs(ws, await createUser(`SC-1 멤버 ${stamp}`), 'member')
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    if (on.status !== 200) throw new Error(`AI 를 켜지 못했다: ${on.status}`)
    const word = `두리안${stamp}`
    const hit = randomUUID()
    const para = (text, id = randomUUID()) => ({ id, type: 'paragraph', title: [textRun(text)], properties: {}, format: {}, children: [] })
    const planTitle = `두리안 계획 ${stamp}`
    const plan = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title: planTitle }) })).json()).page.id
    const saved = await savePageBody(bossCtx, plan, { blocks: [para('먼 윗줄'), para('바로 윗줄'), para(`${word} 출시는 금요일`, hit), para('바로 아랫줄'), para('먼 아랫줄')] })
    if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
    await dbQuery(`UPDATE block SET format = format || '{"page_icon":{"type":"emoji","emoji":"🌱"}}'::jsonb WHERE id = $1`, [plan])
    const excerpt = `바로 윗줄\n${word} 출시는 금요일\n바로 아랫줄`

    const AI_URL = `${BASE}/w/${ws}/ai`
    const CARD = '[data-testid="ai-source-preview"]'
    const CITE = '[data-testid="ai-chat-cite"]'
    const CHIP = '[data-testid="ai-chat-source"]'
    const card = () => evaluate(`(() => { const c = document.querySelector('${CARD}'); if (!c) return null; const r = c.getBoundingClientRect()
        return { state: c.dataset.state, title: c.querySelector('[data-testid="ai-source-preview-title"]')?.textContent, icon: c.querySelector('[data-page-icon]')?.getAttribute('data-page-icon') ?? null,
          text: c.querySelector('[data-testid="ai-source-preview-text"]')?.textContent, height: r.height, left: r.left, right: r.right, top: r.top, bottom: r.bottom, inner: innerWidth, tall: innerHeight } })()`)
    const ready = (state = 'ready', ms = 8000) => waitFor(`document.querySelector('${CARD}')?.dataset.state === '${state}'`, ms)
    const gone = (ms = 5000) => waitFor(`!document.querySelector('${CARD}')`, ms)
    const spot = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getClientRects()[0]; return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    const away = () => move(5, 5)
    /** 마우스를 밖에서 대상 위로. */
    const hover = async (selector) => {
      await away()
      const at = await spot(selector)
      await move(at.x - 1, at.y)
      await move(at.x, at.y)
    }
    /** 구절을 받은 횟수를 센다(화면의 fetch). */
    const countFetches = () => evaluate(`(() => { window.__sc1 = 0; const real = window.fetch.bind(window); window.fetch = (u, o) => { if (String(u).includes('/sources/')) window.__sc1 += 1; return real(u, o) }; return true })()`)
    const fetches = () => evaluate('window.__sc1')
    const open = async (chatId) => {
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      await sleep(500) // 늦게 받는 창의 코드
    }
    /** 키보드로 대상에 간다 — 그 앞의 것으로 옮긴 뒤 Tab(브라우저가 `:focus-visible` 로 본다). */
    const tabTo = async (selector) => {
      await evaluate(`(() => { document.querySelector(${JSON.stringify(selector)}).focus(); return true })()`)
      await key('Tab', SHIFT)
      await key('Tab')
      return waitFor(`document.activeElement === document.querySelector(${JSON.stringify(selector)})`, 5000)
    }

    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: AI_URL })
      await chatReady()
      await askChat(`[1] ${word} 출시는?`)
      await chatSettled(1)
      const chatId = (await dbQuery(`SELECT id FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]?.id
      await open(chatId)
      await countFetches()

      // ── 인용에 올려놓기 ──
      const focusBefore = await evaluate(`document.activeElement?.tagName`)
      await hover(CITE)
      const early = await card()
      const shown = await ready()
      const first = await card()
      check('★ 인용에 마우스를 두면(0.3초) 창 — 아이콘 · 제목 · 출처의 블록과 앞뒤 한 블록 · 먼 줄은 없다 · 포커스를 빼앗지 않는다',
        early === null && shown && first.title === planTitle && first.icon === '🌱' && first.text === excerpt && (await evaluate(`document.activeElement?.tagName`)) === focusBefore
          && first.left >= 0 && first.right <= first.inner && first.top >= 0 && first.bottom <= first.tall,
        JSON.stringify({ early, first, focusBefore }))
      await snap('sc1-cite-light.png')
      await setDark(true)
      await snap('sc1-cite-dark.png')
      await setDark(false)
      await away()
      check('★ 떠나면 접는다', await gone())

      // ── 칩 · 한 번만 받는다 · 창 위로 ──
      await hover(CHIP)
      const chipShown = await ready()
      const inside = await spot(`${CARD} [data-testid="ai-source-preview-text"]`)
      await move(inside.x, inside.y)
      await sleep(700)
      const held = await card()
      check('★ 출처 칩에도 같은 창 · 창 위로 옮기면 남는다 · 같은 출처는 한 번만 받는다',
        chipShown && held?.text === excerpt && (await fetches()) === 1, JSON.stringify({ chipShown, held, fetches: await fetches() }))
      await away()
      await gone()

      // ── 만지는 화면 ──
      await evaluate(`(() => { document.querySelector('${CHIP}').dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', bubbles: true })); return true })()`)
      await sleep(700)
      check('★ 만지는 화면(터치)에서는 서지 않는다', (await card()) === null)

      // ── 키보드 ──
      const focused = await tabTo(CHIP)
      const byKey = await ready()
      const described = await evaluate(`document.querySelector('${CHIP}').getAttribute('aria-describedby')`)
      await key('Escape')
      const closed = await gone()
      check('★ 키보드 포커스에도 서고(aria-describedby) Esc 로 접는다 · 포커스는 칩에 남는다',
        focused && byKey && described === 'ai-source-preview' && closed && (await evaluate(`document.activeElement === document.querySelector('${CHIP}')`)),
        JSON.stringify({ focused, byKey, described, closed }))

      // ── 지워진 블록 ──
      await dbQuery(`UPDATE ai_chat_message SET sources = jsonb_set(sources, '{0,blockId}', to_jsonb($2::text)) WHERE session_id = $1 AND role = 'assistant'`, [chatId, randomUUID()])
      await open(chatId)
      await hover(CHIP)
      const goneShown = await ready('gone')
      const removed = await card()
      check('★ 가리키던 블록이 지워졌으면 — 제목과 "그 구절은 지워졌습니다"', goneShown && removed.title === planTitle && removed.text === '그 구절은 지워졌습니다.', JSON.stringify(removed))
      await away()
      await gone()
      await dbQuery(`UPDATE ai_chat_message SET sources = jsonb_set(sources, '{0,blockId}', to_jsonb($2::text)) WHERE session_id = $1 AND role = 'assistant'`, [chatId, hit])

      // ── 누르면 전처럼 ──
      await open(chatId)
      await hover(CITE)
      await ready()
      await clickSelector(CITE)
      const landed = await waitFor(`location.pathname === '/w/${ws}/${plan}' && location.hash === '#${hit}' && !document.querySelector('${CARD}')`, 10000)
      check('★ 누르면 전처럼 그 블록으로 간다 · 창은 남지 않는다', landed, await evaluate('location.pathname + location.hash'))

      // ── 375px · 키보드 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await open(chatId)
      await tabTo(CITE)
      const narrowShown = await ready()
      const narrow = await card()
      check('★ 폰 폭(375) — 키보드 포커스로 선 창이 화면 안(가로 스크롤 없음)',
        narrowShown && narrow.left >= 0 && narrow.right <= narrow.inner && narrow.top >= 0 && narrow.bottom <= narrow.tall && (await evaluate('document.documentElement.scrollWidth <= innerWidth + 1')),
        JSON.stringify(narrow))
      await snap('sc1-375-keyboard.png')
      await send('Emulation.clearDeviceMetricsOverride')

      // ── 권한을 잃은 뒤 — 이미 열어 둔 화면 ──
      await open(chatId)
      const stopped = await stopInheriting(bossCtx, plan)
      const granted = await grantAccess(bossCtx, plan, { type: 'user', id: boss.userId }, 'full_access')
      const revoked = await revokeAccess(bossCtx, plan, { type: 'workspace_everyone' })
      await hover(CHIP)
      const denied = await ready('unviewable')
      const lost = await card()
      check('★ 그사이 볼 수 없게 된 페이지 — 구절도 제목도 보이지 않는다',
        stopped.ok && granted.ok && revoked.ok && denied && !lost.title.includes(planTitle) && !lost.text.includes(word), JSON.stringify(lost))
    } finally {
      await setDark(false).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
