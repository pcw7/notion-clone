import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, joinAs, json, sectionIf, sectionThrew,
    send, session, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 채팅 — 파일 넣기 (FI-1 · F-10-16)')) { try {
    // 정본 §3.10 [보강 FI-0] · [FI-1]. 이 절이 만든 워크스페이스에서 멤버 한 사람이 묻는다. 공급자는 러너의 가짜 — `가짜 답: <질문>` 이라 질문에
    // `[1][2]` 를 넣으면 두 번호를 인용한 답이 된다. ① 📎 의 파일 입력으로 만든 .docx(ZIP 쓰기로 즉석에서) → 칩이 "붙음"(이름 · 크기) ② 입력 칸에
    // .csv 를 끌어 놓는다 → 둘째 칩 ③ 내용이 DOCX 가 아닌 .docx → 칩이 한국어 까닭(보내지 않는다 · ×로 뺀다) ④ 묻는다 → 질문 밑에 파일 칩 둘 · 답의
    // 파일 출처 칩 둘이 인용됐다 · 칩을 누르면 그 구절 ⑤ 폰 폭(375) · 어두운 테마(`data-theme` 를 직접 박는다) — 단추 · 칩 · 출처 · 구절 판이 화면
    // 안 · 색이 바뀐다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 브라우저 세션 · 화면 · 테마를 되돌린다.
    const { createZipWriter } = await import(new URL('../../../src/lib/export/zip.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`FI-1 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `FI-1 ${stamp}` }) })).json()).workspaceId
    const mate = await joinAs(ws, await createUser(`FI-1 멤버 ${stamp}`), 'member')
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    if (on.status !== 200) throw new Error(`AI 를 켜지 못했다: ${on.status}`)

    // 파일 — 진짜 DOCX(ZIP 쓰기로) · CSV(끌어 놓기용 · base64) · 이름만 .docx 인 글
    const word = `두리안${stamp}`
    const docxName = `납품 보고서 ${stamp}.docx`
    const docxPath = join(e2e.profile, docxName)
    {
      const zip = createZipWriter()
      const body = [`${word} 납품은 수요일이다`, '담당은 김 대리'].map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('')
      const parts = [
        ...zip.add('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
        ...zip.add('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`),
        zip.finish(),
      ]
      writeFileSync(docxPath, Buffer.concat(parts))
    }
    const fakeDocxPath = join(e2e.profile, `fi1-fake-${stamp}.docx`)
    writeFileSync(fakeDocxPath, '이것은 워드 문서가 아니라 그냥 글이다')
    const csvName = `납품표 ${stamp}.csv`
    const csvB64 = Buffer.from(`과일,요일\n${word},수요일\n망고,금요일\n`).toString('base64')

    const AI_URL = `${BASE}/w/${ws}/ai`
    const setInputFiles = async (paths) => {
      await send('DOM.enable')
      const rootId = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: rootId, selector: '[data-testid="ai-chat-file-input"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: paths, nodeId: node })
    }
    // 끌어 오기(dragover — 칸이 표시된다) → 놓기(drop). 같은 DataTransfer 를 두 사건이 쓴다
    const dropFile = async (name, type, b64) => {
      await evaluate(`(() => {
          const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0))
          const dt = new DataTransfer()
          dt.items.add(new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }))
          window.__fi1Drop = dt
          document.querySelector('[data-testid="ai-chat-dropzone"]').dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
        })()`)
      const over = await waitFor(`document.querySelector('[data-testid="ai-chat-dropzone"]')?.dataset.dragging === 'true'`, 3000)
      await evaluate(`document.querySelector('[data-testid="ai-chat-dropzone"]').dispatchEvent(new DragEvent('drop', { dataTransfer: window.__fi1Drop, bubbles: true, cancelable: true }))`)
      return over
    }
    const chips = () => evaluate(`[...document.querySelectorAll('[data-testid="ai-chat-file"]')].map((c) => ({
        state: c.dataset.state, name: c.querySelector('[data-testid="ai-chat-file-name"]')?.textContent ?? null,
        error: c.querySelector('[data-testid="ai-chat-file-error"]')?.textContent ?? null }))`)
    const latestSession = async () => (await dbQuery(`SELECT id FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]?.id

    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: AI_URL })
      await chatReady()

      // ① 📎 의 파일 입력 → DOCX 칩이 붙는다
      const accept = await evaluate(`document.querySelector('[data-testid="ai-chat-file-input"]')?.accept ?? ''`)
      await setInputFiles([docxPath])
      const docxReady = await waitFor(`[...document.querySelectorAll('[data-testid="ai-chat-file"][data-state="ready"]')].some((c) => c.textContent.includes(${JSON.stringify(docxName)}))`, 10000)
      check('★ 📎 — 파일 입력으로 고른 .docx 가 올라가 칩이 "붙음"(이름 · 크기) · 고르개는 받는 형식만(그림은 FI-3 부터 · SVG 는 아니다)',
        docxReady && accept.includes('.docx') && accept.includes('.csv') && accept.includes('.png') && !accept.includes('.svg'), JSON.stringify({ accept, chips: await chips() }))

      // ② 끌어 놓기 → CSV 칩
      const over = await dropFile(csvName, 'text/csv', csvB64)
      const csvReady = await waitFor(`[...document.querySelectorAll('[data-testid="ai-chat-file"][data-state="ready"]')].some((c) => c.textContent.includes(${JSON.stringify(csvName)}))`, 10000)
      check('★ 끌어 놓기 — 입력 칸에 놓은 .csv 가 올라가 둘째 칩이 "붙음" · 끌어 오는 동안 칸이 표시된다', over && csvReady, JSON.stringify({ over, chips: await chips() }))

      // ③ 내용이 DOCX 가 아닌 .docx → 칩이 한국어 까닭 · 보내지 않는다 · × 로 뺀다
      await setInputFiles([fakeDocxPath])
      const failedShown = await waitFor(`!!document.querySelector('[data-testid="ai-chat-file"][data-state="failed"] [data-testid="ai-chat-file-error"]')`, 10000)
      const failedText = await evaluate(`document.querySelector('[data-testid="ai-chat-file"][data-state="failed"] [data-testid="ai-chat-file-error"]')?.textContent ?? null`)
      const draftRows = (await dbQuery(`SELECT name FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2 AND session_id IS NULL ORDER BY created_at`, [ws, mate.userId])).map((r) => r.name)
      check('★ 읽지 못한 파일 — 칩이 한국어 까닭("내용이 확장자와 맞지 않습니다")을 보이고 서버에는 줄이 없다(붙은 둘만)',
        failedShown && /확장자와 맞지 않습니다/.test(failedText ?? '') && JSON.stringify(draftRows) === JSON.stringify([docxName, csvName]),
        JSON.stringify({ failedText, draftRows }))
      await clickSelector('[data-testid="ai-chat-file"][data-state="failed"] [data-testid="ai-chat-file-remove"]')
      await waitFor(`!document.querySelector('[data-testid="ai-chat-file"][data-state="failed"]')`, 3000)

      // ④ 묻는다 → 질문 밑의 파일 칩 둘 · 답의 파일 출처 둘(인용) · 칩을 누르면 그 구절
      await askChat(`[1][2] ${word} 납품 언제?`)
      await chatSettled(1)
      const asked = await evaluate(`(() => {
          const q = [...document.querySelectorAll('[data-testid="ai-chat-message"][data-role="user"] [data-testid="ai-chat-message-file"]')].map((c) => c.textContent)
          const s = [...document.querySelectorAll('[data-testid="ai-chat-file-source"]')].map((c) => ({ text: c.textContent, cited: c.dataset.cited }))
          const cites = document.querySelectorAll('[data-testid="ai-chat-cite"][data-attachment-id]').length
          return { q, s, cites, left: document.querySelectorAll('[data-testid="ai-chat-file"]').length }
        })()`)
      check('★ 묻기 — 질문 밑에 파일 칩 둘 · 답의 출처가 두 파일을 [1] [2] 로 인용한다(📎 이름) · 입력창의 칩은 비었다',
        asked.q.length === 2 && asked.s.length === 2 && asked.s.every((x) => x.cited === 'true') && asked.s[0].text.startsWith('[1] 📎') && asked.s[0].text.includes(docxName)
          && asked.s[1].text.includes(csvName) && asked.cites === 2 && asked.left === 0,
        JSON.stringify(asked))
      await clickSelector('[data-testid="ai-chat-file-source"]')
      const passageOk = await waitFor(`(document.querySelector('[data-testid="ai-chat-file-passage-text"]')?.textContent ?? '').includes(${JSON.stringify(`${word} 납품은 수요일이다`)})`, 8000)
      check('★ 파일 출처 칩을 누르면 그 구절이 펼쳐진다(페이지 링크가 아니다)', passageOk && (await evaluate(`!document.querySelector('[data-testid="ai-chat-file-source"]')?.closest('a')`)),
        await evaluate(`document.querySelector('[data-testid="ai-chat-file-passage"]')?.outerHTML?.slice(0, 300) ?? null`))

      // ⑤ 폰 폭(375) · 어두운 테마 — 다시 연 대화(질문 밑 칩 · 출처 · 구절) + 읽지 못한 칩을 하나 만든다
      const chatId = await latestSession()
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      await evaluate(`document.documentElement.dataset.theme = 'dark'`)
      await setInputFiles([fakeDocxPath])
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-file"][data-state="failed"]')`, 10000)
      await clickSelector('[data-testid="ai-chat-file-source"]')
      await waitFor(`document.querySelector('[data-testid="ai-chat-file-passage"]')?.dataset.state === 'ready'`, 8000)
      const fits = await evaluate(`(() => { const inner = innerWidth; return { inner, scroll: document.documentElement.scrollWidth,
          all: [...document.querySelectorAll('[data-testid="ai-chat-file-add"], [data-testid="ai-chat-file"], [data-testid="ai-chat-message-file"], [data-testid="ai-chat-file-source"], [data-testid="ai-chat-file-passage"]')]
            .map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.testid, ok: r.width > 0 && r.left >= -1 && r.right <= inner + 1 } }) } })()`)
      const colorOf = (sel, theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const e = document.querySelector(${JSON.stringify(sel)}); const s = e ? getComputedStyle(e) : null
          const out = s ? { color: s.color, background: s.backgroundColor } : null
          if (was === undefined) delete root.dataset.theme; else root.dataset.theme = was; return out })()`)
      const chipLight = await colorOf('[data-testid="ai-chat-file"][data-state="failed"]', 'light')
      const chipDark = await colorOf('[data-testid="ai-chat-file"][data-state="failed"]', 'dark')
      const panelLight = await colorOf('[data-testid="ai-chat-file-passage"]', 'light')
      const panelDark = await colorOf('[data-testid="ai-chat-file-passage"]', 'dark')
      const kinds = new Set(fits.all.map((f) => f.id))
      check('★ 폰 폭(375) · 어두운 테마 — 📎 단추 · 입력창 칩 · 질문 밑 칩 · 파일 출처 · 구절 판이 화면 안(가로 스크롤 없음) · 칩 · 판의 색이 바뀐다',
        fits.scroll <= fits.inner + 1 && fits.all.every((f) => f.ok) && kinds.size === 5
          && chipLight !== null && chipLight.background !== chipDark?.background && chipLight.color !== chipDark?.color
          && panelLight !== null && panelLight.background !== panelDark?.background,
        JSON.stringify({ fits, chipLight, chipDark, panelLight, panelDark }))
    } finally {
      await evaluate(`delete document.documentElement.dataset.theme`).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
