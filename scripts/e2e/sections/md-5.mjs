import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const { BASE, check, clickSelector, ctx, evaluate, saveBody, sectionIf, sectionThrew, send, src, textRun, waitFor, workspaceId } = e2e

  if (sectionIf('Markdown 으로 복사 — 페이지 메뉴 (MD-5 · F-09-22)')) { try {
    // 정본 §3.1 [보강 MD-5]. 읽는 길의 규칙(권한 · 멘션 거르기 · 공개 API 와 같은 글 · 상한 · 정책)은 `page-markdown-copy.db.test.ts` 가 본다. 여기서는 화면:
    // "···" → "Markdown 으로 복사" → 클립보드에 쓴 글(# 제목 · 본문 한 줄 · 하위 페이지 링크) · 알림 · 클립보드가 막히면 말한다.
    // 헤드리스의 실제 클립보드는 믿지 않는다 — `navigator.clipboard.writeText` 를 가로채 받은 글을 window 에 남긴다. 스스로 데이터를 만든다.
    const { createPage, titleFromPlainText } = await import(src('block/page.ts'))
    const { loadPageBody } = await import(src('block/save-page-body.ts'))
    const stamp = Date.now()
    const parentId = (await createPage(ctx, { title: titleFromPlainText(`복사 확인 ${stamp}`) })).id
    const childId = (await createPage(ctx, { title: titleFromPlainText(`복사 하위 ${stamp}`), parentPageId: parentId })).id
    const bodyLine = `복사할 본문 한 줄 ${stamp}`
    const loaded = await loadPageBody(ctx, parentId)
    const refs = (loaded?.doc.blocks ?? []).filter((b) => b.id === childId)
    await saveBody(parentId, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun(bodyLine)], properties: {}, format: {}, children: [] }, ...refs] })

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${parentId}` })
    await waitFor(`!!document.querySelector('[data-testid="copy-markdown"]')`, 15000)
    await evaluate(`(() => { window.__copied = null; navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve() } })()`)
    await clickSelector('[data-testid="copy-markdown"]')
    const got = await waitFor(`window.__copied !== null`, 10000)
    const text = got ? await evaluate('window.__copied') : ''
    check('★ "Markdown 으로 복사" — 클립보드에 # 제목 · 본문 한 줄이 든다',
      got && text.startsWith(`# 복사 확인 ${stamp}\n`) && text.includes(bodyLine), JSON.stringify(text).slice(0, 300))
    check('★ 하위 페이지는 앱 주소의 절대 링크로 — 붙여 넣은 곳에서 눌러 열 수 있다',
      new RegExp(`\\[복사 하위 ${stamp}\\]\\(https?://[^)\\s]+/w/${workspaceId}/${childId}\\)`).test(text), JSON.stringify(text).slice(0, 400))
    check('★ 알림 — "Markdown 을 복사했습니다."',
      await waitFor(`(() => { const n = document.querySelector('[data-testid="copy-markdown-notice"]'); return !!n && n.getAttribute('role') === 'status' && n.textContent.includes('Markdown 을 복사했습니다') })()`, 5000),
      await evaluate(`document.querySelector('[data-testid="copy-markdown-notice"]')?.textContent ?? '(알림 없음)'`))

    // 클립보드가 거부하면 조용히 넘기지 않는다
    await evaluate(`navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); document.execCommand = () => false`)
    await waitFor(`!document.querySelector('[data-testid="copy-markdown-notice"]')`, 8000)
    await clickSelector('[data-testid="copy-markdown"]')
    check('클립보드가 거부하면 이유를 알린다',
      await waitFor(`(() => { const n = document.querySelector('[data-testid="copy-markdown-notice"]'); return !!n && n.getAttribute('role') === 'alert' && n.textContent.includes('복사하지 못했습니다') })()`, 8000),
      await evaluate(`document.querySelector('[data-testid="copy-markdown-notice"]')?.textContent ?? '(알림 없음)'`))

    // 읽는 길의 응답은 캐시하지 않는다
    const route = await evaluate(`fetch('/api/workspaces/${workspaceId}/pages/${parentId}/markdown').then(async (r) => ({ status: r.status, cache: r.headers.get('cache-control'), body: await r.json() }))`)
    check('읽는 길 — 200 · cache-control: no-store · { markdown, truncated }',
      route.status === 200 && route.cache === 'no-store' && route.body.truncated === false && typeof route.body.markdown === 'string', JSON.stringify(route).slice(0, 200))
  } catch (thrown) { await sectionThrew(thrown) } }
}
