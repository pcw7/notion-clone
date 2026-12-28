import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickSelector, evaluate, sectionIf, sectionThrew, send, src, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('탭 아이콘 (IC-1 · F-02-05)')) { try {
    // 탭 제목(10d-7b)과 같은 길 — 화면이 읽은 아이콘으로 브라우저에서 <link rel="icon"> 을 쓴다(첫 HTML 은 기본). 이모지 아이콘 페이지는 그
    // 이모지의 SVG data URL · 아이콘 없는 페이지로 클라이언트 이동하면 기본 아이콘으로 돌아온다(앞 페이지의 것이 남지 않는다) · 화면에서
    // 아이콘을 바꾸면 탭도 바뀐다 · 데이터베이스 · 행 · 템플릿 · teamspace · 외부 이미지(no-referrer) · 피크는 탭을 바꾸지 않는다 ·
    // 없는 페이지는 기본. 자기 데이터를 스스로 만들고 끝에 치운다.
    const stamp = Date.now()
    const { emojiTabIconHref } = await import(src('nav/tab-icon.ts'))
    const OURS = `document.head.querySelector('link[data-document-icon]')`
    const ready = `document.readyState === 'complete'`
    /** 탭 아이콘이 그 이모지다 — 우리 `<link>` 가 맨 뒤 아이콘이고 href 가 그 SVG data URL. */
    const isEmoji = (emoji) => `${ready} && ${OURS}?.getAttribute('href') === ${JSON.stringify(emojiTabIconHref(emoji))}
        && [...document.head.querySelectorAll('link[rel~="icon"]')].at(-1) === ${OURS}`
    /** 기본 아이콘이다 — 우리 `<link>` 가 없고 Next 의 기본 `<link>` 가 남아 있다. */
    const isDefault = `${ready} && !${OURS} && document.head.querySelectorAll('link[rel~="icon"]').length > 0`
    const iconState = () => evaluate(`JSON.stringify([...document.head.querySelectorAll('link[rel~="icon"]')].map((l) => [decodeURIComponent(l.getAttribute('href') ?? '').slice(0, 90), l.hasAttribute('data-document-icon')]))`)
    const open = async (path, cond) => {
      await send('Page.navigate', { url: `${BASE}${path}` })
      return (await waitFor(cond, 15000)) ? true : await iconState()
    }
    const made = { pages: [], dbs: [] }
    try {
      const fire = (await api('POST', '/pages', { title: `탭 아이콘 ${stamp}` })).body.page.id
      const plain = (await api('POST', '/pages', { title: `아이콘 없음 ${stamp}` })).body.page.id
      made.pages.push(fire, plain)
      await api('PATCH', `/pages/${fire}`, { icon: { type: 'emoji', emoji: '🔥' } })

      const firstHtml = await (await fetch(`${BASE}/w/${workspaceId}/${fire}`, { headers: authed })).text()
      check('첫 HTML 은 기본 아이콘 — 우리 <link> 가 없다(브라우저가 쓴다)', !firstHtml.includes('data-document-icon'))
      const shown = await open(`/w/${workspaceId}/${fire}`, isEmoji('🔥'))
      check('★ 이모지 아이콘 페이지의 탭 아이콘은 그 이모지의 SVG data URL', shown === true, String(shown))

      // 클라이언트 이동 — 탭 아이콘을 쓰지 않는 화면(홈)으로: 아무도 쓰지 않으므로 떠나는 화면이 자기 것을 걷어야 한다
      const home = JSON.stringify(`/w/${workspaceId}`)
      for (let i = 0; i < 6 && !(await evaluate(`location.pathname === ${home}`)); i += 1) {
        await clickSelector('[data-testid="sidebar-home"]')
        await waitFor(`location.pathname === ${home}`, 3000)
      }
      check('★ 클라이언트 이동으로 홈(탭 아이콘을 쓰지 않는 화면) — 기본 아이콘으로 돌아온다',
        await waitFor(`location.pathname === ${home} && ${isDefault}`, 10000), await iconState())
      const back = await open(`/w/${workspaceId}/${fire}`, isEmoji('🔥'))
      check('다시 이모지 페이지 — 그 이모지', back === true, String(back))

      // 클라이언트 이동 — 아이콘 없는 페이지로: 앞 페이지의 아이콘이 남지 않는다
      for (let i = 0; i < 6 && !(await evaluate(`location.pathname.endsWith(${JSON.stringify(plain)})`)); i += 1) {
        await clickSelector(`a[href="/w/${workspaceId}/${plain}"]`)
        await waitFor(`location.pathname.endsWith(${JSON.stringify(plain)})`, 3000)
      }
      check('★ 클라이언트 이동으로 아이콘 없는 페이지 — 기본 아이콘으로 돌아온다',
        await waitFor(`location.pathname.endsWith(${JSON.stringify(plain)}) && ${isDefault}`, 10000), await iconState())

      // 화면에서 아이콘을 달면(머리의 "아이콘 추가" → 무작위 이모지) 탭도 바뀐다
      await waitHydrated('[data-testid="page-icon-add"]', 15000)
      await clickSelector('[data-testid="page-icon-add"]')
      await waitFor(`!!document.querySelector('[data-testid="page-icon"]')`, 8000)
      const picked = await evaluate(`document.querySelector('[data-testid="page-icon"]')?.textContent ?? null`)
      check('★ 화면에서 아이콘을 달면 탭 아이콘도 그 이모지로 바뀐다(저장 뒤 새로 읽기)',
        picked !== null && (await waitFor(isEmoji(picked), 10000)), JSON.stringify([picked, await iconState()]))

      // 아이콘을 지우면 기본으로 — 같은 화면에서
      await clickSelector('[data-testid="page-icon"]')
      await waitFor(`!!document.querySelector('[data-testid="page-icon-remove"]')`, 8000)
      await clickSelector('[data-testid="page-icon-remove"]')
      check('★ 아이콘을 지우면 탭도 기본으로 돌아온다', await waitFor(isDefault, 10000), await iconState())

      // 새로고침해도 기본이고, 없는(404) 화면도 기본이다
      const missing = await open(`/w/${workspaceId}/${randomUUID()}`, isDefault)
      check('없는 페이지(404)의 탭 아이콘은 기본', missing === true, String(missing))

      // 외부 이미지 — 그 주소 그대로 · referrer 를 보내지 않는다(가짜 주소 — 닿지 않는다)
      const extUrl = `https://icon-host.invalid/${stamp}.png`
      await api('PATCH', `/pages/${plain}`, { icon: { type: 'external', url: extUrl } })
      const ext = await open(`/w/${workspaceId}/${plain}`,
        `${ready} && ${OURS}?.getAttribute('href') === ${JSON.stringify(extUrl)} && ${OURS}?.getAttribute('referrerpolicy') === 'no-referrer'`)
      check('★ 외부 이미지 아이콘 — 그 주소 · referrerpolicy=no-referrer', ext === true, String(ext))

      // 데이터베이스 · 행 · 템플릿 · 피크
      const db = (await api('POST', '/databases', { name: `탭 아이콘 표 ${stamp}` })).body.database
      made.dbs.push(db.id)
      await api('PATCH', `/databases/${db.id}`, { icon: { type: 'emoji', emoji: '🚀' } })
      const dbShown = await open(`/w/${workspaceId}/db/${db.id}`, isEmoji('🚀'))
      check('★ 데이터베이스 화면의 탭 아이콘은 그 아이콘', dbShown === true, String(dbShown))

      const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const rowId = (await api('POST', `/views/${db.defaultViewId}/rows`, {
        cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(`탭 아이콘 행 ${stamp}`)] } }],
      })).body.row.id
      await api('PATCH', `/pages/${rowId}`, { icon: { type: 'emoji', emoji: '🍀' } })
      const rowShown = await open(`/w/${workspaceId}/${rowId}`, isEmoji('🍀'))
      check('★ 행 페이지의 탭 아이콘은 그 행의 아이콘', rowShown === true, String(rowShown))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?peek=${rowId}` })
      const peeked = await waitFor(`!!document.querySelector('[data-testid="peek-page"]')`, 15000)
      await sleep(800)
      check('피크로 연 행은 탭 아이콘을 바꾸지 않는다 — 화면은 데이터베이스(🚀)', peeked && (await waitFor(isEmoji('🚀'), 5000)),
        JSON.stringify({ peeked, state: await iconState() }))

      const template = (await api('POST', `/data-sources/${db.dataSourceId}/templates`, { title: '탭 아이콘 템플릿' })).body.template
      const templateShown = await open(`/w/${workspaceId}/db/${db.id}/templates/${template.id}`, isEmoji('🚀'))
      check('템플릿 편집의 탭 아이콘은 그 데이터베이스의 것', templateShown === true, String(templateShown))

      // teamspace
      const team = (await api('POST', '/teamspaces', { name: `탭 아이콘 팀 ${stamp}` })).body?.teamspace?.id
      const teamIcon = (await api('PATCH', `/teamspaces/${team}`, { icon: '🌟' })).status
      const teamShown = await open(`/w/${workspaceId}/teamspaces/${team}`, isEmoji('🌟'))
      check('teamspace 화면의 탭 아이콘은 그 아이콘', teamShown === true && teamIcon === 200, JSON.stringify({ teamShown, teamIcon }))
    } finally {
      for (const id of [...made.pages, ...made.dbs]) {
        await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
      }
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
