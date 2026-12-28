import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickReady, evaluate, key, pagesUrl, saveBody, sectionIf, sectionThrew, send, textRun, typeText, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('데이터베이스 멘션 (DM-1 · F-07-08)')) { try {
    // `@` + 표 이름 → 후보에 데이터베이스(꼬리표 "데이터베이스") → 넣으면 칩이 곧바로 `/db/` 주소 · 표 글리프 → 누르면 표 화면(404 아님)
    // → 새로고침해도 칩이 `/db/` → 옛 주소(`/w/…/<표 id>`)는 표 화면으로 간다(안전망). 정본 [보강 DM-1].
    const stamp = Date.now().toString(36)
    const name = `디엠표${stamp}`
    const db = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name }) })).json()).database
    const host = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `디엠 호스트 ${stamp}` }) })).json()).page.id
    await saveBody(host, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('시작')], properties: {}, format: {}, children: [] }] })
    const MENTION = '[role="listbox"][aria-label="멘션"]'
    const chip = `a.blk-mention-page[data-mention-database="true"][data-mention-id="${db.id}"]`
    const onTable = (id) => `location.pathname.includes('/db/${id}') && !!document.querySelector('[data-testid="db-add-column"]')`
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
      await waitFor(`document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true' && !!document.querySelector('.blk-editor p')`, 15000)
      await waitHydrated('nav[aria-label="페이지 트리"] a[href]', 15000)
      await evaluate(`(() => {
          const editor = document.querySelector('.blk-editor')
          editor.focus()
          const range = document.createRange()
          range.selectNodeContents(editor.querySelector('p'))
          range.collapse(false)
          const selection = window.getSelection()
          selection.removeAllRanges()
          selection.addRange(range)
        })()`)
      for (const ch of ` @${name}`) await typeText(ch)
      const option = `[...document.querySelectorAll('${MENTION} [role="option"]')].find((o) => o.textContent.includes(${JSON.stringify(name)}))`
      check('★ `@` + 표 이름 — 후보에 데이터베이스가 "데이터베이스" 꼬리표로 뜬다(표 글리프)',
        await waitFor(`(() => { const o = ${option}; return !!o && o.textContent.includes('데이터베이스') })()`, 8000),
        await evaluate(`document.querySelector('${MENTION}')?.textContent ?? '(없음)'`))
      await key('Enter')
      check('★ 넣으면 새로고침 없이 데이터베이스 칩 — 주소가 `/db/` · 표 글리프(문서 글리프가 아니다)',
        await waitFor(`(() => { const a = document.querySelector('${chip}'); return !!a && a.getAttribute('href')?.endsWith('/db/${db.id}') && !!a.querySelector('svg.page-glyph') })()`, 8000),
        await evaluate(`document.querySelector('.blk-mention')?.outerHTML ?? '(칩 없음)'`))
      const glyphPaths = await evaluate(`document.querySelector('${chip} svg.page-glyph')?.querySelectorAll('path').length ?? -1`)
      check('칩의 글리프가 표 모양(경로 3개)이다', glyphPaths === 3, String(glyphPaths))
      await sleep(2500)

      await clickReady(chip)
      check('★ 칩을 누르면 표 화면으로 간다(404 가 아니다)', await waitFor(onTable(db.id), 15000), await evaluate(`location.pathname + ' | ' + document.title`))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
      check('★ 페이지로 돌아와 새로고침해도 칩이 `/db/` 주소다',
        await waitFor(`(() => { const a = document.querySelector('${chip}'); return !!a && a.getAttribute('href')?.endsWith('/db/${db.id}') && (a.textContent ?? '').includes(${JSON.stringify(name)}) })()`, 15000),
        await evaluate(`document.querySelector('.blk-mention')?.outerHTML ?? '(칩 없음)'`))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${db.id}` })
      check('★ 옛 주소(`/w/…/<표 id>`)는 표 화면으로 보낸다(안전망)', await waitFor(onTable(db.id), 15000), await evaluate(`location.pathname`))
    } finally {
      for (const id of [db.id, host]) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
