import { randomUUID } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, check, click, clickSelector, createUser, ctx, evaluate, joinAs, key, line, move, openTab, photos, press, readBody,
    rect, release, saveBody, savePageBody, sectionIf, sectionThrew, send, SHIFT, snap, textRun, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('PDF 블록 (PD-1 · F-01-15)')) { try {
    // PDF 블록(정본 §3.4 [보강 PD-1]) — 서버: kind=pdf 는 `%PDF-` 머리로 가리고 `?view=pdf` 일 때만 inline + frame-ancestors · 그 밖은 늘 attachment ·
    // 편집기: /PDF → 올리기 → 브라우저 PDF 뷰어 iframe(sandbox 없음 · lazy) · 높이 손잡이 · 원격 편집에도 같은 iframe · 끌어 놓기 · 파일 ↔ PDF ·
    // 뷰어가 없으면(값을 덮어써 흉내) 카드 · 바깥 주소는 늘 카드 · 공개 화면 · 속인 옛 행이 HTML 로 렌더되지 않는다. PDF 는 여기서 만든다.
    // 사진은 E2E_PHOTOS 폴더가 주어졌을 때만 찍는다.
    const stamp = Date.now().toString(36)
    const cookieOnly = { cookie: authed.cookie }
    const upload = async (name, type, bytes, kind) => {
      const form = new FormData()
      form.append('file', new Blob([bytes], { type }), name)
      form.append('kind', kind)
      const r = await fetch(`${BASE}/api/workspaces/${workspaceId}/files`, { method: 'POST', headers: cookieOnly, body: form })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const ask = async (url, headers) => {
      const r = await fetch(url, { headers, redirect: 'manual' })
      const bytes = (await r.arrayBuffer()).byteLength
      return { status: r.status, type: r.headers.get('content-type') ?? '', disposition: r.headers.get('content-disposition') ?? '', csp: r.headers.get('content-security-policy') ?? '', sniff: r.headers.get('x-content-type-options') ?? '', bytes }
    }
    const contentOf = (fileId, query = '') => `${BASE}/api/workspaces/${workspaceId}/files/${fileId}/content${query}`
    const { buildPdf } = await import(new URL('../../../src/lib/testing/pdf-fixtures.ts', import.meta.url).href)
    const onePage = Buffer.from(buildPdf([['한 쪽짜리 문서', 'PD-1']]))
    const manyPages = Buffer.from(buildPdf(Array.from({ length: 12 }, (_, i) => [`${i + 1} 쪽`, '여러 쪽 문서'])))
    const html = Buffer.from(`<!doctype html><title>leak</title><script>window.__pd1leak = 1; document.title = 'leaked'</script><p>leak</p>`)

    // ── 서버 — 서빙 네 경우 ──
    const real = await upload(`계약서-${stamp}.pdf`, 'application/pdf', onePage, 'pdf')
    const realId = real.body?.file?.id ?? ''
    const viaQuery = await ask(contentOf(realId, '?view=pdf'), cookieOnly)
    const bare = await ask(contentOf(realId), cookieOnly)
    const download = await ask(contentOf(realId, '?download=1&view=pdf'), cookieOnly)
    check('★ kind=pdf — 행 mime application/pdf · `?view=pdf` 만 inline + nosniff + frame-ancestors \'self\' · 질의 없음 · 내려받기는 attachment',
      real.status === 200 && real.body?.file?.mime === 'application/pdf'
        && viaQuery.status === 200 && viaQuery.type === 'application/pdf' && viaQuery.disposition.startsWith('inline') && viaQuery.sniff === 'nosniff' && viaQuery.csp === "frame-ancestors 'self'"
        && bare.type === 'application/octet-stream' && bare.disposition.startsWith('attachment') && bare.csp === ''
        && download.disposition.startsWith('attachment') && download.type === 'application/octet-stream',
      JSON.stringify({ real: [real.status, real.body?.file?.mime], viaQuery, bare, download }))
    const fakePdf = await upload(`가짜-${stamp}.pdf`, 'application/pdf', html, 'pdf')
    const asFile = await upload(`가짜-${stamp}.pdf`, 'application/pdf', html, 'file')
    const asFileId = asFile.body?.file?.id ?? ''
    const otherMime = await upload(`묶음-${stamp}.zip`, 'application/zip', Buffer.from('504b0506000000000000000000000000000000000000', 'hex'), 'file')
    const otherAsk = await ask(contentOf(otherMime.body?.file?.id ?? '', '?view=pdf'), cookieOnly)
    const fakeAsk = await ask(contentOf(asFileId, '?view=pdf'), cookieOnly)
    check('★ 가짜 PDF — kind=pdf 는 415 · kind=file 은 octet-stream 으로 적고 `?view=pdf` 를 붙여도 attachment · 다른 형식에 질의를 붙여도 attachment',
      fakePdf.status === 415 && asFile.body?.file?.mime === 'application/octet-stream' && fakeAsk.type === 'application/octet-stream' && fakeAsk.disposition.startsWith('attachment') && fakeAsk.csp === ''
        && otherAsk.disposition.startsWith('attachment') && otherAsk.csp === '' && otherAsk.type !== 'application/pdf',
      JSON.stringify({ fakePdf: [fakePdf.status, fakePdf.body?.message], asFile: asFile.body?.file?.mime, fakeAsk, otherAsk }))
    const shut = await ask(contentOf(realId, '?view=pdf'), {})
    check('로그인하지 않으면 `?view=pdf` 를 붙여도 같은 거절 — 머리가 새지 않는다', shut.status >= 400 && shut.csp === '' && !shut.type.startsWith('application/pdf'), JSON.stringify(shut))

    // ── 편집기 ──
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `PDF ${stamp}` }) })).json()).page.id
    const first = randomUUID()
    await saveBody(page, { blocks: [block(first, 'paragraph', '계약 문서')] })
    const mate = await joinAs(workspaceId, await createUser(`PDF 동료 ${stamp}`), 'member')
    const { grantAccess } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    await grantAccess(ctx, page, { type: 'user', id: mate.userId }, 'full_access')
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { publishPage, unpublishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    const dir = mkdtempSync(join(tmpdir(), 'nc-pdf-'))
    const pdfPath = join(dir, `주간보고-${stamp}.pdf`)
    writeFileSync(pdfPath, manyPages)
    // 문서로 온 응답 — 머리를 적는다
    const served = []
    const watch = (raw) => {
      const m = JSON.parse(String(raw.data))
      if (m.method !== 'Network.responseReceived') return
      const url = new URL(m.params.response.url, BASE)
      if (m.params.type !== 'Document' || !/\/(content|pdf)$/.test(url.pathname)) return
      const h = (name) => Object.entries(m.params.response.headers).find(([k]) => k.toLowerCase() === name)?.[1] ?? ''
      served.push({ status: m.params.response.status, path: url.pathname, query: url.search, type: h('content-type'), disposition: h('content-disposition'), csp: h('content-security-policy') })
    }
    await send('Network.enable')
    e2e.cdp.ws.addEventListener('message', watch)
    const openPage = async (until) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.querySelector('[data-frame="page"] .ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
      return waitFor(until, 15000)
    }
    const serverBlocks = async (ok) => {
      let blocks = []
      for (let i = 0; i < 60; i += 1) {
        blocks = (await readBody(page)).doc.blocks
        if (ok(blocks)) return { ok: true, blocks }
        await sleep(250)
      }
      return { ok: false, blocks }
    }
    const viewerScripts = []
    let theme = null
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      await openPage(`!!document.querySelector('[data-block-id="${first}"]')`)
      await waitHydrated(`[data-block-id="${first}"]`)
      theme = await evaluate(`document.documentElement.dataset.theme ?? null`)

      // 이 헤드리스 Chrome 에 PDF 뷰어가 있는가 — 있어야 아래 틀 검사가 뜻이 있다. 무엇까지 확인했는지 적는다
      const probe = await evaluate(`(async () => {
          const out = { enabled: navigator.pdfViewerEnabled ?? null, plugins: navigator.plugins.length }
          const frame = document.createElement('iframe')
          frame.src = ${JSON.stringify(contentOf(realId, '?view=pdf'))}
          frame.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:500px;z-index:99999'
          const loaded = new Promise((ok) => { frame.onload = () => ok('load'); setTimeout(() => ok('시간'), 5000) })
          document.body.append(frame)
          out.how = await loaded
          try { out.contentType = frame.contentDocument?.contentType ?? null } catch (e) { out.contentType = 'blocked:' + e.name }
          frame.remove()
          return out
        })()`)
      console.log(`      (헤드리스 Chrome 의 PDF 뷰어: ${JSON.stringify(probe)})`)
      check('★ 이 브라우저에는 PDF 뷰어가 있다 — navigator.pdfViewerEnabled · 같은 출처 iframe 이 application/pdf 문서로 뜬다(없으면 이 절의 틀 검사는 뜻이 없다)',
        probe.enabled === true && probe.how === 'load' && probe.contentType === 'application/pdf', JSON.stringify(probe))
      // sandbox 를 걸면 뷰어가 뜨지 않는다 — 걸어 본다(정본 [보강 PD-1] ①)
      const sandboxed = await evaluate(`(async () => {
          const out = {}
          for (const flags of ['allow-scripts allow-same-origin allow-popups allow-downloads', 'allow-scripts allow-same-origin']) {
            const frame = document.createElement('iframe')
            frame.setAttribute('sandbox', flags)
            frame.src = ${JSON.stringify(contentOf(realId, '?view=pdf'))}
            frame.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:500px;z-index:99999'
            const loaded = new Promise((ok) => { frame.onload = () => ok('load'); setTimeout(() => ok('시간'), 5000) })
            document.body.append(frame)
            const how = await loaded
            let contentType = null
            try { contentType = frame.contentDocument?.contentType ?? null } catch (e) { contentType = 'blocked:' + e.name }
            let body = null
            try { body = (frame.contentDocument?.body?.innerText ?? '').slice(0, 80) } catch { body = null }
            out[flags] = { how, contentType, body }
            if (flags.endsWith('allow-downloads')) {
              window.__pd1sandbox = frame
              await new Promise((ok) => setTimeout(ok, 300))
            } else frame.remove()
          }
          return out
        })()`)
      await snap('pd1-sandbox-1280.png')
      await evaluate(`window.__pd1sandbox?.remove()`)
      console.log(`      (sandbox 를 건 iframe: ${JSON.stringify(sandboxed)})`)
      check('sandbox 를 건 iframe 은 PDF 문서로 뜨지 않는다 — 뷰어가 막힌다(그래서 우리 파일 틀에는 sandbox 를 걸지 않는다)',
        Object.values(sandboxed).every((r) => r.contentType !== 'application/pdf'), JSON.stringify(sandboxed))

      await clickSelector(`[data-block-id="${first}"] .blk`)
      await key('End')
      await key('Enter')
      await typeText('/')
      await typeText('PDF')
      const MENU = '[role="listbox"][aria-label="블록 삽입"]'
      const menuShown = await waitFor(`(document.querySelector('${MENU}')?.textContent ?? '').includes('PDF')`, 5000)
      await key('Enter')
      const empty = await waitFor(`!!document.querySelector('.blk-pdf[data-state="empty"] [data-testid="pdf-pick"]') && !!document.querySelector('.blk-pdf .blk-pdf-url-input')`, 5000)
      check('★ /PDF — 미디어 그룹의 "PDF" 를 고르면 빈 PDF 블록(올리기 · 주소)이 선다', menuShown && empty, JSON.stringify({ menuShown, empty }))
      await snap('pd1-empty-1280.png')

      const blockId = await evaluate(`document.querySelector('.blk-pdf')?.closest('[data-block-id]')?.getAttribute('data-block-id') ?? null`)
      const B = `[data-block-id="${blockId}"] .blk-pdf`
      await send('DOM.enable')
      const root = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const input = (await send('DOM.querySelector', { nodeId: root, selector: `${B}-file` })).nodeId
      if (photos !== '') {
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
        await snap('pd1-empty-390.png')
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      }
      const fakePath = join(dir, `가짜-${stamp}.pdf`)
      writeFileSync(fakePath, html)
      await send('DOM.setFileInputFiles', { files: [fakePath], nodeId: input })
      const refused = await waitFor(`(document.querySelector('${B} .blk-pdf-failure')?.textContent ?? '').includes('PDF 파일만')`, 10000)
      check('가짜 pdf 를 고르면 PDF 만 올릴 수 있다고 말하고 빈 상태로 남는다', refused && (await evaluate(`document.querySelector('${B}').dataset.state`)) === 'empty',
        JSON.stringify(await evaluate(`({ state: document.querySelector('${B}')?.dataset.state, text: document.querySelector('${B}')?.textContent })`)))
      served.length = 0
      await send('DOM.setFileInputFiles', { files: [pdfPath], nodeId: input })
      const ready = await waitFor(`document.querySelector('${B}')?.dataset.state === 'ready' && !!document.querySelector('${B} [data-testid="pdf-frame"]')`, 20000)
      await evaluate(`document.querySelector('${B}')?.scrollIntoView({ block: 'center' })`)
      const loadedFrame = await waitFor(`(() => { try { return document.querySelector('${B} [data-testid="pdf-frame"]').contentDocument?.contentType === 'application/pdf' } catch { return false } })()`, 15000)
      const shape = await evaluate(`(() => { const f = document.querySelector('${B} [data-testid="pdf-frame"]'); if (!f) return null
          const stage = document.querySelector('${B} .blk-pdf-stage').getBoundingClientRect()
          return { src: f.getAttribute('src'), loading: f.getAttribute('loading'), sandbox: f.hasAttribute('sandbox'), name: document.querySelector('${B} [data-testid="pdf-name"]')?.textContent,
            size: document.querySelector('${B} [data-testid="pdf-size"]')?.textContent, open: document.querySelector('${B} [data-testid="pdf-open"]')?.getAttribute('href'),
            download: document.querySelector('${B} [data-testid="pdf-download"]')?.getAttribute('href'), stageH: Math.round(stage.height), stageW: Math.round(stage.width) } })()`)
      const fileId = /\/files\/([0-9a-f-]+)\/content\?view=pdf$/.exec(shape?.src ?? '')?.[1] ?? ''
      const frameResp = served.find((r) => r.path.includes(fileId) && r.query === '?view=pdf')
      check('★ 고른 pdf 를 올리면 브라우저의 PDF 뷰어 틀 — src 는 `…/content?view=pdf` · loading=lazy · sandbox 없음 · 이름 · 크기 · 새 탭 · 내려받기 · 높이 600',
        ready && loadedFrame && fileId !== '' && shape.loading === 'lazy' && shape.sandbox === false && shape.name === `주간보고-${stamp}.pdf` && /\d/.test(shape.size ?? '')
          && shape.open === shape.src && /\/content\?download=1$/.test(shape.download ?? '') && shape.stageH === 600, JSON.stringify({ ready, loadedFrame, shape }))
      check('★ 틀이 받은 응답 — application/pdf · inline · frame-ancestors \'self\'', frameResp?.status === 200 && frameResp.type === 'application/pdf' && frameResp.disposition.startsWith('inline') && frameResp.csp === "frame-ancestors 'self'", JSON.stringify({ frameResp, served }))
      await snap('pd1-frame-1280.png')
      if (photos !== '') {
        await evaluate(`document.documentElement.dataset.theme = 'dark'`)
        await snap('pd1-frame-1280-dark.png')
        await evaluate(`document.documentElement.dataset.theme = '${theme ?? 'system'}'`)
      }

      // ── 높이 — 손잡이를 끌어 놓으면 한 번 저장 · 키보드 · 새로고침 뒤에도 ──
      const H = `${B} [data-testid="pdf-resize"]`
      const h0 = await rect(H)
      const hx = h0.x + h0.w / 2
      const hy = h0.y + h0.h / 2
      await move(hx, hy)
      await press(hx, hy)
      for (let i = 1; i <= 5; i += 1) await move(hx, hy + i * 20, true)
      const mid = await evaluate(`Math.round(document.querySelector('${B} .blk-pdf-stage').getBoundingClientRect().height)`)
      let midServer = null
      for (const end = Date.now() + 2500; Date.now() < end; await sleep(250)) {
        midServer = (await readBody(page)).doc.blocks.find((b) => b.id === blockId)
        if (midServer?.properties?.height !== undefined) break
      }
      check('★ 손잡이를 끌면 판의 높이가 따라 바뀐다(700) — 끄는 동안은 서버에 쓰지 않는다', mid === 700 && midServer?.properties?.height === undefined, JSON.stringify({ mid, height: midServer?.properties?.height }))
      await release(hx, hy + 100)
      const dragged = await serverBlocks((blocks) => blocks.some((b) => b.id === blockId && b.properties?.height === 700))
      check('★ 놓으면 properties.height 를 한 번 저장한다(700) — 출처는 그대로', dragged.ok && dragged.blocks.find((b) => b.id === blockId)?.properties?.source?.file_id === fileId, JSON.stringify(dragged.blocks.find((b) => b.id === blockId)?.properties))
      await evaluate(`document.querySelector('${H}').focus()`)
      await key('ArrowDown', SHIFT)
      const keyed = await serverBlocks((blocks) => blocks.some((b) => b.id === blockId && b.properties?.height === 800))
      check('손잡이에 포커스를 두고 Shift+ArrowDown 이면 +100 저장 · aria-valuenow 가 따른다', keyed.ok && (await evaluate(`document.querySelector('${H}')?.getAttribute('aria-valuenow')`)) === '800', JSON.stringify({ ok: keyed.ok }))
      await evaluate(`document.querySelector('${H}').focus()`)
      await key('ArrowUp', SHIFT)
      await serverBlocks((blocks) => blocks.some((b) => b.id === blockId && b.properties?.height === 700))

      // ── 원격 편집 — 다른 사람이 이 페이지와 이 블록의 캡션을 고쳐도 같은 iframe ──
      await evaluate(`(() => { const f = document.querySelector('${B} [data-testid="pdf-frame"]'); f.dataset.e2e = 'same'; window.__pd1 = { loads: 0 }; f.addEventListener('load', () => { window.__pd1.loads += 1 }) })()`)
      const settled = await serverBlocks((blocks) => blocks.some((b) => b.id === blockId && b.properties?.height === 700))
      const added = randomUUID()
      const theirs = settled.blocks.map((b) => b.id === blockId ? { ...b, properties: { ...b.properties, caption: [textRun(`동료의 캡션 ${stamp}`)] } } : b.id === first ? { ...b, title: [textRun('동료가 고친 문단')] } : b)
      const mateSaved = await savePageBody(mate.ctx, page, { blocks: [block(added, 'paragraph', '동료가 끼운 문단'), ...theirs] })
      const arrived = await waitFor(`!!document.querySelector('[data-block-id="${added}"]') && (document.querySelector('${B} .blk-pdf-caption')?.textContent ?? '') === ${JSON.stringify(`동료의 캡션 ${stamp}`)}`, 10000)
      await sleep(1200)
      const afterMate = await evaluate(`(() => { const f = document.querySelector('${B} [data-testid="pdf-frame"]'); return { same: f?.dataset.e2e === 'same', loads: window.__pd1?.loads ?? null, src: f?.getAttribute('src') ?? null, frames: document.querySelectorAll('${B} iframe').length } })()`)
      check('★ 다른 사람이 이 페이지와 이 블록의 캡션을 고쳐도 같은 iframe — 다시 만들지도 다시 싣지도 않는다(load 0번 더)',
        settled.ok && mateSaved.ok && arrived && afterMate.same === true && afterMate.loads === 0 && afterMate.frames === 1, JSON.stringify({ mateSaved: mateSaved.ok, arrived, afterMate }))

      // ── 새로고침 — 높이 · 캡션이 남고 참조 수가 1 ──
      await openPage(`document.querySelector('${B}')?.dataset.state === 'ready'`)
      const again = await evaluate(`(() => ({ h: Math.round(document.querySelector('${B} .blk-pdf-stage').getBoundingClientRect().height), caption: document.querySelector('${B} .blk-pdf-caption')?.textContent }))()`)
      const refs = (await dbQuery(`SELECT ref_count FROM file WHERE id = $1`, [fileId]))[0] ?? null
      check('★ 새로고침해도 틀 · 높이(700) · 캡션이 남고 그 파일의 참조 수가 1 이다', again.h === 700 && again.caption === `동료의 캡션 ${stamp}` && Number(refs?.ref_count) === 1, JSON.stringify({ again, refs }))

      // ── 파일 ↔ PDF — 같은 블록 id 로 타입만 바뀐다 ──
      const BLOCK_MENU = '[role="menu"][aria-label="블록 메뉴"]'
      const menuOf = async (id, label) => {
        await evaluate(`document.querySelector('[data-block-id="${id}"]')?.scrollIntoView({ block: 'center' })`)
        const l = await line(id)
        await move(l.x + 200, l.y + 8)
        await move(l.x + 203, l.y + 10)
        await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000)
        const grip = await rect('.blk-gutter-grip')
        if (grip !== null) await click(grip.x + grip.w / 2, grip.y + grip.h / 2)
        await waitFor(`!!document.querySelector('${BLOCK_MENU}')`, 5000)
        const found = await waitFor(`[...document.querySelectorAll('${BLOCK_MENU} [role="menuitem"]')].some((e) => e.textContent.trim().startsWith(${JSON.stringify(label)}))`, 6000)
        if (found) await evaluate(`[...document.querySelectorAll('${BLOCK_MENU} [role="menuitem"]')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(label)}))?.click()`)
        return found
      }
      const cardTurn = await menuOf(blockId, '파일 카드로 바꾸기')
      const asCard = await serverBlocks((blocks) => blocks.some((b) => b.id === blockId && b.type === 'file'))
      const cardBlock = asCard.blocks.find((b) => b.id === blockId)
      const cardDom = await waitFor(`!!document.querySelector('[data-block-id="${blockId}"] .blk-file') && !document.querySelector('[data-block-id="${blockId}"] iframe')`, 8000)
      await evaluate(`document.activeElement?.blur?.()`)
      const refsFile = (await dbQuery(`SELECT ref_count FROM file WHERE id = $1`, [fileId]))[0] ?? null
      const backTurn = await menuOf(blockId, 'PDF로 펼치기')
      const asPdf = await serverBlocks((blocks) => blocks.some((b) => b.id === blockId && b.type === 'pdf'))
      const pdfBack = asPdf.blocks.find((b) => b.id === blockId)
      const refsPdf = (await dbQuery(`SELECT ref_count FROM file WHERE id = $1`, [fileId]))[0] ?? null
      check('★ 블록 메뉴 "파일 카드로 바꾸기" · "PDF로 펼치기" — 같은 블록 id · 출처 · 캡션이 남고(높이는 파일로 갈 때 뺀다) 참조 수는 늘 1',
        cardTurn && asCard.ok && cardDom && cardBlock.properties?.source?.file_id === fileId && cardBlock.properties?.height === undefined && Number(refsFile?.ref_count) === 1
          && backTurn && asPdf.ok && pdfBack.properties?.source?.file_id === fileId && Number(refsPdf?.ref_count) === 1,
        JSON.stringify({ cardTurn, backTurn, cardBlock: cardBlock?.properties, pdfBack: pdfBack?.properties, refsFile, refsPdf }))
      // 올린 것이 PDF 가 아닌 파일 블록에는 "PDF로 펼치기" 가 서지 않는다
      const plain = randomUUID()
      await saveBody(page, { blocks: [...(await readBody(page)).doc.blocks, { id: plain, type: 'file', title: [], properties: { source: { type: 'file', file_id: otherMime.body?.file?.id } }, format: {}, children: [] }] })
      await openPage(`!!document.querySelector('[data-block-id="${plain}"]')`)
      await menuOf(plain, '\u0000')
      const noSwap = await evaluate(`[...document.querySelectorAll('${BLOCK_MENU} [role="menuitem"]')].map((e) => e.textContent.trim()).filter((t) => t.includes('PDF'))`)
      await key('Escape')
      check('PDF 가 아닌 파일 블록의 블록 메뉴에는 "PDF로 펼치기" 가 없다', noSwap.length === 0, JSON.stringify(noSwap))
      await saveBody(page, { blocks: (await readBody(page)).doc.blocks.filter((b) => b.id !== plain) })

      // ── 끌어 놓기 — PDF 는 파일 카드가 아니라 PDF 블록 ──
      await openPage(`!!document.querySelector('[data-block-id="${first}"]')`)
      await waitHydrated(`[data-block-id="${first}"]`)
      const spot = await line(first)
      await evaluate(`(() => {
          const bytes = Uint8Array.from(atob(${JSON.stringify(onePage.toString('base64'))}), (c) => c.charCodeAt(0))
          const dt = new DataTransfer()
          dt.items.add(new File([bytes], '끌어-${stamp}.pdf', { type: 'application/pdf' }))
          document.querySelector('.blk-editor').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${spot.x + 30}, clientY: ${spot.y + spot.h / 2} }))
        })()`)
      const DROPPED = `[...document.querySelectorAll('.blk-editor .blk-pdf')].find((f) => f.querySelector('[data-testid="pdf-name"]')?.textContent === '끌어-${stamp}.pdf')`
      const dropped = await waitFor(`(() => { const f = ${DROPPED}; return f?.dataset.state === 'ready' && !!f.querySelector('iframe') })()`, 15000)
      check('★ pdf 를 끌어 놓으면 파일 카드가 아니라 PDF 블록 — 올라가고 틀이 선다', dropped && (await evaluate(`document.querySelectorAll('.blk-editor .blk-file').length`)) === 0,
        JSON.stringify(await evaluate(`(() => { const f = ${DROPPED}; return { state: f?.dataset.state, frame: !!f?.querySelector('iframe'), files: document.querySelectorAll('.blk-editor .blk-file').length } })()`)))

      // ── 처음 보일 때 싣는다 — 쪽이 많은 문서 열 개를 깔아도 화면 밖의 틀은 받지 않는다 ──
      const ten = Array.from({ length: 10 }, () => randomUUID())
      const keep = (await readBody(page)).doc.blocks
      await saveBody(page, { blocks: [...keep, ...ten.map((id) => ({ id, type: 'pdf', title: [], properties: { source: { type: 'file', file_id: fileId } }, format: {}, children: [] }))] })
      served.length = 0
      await openPage(`!!document.querySelector('[data-block-id="${ten[9]}"] iframe')`)
      await sleep(2500)
      const asked = served.filter((r) => r.query === '?view=pdf' && r.path.includes(fileId)).length
      check('★ 문서 열 개(화면 밖 포함)를 깔아도 보이는 것만 받는다 — loading=lazy', asked > 0 && asked < 10, JSON.stringify({ asked, total: 10 }))
      await saveBody(page, { blocks: (await readBody(page)).doc.blocks.filter((b) => !ten.includes(b.id)) })

      // ── 뷰어가 없는 브라우저 · 바깥 주소 — 카드 ──
      const outside = randomUUID()
      await saveBody(page, { blocks: [...(await readBody(page)).doc.blocks, { id: outside, type: 'pdf', title: [], properties: { source: { type: 'external', url: 'https://docs.invalid/보고서.pdf' }, caption: [textRun('바깥 문서')] }, format: {}, children: [] }] })
      await openPage(`!!document.querySelector('[data-block-id="${outside}"] .blk-pdf')`)
      const outCard = await evaluate(`(() => { const f = document.querySelector('[data-block-id="${outside}"] .blk-pdf'); return { frames: f.querySelectorAll('iframe').length, card: !!f.querySelector('[data-testid="pdf-card"]'),
          reason: f.querySelector('.blk-pdf-card-reason')?.textContent, url: f.querySelector('.blk-pdf-card-url')?.textContent, open: f.querySelector('[data-testid="pdf-open"]')?.getAttribute('href'),
          target: f.querySelector('[data-testid="pdf-open"]')?.getAttribute('target'), rel: f.querySelector('[data-testid="pdf-open"]')?.getAttribute('rel'), download: !!f.querySelector('[data-testid="pdf-download"]') } })()`)
      check('★ 바깥 주소의 PDF 는 이 브라우저에 뷰어가 있어도 펼치지 않는다 — 카드(이유 · 주소 · 새 탭에서 열기 · noreferrer)',
        outCard.frames === 0 && outCard.card && outCard.reason.includes('펼치지 않습니다') && outCard.url === 'https://docs.invalid/보고서.pdf' && outCard.open === 'https://docs.invalid/보고서.pdf' && outCard.target === '_blank' && /noreferrer/.test(outCard.rel ?? '') && outCard.download === false,
        JSON.stringify(outCard))
      await evaluate(`document.querySelector('[data-block-id="${outside}"]').scrollIntoView({ block: 'center' })`)
      await snap('pd1-external-1280.png')

      // 뷰어 없음 흉내 — 새 문서마다 값을 덮어쓴다(끝나면 걷는다)
      const fake = await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'pdfViewerEnabled', { get: () => false, configurable: true })` })
      viewerScripts.push(fake.identifier)
      await openPage(`!!document.querySelector('[data-block-id="${blockId}"] .blk-pdf')`)
      // 이름은 파일 정보를 받은 뒤에 선다(그 전에는 "파일") — 재기 전에 기다린다
      await waitFor(`!['파일', undefined].includes(document.querySelector('[data-block-id="${blockId}"] [data-testid="pdf-name"]')?.textContent)`, 10000)
      const noViewer = await evaluate(`(() => { const f = document.querySelector('[data-block-id="${blockId}"] .blk-pdf'); return { enabled: navigator.pdfViewerEnabled, frames: f.querySelectorAll('iframe').length, card: !!f.querySelector('[data-testid="pdf-card"]'),
          reason: f.querySelector('.blk-pdf-card-reason')?.textContent, open: f.querySelector('[data-testid="pdf-open"]')?.getAttribute('href'), download: f.querySelector('[data-testid="pdf-download"]')?.getAttribute('href'), name: f.querySelector('[data-testid="pdf-name"]')?.textContent } })()`)
      check('★ 뷰어가 없는 브라우저(값을 덮어써 흉내) — iframe 없이 카드(이름 · 새 탭에서 열기 `?view=pdf` · 내려받기)',
        noViewer.enabled === false && noViewer.frames === 0 && noViewer.card && noViewer.reason.includes('펼칠 수 없습니다') && /\/content\?view=pdf$/.test(noViewer.open ?? '') && /\/content\?download=1$/.test(noViewer.download ?? '') && noViewer.name === `주간보고-${stamp}.pdf`,
        JSON.stringify(noViewer))
      await evaluate(`document.querySelector('[data-block-id="${blockId}"]').scrollIntoView({ block: 'center' })`)
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
      await snap('pd1-card-390.png')
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: viewerScripts.pop() })
      await saveBody(page, { blocks: (await readBody(page)).doc.blocks.filter((b) => b.id !== outside) })

      // ── 속인 옛 행 — kind=file 로 올린 HTML 이 mime 만 application/pdf 로 적힌 행(PD-1 앞의 길은 말한 mime 을 그대로 적었다) ──
      const script = Buffer.from(`window.__pd1leak = 2;`)
      const oldScript = (await upload(`옛-${stamp}.pdf`, 'application/pdf', script, 'file')).body?.file?.id ?? ''
      await dbQuery(`UPDATE file SET mime = 'application/pdf' WHERE id = ANY($1::uuid[])`, [[asFileId, oldScript]])
      const oldHead = await ask(contentOf(asFileId, '?view=pdf'), cookieOnly)
      const tab = await openTab(contentOf(asFileId, '?view=pdf'))
      await sleep(1500)
      const opened = await tab.evaluate(`({ type: document.contentType, title: document.title, leak: window.__pd1leak ?? null, text: document.body?.innerText ?? '', scripts: document.scripts.length })`).catch((e) => ({ error: String(e) }))
      await tab.close()
      const embedded = await evaluate(`(async () => {
          const frame = document.createElement('iframe')
          frame.src = ${JSON.stringify(contentOf(asFileId, '?view=pdf'))}
          const loaded = new Promise((ok) => { frame.onload = () => ok('load'); setTimeout(() => ok('시간'), 4000) })
          document.body.append(frame)
          const how = await loaded
          let inside = null
          try { inside = { type: frame.contentDocument?.contentType ?? null, leak: frame.contentWindow?.__pd1leak ?? null, scripts: frame.contentDocument?.scripts.length ?? null, text: (frame.contentDocument?.body?.innerText ?? '').slice(0, 40) } } catch (e) { inside = { blocked: String(e.name) } }
          frame.remove()
          const tag = document.createElement('script')
          tag.src = ${JSON.stringify(contentOf(oldScript, '?view=pdf'))}
          const ran = new Promise((ok) => { tag.onload = () => ok('load'); tag.onerror = () => ok('error'); setTimeout(() => ok('시간'), 3000) })
          document.body.append(tag)
          const result = await ran
          tag.remove()
          return { how, inside, script: result, leak: window.__pd1leak ?? null }
        })()`)
      console.log(`      (속인 옛 행: 머리 ${JSON.stringify(oldHead)} · 탭 ${JSON.stringify(opened)} · iframe ${JSON.stringify(embedded.inside)} · script ${embedded.script})`)
      check('★ mime 만 application/pdf 로 적힌 옛 행(바이트는 HTML · JS) — application/pdf + nosniff 로 나가 주소로 열어도 iframe 에서도 HTML 로 돌지 않는다 · <script> 로도 안 돈다',
        oldHead.type === 'application/pdf' && oldHead.sniff === 'nosniff' && opened.leak === null && opened.title !== 'leaked' && !String(opened.text).includes('leak') && opened.scripts !== 1
          && (embedded.inside?.leak ?? null) === null && embedded.inside?.type !== 'text/html' && embedded.script === 'error' && embedded.leak === null,
        JSON.stringify({ oldHead, opened, embedded }))

      // ── 공개 화면 ──
      // 바꾸기로 파일을 지나면서 높이가 비었다 — 공개 화면에서도 저장된 높이를 따르는지 보려고 다시 적는다
      await saveBody(page, { blocks: (await readBody(page)).doc.blocks.map((b) => b.id === blockId ? { ...b, properties: { ...b.properties, height: 520 } } : b) })
      const published = await publishPage(ctx, page)
      const token = published.ok ? published.value.token : ''
      const pubPdf =`${BASE}/p/${token}/blocks/${blockId}/pdf`
      const pubView = await ask(`${pubPdf}?view=pdf`, {})
      const pubBare = await ask(pubPdf, {})
      // 파일 블록으로 둔 PDF 는 질의가 있어도 늘 내려받기
      const asCardBlock = randomUUID()
      await saveBody(page, { blocks: [...(await readBody(page)).doc.blocks, { id: asCardBlock, type: 'file', title: [], properties: { source: { type: 'file', file_id: fileId } }, format: {}, children: [] }] })
      const pubFile = await ask(`${BASE}/p/${token}/blocks/${asCardBlock}/file?view=pdf`, {})
      check('★ 공개 주소 — pdf 블록 `?view=pdf` 만 inline + frame-ancestors · 질의 없음 · 파일 블록은 질의가 있어도 attachment',
        pubView.status === 200 && pubView.type === 'application/pdf' && pubView.disposition.startsWith('inline') && pubView.csp === "frame-ancestors 'self'" && pubView.sniff === 'nosniff'
          && pubBare.disposition.startsWith('attachment') && pubBare.csp === '' && pubFile.disposition.startsWith('attachment') && pubFile.csp === '' && pubFile.type !== 'application/pdf',
        JSON.stringify({ pubView, pubBare, pubFile }))
      served.length = 0
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      const PUB = `document.querySelector('[data-testid="public-pdf"] [data-testid="public-pdf-frame"][src*="${blockId}"]')`
      const pubLoaded = await waitFor(`(() => { const f = ${PUB}; try { return f?.contentDocument?.contentType === 'application/pdf' } catch { return false } })()`, 15000)
      const pubShape = await evaluate(`(() => { const f = ${PUB}; const box = f?.closest('[data-testid="public-pdf"]'); return f ? { name: box.querySelector('.pub-pdf-name')?.textContent, caption: box.querySelector('figcaption')?.textContent,
          open: box.querySelector('[data-testid="public-pdf-open"]')?.getAttribute('href'), download: box.querySelector('[data-testid="public-pdf-download"]')?.getAttribute('href'), sandbox: f.hasAttribute('sandbox'), loading: f.getAttribute('loading'), h: Math.round(f.getBoundingClientRect().height) } : null })()`)
      const pubResp = served.find((r) => r.path.endsWith('/pdf') && r.query === '?view=pdf')
      check('★ 공개 화면 — 로그인 없이 틀(src `…/pdf?view=pdf`)이 뷰어로 뜬다 · 이름 · 캡션 · 새 탭 · 내려받기 · 높이 520 · 응답은 inline + frame-ancestors',
        pubLoaded && pubShape?.name === `주간보고-${stamp}.pdf` && pubShape.caption === `동료의 캡션 ${stamp}` && pubShape.open === `/p/${token}/blocks/${blockId}/pdf?view=pdf` && pubShape.download === `/p/${token}/blocks/${blockId}/pdf`
          && pubShape.sandbox === false && pubShape.loading === 'lazy' && pubShape.h === 520 && pubResp?.type === 'application/pdf' && pubResp.disposition.startsWith('inline') && pubResp.csp === "frame-ancestors 'self'",
        JSON.stringify({ pubLoaded, pubShape, pubResp }))
      await evaluate(`${PUB}?.scrollIntoView({ block: 'center' })`)
      await snap('pd1-public-1280.png')
      if (photos !== '') {
        const pubTheme = await evaluate(`document.documentElement.dataset.theme ?? null`)
        await evaluate(`document.documentElement.dataset.theme = 'dark'`)
        await snap('pd1-public-1280-dark.png')
        await evaluate(`document.documentElement.dataset.theme = '${pubTheme ?? 'light'}'`)
      }
      const noViewerPub = await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'pdfViewerEnabled', { get: () => false, configurable: true })` })
      viewerScripts.push(noViewerPub.identifier)
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      await waitFor(`!!document.querySelector('[data-testid="public-pdf"]')`, 10000)
      await sleep(600)
      const pubCard = await evaluate(`(() => { const box = document.querySelector('[data-testid="public-pdf"] .pub-pdf-box'); return { state: box?.dataset.state, frames: document.querySelectorAll('[data-testid="public-pdf"] iframe').length, open: !!box?.querySelector('[data-testid="public-pdf-open"]'), download: !!box?.querySelector('[data-testid="public-pdf-download"]') } })()`)
      check('공개 화면 — 뷰어가 없는 브라우저(흉내)는 iframe 없이 이름 · 새 탭 · 내려받기', pubCard.state === 'card' && pubCard.frames === 0 && pubCard.open && pubCard.download, JSON.stringify(pubCard))
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: viewerScripts.pop() })
      await unpublishPage(ctx, page)
      const closed = await ask(`${pubPdf}?view=pdf`, {})
      check('게시를 끄면 공개 주소는 404', closed.status === 404 && closed.csp === '', JSON.stringify(closed))
    } finally {
      e2e.cdp.ws.removeEventListener('message', watch)
      for (const id of viewerScripts) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id }).catch(() => undefined)
      await evaluate(`document.documentElement.dataset.theme = '${theme ?? 'system'}'`).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride')
      await unpublishPage(ctx, page).catch(() => undefined)
      await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${page}/trash`, { method: 'POST', headers: authed, body: '{}' })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
