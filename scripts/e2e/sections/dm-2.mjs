import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickReady, clickSelector, clickText, ctx, evaluate, key, makePage, pageMentionRun, pagesUrl, saveBody, sectionIf,
    sectionThrew, send, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('데이터베이스 멘션의 다른 화면 (DM-2 · F-07-08)')) { try {
    // ① 코멘트: `@` + 표 이름 → 후보 꼬리표 "데이터베이스" → 남기면 칩이 `/db/` · 표 글리프 → 누르면 표 화면.
    // ② 공개 화면: 범위 안의 표 멘션은 표 글리프 + 공개 주소 · 범위 밖의 표는 "비공개 페이지"(이름을 싣지 않는다).
    // ③ 버전 미리보기: 표 멘션의 칩이 표 글리프. 정본 [보강 DM-2].
    const stamp = Date.now().toString(36)
    const { createInlineDatabase } = await import(new URL('../../../src/lib/database/database.ts', import.meta.url).href)
    const { publishPage, unpublishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const trash = (id) => fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    const makeDb = async (name) => (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name }) })).json()).database
    const para = (...runs) => ({ id: randomUUID(), type: 'paragraph', title: runs, properties: {}, format: {}, children: [] })
    const made = []
    let publishedPage = null
    try {
      // ① 코멘트
      const name = `디투표${stamp}`
      const db = await makeDb(name)
      const host = await makePage(`디투 코멘트 ${stamp}`)
      made.push(db.id, host)
      const PANEL = '[role="dialog"][aria-label="코멘트"]'
      const chip = `${PANEL} a[data-testid="comment-mention"][data-mention-database="true"][data-page-id="${db.id}"]`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim().startsWith('코멘트'))`, 15000)
      let opened = false
      for (let i = 0; i < 3 && !opened; i += 1) {
        await clickText('코멘트')
        opened = await waitFor(`!!document.querySelector('${PANEL}')`, 4000)
      }
      check('전제 — 코멘트 패널이 열린다', opened)
      check('새 코멘트 입력칸에 쓴다', await clickSelector('textarea[aria-label="새 코멘트"]'))
      await typeText('표 @')
      for (const ch of name) await typeText(ch)
      const option = `[data-testid="comment-mention-option"][data-id="${db.id}"]`
      check('★ 코멘트의 `@` 후보에도 표가 "데이터베이스" 꼬리표로 뜬다',
        await waitFor(`(document.querySelector('${option}')?.textContent ?? '').includes('데이터베이스')`, 8000),
        await evaluate(`document.querySelector('[data-testid="comment-mention-menu"]')?.textContent ?? '(없음)'`))
      await key('Enter')
      await typeText('입니다')
      check('코멘트를 남긴다', await clickText('코멘트 남기기'))
      check('★ 남긴 코멘트의 표 칩 — 주소가 `/db/` · 표 글리프 · 이름',
        await waitFor(`(() => { const a = document.querySelector(${JSON.stringify(chip)}); return !!a && a.getAttribute('href') === '/w/${workspaceId}/db/${db.id}' && !!a.querySelector('svg[data-page-icon]') && a.textContent.includes(${JSON.stringify(name)}) })()`, 10000),
        await evaluate(`document.querySelector('${PANEL} [data-testid="comment-mention"]')?.outerHTML ?? '(칩 없음)'`))
      await sleep(600)
      await clickReady(chip)
      check('★ 코멘트 칩을 누르면 표 화면이다(404 가 아니다)',
        await waitFor(`location.pathname.includes('/db/${db.id}') && !!document.querySelector('[data-testid="db-add-column"]')`, 15000),
        await evaluate(`location.pathname`))

      // ② 공개 화면 — 범위 안(페이지 안의 표) · 범위 밖(최상위의 다른 표)
      const pub = await makePage(`디투 공개 ${stamp}`)
      made.push(pub)
      const front = para(textRun('앞'))
      await saveBody(pub, { blocks: [front] })
      const innerName = `디투안표${stamp}`
      const outerName = `디투밖표${stamp}`
      const inner = await createInlineDatabase(ctx, { parentPageId: pub, name: innerName, at: front.id })
      if (!inner.ok) throw new Error(`안의 표를 못 만들었다: ${JSON.stringify(inner)}`)
      const outer = await makeDb(outerName)
      made.push(outer.id)
      await saveBody(pub, { blocks: [para(textRun('안 '), pageMentionRun(inner.value.id), textRun(' 밖 '), pageMentionRun(outer.id)), { id: inner.value.id, type: 'database', title: [], properties: {}, format: {}, children: [] }] })
      const published = await publishPage(ctx, pub)
      if (!published.ok) throw new Error(`게시 실패: ${JSON.stringify(published)}`)
      publishedPage = pub
      const token = published.value.token
      const html = await (await fetch(`${BASE}/p/${token}`)).text()
      const mentionA = html.match(new RegExp(`<a class="pub-mention"[^>]*data-mention-database="true"[^>]*>.*?</a>`))?.[0] ?? ''
      check('★ 공개 화면 — 범위 안의 표 멘션은 공개 주소 + 표 글리프 + 이름',
        mentionA.includes(`href="/p/${token}/${inner.value.id}"`) && mentionA.includes('<svg') && mentionA.includes(innerName), mentionA || '(칩 없음)')
      check('★ 공개 화면 — 범위 밖의 표는 이름도 주소도 싣지 않고 "비공개 페이지" 다',
        html.includes('비공개 페이지') && !html.includes(outerName) && !html.includes(outer.id), html.includes('비공개 페이지') ? '이름 · id 누출' : '"비공개 페이지" 없음')
      await send('Page.navigate', { url: `${BASE}/p/${token}/${inner.value.id}` })
      check('공개 화면의 표 칩 주소를 열면 공개 표다',
        await waitFor(`document.title.includes(${JSON.stringify(innerName)}) || document.body.textContent.includes(${JSON.stringify(innerName)})`, 10000), await evaluate(`location.pathname`))

      // ③ 버전 미리보기
      const hist = await makePage(`디투 버전 ${stamp}`)
      made.push(hist)
      const age = () => dbQuery(`UPDATE doc_update SET created_at = created_at - interval '3 minutes' WHERE page_id = $1`, [hist])
      await saveBody(hist, { blocks: [para(textRun('버전 '), pageMentionRun(db.id))] })
      await age()
      await saveBody(hist, { blocks: [para(textRun('버전 '), pageMentionRun(db.id), textRun(' 둘째'))] })
      await age()
      await saveBody(hist, { blocks: [para(textRun('버전 '), pageMentionRun(db.id), textRun(' 셋째'))] })
      const DIALOG = '[data-testid="page-history"]'
      const PREVIEW = `${DIALOG} [data-testid="version-preview"]`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${hist}` })
      await waitFor(`!!document.querySelector('[data-testid="page-history-open"]')`, 15000)
      let historyOpen = false
      for (let tries = 0; tries < 6 && !historyOpen; tries += 1) {
        await waitHydrated('[data-testid="page-history-open"]', 15000)
        await clickSelector('[data-testid="page-history-open"]')
        historyOpen = await waitFor(`!!document.querySelector('${DIALOG}')`, 2000)
      }
      check('전제 — 기록 창이 선다', historyOpen)
      check('★ 버전 미리보기의 표 멘션 칩 — 표 글리프 · 이름',
        await waitFor(`(() => { const c = document.querySelector('${PREVIEW} [data-mention-database="true"]'); return !!c && !!c.querySelector('svg.page-glyph') && c.textContent.includes(${JSON.stringify(name)}) })()`, 10000),
        await evaluate(`document.querySelector('${PREVIEW} .blk-mention')?.outerHTML ?? '(칩 없음)'`))
      await key('Escape')
    } finally {
      if (publishedPage !== null) await unpublishPage(ctx, publishedPage).catch(() => {})
      for (const id of made) await trash(id)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
