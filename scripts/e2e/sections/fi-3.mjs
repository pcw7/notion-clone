export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, FAKE_AI_VISION_MODEL, fakeAi, joinAs,
    json, sectionIf, sectionThrew, send, session, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 채팅 — 그림 넣기 (FI-3 · F-10-16)')) { try {
    // 정본 §3.10 [FI-3]. 이 절이 만든 워크스페이스에서 멤버 한 사람이 묻는다. 공급자는 러너의 가짜 — 그림은 그림 모델(`AI_VISION_MODEL` =
    // FAKE_AI_VISION_MODEL — 러너가 앱에 넘긴다)에만 받고 `가짜 답: <질문>\n[1] (image) 이름` 처럼 표지를 되돌려 주므로 답이 그 그림을 [1] 로
    // 인용한다. ① 입력 칸에 붙여넣기 — 페이지의 canvas 로 그린 40×30 PNG 를 클립보드 사건으로 → 칩이 "붙음" + 썸네일(주인만 받는 주소로 풀린다)
    // ② SVG 를 끌어 놓는다 → 칩이 한국어 까닭 · 줄이 없다 ③ 묻는다 → 공급자에 그림 모델 · data URL · 원장의 모델 · 답이 그림 출처 [1] 🖼 를
    // 인용 · 질문 밑 썸네일 · 칩을 누르면 그 그림 · 썸네일 주소의 머리(private, no-store · nosniff)와 남(워크스페이스 소유자)의 404 ④ 폰 폭(375)
    // · 어두운 테마(`data-theme` 를 직접 박는다) — 칩 · 출처 · 그림 판이 화면 안 · 색이 바뀐다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`FI-3 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `FI-3 ${stamp}` }) })).json()).workspaceId
    const mate = await joinAs(ws, await createUser(`FI-3 멤버 ${stamp}`), 'member')
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    if (on.status !== 200) throw new Error(`AI 를 켜지 못했다: ${on.status}`)

    const svgName = `로고 ${stamp}.svg`
    const svgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>').toString('base64')
    const AI_URL = `${BASE}/w/${ws}/ai`
    // 입력 칸에 붙여넣기 — canvas 로 그린 PNG 를 클립보드 사건의 파일로(브라우저가 주는 뭉뚱그린 이름 image.png 그대로)
    const pastePng = () => evaluate(`(async () => {
        const c = document.createElement('canvas'); c.width = 40; c.height = 30
        const g = c.getContext('2d'); g.fillStyle = '#d33'; g.fillRect(0, 0, 40, 30); g.fillStyle = '#fff'; g.fillRect(10, 10, 20, 10)
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
        const dt = new DataTransfer()
        dt.items.add(new File([blob], 'image.png', { type: 'image/png' }))
        const input = document.querySelector('[data-testid="ai-chat-input"]')
        input.focus()
        const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
        if (ev.clipboardData === null) Object.defineProperty(ev, 'clipboardData', { value: dt })
        input.dispatchEvent(ev)
        return { prevented: ev.defaultPrevented, size: blob.size, text: input.value }
      })()`)
    const dropFile = async (name, type, b64) => {
      await evaluate(`(() => {
          const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0))
          const dt = new DataTransfer()
          dt.items.add(new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }))
          window.__fi3Drop = dt
          document.querySelector('[data-testid="ai-chat-dropzone"]').dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
        })()`)
      await waitFor(`document.querySelector('[data-testid="ai-chat-dropzone"]')?.dataset.dragging === 'true'`, 3000)
      await evaluate(`document.querySelector('[data-testid="ai-chat-dropzone"]').dispatchEvent(new DragEvent('drop', { dataTransfer: window.__fi3Drop, bubbles: true, cancelable: true }))`)
    }
    const loaded = (sel) => `(() => { const img = document.querySelector(${JSON.stringify(sel)}); return !!img && img.complete && img.naturalWidth === 40 && img.naturalHeight === 30 })()`
    const failedText = () => evaluate(`document.querySelector('[data-testid="ai-chat-file"][data-state="failed"] [data-testid="ai-chat-file-error"]')?.textContent ?? null`)

    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: AI_URL })
      await chatReady()

      // ① 붙여넣기 → 칩이 붙고 썸네일이 풀린다 · 서버에는 바이트(글 없음)
      const pasted = await pastePng()
      const thumbOk = await waitFor(loaded('[data-testid="ai-chat-file"][data-state="ready"] img[data-testid="ai-chat-file-thumb"]'), 15000)
      const stored = await dbQuery(`SELECT name, format, bytes, octet_length(image) AS len, content FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2`, [ws, mate.userId])
      check('★ 붙여넣기 — 클립보드의 PNG 가 올라가 칩이 "붙음" · 썸네일이 주인의 주소로 풀린다(40×30) · 서버에는 그 바이트(글 없음 · 이름은 "붙여넣은 그림 …png")',
        pasted.prevented && pasted.text === '' && thumbOk && stored.length === 1 && stored[0].format === 'png' && Number(stored[0].len) === pasted.size
          && Number(stored[0].bytes) === pasted.size && stored[0].content === null && /^붙여넣은 그림 \d{6}\.png$/.test(stored[0].name),
        JSON.stringify({ pasted, thumbOk, stored }))

      // ② SVG 를 끌어 놓는다 → 칩이 한국어 까닭 · 줄이 없다 · × 로 뺀다
      await dropFile(svgName, 'image/svg+xml', svgB64)
      const svgShown = await waitFor(`!!document.querySelector('[data-testid="ai-chat-file"][data-state="failed"] [data-testid="ai-chat-file-error"]')`, 10000)
      const svgText = await failedText()
      const rows = (await dbQuery(`SELECT format FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2`, [ws, mate.userId])).map((r) => r.format)
      check('★ SVG — 칩이 "SVG 그림은 읽지 않습니다" · 서버에는 줄이 없다(붙은 PNG 하나만)',
        svgShown && /SVG 그림은 읽지 않습니다/.test(svgText ?? '') && JSON.stringify(rows) === JSON.stringify(['png']), JSON.stringify({ svgText, rows }))
      await clickSelector('[data-testid="ai-chat-file"][data-state="failed"] [data-testid="ai-chat-file-remove"]')
      await waitFor(`!document.querySelector('[data-testid="ai-chat-file"][data-state="failed"]')`, 3000)

      // ③ 묻는다 → 그림 모델 · data URL · 원장 · 답이 그림 출처를 인용 · 질문 밑 썸네일 · 칩을 누르면 그 그림
      await askChat(`이 포장 어때 ${stamp}?`)
      await chatSettled(1)
      await waitFor(loaded('[data-testid="ai-chat-message"][data-role="user"] img[data-testid="ai-chat-message-file-thumb"]'), 10000)
      const seen = fakeAi.requests.at(-1)
      const ledger = (await dbQuery(`SELECT model, status FROM ai_usage WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 1`, [ws]))[0]
      const asked = await evaluate(`(() => {
          const s = [...document.querySelectorAll('[data-testid="ai-chat-file-source"]')].map((c) => ({ text: c.textContent, cited: c.dataset.cited, image: c.dataset.image ?? null }))
          const cite = document.querySelector('[data-testid="ai-chat-cite"][data-attachment-id]')
          const used = document.querySelector('[data-testid="ai-chat-model-used"]')?.textContent ?? null
          return { s, cite: cite?.textContent ?? null, used, left: document.querySelectorAll('[data-testid="ai-chat-file"]').length,
            picker: document.querySelector('[data-testid="ai-chat-model"]')?.value ?? null }
        })()`)
      check('★ 묻기 — 공급자에 그림 모델 · PNG data URL 하나 · 원장의 모델도 그것 · 답이 그림 출처 [1] 🖼 를 인용(글 안의 [1]) · 질문 밑 썸네일 · 입력창의 칩은 비었다',
        seen?.body.model === FAKE_AI_VISION_MODEL && seen.images.length === 1 && seen.images[0].startsWith('data:image/png;base64,')
          && ledger?.model === FAKE_AI_VISION_MODEL && ledger?.status === 'completed'
          && asked.s.length === 1 && asked.s[0].image === 'true' && asked.s[0].cited === 'true' && asked.s[0].text.startsWith('[1] 🖼') && asked.s[0].text.includes('붙여넣은 그림')
          && asked.cite === '[1]' && asked.used === FAKE_AI_VISION_MODEL && asked.left === 0,
        JSON.stringify({ model: seen?.body.model, images: seen?.images.map((u) => u.slice(0, 30)), ledger, asked }))
      await clickSelector('[data-testid="ai-chat-file-source"][data-image="true"]')
      const panelOk = await waitFor(loaded('[data-testid="ai-chat-file-passage-image"]'), 8000)
      check('★ 그림 출처 칩을 누르면 그 그림이 펼쳐진다(구절이 아니라 그림 · 페이지 링크가 아니다)',
        panelOk && (await evaluate(`document.querySelector('[data-testid="ai-chat-file-passage"]')?.dataset.image === 'true' && !document.querySelector('[data-testid="ai-chat-file-source"]')?.closest('a')`)),
        await evaluate(`document.querySelector('[data-testid="ai-chat-file-passage"]')?.outerHTML?.slice(0, 300) ?? null`))
      const imageId = (await dbQuery(`SELECT id FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2 AND image IS NOT NULL`, [ws, mate.userId]))[0]?.id
      const thumbUrl = `${BASE}/api/workspaces/${ws}/ai/chat/attachments/${imageId}/image`
      const mine = await fetch(thumbUrl, { headers: { cookie: `nc_session=${mate.token}` } })
      const theirs = await fetch(thumbUrl, { headers: { cookie: `nc_session=${boss.token}` } })
      const head = { status: mine.status, type: mine.headers.get('content-type'), cache: mine.headers.get('cache-control'), nosniff: mine.headers.get('x-content-type-options'), other: theirs.status }
      await mine.arrayBuffer()
      await theirs.arrayBuffer()
      check('★ 썸네일 주소 — 주인은 200(image/png · private, no-store · nosniff) · 워크스페이스 소유자도 남의 그림은 404',
        head.status === 200 && head.type === 'image/png' && head.cache === 'private, no-store' && head.nosniff === 'nosniff' && head.other === 404, JSON.stringify(head))

      // ④ 폰 폭(375) · 어두운 테마 — 다시 연 대화(질문 밑 썸네일 · 그림 출처 · 그림 판) + SVG 의 읽지 못한 칩
      const chatId = (await dbQuery(`SELECT id FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]?.id
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      await evaluate(`document.documentElement.dataset.theme = 'dark'`)
      await dropFile(svgName, 'image/svg+xml', svgB64)
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-file"][data-state="failed"]')`, 10000)
      await clickSelector('[data-testid="ai-chat-file-source"][data-image="true"]')
      await waitFor(loaded('[data-testid="ai-chat-file-passage-image"]'), 8000)
      await waitFor(loaded('[data-testid="ai-chat-message"][data-role="user"] img[data-testid="ai-chat-message-file-thumb"]'), 8000)
      const fits = await evaluate(`(() => { const inner = innerWidth; return { inner, scroll: document.documentElement.scrollWidth,
          all: [...document.querySelectorAll('[data-testid="ai-chat-file"], [data-testid="ai-chat-message-file"], [data-testid="ai-chat-file-source"], [data-testid="ai-chat-file-passage"], [data-testid="ai-chat-file-passage-image"]')]
            .map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.testid, ok: r.width > 0 && r.left >= -1 && r.right <= inner + 1 } }) } })()`)
      const colorOf = (sel, theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const e = document.querySelector(${JSON.stringify(sel)}); const s = e ? getComputedStyle(e) : null
          const out = s ? { color: s.color, background: s.backgroundColor, border: s.borderTopColor } : null
          if (was === undefined) delete root.dataset.theme; else root.dataset.theme = was; return out })()`)
      const chipLight = await colorOf('[data-testid="ai-chat-file"][data-state="failed"]', 'light')
      const chipDark = await colorOf('[data-testid="ai-chat-file"][data-state="failed"]', 'dark')
      const panelLight = await colorOf('[data-testid="ai-chat-file-passage"]', 'light')
      const panelDark = await colorOf('[data-testid="ai-chat-file-passage"]', 'dark')
      const thumbLight = await colorOf('[data-testid="ai-chat-message-file-thumb"]', 'light')
      const thumbDark = await colorOf('[data-testid="ai-chat-message-file-thumb"]', 'dark')
      const svgAgain = await failedText()
      const kinds = new Set(fits.all.map((f) => f.id))
      check('★ 폰 폭(375) · 어두운 테마 — 다시 연 대화의 썸네일 칩 · 그림 출처 · 그림 판 · SVG 까닭 칩이 화면 안(가로 스크롤 없음) · 칩 · 판 · 썸네일 테두리의 색이 바뀐다',
        fits.scroll <= fits.inner + 1 && fits.all.every((f) => f.ok) && kinds.size === 5 && /SVG 그림은 읽지 않습니다/.test(svgAgain ?? '')
          && chipLight !== null && chipLight.background !== chipDark?.background && chipLight.color !== chipDark?.color
          && panelLight !== null && panelLight.background !== panelDark?.background && thumbLight !== null && thumbLight.border !== thumbDark?.border,
        JSON.stringify({ fits, chipLight, chipDark, panelLight, panelDark, thumbLight, thumbDark }))
    } finally {
      await evaluate(`delete document.documentElement.dataset.theme`).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
