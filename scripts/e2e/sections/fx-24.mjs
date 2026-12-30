import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, clickText, createUser, evaluate, joinAs, key, pausedCount, releasePaused, ROOT, saveBody,
    sectionIf, sectionThrew, send, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('늦은 조각을 기다리는 동안 친 글 (FX-24 · F-05-07 · F-01-01)')) { try {
    // 늦게 받는 조각에 기다림의 경계가 없으면 받는 동안 화면의 급한 갱신이 모두 멈추고, 그사이 입력칸에 친 글이 옛 값으로 되돌아갔다 — 코멘트에 `@` 를
    // 처음 치면 앞의 글이 사라졌다. 조각의 요청을 **붙잡아** 그 순간을 만든다(빌드의 청크에서 그 조각의 글로 찾는다).
    const stamp = Date.now()
    const chunkDir = join(ROOT, '.next', 'static', 'chunks')
    const chunksWith = (needle) => readdirSync(chunkDir).filter((name) => name.endsWith('.js') && readFileSync(join(chunkDir, name), 'utf8').includes(needle))
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `늦은 조각 ${stamp}` }) })).json()).page.id
    await saveBody(page, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('본문 한 줄')], properties: {}, format: {}, children: [] }] })
    const valueOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.value ?? null`)
    const TITLE = 'textarea[aria-label="페이지 제목"]'
    /** 조각의 요청이 실제로 붙잡혔는가 — 아니면 이 절은 아무것도 보지 못한 것이다. */
    const heldWithin = async (ms) => {
      for (let waited = 0; waited < ms && pausedCount() === 0; waited += 50) await sleep(50)
      return pausedCount() > 0
    }
    /** 그 조각을 붙잡은 채 페이지를 열어 `run` — 앞에서 받은 것은 캐시 · 서비스 워커에서 오므로 둘 다 건너뛴다. */
    const whileHeld = async (chunks, run, path = page) => {
      await send('Network.setCacheDisabled', { cacheDisabled: true })
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: chunks.map((name) => ({ urlPattern: `*/_next/static/chunks/${name}*`, requestStage: 'Request' })) })
      try {
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${path}` })
        return await run()
      } finally {
        await send('Fetch.disable')
        await releasePaused()
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
        await send('Network.setCacheDisabled', { cacheDisabled: false })
      }
    }

    // ① 코멘트 — `@` 가 후보 목록의 조각을 부른다. 앞의 글이 남고 이어 친 글이 붙는다
    const FIELD = '[aria-label="새 코멘트"]'
    // 코멘트 입력칸(CF-1 — 작은 편집기)의 글은 줄마다의 textContent 다
    const fieldValue = () => evaluate(`(() => { const f = document.querySelector('${FIELD}')
      return f === null ? null : [...f.querySelectorAll('p')].map((p) => p.textContent).join('\\n') })()`)
    const mate = await joinAs(workspaceId, await createUser(`가나${stamp}`), 'member')
    const menuChunks = chunksWith('comment-mention-menu')
    check('전제 — 멘션 후보 목록의 청크를 빌드에서 찾았다', menuChunks.length > 0, JSON.stringify(menuChunks))
    const comment = await whileHeld(menuChunks, async () => {
      await waitHydrated(TITLE, 20000)
      for (let i = 0; i < 3 && !(await evaluate(`!!document.querySelector('${FIELD}')`)); i += 1) {
        await clickText('코멘트')
        await waitFor(`!!document.querySelector('${FIELD}')`, 5000)
      }
      await clickSelector(FIELD, { settle: false })
      await typeText('안녕 @')
      const held = await heldWithin(5000)
      await sleep(200)
      const first = await fieldValue()
      await typeText('가나')
      return { held, first, then: await fieldValue() }
    })
    check('★ 코멘트 — 후보 목록을 받는 동안 앞에 친 글이 남고 이어 친 글이 붙는다', comment.held && comment.first === '안녕 @' && comment.then === '안녕 @가나', JSON.stringify(comment))
    check('조각이 오면 후보 목록이 이어서 선다(글은 그대로)', (await waitFor(`!!document.querySelector('[data-testid="comment-mention-option"][data-id="${mate.userId}"]')`, 8000)) && (await fieldValue()) === '안녕 @가나', String(await fieldValue()))

    // ② 제목 — 본문의 손잡이 · 표의 손잡이는 편집기가 준비되면 저절로 받는다. 그동안 제목을 친다
    const gutterChunks = [...new Set([...chunksWith('blk-gutter-grip'), ...chunksWith('blk-table-control')])]
    check('전제 — 본문 손잡이의 청크를 빌드에서 찾았다', gutterChunks.length > 0, JSON.stringify(gutterChunks))
    const title = await whileHeld(gutterChunks, async () => {
      const live = await waitHydrated(TITLE, 20000)
      const held = await heldWithin(8000)
      await clickSelector(TITLE, { settle: false })
      await evaluate(`(() => { const e = document.querySelector('${TITLE}'); e.setSelectionRange(e.value.length, e.value.length) })()`)
      await typeText('가')
      await sleep(200)
      const first = await valueOf(TITLE)
      await typeText('나')
      return { live, held, first, then: await valueOf(TITLE) }
    })
    check('★ 제목 — 본문의 손잡이를 받는 동안 친 글이 남는다', title.live && title.held && title.first === `늦은 조각 ${stamp}가` && title.then === `늦은 조각 ${stamp}가나`, JSON.stringify(title))
    check('조각이 오면 손잡이가 선다', await (async () => {
      const at = await evaluate(`(() => { const r = document.querySelector('.blk-editor [data-block-id]')?.getBoundingClientRect(); return r && { x: r.x + 20, y: r.y + r.height / 2 } })()`)
      if (!at) return false
      // 손잡이는 붙은 뒤의 움직임부터 듣는다 — 설 때까지 조금씩 움직인다
      for (let i = 0; i < 40; i += 1) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x + (i % 2), y: at.y })
        if (await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 200)) return true
      }
      return false
    })())
    await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${page}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)

    // ③ 템플릿 편집 화면(BD-9) — 속성 묶음(표의 코드)을 늦게 받는다. 받는 동안에도 속성은 보이고, 이름 · 본문에 친 글이 남는다
    const post = async (path, body) => (await (await fetch(`${BASE}/api/workspaces/${workspaceId}${path}`, { method: 'POST', headers: authed, body: JSON.stringify(body) })).json())
    const db = (await post('/databases', { name: `늦은 속성 ${stamp}`, privateTop: true })).database
    const memo = (await post(`/data-sources/${db.dataSourceId}/properties`, { name: '메모', type: 'rich_text' })).property.id
    const template = (await post(`/data-sources/${db.dataSourceId}/templates`, { title: '틀' })).template.id
    const NAME = '[aria-label="템플릿 이름"]'
    const tableChunks = chunksWith('db-row-drop-line')
    check('전제 — 표의 청크를 빌드에서 찾았다', tableChunks.length > 0, JSON.stringify(tableChunks))
    const PROPS = 'section[aria-label="템플릿 속성"]'
    const inTemplate = await whileHeld(tableChunks, async () => {
      const live = await waitHydrated(NAME, 20000)
      const held = await heldWithin(8000)
      // 속성은 스트림으로 이름보다 조금 늦게 온다 — 코드를 붙잡아 둔 채로 기다린다(TG-1 의 판에서 한 번 앞질렀다)
      const shown = await waitFor(`document.querySelector('${PROPS}')?.textContent.includes('메모') === true`, 5000)
      const before = await valueOf(NAME)
      await clickSelector(NAME, { settle: false })
      await evaluate(`(() => { const e = document.querySelector('${NAME}'); e.setSelectionRange(e.value.length, e.value.length) })()`)
      await typeText('가')
      await sleep(200)
      await typeText('나')
      const name = await valueOf(NAME)
      const editable = await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await clickSelector('.blk-editor [data-block-id]', { settle: false })
      await typeText('본문 글')
      const body = await waitFor(`document.querySelector('.blk-editor')?.textContent.includes('본문 글') === true`, 3000)
      return { live, held, shown, before, name, editable, body }
    }, `db/${db.id}/templates/${template}`)
    check('★ 템플릿 — 속성의 코드를 받는 동안에도 속성이 보이고 이름 · 본문을 쓸 수 있다',
      inTemplate.live && inTemplate.held && inTemplate.shown && inTemplate.name === `${inTemplate.before}가나` && inTemplate.editable && inTemplate.body, JSON.stringify(inTemplate))
    const CELL = `[data-testid="db-table"] td[data-property-id="${memo}"]`
    await waitHydrated(CELL, 15000)
    await clickSelector(CELL)
    await key('Enter')
    await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 8000)
    await typeText('늦게 산 칸')
    await key('Enter')
    check('★ 코드가 오면 속성 칸이 산다 — 친 값이 남고 이름도 그대로다',
      (await waitFor(`document.querySelector('${CELL}')?.textContent.includes('늦게 산 칸')`, 8000)) && (await valueOf(NAME)) === `${inTemplate.before}가나`,
      await evaluate(`document.querySelector('${PROPS}')?.textContent`))
    await fetch(`${BASE}/api/workspaces/${workspaceId}/databases/${db.id}`, { method: 'DELETE', headers: authed }).catch(() => undefined)
  } catch (thrown) { await sectionThrew(thrown) } }
}
