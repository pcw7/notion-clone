import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { crc32, deflateSync } from 'node:zlib'

/** 사진에 보이는 크기의 PNG — 가로 · 세로로 번지는 색. */
function picture(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const rows = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) rows.set([Math.floor((x / width) * 255), Math.floor((y / height) * 255), 180], y * (1 + width * 3) + 1 + x * 3)
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

export default async function run(e2e) {
  const {
    BASE, browseAs, caretAtEnd, check, clickSelector, clickText, createUser, ctx, evaluate, failPaused, joinAs, key, makePage,
    MOD, pausedCount, releasePaused, saveBody, sectionIf, sectionThrew, send, session, setDark, SHIFT, snap, textRun, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  let dir = null
  if (sectionIf('댓글에 파일 붙이기 (CA-1 · F-05-08)')) { try {
    // 정본 §3.9 [보강 CA-1]. 본문 창에 그림을 붙여넣기 → 파일만 있는 답글 → 셋 넘기기 · 끌어 놓기 → 올리기 실패와 다시 → 고치며 빼기 →
    // 둘째 사람의 화면 · 인박스의 글 → 어두운 테마 · 375px.
    const { listDiscussions } = await import(new URL('../../../src/lib/comment/discussion.ts', import.meta.url).href)
    const stamp = Date.now()
    const mate = await joinAs(workspaceId, await createUser(`파일동료${stamp}`), 'member')
    dir = mkdtempSync(join(tmpdir(), 'e2e-ca1-'))
    const png = picture(240, 140)
    const path = (name) => join(dir, name)
    const names = ['가.txt', '나.txt', '다.txt', '라.txt']
    for (const name of names) writeFileSync(path(name), `${name} ${stamp}\n`)
    writeFileSync(path('화면.png'), png)

    const pageId = await makePage(`댓글 파일 CA-1 ${stamp}`)
    const block = randomUUID()
    await saveBody(pageId, { blocks: [{ id: block, type: 'paragraph', title: [textRun('여기를 봐 주세요')], properties: {}, format: {}, children: [] }] })

    const PANEL = '[role="dialog"][aria-label="코멘트"]'
    const COMPOSER = '[role="dialog"][aria-label="블록에 코멘트"]'
    const THREAD = `${PANEL} article[aria-label="코멘트 스레드"]`
    const NEW_FORM = `${PANEL} form:has([aria-label="새 코멘트"])`
    const REPLY_FORM = `${PANEL} form:has([aria-label="답글"])`
    const EDIT_FORM = `${PANEL} form:has([aria-label="코멘트 고치기"])`
    const draftNames = (scope) => evaluate(`JSON.stringify([...document.querySelectorAll('${scope} [data-testid="comment-file-draft"]')].map((li) => li.querySelector('[aria-label$=" 빼기"]').getAttribute('aria-label').slice(0, -3)))`)
    const ready = (scope, count) => waitFor(`document.querySelectorAll('${scope} [data-testid="comment-file-draft"][data-state="ready"]').length === ${count}`, 10000)
    const picturePainted = (selector) => waitFor(`(() => { const i = document.querySelector('${selector} img'); return !!i && i.complete && i.naturalWidth > 0 })()`, 10000)
    const limitText = (scope) => evaluate(`document.querySelector('${scope} [data-testid="comment-file-limit"]')?.textContent ?? ''`)
    const disabled = (selector) => evaluate(`document.querySelector('${selector}')?.disabled ?? null`)
    const bodyBlocks = () => evaluate(`document.querySelectorAll('.blk-editor [data-block-id]').length`)
    const threads = async () => { const r = await listDiscussions(ctx, pageId); return r.ok ? r.discussions : [] }
    /** 파일 입력에 디스크의 파일을 고른다. */
    const choose = async (scope, files) => {
      await send('DOM.enable')
      const root = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const nodeId = (await send('DOM.querySelector', { nodeId: root, selector: `${scope} [data-testid="comment-file-input"]` })).nodeId
      await send('DOM.setFileInputFiles', { files: files.map(path), nodeId })
    }
    /** 입력칸에 그림을 붙여넣거나(paste) 끌어 놓는다(drop). */
    const give = (scope, how, name, type, bytes) => evaluate(`(() => {
        const field = document.querySelector('${scope} [data-testid="comment-field"]')
        if (!field) return false
        const data = new DataTransfer()
        data.items.add(new File([Uint8Array.from(atob(${JSON.stringify(Buffer.from(bytes).toString('base64'))}), (c) => c.charCodeAt(0))], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }))
        field.focus()
        const event = ${JSON.stringify(how)} === 'paste'
          ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
          : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })
        field.dispatchEvent(event)
        return true
      })()`)
    const openPage = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
      await waitHydrated('[data-testid="comment-panel-toggle"]')
    }
    const openPanel = async () => {
      if (await evaluate(`!!document.querySelector('${PANEL}')`)) return true
      await clickSelector('[data-testid="comment-panel-toggle"]')
      return waitFor(`!!document.querySelector('${THREAD}')`, 10000)
    }

    // ① 본문의 창 — 그림을 붙여넣어 글 없이 남긴다.
    await openPage()
    await caretAtEnd(block)
    // `Mod+Shift+M` — `key()` 의 표에 없는 글자다(KM-1 절과 같은 모양)
    const shortcut = { key: 'M', code: 'KeyM', windowsVirtualKeyCode: 77, nativeVirtualKeyCode: 77, modifiers: MOD | SHIFT }
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...shortcut })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...shortcut })
    check('전제 — 블록 코멘트 창이 선다', await waitFor(`!!document.querySelector('${COMPOSER} [data-testid="comment-field"]')`, 8000))
    const before = await bodyBlocks()
    check('그림을 붙여넣는다', await give(COMPOSER, 'paste', 'image.png', 'image/png', png))
    check('★ 올라간 조각이 축소 그림으로 선다', (await ready(COMPOSER, 1)) && (await picturePainted(`${COMPOSER} [data-testid="comment-file-draft"]`)))
    await sleep(500)
    check('★ 본문에는 아무것도 붙지 않는다', (await bodyBlocks()) === before, `${before} → ${await bodyBlocks()}`)
    await snap('ca1-composer.png')
    await clickText('남기기')
    check('★ 글 없이 남는다 — 창이 닫힌다', await waitFor(`!document.querySelector('${COMPOSER}')`, 10000))
    check('★ 패널의 댓글에 축소 그림이 정말 보인다', await picturePainted(`${THREAD} [data-testid="comment-files"]`))
    check('글이 없는 댓글은 빈 글 줄을 그리지 않는다', await evaluate(`!document.querySelector('${THREAD} [data-testid="comment-text"]')`))
    const first = (await threads())[0]?.comments[0]
    check('★ 서버에 파일 하나 · 글 없음', first?.files.length === 1 && first.files[0].mime === 'image/png' && first.richText.length === 0, JSON.stringify(first))

    // 크게 보기 — Esc 는 보기만 닫고 패널은 남는다.
    await clickSelector(`${THREAD} [data-testid="comment-files"] button`)
    check('★ 누르면 크게 본다', await waitFor(`!!document.querySelector('[data-testid="image-viewer"] img')`, 10000))
    await key('Escape')
    check('★ Esc 는 크게 보기만 닫는다', await waitFor(`!document.querySelector('[data-testid="image-viewer"]') && !!document.querySelector('${PANEL}')`, 8000))

    // ② 답글에 파일만.
    await clickText('답글')
    check('전제 — 답글 칸', await waitFor(`!!document.querySelector('${REPLY_FORM}')`, 8000))
    await choose(REPLY_FORM, ['가.txt'])
    check('★ 그림이 아닌 파일은 이름 · 크기의 조각', (await ready(REPLY_FORM, 1))
      && (await evaluate(`/가\\.txt\\s*\\d+ B/.test(document.querySelector('${REPLY_FORM} [data-testid="comment-file-draft"]').textContent)`)))
    await clickText('답글 남기기')
    check('★ 파일만 있는 답글 — 내려받기 링크가 선다', await waitFor(`(() => { const a = document.querySelector('${THREAD} a[aria-label="내려받기: 가.txt"]')
      return !!a && a.getAttribute('href').endsWith('?download=1') })()`, 10000))

    // ③ 셋을 넘기기 — 넷을 고르면 셋만, 까닭을 말한다. 빼면 다시 켜진다.
    await choose(NEW_FORM, names)
    check('★ 넷을 골라도 셋', (await ready(NEW_FORM, 3)) && (await draftNames(NEW_FORM)) === JSON.stringify(names.slice(0, 3)), String(await draftNames(NEW_FORM)))
    check('★ "세 개까지" 를 알리고 단추가 꺼진다', (await limitText(NEW_FORM)).includes('세 개까지 붙일 수 있습니다') && (await disabled(`${NEW_FORM} [data-testid="comment-file-add"]`)) === true, await limitText(NEW_FORM))
    check('알림은 role=status 다', await evaluate(`document.querySelector('${NEW_FORM} [data-testid="comment-file-limit"]').getAttribute('role') === 'status'`))
    check('넷째를 붙여넣는다', await give(NEW_FORM, 'paste', 'image.png', 'image/png', png))
    check('★ 넷째는 조용히 버리지 않는다', await waitFor(`document.querySelector('${NEW_FORM} [data-testid="comment-file-limit"]').textContent.includes('1개는 붙이지 않았습니다')`, 5000), await limitText(NEW_FORM))
    check('하나를 뺀다', await clickSelector(`${NEW_FORM} [aria-label="나.txt 빼기"]`))
    check('★ 빼면 단추가 켜진다', await waitFor(`document.querySelector('${NEW_FORM} [data-testid="comment-file-add"]').disabled === false`, 5000))
    check('그림을 끌어다 놓는다', await give(NEW_FORM, 'drop', '놓은.png', 'image/png', png))
    check('★ 끌어다 놓아도 붙는다', (await ready(NEW_FORM, 3)) && (await draftNames(NEW_FORM)).includes('놓은.png'), String(await draftNames(NEW_FORM)))
    check('본문은 그대로', (await bodyBlocks()) === before)
    for (const name of ['가.txt', '다.txt', '놓은.png']) await clickSelector(`${NEW_FORM} [aria-label="${name} 빼기"]`)
    check('다 뺀다', await ready(NEW_FORM, 0))

    // ④ 올리기 실패와 다시 — 요청을 붙잡았다가 끊는다.
    const send1 = `${NEW_FORM} button[type="submit"]`
    await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Fetch.enable', { patterns: [{ urlPattern: `*/api/workspaces/${workspaceId}/files`, requestStage: 'Request' }] })
    try {
      await choose(NEW_FORM, ['라.txt'])
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      check('전제 — 올리기 요청을 붙잡았다', pausedCount() > 0)
      check('★ 올라가는 동안 "남기기" 가 꺼진다', await waitFor(`document.querySelector('${send1}')?.disabled === true`, 5000))
      await failPaused()
    } finally {
      await send('Fetch.disable')
      await releasePaused()
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
    }
    check('★ 실패한 조각은 까닭과 "다시" 를 보인다', await waitFor(`(() => { const li = document.querySelector('${NEW_FORM} [data-testid="comment-file-draft"][data-state="failed"]')
      return !!li && li.querySelector('[role="alert"]').textContent.includes('연결에 실패') && !!li.querySelector('[aria-label="라.txt 다시 올리기"]') })()`, 8000))
    check('실패한 채로는 남기지 못한다', (await disabled(send1)) === true)
    await clickSelector(`${NEW_FORM} [aria-label="라.txt 다시 올리기"]`)
    check('★ "다시" 로 올라간다', (await ready(NEW_FORM, 1)) && (await disabled(send1)) === false)
    await clickSelector(`${NEW_FORM} [aria-label="라.txt 빼기"]`)

    // ⑤ 고치며 빼기 — 답글의 파일을 갈아 끼운다.
    // 그 댓글의 "고치기"
    await evaluate(`[...document.querySelector('${THREAD} a[aria-label="내려받기: 가.txt"]').closest('div.flex-col').querySelectorAll('button')]
      .find((b) => b.textContent.trim() === '고치기').setAttribute('data-ca1-edit', '1')`)
    await clickSelector('[data-ca1-edit]')
    check('전제 — 고치기 칸에 붙어 있던 파일이 선다', await waitFor(`!!document.querySelector('${EDIT_FORM}')`, 8000) && (await ready(EDIT_FORM, 1)))
    await choose(EDIT_FORM, ['나.txt'])
    check('하나를 더한다', await ready(EDIT_FORM, 2))
    await clickSelector(`${EDIT_FORM} [aria-label="가.txt 빼기"]`)
    await clickText('저장')
    check('★ 고치며 뺀 것은 사라지고 더한 것이 선다', await waitFor(`!document.querySelector('${PANEL} [aria-label="내려받기: 가.txt"]') && !!document.querySelector('${PANEL} [aria-label="내려받기: 나.txt"]')`, 10000))

    // ⑥ 둘째 사람의 화면 — 그리고 그 사람의 파일만 있는 답글이 인박스에 "파일 1개".
    const thread = (await threads())[0]
    try {
      await browseAs(mate.token)
      await openPage()
      await openPanel()
      check('★ 둘째 사람의 화면에도 그림과 파일이 선다', (await picturePainted(`${THREAD} [data-testid="comment-files"]`))
        && (await evaluate(`!!document.querySelector('${PANEL} [aria-label="내려받기: 나.txt"]')`)))
      await clickText('답글')
      await waitFor(`!!document.querySelector('${REPLY_FORM}')`, 8000)
      await choose(REPLY_FORM, ['다.txt'])
      await ready(REPLY_FORM, 1)
      await clickText('답글 남기기')
      check('둘째 사람이 파일만 답한다', await waitFor(`!!document.querySelector('${PANEL} [aria-label="내려받기: 다.txt"]')`, 10000))
    } finally {
      await browseAs(session)
    }
    check('전제 — 그 답글이 저장됐다', (await threads())[0].comments.length === thread.comments.length + 1)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
    check('★ 인박스의 글은 빈 줄이 아니라 "파일 1개"', await waitFor(`document.body.textContent.includes('파일 1개')`, 15000))

    // ⑥-2 공개 API 로 붙인 파일(AP-1) — 토큰으로 올려(만들기 → 보내기) 파일만 있는 답글을 달고, 화면의 댓글에서 본다.
    const made = await fetch(`${BASE}/api/workspaces/${workspaceId}/api-tokens`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: `nc_session=${session}` }, body: JSON.stringify({ name: `CA-1 AP-1 e2e ${stamp}` }),
    })
    const apiToken = (await made.json().catch(() => null))?.token
    const v1 = async (path, body) => {
      const form = body instanceof FormData
      const res = await fetch(`${BASE}/v1/${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiToken}`, 'notion-version': '2025-09-03', ...(form ? {} : { 'content-type': 'application/json' }) },
        body: form ? body : JSON.stringify(body),
      })
      return { status: res.status, body: await res.json().catch(() => null) }
    }
    const upload = await v1('file_uploads', { filename: 'API.txt' })
    const form = new FormData()
    form.append('file', new Blob([`API ${stamp}\n`], { type: 'text/plain' }), 'API.txt')
    await v1(`file_uploads/${upload.body?.id}/send`, form)
    const posted = await v1('comments', { discussion_id: thread.id, rich_text: [], attachments: [{ type: 'file_upload', file_upload_id: upload.body?.id }] })
    check('★ 공개 API 로 파일만 있는 답글을 단다 — 답에 첨부', posted.status === 200 && posted.body?.attachments?.length === 1
      && posted.body.attachments[0].file?.url?.includes(`/api/files/${upload.body.id}?`) && posted.body.rich_text.length === 0, JSON.stringify(posted).slice(0, 400))

    // ⑦ 사진 — 밝게 · 어둡게 · 375px.
    await openPage()
    await openPanel()
    check('★ API 로 붙인 파일이 화면의 댓글에 내려받기 링크로 보인다', await waitFor(`!!document.querySelector('${THREAD} a[aria-label="내려받기: API.txt"]')`, 10000))
    check('★ 그 링크가 올린 바이트를 준다', (await evaluate(`fetch(document.querySelector('${THREAD} a[aria-label="내려받기: API.txt"]')?.getAttribute('href') ?? '/404').then((r) => r.text())`)) === `API ${stamp}\n`)
    await picturePainted(`${THREAD} [data-testid="comment-files"]`)
    await choose(NEW_FORM, ['화면.png', '라.txt'])
    await ready(NEW_FORM, 2)
    await evaluate(`document.querySelector('${NEW_FORM}').scrollIntoView({ block: 'end' })`)
    await snap('ca1-panel-light.png')
    await setDark(true)
    await snap('ca1-panel-dark.png')
    await setDark(false)
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      await sleep(400)
      check('★ 375px — 패널이 옆으로 넘치지 않는다', await evaluate(`(() => { const p = document.querySelector('${PANEL}'); const r = p.getBoundingClientRect()
        return p.scrollWidth <= p.clientWidth + 1 && r.left >= -1 && r.right <= 376 })()`))
      await snap('ca1-panel-375.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
  if (dir !== null) rmSync(dir, { recursive: true, force: true })
}
