import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, evaluate, pagesUrl, patchPage, sectionIf, sectionThrew, send, textRun, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('열린 화면의 이름 · 아이콘 실시간 (ST-7 · F-07-16)')) { try {
    // 열린 화면의 탭 제목 · 탭 아이콘 · 데이터베이스 제목 · 템플릿 탭 제목이 `nc:page-trail`(머리 경로가 이미 받는 줄)로 새로 고침 없이 따라간다.
    // 정본 [보강 ST-4] 끝 "ST-7". 새 요청이 없다 — 경로의 지금 칸(템플릿은 표 칸)에서 읽는다.
    const stamp = Date.now().toString(36)
    const patchDb = (id, body) => fetch(`${apiUrl}/databases/${id}`, { method: 'PATCH', headers: authed, body: JSON.stringify(body) })
    const page = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `탭글 ${stamp}` }) })).json()).page.id
    const db = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `탭표${stamp}` }) })).json()).database
    const tdb = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `탭틀표${stamp}` }) })).json()).database
    const tpl = (await (await fetch(`${apiUrl}/data-sources/${tdb.dataSourceId}/templates`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `탭틀 ${stamp}` }) })).json()).template
    const { emojiTabIconHref } = await import(new URL('../../../src/lib/nav/tab-icon.ts', import.meta.url).href)
    const title = () => evaluate('document.title')
    const titleHas = (text) => waitFor(`document.title.includes(${JSON.stringify(text)})`, 15000)
    const iconIs = (emoji) => waitFor(`document.head.querySelector('link[data-document-icon]')?.getAttribute('href') === ${JSON.stringify(emojiTabIconHref(emoji))}`, 15000)
    const renderedAt = () => evaluate(`document.querySelector('[data-testid="sidebar-nav"]')?.dataset.renderedAt ?? null`)
    const NAVSEL = 'nav[aria-label="상위 경로"]'
    try {
      // ① 페이지 화면
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.title.includes(${JSON.stringify(`탭글 ${stamp}`)}) && (document.querySelector('${NAVSEL}')?.textContent ?? '').includes(${JSON.stringify(`탭글 ${stamp}`)})`, 15000)
      await waitHydrated(`${NAVSEL} a`, 15000)
      await sleep(1500)
      await evaluate(`window.__st7Mark = '${stamp}'`)
      const at0 = await renderedAt()
      await patchPage(page, { title: `탭글 새 이름 ${stamp}`, icon: { type: 'emoji', emoji: '🔥' } })
      check('★ 페이지 이름을 바꾸면 탭 제목이 새로고침 없이 따라간다', await titleHas(`탭글 새 이름 ${stamp}`), String(await title()))
      check('★ 페이지 아이콘을 바꾸면 탭 아이콘이 따라간다', await iconIs('🔥'), String(await evaluate(`document.head.querySelector('link[data-document-icon]')?.getAttribute('href') ?? '(없음)'`)))
      check('★ 페이지 화면을 새로 읽지 않았다 — 표지 · 사이드바 렌더 시각이 그대로다',
        (await evaluate('window.__st7Mark')) === stamp && (await renderedAt()) === at0, `${await evaluate('window.__st7Mark')} ${at0} → ${await renderedAt()}`)
      await patchPage(page, { title: '' })
      check('빈 이름이면 탭 제목은 "제목 없음"', await titleHas('제목 없음'), String(await title()))

      // ② 데이터베이스 화면 — 탭 제목 · 제목 칸 · 편집 중 보호
      const dbInput = '[aria-label="데이터베이스 이름"]'
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`document.title.includes(${JSON.stringify(`탭표${stamp}`)}) && document.querySelector('${dbInput}')?.value === ${JSON.stringify(`탭표${stamp}`)}`, 15000)
      await waitHydrated(`${NAVSEL} a`, 15000)
      await sleep(1500)
      await evaluate(`window.__st7Mark = '${stamp}d'`)
      const at1 = await renderedAt()
      await patchDb(db.id, { name: `탭표 새 이름 ${stamp}` })
      check('★ 표 이름을 바꾸면 탭 제목이 따라간다', await titleHas(`탭표 새 이름 ${stamp}`), String(await title()))
      check('★ 표 이름을 바꾸면 제목 칸도 따라간다(편집 중이 아닐 때)',
        await waitFor(`document.querySelector('${dbInput}')?.value === ${JSON.stringify(`탭표 새 이름 ${stamp}`)}`, 15000), String(await evaluate(`document.querySelector('${dbInput}')?.value`)))
      check('★ 데이터베이스 화면을 새로 읽지 않았다', (await evaluate('window.__st7Mark')) === `${stamp}d` && (await renderedAt()) === at1, `${await evaluate('window.__st7Mark')} ${at1} → ${await renderedAt()}`)
      // 제목 칸에 포커스를 두고 글자를 친 상태에서 다른 쪽이 바꾸면 친 글자를 덮어쓰지 않는다
      await evaluate(`document.querySelector('${dbInput}').focus()`)
      await typeText('X')
      const typed = await evaluate(`document.querySelector('${dbInput}')?.value`)
      await patchDb(db.id, { name: `탭표 남이 바꿈 ${stamp}` })
      const tabFollowed = await titleHas(`탭표 남이 바꿈 ${stamp}`)
      await sleep(1500)
      check('★ 제목 칸을 편집하는 중이면 다른 쪽이 바꿔도 친 글자를 덮어쓰지 않는다(탭 제목은 따라간다)',
        tabFollowed && (await evaluate(`document.querySelector('${dbInput}')?.value`)) === typed && typed.endsWith('X'),
        JSON.stringify({ tabFollowed, typed, now: await evaluate(`document.querySelector('${dbInput}')?.value`) }))
      await evaluate(`document.querySelector('${dbInput}').blur()`)

      // ④ 데이터베이스 화면의 행 피크 — 피크의 머리 경로도 따라가고 탭 제목은 데이터베이스 화면의 것
      const titleProp = (await (await fetch(`${apiUrl}/views/${db.defaultViewId}`, { headers: authed })).json()).view.columns.find((c) => c.type === 'title').propertyId
      const rowId = (await (await fetch(`${apiUrl}/views/${db.defaultViewId}/rows`, {
        method: 'POST', headers: authed, body: JSON.stringify({ cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(`탭행 ${stamp}`)] } }] }),
      })).json()).row.id
      await patchDb(db.id, { name: `탭표 피크 ${stamp}` })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?peek=${rowId}` })
      const PEEKNAV = `[data-testid="peek-page"] ${NAVSEL}`
      await waitFor(`(document.querySelector('${PEEKNAV}')?.textContent ?? '').includes(${JSON.stringify(`탭표 피크 ${stamp}`)}) && document.title.includes(${JSON.stringify(`탭표 피크 ${stamp}`)})`, 15000)
      await waitHydrated(`${PEEKNAV} a`, 15000)
      await sleep(1500)
      await patchDb(db.id, { name: `탭표 피크 새 이름 ${stamp}` })
      check('★ 피크를 연 채 표 이름을 바꾸면 피크의 머리 경로가 따라간다',
        await waitFor(`(document.querySelector('${PEEKNAV}')?.textContent ?? '').includes(${JSON.stringify(`탭표 피크 새 이름 ${stamp}`)})`, 15000),
        String(await evaluate(`document.querySelector('${PEEKNAV}')?.textContent ?? '(없음)'`)))
      check('★ 피크가 열려 있어도 탭 제목은 데이터베이스 화면의 이름이다(행 이름이 아니다)',
        await titleHas(`탭표 피크 새 이름 ${stamp}`) && !(await title()).includes(`탭행 ${stamp}`), String(await title()))

      // ③ 템플릿 화면 — 탭 제목 · 탭 아이콘(표의 것)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${tdb.id}/templates/${tpl.id}` })
      await waitFor(`!!document.querySelector('[data-testid="template-banner"]') && document.title.includes(${JSON.stringify(`탭틀표${stamp}`)})`, 15000)
      await waitHydrated(`${NAVSEL} a`, 15000)
      await sleep(1500)
      await evaluate(`window.__st7Mark = '${stamp}t'`)
      const at2 = await renderedAt()
      await patchDb(tdb.id, { name: `탭틀표 새 이름 ${stamp}`, icon: { type: 'emoji', emoji: '🌟' } })
      check('★ 표 이름을 바꾸면 템플릿 화면의 탭 제목이 "템플릿 — 표 이름" 으로 따라간다',
        await waitFor(`document.title.startsWith(${JSON.stringify(`템플릿 — 탭틀표 새 이름 ${stamp}`)})`, 15000), String(await title()))
      check('★ 표 아이콘을 바꾸면 템플릿 화면의 탭 아이콘이 따라간다', await iconIs('🌟'), '')
      check('★ 템플릿 화면도 새로 읽지 않았다', (await evaluate('window.__st7Mark')) === `${stamp}t` && (await renderedAt()) === at2, `${await evaluate('window.__st7Mark')} ${at2} → ${await renderedAt()}`)
    } finally {
      for (const id of [page, db.id, tdb.id]) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
