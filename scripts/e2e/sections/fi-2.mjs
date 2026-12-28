import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, joinAs, json, sectionIf, sectionThrew,
    send, session, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 채팅 — PDF 넣기 (FI-2 · F-10-16)')) { try {
    // 정본 §3.10 [보강 FI-0] · [FI-2]. 이 절이 만든 워크스페이스에서 멤버 한 사람이 묻는다. 공급자는 러너의 가짜 — `가짜 답: <질문>` 이라 질문에
    // `[2]` 를 넣으면 둘째 출처를 인용한 답이 된다. PDF 는 시험 도구(`testing/pdf-fixtures.ts`)로 즉석에서 만든다(바이너리 픽스처 없음).
    // ① 📎 로 2쪽 PDF(1쪽은 몫보다 길다 — 머리 + 2쪽의 걸린 곳으로 나뉜다) → 칩이 "붙음" ② 스캔한 PDF(글 층 없음) → 칩이 한국어 까닭 · 줄이 없다
    // ③ 묻는다 → 답이 그 파일의 2쪽 구절을 인용한다(출처 칩 · 글 안의 [2] 에 "p. 2") · 칩을 누르면 그 구절과 쪽 ④ 폰 폭(375) · 어두운 테마
    // (`data-theme` 를 직접 박는다) — 칩 · 쪽 표지 · 구절 판이 화면 안 · 색이 바뀐다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    const { buildPdf, SCANNED_PAGE } = await import(new URL('../../../src/lib/testing/pdf-fixtures.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`FI-2 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `FI-2 ${stamp}` }) })).json()).workspaceId
    const mate = await joinAs(ws, await createUser(`FI-2 멤버 ${stamp}`), 'member')
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    if (on.status !== 200) throw new Error(`AI 를 켜지 못했다: ${on.status}`)

    const word = `람부탄${stamp}`
    const pdfName = `출하 계획 ${stamp}.pdf`
    const pdfPath = join(e2e.profile, pdfName)
    const filler = Array.from({ length: 200 }, (_, i) => `채움 ${i} 줄 — 이 줄은 아무 뜻이 없는 글로 쪽을 채운다`)
    writeFileSync(pdfPath, buildPdf([filler, [`${word} 출하는 화요일이다`, '담당은 김 대리']]))
    const scanName = `스캔 ${stamp}.pdf`
    const scanPath = join(e2e.profile, scanName)
    writeFileSync(scanPath, buildPdf([SCANNED_PAGE, SCANNED_PAGE]))

    const AI_URL = `${BASE}/w/${ws}/ai`
    const setInputFiles = async (paths) => {
      await send('DOM.enable')
      const rootId = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: rootId, selector: '[data-testid="ai-chat-file-input"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: paths, nodeId: node })
    }
    const failedText = () => evaluate(`document.querySelector('[data-testid="ai-chat-file"][data-state="failed"] [data-testid="ai-chat-file-error"]')?.textContent ?? null`)

    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: AI_URL })
      await chatReady()

      // ① 📎 → PDF 칩이 붙는다 · 고르개가 .pdf 를 받는다
      const accept = await evaluate(`document.querySelector('[data-testid="ai-chat-file-input"]')?.accept ?? ''`)
      await setInputFiles([pdfPath])
      const pdfReady = await waitFor(`[...document.querySelectorAll('[data-testid="ai-chat-file"][data-state="ready"]')].some((c) => c.textContent.includes(${JSON.stringify(pdfName)}))`, 15000)
      const stored = (await dbQuery(`SELECT format, content FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2`, [ws, mate.userId]))
      check('★ 📎 — 고른 2쪽 PDF 가 올라가 칩이 "붙음" · 고르개가 .pdf 를 받는다 · 서버에는 쪽 머리 줄과 함께 읽은 글(형식 pdf)',
        pdfReady && accept.split(',').includes('.pdf') && stored.length === 1 && stored[0].format === 'pdf'
          && stored[0].content.startsWith('[페이지 1]\n채움 0 줄') && stored[0].content.includes(`[페이지 2]\n${word} 출하는 화요일이다`),
        JSON.stringify({ accept, stored: stored.map((r) => ({ format: r.format, head: r.content.slice(0, 40) })) }))

      // ② 스캔한 PDF → 칩이 한국어 까닭 · 줄이 없다 · × 로 뺀다
      await setInputFiles([scanPath])
      const scanShown = await waitFor(`!!document.querySelector('[data-testid="ai-chat-file"][data-state="failed"] [data-testid="ai-chat-file-error"]')`, 15000)
      const scanText = await failedText()
      const rows = (await dbQuery(`SELECT name FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at`, [ws, mate.userId])).map((r) => r.name)
      check('★ 스캔한 PDF(글 층 없음) — 칩이 "글이 없는 PDF 입니다(스캔한 문서) — PDF 속 그림은 읽지 않습니다" · 서버에는 줄이 없다(붙은 PDF 하나만)',
        scanShown && /글이 없는 PDF 입니다\(스캔한 문서\) — PDF 속 그림은 읽지 않습니다/.test(scanText ?? '') && JSON.stringify(rows) === JSON.stringify([pdfName]),
        JSON.stringify({ scanText, rows }))
      await clickSelector('[data-testid="ai-chat-file"][data-state="failed"] [data-testid="ai-chat-file-remove"]')
      await waitFor(`!document.querySelector('[data-testid="ai-chat-file"][data-state="failed"]')`, 3000)

      // ③ 묻는다 → 답이 그 파일의 2쪽을 인용한다 · 칩을 누르면 그 구절과 쪽
      await askChat(`[2] ${word} 출하 언제?`)
      await chatSettled(1)
      const asked = await evaluate(`(() => {
          const s = [...document.querySelectorAll('[data-testid="ai-chat-file-source"]')].map((c) => ({ text: c.textContent, cited: c.dataset.cited, page: c.dataset.page ?? null,
            label: c.querySelector('[data-testid="ai-chat-file-source-page"]')?.textContent ?? null }))
          const cite = document.querySelector('[data-testid="ai-chat-cite"][data-attachment-id]')
          return { s, citeText: cite?.textContent ?? null, citeTitle: cite?.getAttribute('title') ?? null }
        })()`)
      const second = asked.s.find((x) => x.text.startsWith('[2] 📎'))
      check('★ 묻기 — 답이 PDF 를 [2] 로 인용하고 그 출처 칩 · 글 안의 [2] 가 "p. 2"(머리 [1] 은 p. 1 · 인용 안 함)',
        asked.s.length === 2 && second !== undefined && second.cited === 'true' && second.page === '2' && /p\. 2/.test(second.label ?? '')
          && second.text.includes(pdfName) && asked.s[0].page === '1' && asked.s[0].cited === 'false'
          && asked.citeText === '[2]' && (asked.citeTitle ?? '').endsWith('· p. 2'),
        JSON.stringify(asked))
      await clickSelector('[data-testid="ai-chat-file-source"][data-page="2"]')
      const passageOk = await waitFor(`(document.querySelector('[data-testid="ai-chat-file-passage-text"]')?.textContent ?? '').startsWith(${JSON.stringify(`${word} 출하는 화요일이다`)})`, 8000)
      const passagePage = await evaluate(`document.querySelector('[data-testid="ai-chat-file-passage-page"]')?.textContent ?? null`)
      check('★ 2쪽 출처 칩을 누르면 그 구절(2쪽의 걸린 줄부터)과 쪽 "p. 2" 가 펼쳐진다', passageOk && passagePage === 'p. 2',
        JSON.stringify({ passagePage, html: await evaluate(`document.querySelector('[data-testid="ai-chat-file-passage"]')?.outerHTML?.slice(0, 300) ?? null`) }))

      // ④ 폰 폭(375) · 어두운 테마 — 다시 연 대화(쪽 표지가 남는다) + 스캔한 PDF 의 읽지 못한 칩
      const chatId = (await dbQuery(`SELECT id FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ws, mate.userId]))[0]?.id
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${AI_URL}?s=${chatId}` })
      await chatReady()
      await chatSettled(1)
      await evaluate(`document.documentElement.dataset.theme = 'dark'`)
      await setInputFiles([scanPath])
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-file"][data-state="failed"]')`, 15000)
      await clickSelector('[data-testid="ai-chat-file-source"][data-page="2"]')
      await waitFor(`document.querySelector('[data-testid="ai-chat-file-passage"]')?.dataset.state === 'ready'`, 8000)
      const fits = await evaluate(`(() => { const inner = innerWidth; return { inner, scroll: document.documentElement.scrollWidth,
          all: [...document.querySelectorAll('[data-testid="ai-chat-file"], [data-testid="ai-chat-file-source"], [data-testid="ai-chat-file-source-page"], [data-testid="ai-chat-file-passage"], [data-testid="ai-chat-file-passage-page"]')]
            .map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.testid, ok: r.width > 0 && r.left >= -1 && r.right <= inner + 1 } }) } })()`)
      const colorOf = (sel, theme) => evaluate(`(() => { const root = document.documentElement; const was = root.dataset.theme; root.dataset.theme = ${JSON.stringify(theme)}
          const e = document.querySelector(${JSON.stringify(sel)}); const s = e ? getComputedStyle(e) : null
          const out = s ? { color: s.color, background: s.backgroundColor } : null
          if (was === undefined) delete root.dataset.theme; else root.dataset.theme = was; return out })()`)
      const chipLight = await colorOf('[data-testid="ai-chat-file"][data-state="failed"]', 'light')
      const chipDark = await colorOf('[data-testid="ai-chat-file"][data-state="failed"]', 'dark')
      const pageLight = await colorOf('[data-testid="ai-chat-file-passage-page"]', 'light')
      const pageDark = await colorOf('[data-testid="ai-chat-file-passage-page"]', 'dark')
      const reopenedLabel = await evaluate(`document.querySelector('[data-testid="ai-chat-file-source"][data-page="2"] [data-testid="ai-chat-file-source-page"]')?.textContent ?? null`)
      const scanAgain = await failedText()
      const kinds = new Set(fits.all.map((f) => f.id))
      check('★ 폰 폭(375) · 어두운 테마 — 다시 열어도 "p. 2" · 스캔 PDF 의 까닭 칩 · 출처 칩 · 쪽 표지 · 구절 판이 화면 안(가로 스크롤 없음) · 칩 · 쪽 표지의 색이 바뀐다',
        fits.scroll <= fits.inner + 1 && fits.all.every((f) => f.ok) && kinds.size === 5 && /p\. 2/.test(reopenedLabel ?? '') && /글이 없는 PDF/.test(scanAgain ?? '')
          && chipLight !== null && chipLight.background !== chipDark?.background && chipLight.color !== chipDark?.color
          && pageLight !== null && pageLight.color !== pageDark?.color,
        JSON.stringify({ fits, reopenedLabel, chipLight, chipDark, pageLight, pageDark }))
    } finally {
      await evaluate(`delete document.documentElement.dataset.theme`).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
