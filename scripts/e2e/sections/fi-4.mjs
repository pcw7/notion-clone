import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, joinAs, json, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 채팅 — 페이지의 파일 넣기 (FI-4 · F-10-16)')) { try {
    // 정본 §3.10 [FI-4]. 이 절이 만든 워크스페이스에서 소유자가 글 파일 블록이 있는 페이지를 만들고 멤버 한 사람이 묻는다. 공급자는 러너의 가짜 —
    // `가짜 답: <질문>` 이라 질문에 `[1]` 을 넣으면 1번을 인용한 답이 된다. ① 📎 → 메뉴("내 컴퓨터에서" · "페이지의 파일") → 페이지를 제목으로 찾아
    // 고른다 → 그 페이지의 파일 → 고른다 → 칩이 "붙음"(이름) · 서버의 초안에 출처(페이지 · 파일) ② 묻는다 → 질문 밑의 파일 칩 · 답의 파일 출처가
    // 그 파일을 [1] 로 인용 ③ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접 박는다) — 메뉴 · 고르개 두 단계가 화면 안 · 색이 바뀐다 ④ 소유자가 그
    // 페이지를 혼자만 보게 하면 다시 연 대화의 칩 · 출처가 이름 없이 "볼 수 없게 된 파일"(375 · 어둡게도 화면 안). 스스로 데이터를 만든다 —
    // E2E_ONLY 로 홀로 돈다. 끝에 브라우저 세션 · 화면 · 테마를 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { grantAccess, revokeAccess, stopInheriting } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`FI-4 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `FI-4 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const mate = await joinAs(ws, await createUser(`FI-4 멤버 ${stamp}`), 'member')
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    if (on.status !== 200) throw new Error(`AI 를 켜지 못했다: ${on.status}`)

    // 소유자의 페이지 — 문단 하나 · 글 파일 블록 하나(블록의 파일과 같은 업로드 길)
    const word = `두리안${stamp}`
    const fileName = `계약 메모 ${stamp}.txt`
    const form = new FormData()
    form.append('file', new Blob([`${word} 단가는 킬로당 구천 원이다.\n납품은 금요일.`], { type: 'text/plain' }), fileName)
    form.append('kind', 'file')
    const uploaded = await (await fetch(`${BASE}/api/workspaces/${ws}/files`, { method: 'POST', headers: { cookie: `nc_session=${boss.token}` }, body: form })).json()
    const fileId = uploaded?.file?.id
    if (typeof fileId !== 'string') throw new Error(`파일을 올리지 못했다: ${JSON.stringify(uploaded)}`)
    const pageTitle = `두리안 계약 자료 ${stamp}`
    const pageId = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title: pageTitle }) })).json()).page.id
    const saved = await savePageBody(bossCtx, pageId, { blocks: [
      { id: randomUUID(), type: 'paragraph', title: [textRun('계약 파일은 아래')], properties: {}, format: {}, children: [] },
      { id: randomUUID(), type: 'file', title: [], properties: { source: { type: 'file', file_id: fileId } }, format: {}, children: [] },
    ] })
    if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)

    const AI_URL = `${BASE}/w/${ws}/ai`
    const openMenu = async () => {
      await clickSelector('[data-testid="ai-chat-file-add"]')
      return waitFor(`!!document.querySelector('[data-testid="ai-chat-file-menu"]')`, 3000)
    }
    // 📎 → "페이지의 파일" → 제목으로 찾아 그 페이지 → 둘째 단계(그 페이지의 파일 목록)
    const pickPage = async () => {
      await clickSelector('[data-testid="ai-chat-file-from-page"]')
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-page-file-pages-input"]')`, 3000)
      await clickSelector('[data-testid="ai-chat-page-file-pages-input"]')
      await typeText(pageTitle)
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-page-file-pages-option"][data-page-id="${pageId}"]')`, 8000)
      await clickSelector(`[data-testid="ai-chat-page-file-pages-option"][data-page-id="${pageId}"]`)
      return waitFor(`!!document.querySelector('[data-testid="ai-chat-page-file-picker"] [data-testid="ai-chat-page-file-option"][data-file-id="${fileId}"]')`, 8000)
    }
    const fitsOf = (selector) => evaluate(`(() => { const inner = innerWidth; return { inner, scroll: document.documentElement.scrollWidth,
        all: [...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.testid, ok: r.width > 0 && r.left >= -1 && r.right <= inner + 1 } }) } })()`)
    const colorOf = (sel, theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
        const e = document.querySelector(${JSON.stringify(sel)}); const s = e ? getComputedStyle(e) : null
        const out = s ? { color: s.color, background: s.backgroundColor, border: s.borderTopColor } : null
        if (was === undefined) delete root.dataset.theme; else root.dataset.theme = was; return out })()`)
    const latestSession = async () => (await dbQuery(`SELECT id FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]?.id

    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: AI_URL })
      await chatReady()

      // ① 📎 → 메뉴 둘 → 페이지의 파일 → 페이지 → 파일 → 칩
      const menuShown = await openMenu()
      const menuItems = await evaluate(`[...document.querySelectorAll('[data-testid="ai-chat-file-menu"] [role="menuitem"]')].map((e) => e.textContent.trim())`)
      const listed = await pickPage()
      const optionText = await evaluate(`document.querySelector('[data-testid="ai-chat-page-file-option"][data-file-id="${fileId}"]')?.textContent ?? null`)
      await clickSelector(`[data-testid="ai-chat-page-file-option"][data-file-id="${fileId}"]`)
      const chipReady = await waitFor(`[...document.querySelectorAll('[data-testid="ai-chat-file"][data-state="ready"]')].some((c) => c.textContent.includes(${JSON.stringify(fileName)}))`, 10000)
      const pickerClosed = await waitFor(`!document.querySelector('[data-testid="ai-chat-page-file-picker"]')`, 3000)
      const draft = (await dbQuery(`SELECT name, source_page_id, source_file_id FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2 AND session_id IS NULL`, [ws, mate.userId]))
      check('★ 📎 → "페이지의 파일" → 페이지를 제목으로 찾아 → 그 페이지의 파일을 고르면 칩이 "붙음"(이름) · 서버의 초안에 출처(페이지 · 파일)',
        menuShown && JSON.stringify(menuItems) === JSON.stringify(['내 컴퓨터에서', '페이지의 파일']) && listed && (optionText ?? '').includes(fileName) && chipReady && pickerClosed
          && draft.length === 1 && draft[0].name === fileName && draft[0].source_page_id === pageId && draft[0].source_file_id === fileId,
        JSON.stringify({ menuShown, menuItems, listed, optionText, chipReady, pickerClosed, draft }))

      // ② 묻는다 → 질문 밑의 파일 칩 · 답의 파일 출처가 그 파일을 [1] 로 인용
      await askChat(`[1] ${word} 단가는?`)
      await chatSettled(1)
      const asked = await evaluate(`(() => {
          const q = [...document.querySelectorAll('[data-testid="ai-chat-message"][data-role="user"] [data-testid="ai-chat-message-file"]')].map((c) => c.textContent)
          const s = [...document.querySelectorAll('[data-testid="ai-chat-file-source"]')].map((c) => ({ text: c.textContent, cited: c.dataset.cited }))
          return { q, s, cites: document.querySelectorAll('[data-testid="ai-chat-cite"][data-attachment-id]').length, left: document.querySelectorAll('[data-testid="ai-chat-file"]').length }
        })()`)
      check('★ 묻기 — 질문 밑에 그 파일 칩 · 답의 출처가 그 파일을 [1] 로 인용한다(📎 이름) · 입력창의 칩은 비었다',
        asked.q.length === 1 && asked.q[0].includes(fileName) && asked.s.length === 1 && asked.s[0].cited === 'true' && asked.s[0].text.startsWith('[1] 📎')
          && asked.s[0].text.includes(fileName) && asked.cites === 1 && asked.left === 0,
        JSON.stringify(asked))

      // ③ 폰 폭(375) · 어두운 테마 — 메뉴 · 고르개 두 단계가 화면 안 · 색이 바뀐다
      const chatId = await latestSession()
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      await evaluate(`document.documentElement.dataset.theme = 'dark'`)
      await openMenu()
      const menuFits = await fitsOf('[data-testid="ai-chat-file-add"], [data-testid="ai-chat-file-menu"]')
      const menuLight = await colorOf('[data-testid="ai-chat-file-menu"]', 'light')
      const menuDark = await colorOf('[data-testid="ai-chat-file-menu"]', 'dark')
      await clickSelector('[data-testid="ai-chat-file-from-page"]')
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-page-file-pages"]')`, 3000)
      const stepOneFits = await fitsOf('[data-testid="ai-chat-page-file-pages"]')
      await clickSelector('[data-testid="ai-chat-page-file-pages-cancel"]')
      await waitFor(`!document.querySelector('[data-testid="ai-chat-page-file-pages"]')`, 3000)
      await openMenu()
      const listedAgain = await pickPage()
      const stepTwoFits = await fitsOf('[data-testid="ai-chat-page-file-picker"], [data-testid="ai-chat-page-file-option"]')
      const pickerLight = await colorOf('[data-testid="ai-chat-page-file-picker"]', 'light')
      const pickerDark = await colorOf('[data-testid="ai-chat-page-file-picker"]', 'dark')
      const fitAll = [menuFits, stepOneFits, stepTwoFits]
      check('★ 폰 폭(375) · 어두운 테마 — 📎 메뉴 · 고르개 두 단계(페이지 · 그 페이지의 파일)가 화면 안(가로 스크롤 없음) · 메뉴 · 고르개의 색이 바뀐다',
        listedAgain && fitAll.every((f) => f.scroll <= f.inner + 1 && f.all.length > 0 && f.all.every((x) => x.ok))
          && menuLight !== null && menuLight.background !== menuDark?.background && pickerLight !== null && pickerLight.background !== pickerDark?.background,
        JSON.stringify({ fitAll, menuLight, menuDark, pickerLight, pickerDark }))
      await clickSelector('[data-testid="ai-chat-page-file-cancel"]')

      // ④ 소유자가 그 페이지를 혼자만 보게 한다 → 다시 연 대화의 칩 · 출처가 이름 없이 "볼 수 없게 된 파일"
      if (!(await stopInheriting(bossCtx, pageId)).ok) throw new Error('상속을 끊지 못했다')
      if (!(await grantAccess(bossCtx, pageId, { type: 'user', id: boss.userId }, 'full_access')).ok) throw new Error('소유자 권한을 주지 못했다')
      if (!(await revokeAccess(bossCtx, pageId, { type: 'workspace_everyone' })).ok) throw new Error('모두의 권한을 빼지 못했다')
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      const goneShown = await waitFor(`document.querySelector('[data-testid="ai-chat-message-file"]')?.dataset.unavailable === 'unviewable'`, 8000)
      const gone = await evaluate(`(() => {
          const chip = document.querySelector('[data-testid="ai-chat-message-file"]')
          const source = document.querySelector('[data-testid="ai-chat-source-gone"]')
          return { chip: chip?.textContent ?? null, source: source?.textContent ?? null, sourceGone: source?.dataset.gone ?? null,
            liveSources: document.querySelectorAll('[data-testid="ai-chat-file-source"]').length,
            thread: document.querySelector('[data-testid="ai-chat"]')?.textContent.includes(${JSON.stringify(fileName)}) ?? null }
        })()`)
      const goneFits = await fitsOf('[data-testid="ai-chat-message-file"], [data-testid="ai-chat-source-gone"]')
      const goneLight = await colorOf('[data-testid="ai-chat-message-file"] [data-testid="ai-chat-file-unavailable"]', 'light')
      const goneDark = await colorOf('[data-testid="ai-chat-message-file"] [data-testid="ai-chat-file-unavailable"]', 'dark')
      check('★ 볼 수 없게 되면 — 다시 연 대화의 질문 칩 · 파일 출처가 이름 없이 "볼 수 없게 된 파일"(화면 어디에도 이름이 없다) · 375 · 어둡게도 화면 안 · 색이 바뀐다',
        goneShown && (gone.chip ?? '').includes('볼 수 없게 된 파일') && gone.sourceGone === 'unviewable' && (gone.source ?? '').includes('볼 수 없게 된 파일') && gone.liveSources === 0 && gone.thread === false
          && goneFits.scroll <= goneFits.inner + 1 && goneFits.all.length >= 2 && goneFits.all.every((x) => x.ok)
          && goneLight !== null && goneLight.color !== goneDark?.color,
        JSON.stringify({ goneShown, gone, goneFits, goneLight, goneDark }))
    } finally {
      await evaluate(`delete document.documentElement.dataset.theme`).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
