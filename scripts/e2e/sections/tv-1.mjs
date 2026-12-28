import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, createUser, evaluate, has, inflightCount, joinAs, json, loadPageBody, openTab,
    resolveSessionContext, savePageBody, sectionIf, sectionThrew, send, session, setDark, snap, textRun, typeText, waitFor, waitSteady,
  } = e2e

  if (sectionIf('휴지통의 페이지 열어 보기 (TV-1 · F-11-05)')) { try {
    // 정본 §3.4 [보강 TV-1]. 휴지통의 페이지는 볼 수 있던 사람에게 읽기 전용으로 열린다 — 배너 · 본문 · 복사 · 하위 페이지 · 복원 · 영구 삭제.
    // 자기 워크스페이스를 만들고 끝에 지운다 — E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now().toString(36)
    const { grantAccess, revokeAccess, stopInheriting } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const wsName = `TV1 ${stamp}`
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name: wsName }) })).json()).workspaceId
    const owned = await resolveSessionContext(session, ws)
    const mate = await joinAs(ws, await createUser(`휴지통 열기 동료 ${stamp}`), 'member')
    const mateCookie = `nc_session=${mate.token}`
    const call = async (headers, method, path, body) => {
      const r = await fetch(`${BASE}/api/workspaces/${ws}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const pageOf = async (title, parentPageId = null) => (await call(authed, 'POST', '/pages', { title, parentPageId })).body.page.id
    const bin = async (id, headers = authed) => (await call(headers, 'POST', `/pages/${id}/trash`, {})).status
    const shots = async (name) => {
      await snap(`tv1-${name}-light.png`)
      await setDark(true)
      await snap(`tv1-${name}-dark.png`)
      await setDark(false)
    }
    const BODY = '[data-testid="trashed-body"]'
    const BANNER = '[data-testid="trash-banner"]'
    const appears = (sel, ms = 15000) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, ms)
    const textOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`)
    const editorOn = (ms = 20000) => waitFor(`document.querySelector('section[aria-label="본문"]')?.getAttribute('data-online') === 'true' && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, ms)
    const open = async (path) => {
      for (let waited = 0; inflightCount() > 0 && waited < 3000; waited += 50) await sleep(50)
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${BASE}${path}` })
    }
    const htmlFor = async (id) => (await fetch(`${BASE}/w/${ws}/${id}`, { headers: { cookie: mateCookie } })).text()
    try {
      const top = await pageOf(`열어 볼 글 ${stamp}`)
      const child = await pageOf(`딸린 글 ${stamp}`, top)
      const target = await pageOf(`받는 곳 ${stamp}`)
      const form = new FormData()
      form.append('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'tv1.png')
      const fileId = (await (await fetch(`${BASE}/api/workspaces/${ws}/files`, { method: 'POST', headers: { cookie: authed.cookie, origin: BASE }, body: form })).json()).file.id
      const mk = (type, title, extra = {}) => ({ id: randomUUID(), type, title: title === '' ? [] : [textRun(title)], properties: {}, format: {}, children: [], ...extra })
      const saved = await savePageBody(owned.context, top, {
        blocks: [
          mk('paragraph', '건져 갈 문단'),
          mk('code', 'const kept = 1', { properties: { language: 'javascript' } }),
          mk('table', '', { children: [mk('table_row', '', { properties: { cells: [[textRun('표 가')], [textRun('표 나')]] } })] }),
          mk('toggle', '접는 줄', { children: [mk('paragraph', '접힌 속 글')] }),
          mk('image', '', { properties: { source: { type: 'file', file_id: fileId } } }),
          { id: child, type: 'page', title: [], properties: {}, format: {}, children: [] },
        ],
      })
      check('전제 — 본문을 채우고 휴지통에 보낸다', saved.ok && (await bin(top)) === 200, JSON.stringify(saved.ok ? '' : saved))

      // ── 목록에서 열기 ──
      await open(`/w/${ws}`)
      await waitSteady('[data-testid="trash-toggle"]', 20000)
      await clickSelector('[data-testid="trash-toggle"]')
      const link = `[data-testid="trash-entry"][data-trash-id="${top}"] [data-testid="trash-entry-open"]`
      check('★ 휴지통 줄의 제목이 링크다', await appears(link))
      await clickSelector(link)
      check('★ 누르면 그 주소의 휴지통 화면', await appears(`${BODY} .ProseMirror`), await evaluate('location.pathname'))
      check('★ 창은 그대로 둔다', await has('[data-testid="trash-panel"]'))
      const meta = await textOf('[data-testid="trash-banner-meta"]')
      check('★ 배너 — 지운 사람 · 언제 · 남은 날', /30일 뒤 영구 삭제/.test(meta) && meta.split(' · ').length === 3, meta)
      check('★ 탭 제목은 "제목 · 휴지통"', await waitFor(`document.title.startsWith(${JSON.stringify(`열어 볼 글 ${stamp} · 휴지통`)})`, 10000), await evaluate('document.title'))
      const body = await textOf(BODY)
      check('★ 본문 — 문단 · 코드 · 표 · 토글 속 · 하위 페이지의 이름', ['건져 갈 문단', 'const kept = 1', '표 가', '표 나', '접는 줄', '접힌 속 글', `딸린 글 ${stamp}`].every((t) => body.includes(t)), body)
      check('★ 그림이 뜬다', await waitFor(`(() => { const i = document.querySelector('${BODY} img'); return !!i && i.complete && i.naturalWidth > 0 })()`, 10000))
      check('★ 살아 있는 페이지의 것(머리 단추 · 협업 편집기)은 없다', !(await has('[data-testid="page-topbar"]')) && !(await has('section[aria-label="본문"]')))
      await clickSelector('[data-testid="trash-toggle"]')
      await shots('view')

      // ── 쳐도 바뀌지 않는다 ──
      await clickSelector(`${BODY} [data-block-id]`)
      await typeText('덮어쓰기')
      check('★ 쳐도 바뀌지 않는다', !(await textOf(BODY)).includes('덮어쓰기') && (await evaluate(`document.querySelector('${BODY} .ProseMirror').getAttribute('contenteditable')`)) === 'false')

      // ── 복사해 다른 페이지에 붙여 넣기 ──
      await evaluate(`(() => { const root = document.querySelector('${BODY} .ProseMirror'); const blocks = root.querySelectorAll('[data-block-id]')
          const range = document.createRange(); range.setStart(blocks[0], 0); range.setEnd(blocks[1], blocks[1].childNodes.length)
          getSelection().removeAllRanges(); getSelection().addRange(range) })()`)
      await sleep(200)
      const clip = await evaluate(`(() => { const dt = new DataTransfer()
          document.querySelector('${BODY} .ProseMirror').dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
          return { html: dt.getData('text/html'), text: dt.getData('text/plain') } })()`)
      check('★ 골라 복사할 수 있다', clip.text.includes('건져 갈 문단') && clip.html !== '', JSON.stringify(clip).slice(0, 300))
      await open(`/w/${ws}/${target}`)
      await editorOn()
      await clickSelector('.blk-editor')
      await evaluate(`(() => { const dt = new DataTransfer(); dt.setData('text/html', ${JSON.stringify(clip.html)}); dt.setData('text/plain', ${JSON.stringify(clip.text)})
          document.querySelector('.blk-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })()`)
      check('★ 다른 페이지에 붙는다', await waitFor(`document.querySelector('.blk-editor').textContent.includes('건져 갈 문단') && document.querySelector('.blk-editor').textContent.includes('const kept = 1')`, 10000), await textOf('.blk-editor'))
      let stored = ''
      for (let i = 0; i < 100 && !stored.includes('건져 갈 문단'); i += 1) {
        await sleep(100)
        stored = JSON.stringify(await loadPageBody(owned.context, target))
      }
      check('★ 붙인 것이 서버에 남는다', stored.includes('건져 갈 문단'), stored.slice(0, 300))

      // ── 하위 페이지 → 루트 ──
      await open(`/w/${ws}/${top}`)
      await appears(`${BODY} .blk-page-link`)
      await waitSteady(`${BODY} .blk-page-link`, 10000)
      await clickSelector(`${BODY} .blk-page-link`)
      check('★ 하위 페이지 참조는 그 휴지통 페이지로 간다', await waitFor(`location.pathname.endsWith('${child}') && !!document.querySelector('[data-testid="trash-banner-root-link"]')`, 15000), await evaluate('location.pathname'))
      const rootLine = await textOf('[data-testid="trash-banner-root"]')
      check('★ "「상위」와 함께 휴지통에 있습니다" · 단추가 없다', rootLine.includes(`「열어 볼 글 ${stamp}」`) && rootLine.includes('함께 휴지통에 있습니다')
        && !(await has('[data-testid="trash-banner-restore"]')) && !(await has('[data-testid="trash-banner-purge"]')), rootLine)
      await snap('tv1-child-light.png')
      await clickSelector('[data-testid="trash-banner-root-link"]')
      check('★ 루트로 간다', await waitFor(`location.pathname.endsWith('${top}') && !!document.querySelector('[data-testid="trash-banner-restore"]')`, 15000))

      // ── 복원 ──
      await waitSteady('[data-testid="trash-banner-restore"]', 10000)
      await clickSelector('[data-testid="trash-banner-restore"]')
      check('★ 복원하면 같은 주소가 고칠 수 있는 페이지', (await editorOn()) && !(await has(BANNER)) && (await evaluate('location.pathname')).endsWith(top))

      // ── 열려 있던 편집기에서 남이 휴지통에 보낸다 ──
      const tab = await openTab(`${BASE}/w/${ws}/${top}`)
      try {
        check('전제 — 둘째 탭이 붙었다', await tab.waitFor(`document.querySelector('section[aria-label="본문"]')?.getAttribute('data-online') === 'true'`, 20000))
        await tab.evaluate('window.__tv1 = 1')
        check('전제 — 동료가 휴지통에 보낸다', (await bin(top, { ...json, cookie: mateCookie })) === 200)
        check('★ 열려 있던 화면에 배너가 서고 읽기 전용 화면이 된다', await tab.waitFor(`!!document.querySelector('${BANNER}') && !document.querySelector('section[aria-label="본문"]')`, 30000),
          await tab.evaluate('document.body.innerText.slice(0, 300)'))
        check('★ 새로 고치지 않았다', (await tab.evaluate('window.__tv1')) === 1)
      } finally {
        await tab.close()
      }

      // ── 영구 삭제 → 홈 ──
      await open(`/w/${ws}/${top}`)
      await waitSteady('[data-testid="trash-banner-purge"]', 15000)
      await evaluate('window.__asked = []; window.confirm = (m) => { window.__asked.push(m); return false }')
      await clickSelector('[data-testid="trash-banner-purge"]')
      await sleep(300)
      check('영구 삭제는 묻는다 — "아니오" 면 그대로', (await evaluate('window.__asked.length')) === 1 && (await has(BANNER)))
      await evaluate('window.confirm = () => true')
      await clickSelector('[data-testid="trash-banner-purge"]')
      check('★ 영구 삭제하면 워크스페이스 홈', await waitFor(`location.pathname === '/w/${ws}' && !document.querySelector('${BANNER}')`, 15000), await evaluate('location.pathname'))
      check('영구 삭제한 주소는 열리지 않는다', !(await htmlFor(top)).includes('data-testid="trashed-page"'))

      // ── 볼 수 없는 동료 · 읽기 권한만 ──
      const secret = await pageOf(`열기 비밀 ${stamp}`)
      const viewOnly = await pageOf(`열기 보기만 ${stamp}`)
      for (const id of [secret, viewOnly]) {
        await stopInheriting(owned.context, id)
        await grantAccess(owned.context, id, { type: 'user', id: owned.context.userId }, 'full_access')
        await revokeAccess(owned.context, id, { type: 'workspace_everyone' })
      }
      await grantAccess(owned.context, viewOnly, { type: 'user', id: mate.ctx.userId }, 'view')
      check('전제 — 둘 다 버린다', (await bin(secret)) === 200 && (await bin(viewOnly)) === 200)
      const hidden = await htmlFor(secret)
      check('★ 볼 수 없는 동료에게는 404 (이름이 새지 않는다)', !hidden.includes('data-testid="trashed-page"') && !hidden.includes(`열기 비밀 ${stamp}`) && !hidden.includes('data-testid="no-access'))
      const readOnly = await htmlFor(viewOnly)
      check('★ 읽기 권한만 있으면 배너는 있고 단추가 없다', readOnly.includes('data-testid="trash-banner"') && !readOnly.includes('trash-banner-restore') && !readOnly.includes('trash-banner-purge'))

      // ── 375px ──
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await open(`/w/${ws}/${viewOnly}`)
      await appears(BANNER)
      const two = await pageOf(`아주 긴 제목의 휴지통 페이지를 좁은 화면에서 열어 본다 ${stamp}`)
      await bin(two)
      await open(`/w/${ws}/${two}`)
      await appears('[data-testid="trash-banner-purge"]')
      const narrow = await evaluate(`(() => { const r = document.querySelector('[data-testid="trash-banner-purge"]').getBoundingClientRect()
          const toggle = document.querySelector('[data-testid="sidebar-drawer-toggle"]').getBoundingClientRect()
          const text = document.createRange(); text.selectNodeContents(document.querySelector('[data-testid="trash-banner"] p'))
          return { right: r.right, scroll: document.documentElement.scrollWidth, covered: [...text.getClientRects()].some((t) => t.left < toggle.right && t.top < toggle.bottom) } })()`)
      check('★ 375px — 단추가 화면 안 · 가로로 넘치지 않는다', narrow.right <= 375 && narrow.scroll <= 375, JSON.stringify(narrow))
      check('★ 375px — 사이드바 여는 단추가 배너의 글을 가리지 않는다', !narrow.covered, JSON.stringify(narrow))
      await shots('375')
    } finally {
      await setDark(false).catch(() => undefined)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => undefined)
      await send('Page.navigate', { url: 'about:blank' }).catch(() => undefined)
      await fetch(`${BASE}/api/workspaces/${ws}`, { method: 'DELETE', headers: authed, body: JSON.stringify({ confirmName: wsName }) }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
