import { spawn } from 'node:child_process'

export default async function run(e2e) {
  const { api, BASE, check, clickSelector, evaluate, ROOT, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('운영 조치 알림 (MN-1 · F-17-09)')) { try {
    // 운영자 명령으로 내리면 소유자(그 페이지를 공유할 수 있는 사람)의 인박스에 "운영 정책에 따라 … 내려졌습니다" + 까닭이 선다(행위자 자리는 "운영팀" ·
    // 운영자 이름 · 메모는 없다) · 누르면 공유 패널이 열린 채로 · 되살리면 또 한 줄 · 감사 로그(API · 화면)에 줄 · 끝에 만든 알림을 치운다.
    const stamp = Date.now()
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const planBefore = (await dbQuery(`SELECT plan_code FROM workspace WHERE id = $1`, [workspaceId]))[0]?.plan_code ?? 'free'
    const moderation = (args) => new Promise((resolve) => {
      const child = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/moderation.mjs', ...args], { cwd: ROOT, env: process.env })
      let out = ''
      child.stdout.on('data', (d) => { out += d })
      child.stderr.on('data', (d) => { out += d })
      child.on('close', (code) => resolve({ code, out }))
    })
    const title = `알림받을 페이지 ${stamp}`
    const page = (await api('POST', '/pages', { title })).body.page.id
    const SECRET_NOTE = `비밀메모-${stamp}`
    const inboxLine = `([...document.querySelectorAll('ul[aria-label="알림 목록"] li')].filter((li) => li.textContent.includes(${JSON.stringify(title)})).map((li) => li.textContent).join(' | '))`
    const mineIds = async () => ((await api('GET', '/inbox')).body?.items ?? []).filter((i) => i.pageId === page).flatMap((i) => i.notificationIds)
    try {
      const published = await api('PUT', `/pages/${page}/publish`)
      const down = await moderation(['takedown', page, '--reason', 'spam', '--by', '비밀운영자', '--note', SECRET_NOTE])
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
      const shown = await waitFor(`${inboxLine}.includes('운영 정책에 따라 이 페이지의 웹 공개가 내려졌습니다')`, 15000)
      const line = await evaluate(inboxLine)
      check('★ 내리면 소유자의 인박스에 알림 — 문구 · 까닭 · "운영팀" · 운영자 이름과 메모는 없다',
        published.status === 200 && down.code === 0 && shown && line.includes('까닭: 스팸') && line.includes('운영팀') && !line.includes('비밀운영자') && !line.includes(SECRET_NOTE),
        JSON.stringify([down, line]))

      await clickSelector(`ul[aria-label="알림 목록"] a[href="/w/${workspaceId}/${page}?share=1"]`)
      const SECTION = '[role="dialog"][aria-label="공유 설정"] [data-testid="publish-section"]'
      check('★ 알림을 누르면 그 페이지가 공유 패널을 연 채로 열린다(운영 정책 안내가 선다)',
        (await waitFor(`!!document.querySelector('${SECTION} [data-testid="publish-moderated"]')`, 15000)) && (await evaluate(`location.search`)).includes('share=1'),
        await evaluate(`location.href`))

      const back = await moderation(['reinstate', page, '--by', '비밀운영자'])
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
      const reinstated = await waitFor(`${inboxLine}.includes('이 페이지를 다시 웹에 공개할 수 있습니다')`, 15000)
      const items = ((await api('GET', '/inbox')).body?.items ?? []).filter((i) => i.pageId === page).map((i) => i.kind).sort()
      check('★ 되살리면 또 한 줄 — 내림 · 되살림이 따로 선다', back.code === 0 && reinstated && JSON.stringify(items) === JSON.stringify(['page_reinstated', 'page_taken_down']), JSON.stringify([back, items]))

      // 감사 로그 — 행위자 없음(운영팀) · 대상 페이지 · API 와 화면
      await setWorkspacePlan(workspaceId, 'enterprise')
      const audit = (await api('GET', '/audit?type=moderation.page_taken_down&limit=50')).body
      const mine = (audit?.events ?? []).find((e) => e.target?.id === page)
      check('★ 감사 로그 API 에 운영 조치 줄 — 행위자 없음 · 대상 페이지 · 까닭 코드뿐',
        mine !== undefined && mine.actor?.userId === null && mine.metadata?.reason === 'spam' && !JSON.stringify(mine).includes(SECRET_NOTE) && !JSON.stringify(mine).includes('비밀운영자'),
        JSON.stringify(audit).slice(0, 400))
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.audit` })
      const rowSel = `[data-testid="audit-panel"] [data-testid="audit-row"][data-type="moderation.page_taken_down"]`
      const rowText = (await waitFor(`!!document.querySelector('${rowSel}')`, 15000)) ? await evaluate(`document.querySelector('${rowSel}').textContent`) : ''
      check('★ 설정의 감사 로그 화면에 "운영 조치" 줄 — 행위자 칸은 "운영팀"',
        String(rowText).includes('운영 조치') && String(rowText).includes('운영팀') && String(rowText).includes('스팸') && !String(rowText).includes('비밀운영자'),
        String(rowText))
    } finally {
      await setWorkspacePlan(workspaceId, planBefore)
      // 만든 알림을 보관한다 — 뒤의 인박스 개수를 세는 절이 흔들리지 않게(절은 자기가 만든 것을 치운다)
      const ids = await mineIds()
      if (ids.length > 0) await api('PATCH', '/inbox', { ids, read: true, archived: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
