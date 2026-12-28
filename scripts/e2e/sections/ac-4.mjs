export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session, waitFor, workspaceId,
  } = e2e

  if (sectionIf('계정 — API 로 한 일 (AC-4 · F-14-14)')) { try {
    // 정본 §3.2 [보강 AC-0] ⑪ ⑫ [AC-4] — 개인 토큰의 행위는 그 사람의 것이다(같은 사람 id — 봇 행이 없다). 길은 DB 가 트랜잭션의 행위자에서
    // 채우고(`notion.actor_kind` · 0159) 화면은 그 사람의 이름 뒤에 "API 로" 를 붙인다. 새 멤버가 설정의 토큰 라우트로 토큰을 만들고 그 토큰
    // (Bearer + Notion-Version)으로 자기 페이지의 제목을 고치고 · 문단을 붙이고 · 코멘트를 단다 → 그 사람의 브라우저: 페이지 메뉴의 마지막 편집 ·
    // 코멘트의 작성자 줄 · 업데이트 패널의 줄이 "이름 (API 로)" · 만든 사람(앱에서 만들었다)은 이름만 · 어두운 테마도 같다. 앱에서 다시 고치면
    // 마지막 편집의 표지가 사라진다. 자기 데이터를 스스로 만들고 끝에 브라우저 세션을 소유자로 되돌린다.
    const stamp = Date.now()
    const VERSION = '2025-09-03'
    // 이름에 "API 로" 를 넣지 않는다 — 아래 검사가 표지가 없음을 그 글자로 본다
    const mateName = `토큰의 주인 ${stamp}`
    const VIA = `${mateName} (API 로)`
    const mate = await joinAs(workspaceId, await createUser(mateName), 'member')
    const asMate = { ...json, cookie: `nc_session=${mate.token}` }
    const made = await fetch(`${BASE}/api/workspaces/${workspaceId}/api-tokens`, { method: 'POST', headers: asMate, body: JSON.stringify({ name: `AC-4 e2e ${stamp}` }) })
    const apiToken = (await made.json().catch(() => null))?.token
    if (made.status !== 201 || typeof apiToken !== 'string') throw new Error(`토큰을 만들지 못했다: ${made.status}`)
    const v1 = async (method, path, body) => {
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: { authorization: `Bearer ${apiToken}`, 'notion-version': VERSION, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: res.status, body: await res.json().catch(() => null) }
    }
    const runs = (content) => [{ text: { content } }]
    const created = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
      method: 'POST', headers: asMate, body: JSON.stringify({ title: `AC-4 앱에서 만든 페이지 ${stamp}`, privateTop: true }),
    })
    const pageId = (await created.json().catch(() => null))?.page?.id
    const renamed = await v1('PATCH', `/v1/pages/${pageId}`, { properties: { title: { title: runs(`API 로 고친 제목 ${stamp}`) } } })
    const appended = await v1('PATCH', `/v1/blocks/${pageId}/children`, { children: [{ type: 'paragraph', paragraph: { rich_text: runs(`API 로 쓴 문단 ${stamp}`) } }] })
    const commented = await v1('POST', '/v1/comments', { parent: { page_id: pageId }, rich_text: runs(`API 로 단 코멘트 ${stamp}`) })
    check('전제 — 토큰으로 제목 · 문단 · 코멘트를 쓴다 · 응답의 사람은 그 사람(봇이 아니다)',
      typeof pageId === 'string' && renamed.status === 200 && appended.status === 200 && commented.status === 200
        && renamed.body?.last_edited_by?.id === mate.userId && commented.body?.created_by?.id === mate.userId,
      JSON.stringify({ renamed: renamed.status, appended: appended.status, commented: commented.status, by: renamed.body?.last_edited_by }))

    const PAGE = `${BASE}/w/${workspaceId}/${pageId}`
    const EDIT_INFO = `!!document.querySelector('[data-testid="page-edit-info"]')`
    const lastEdit = () => evaluate(`(() => { const el = document.querySelector('[data-testid="page-edit-last"]'); const c = document.querySelector('[data-testid="page-edit-created"]')
        return { last: el?.textContent ?? null, flag: el?.dataset.viaApi ?? null, created: c?.textContent ?? null } })()`)
    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: PAGE })
      await waitFor(EDIT_INFO, 15000)
      const info = await lastEdit()
      check('★ 페이지 메뉴의 마지막 편집 — "이름 (API 로)" · 만든 사람(앱에서 만들었다)은 이름만',
        info.last?.startsWith(`마지막 편집 ${VIA} · `) === true && info.flag === 'true'
          && info.created?.startsWith(`만든 사람 ${mateName} · `) === true && !info.created.includes('API 로'),
        JSON.stringify(info))

      // 코멘트 패널 — 하이드레이션 전의 클릭은 사라진다(§6) · 작성자 줄이 설 때까지 다시 누른다
      const AUTHOR = '[data-testid="comment-author"]'
      for (let tries = 0; tries < 6; tries += 1) {
        await clickSelector('[data-testid="comment-panel-toggle"]')
        if (await waitFor(`!!document.querySelector('${AUTHOR}')`, 3000)) break
      }
      const author = await evaluate(`(() => { const a = document.querySelector('${AUTHOR}'); return a ? { text: a.textContent, flag: a.dataset.viaApi ?? null } : null })()`)
      check('★ 코멘트의 작성자 줄 — "이름 (API 로) · 시각"', author?.text?.startsWith(`${VIA} · `) === true && author?.flag === 'true', JSON.stringify(author))

      // 업데이트 패널 — 코멘트를 단 줄의 사람
      await send('Page.navigate', { url: PAGE })
      await waitFor(`!!document.querySelector('[data-testid="page-updates-open"]')`, 15000)
      const ITEM = '[data-testid="page-updates"] [data-testid="page-update-item"]'
      let opened = false
      for (let tries = 0; tries < 6 && !opened; tries += 1) {
        await clickSelector('[data-testid="page-updates-open"]')
        opened = await waitFor(`!!document.querySelector('${ITEM}')`, 3000)
      }
      const commentLines = await evaluate(`[...document.querySelectorAll('${ITEM}[data-type="comment.created"]')].map((li) => li.textContent)`)
      check('★ 업데이트 패널 — 코멘트를 단 줄의 사람이 "이름 (API 로)"', opened && commentLines.length === 1 && commentLines[0].includes(VIA), JSON.stringify({ opened, commentLines }))

      // 어두운 테마 — 글자만 붙인다(새 색이 없다) · 같은 표지
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await send('Page.navigate', { url: PAGE })
      await waitFor(EDIT_INFO, 15000)
      const dark = { ...(await lastEdit()), dark: await evaluate(`matchMedia('(prefers-color-scheme: dark)').matches`) }
      check('어두운 테마 — 같은 표지', dark.dark === true && dark.last?.includes(VIA) === true && dark.flag === 'true', JSON.stringify(dark))
      await send('Emulation.setEmulatedMedia', { features: [] })

      // 앱에서 다시 고치면 마지막 편집은 앱의 것 — 같은 사람 · 표지가 사라진다
      const appRename = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${pageId}`, { method: 'PATCH', headers: asMate, body: JSON.stringify({ title: `앱에서 고친 제목 ${stamp}` }) })
      await send('Page.navigate', { url: PAGE })
      await waitFor(EDIT_INFO, 15000)
      const back = await lastEdit()
      check('★ 앱에서 다시 고치면 마지막 편집의 표지가 사라진다(같은 사람)',
        appRename.ok && back.last?.startsWith(`마지막 편집 ${mateName} · `) === true && !back.last.includes('API 로') && back.flag === null,
        JSON.stringify({ status: appRename.status, back }))
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
