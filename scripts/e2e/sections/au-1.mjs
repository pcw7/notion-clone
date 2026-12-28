import { randomUUID } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, check, click, clickSelector, createUser, ctx, evaluate, joinAs, key, line, MOD, move, openTab, photos, readBody,
    rect, saveBody, savePageBody, sectionIf, sectionThrew, send, snap, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('오디오 블록 (AU-1 · F-01-15)')) { try {
    // 오디오 블록 + 부분 요청(정본 §3.4 [보강 AU-1]) — kind=audio 는 머리 바이트로 가린다 · /오디오 로 넣고 올리면 플레이어 · 정말 재생되고(currentTime)
    // 아무 데로나 건너뛴다(206) · 재생 중에 다른 사람이 같은 페이지를 고쳐도 같은 <audio> 가 이어진다 · 캡션 · 복사 · 복제 · 실행 취소 · mp3 끌어 놓기 ·
    // 확인 없이 적힌 옛 audio/mpeg 행이 HTML 로 열리지 않는다 · 공개 화면. 소리 파일은 여기서 만든다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만 찍는다.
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
      return { status: r.status, type: r.headers.get('content-type') ?? '', disposition: r.headers.get('content-disposition') ?? '', range: r.headers.get('content-range'), sniff: r.headers.get('x-content-type-options') ?? '', bytes }
    }
    const contentOf = (fileId) => `${BASE}/api/workspaces/${workspaceId}/files/${fileId}/content`
    // 44.1kHz 스테레오 16비트 WAV — 24초면 4.2MB 라 브라우저가 한 번에 다 받아 두지 않는다(건너뛰면 구간을 다시 묻는다)
    const SECONDS = 24
    const wav = (() => {
      const frames = 44100 * SECONDS
      const out = Buffer.alloc(44 + frames * 4)
      out.write('RIFF', 0, 'latin1'); out.writeUInt32LE(36 + frames * 4, 4); out.write('WAVEfmt ', 8, 'latin1'); out.writeUInt32LE(16, 16)
      out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(44100, 24); out.writeUInt32LE(44100 * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34)
      out.write('data', 36, 'latin1'); out.writeUInt32LE(frames * 4, 40)
      for (let i = 0; i < frames; i += 1) {
        const v = Math.round(1600 * Math.sin((2 * Math.PI * 440 * i) / 44100))
        out.writeInt16LE(v, 44 + i * 4); out.writeInt16LE(v, 46 + i * 4)
      }
      return out
    })()
    // 소리 없는 MP3 — MPEG1 계층 III 128kbps 44.1kHz 프레임(417바이트 · 26ms) 120개. 곁 정보가 모두 0 이면 무음으로 풀린다
    const mp3 = Buffer.concat(Array.from({ length: 120 }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(413)])))
    const html = Buffer.from(`<!doctype html><title>leak</title><script>window.__au1leak = 1; document.title = 'leaked'</script><p>leak</p>`)

    const real = await upload(`녹음-${stamp}.wav`, 'audio/x-wav', wav, 'audio')
    const realId = real.body?.file?.id ?? ''
    const whole = await ask(contentOf(realId), cookieOnly)
    check('★ kind=audio — 머리 바이트가 wav 면 audio/wav 로 적고 inline · nosniff 로 준다(다른 이름 audio/x-wav 로 말해도)',
      real.status === 200 && real.body?.file?.mime === 'audio/wav' && whole.status === 200 && whole.type === 'audio/wav' && whole.disposition === 'inline' && whole.sniff === 'nosniff',
      JSON.stringify({ real: real.status, mime: real.body?.file?.mime, whole }))
    const fake = await upload(`가짜-${stamp}.mp3`, 'audio/mpeg', html, 'audio')
    const viaFile = await upload(`가짜-${stamp}.mp3`, 'audio/mpeg', html, 'file')
    check('★ 가짜 오디오 — 오디오 길은 415(받는 다섯을 말한다) · 파일 길은 octet-stream 으로 적는다',
      fake.status === 415 && fake.body?.message === 'MP3 · M4A · WAV · OGG · FLAC 오디오만 올릴 수 있습니다.' && viaFile.body?.file?.mime === 'application/octet-stream',
      JSON.stringify({ fake: [fake.status, fake.body?.message], viaFile: viaFile.body?.file?.mime }))
    const part = await ask(contentOf(realId), { ...cookieOnly, range: 'bytes=1000-1999' })
    const out = await ask(contentOf(realId), { ...cookieOnly, range: `bytes=${wav.length}-` })
    const many = await ask(contentOf(realId), { ...cookieOnly, range: 'bytes=0-1,5-6' })
    check('★ 부분 요청 — 206 은 그 구간만 · 파일 밖은 416 · 여러 범위는 전체 200',
      part.status === 206 && part.bytes === 1000 && part.range === `bytes 1000-1999/${wav.length}` && part.type === 'audio/wav'
        && out.status === 416 && out.range === `bytes */${wav.length}` && out.bytes === 0 && many.status === 200 && many.bytes === wav.length,
      JSON.stringify({ part, out, many }))
    const [shut, shutPart, shutOut] = [await ask(contentOf(realId), {}), await ask(contentOf(realId), { range: 'bytes=0-1' }), await ask(contentOf(realId), { range: `bytes=${wav.length}-` })]
    check('★ 로그인하지 않으면 Range 를 붙여도 같은 거절 — 206 · 416 · 크기가 새지 않는다',
      shut.status >= 400 && shutPart.status === shut.status && shutOut.status === shut.status && shutPart.range === null && shutOut.range === null,
      JSON.stringify({ shut, shutPart, shutOut }))

    // ── 편집기 ──
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `오디오 ${stamp}` }) })).json()).page.id
    const first = randomUUID()
    await saveBody(page, { blocks: [block(first, 'paragraph', '회의 녹음')] })
    const mate = await joinAs(workspaceId, await createUser(`오디오 동료 ${stamp}`), 'member')
    const { grantAccess } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    await grantAccess(ctx, page, { type: 'user', id: mate.userId }, 'full_access')
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { publishPage, unpublishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    const dir = mkdtempSync(join(tmpdir(), 'nc-audio-'))
    const wavPath = join(dir, `주간회의-${stamp}.wav`)
    writeFileSync(wavPath, wav)
    // 소리 파일로 온 응답 — 상태와 구간을 적는다
    const served = []
    const watch = (raw) => {
      const m = JSON.parse(String(raw.data))
      if (m.method !== 'Network.responseReceived' || !/\/(content|audio)$/.test(new URL(m.params.response.url, BASE).pathname)) return
      const range = Object.entries(m.params.response.headers).find(([k]) => k.toLowerCase() === 'content-range')?.[1] ?? null
      served.push({ status: m.params.response.status, from: range === null ? null : Number(/^bytes (\d+)-/.exec(range)?.[1] ?? NaN), path: new URL(m.params.response.url).pathname })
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
    let theme = null
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      await openPage(`!!document.querySelector('[data-block-id="${first}"]')`)
      await waitHydrated(`[data-block-id="${first}"]`)
      theme = await evaluate(`document.documentElement.dataset.theme ?? null`)
      await clickSelector(`[data-block-id="${first}"] .blk`)
      await key('End')
      await key('Enter')
      await typeText('/')
      await typeText('오디오')
      const MENU = '[role="listbox"][aria-label="블록 삽입"]'
      const menuShown = await waitFor(`(document.querySelector('${MENU}')?.textContent ?? '').includes('오디오')`, 5000)
      await key('Enter')
      const empty = await waitFor(`!!document.querySelector('.blk-audio[data-state="empty"] [data-testid="audio-pick"]') && !!document.querySelector('.blk-audio .blk-audio-url-input')`, 5000)
      check('★ /오디오 — 미디어 그룹의 "오디오" 를 고르면 빈 오디오 블록(올리기 · 주소)이 선다', menuShown && empty, JSON.stringify({ menuShown, empty }))
      await snap('au1-empty-1280.png')

      const blockId = await evaluate(`document.querySelector('.blk-audio')?.closest('[data-block-id]')?.getAttribute('data-block-id') ?? null`)
      const A = `[data-block-id="${blockId}"] .blk-audio`
      const P = `document.querySelector('${A} audio')`
      await send('DOM.enable')
      const root = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const input = (await send('DOM.querySelector', { nodeId: root, selector: `${A}-file` })).nodeId
      if (photos !== '') {
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
        await snap('au1-empty-390.png')
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      }
      const fakePath = join(dir, `가짜-${stamp}.mp3`)
      writeFileSync(fakePath, html)
      await send('DOM.setFileInputFiles', { files: [fakePath], nodeId: input })
      const refused = await waitFor(`(document.querySelector('${A} .blk-audio-failure')?.textContent ?? '').includes('MP3 · M4A · WAV · OGG · FLAC 오디오만')`, 10000)
      check('가짜 mp3 를 고르면 받는 형식을 말하고 빈 상태로 남는다', refused && (await evaluate(`document.querySelector('${A}').dataset.state`)) === 'empty',
        JSON.stringify(await evaluate(`({ state: document.querySelector('${A}')?.dataset.state, text: document.querySelector('${A}')?.textContent })`)))
      await snap('au1-refused-1280.png')
      await send('DOM.setFileInputFiles', { files: [wavPath], nodeId: input })
      const ready = await waitFor(`document.querySelector('${A}')?.dataset.state === 'ready' && ${P}?.readyState >= 1`, 20000)
      const shape = await evaluate(`(() => { const a = ${P}; if (!a) return null; const row = document.querySelector('[data-block-id="${blockId}"]').getBoundingClientRect()
          return { src: a.getAttribute('src'), controls: a.controls, preload: a.preload, duration: a.duration, name: document.querySelector('${A} .blk-audio-name')?.textContent, width: a.getBoundingClientRect().width / row.width,
            error: document.querySelector('${A} .blk-audio-error')?.textContent ?? null } })()`)
      const fileId = /\/files\/([0-9a-f-]+)\/content$/.exec(shape?.src ?? '')?.[1] ?? ''
      check('★ 고른 wav 를 올리면 플레이어 — <audio controls src=앱의 파일 경로> · 파일 이름 · 줄 폭을 다 쓴다 · 길이를 읽었다',
        ready && fileId !== '' && shape.controls && shape.preload === 'metadata' && shape.name === `주간회의-${stamp}.wav` && shape.width > 0.95 && Math.abs(shape.duration - SECONDS) < 0.2 && shape.error === null,
        JSON.stringify({ ready, shape }))

      // ── 재생 — 플레이어의 단추를 정말 누른다(편집기가 눌림을 가로채면 서지 않는다) ──
      await evaluate(`(() => { const a = ${P}; a.dataset.e2e = 'same'; window.__au1 = { stopped: [] }
          for (const t of ['pause', 'emptied', 'abort', 'error']) a.addEventListener(t, () => window.__au1.stopped.push(t)) })()`)
      const state = () => evaluate(`(() => { const a = ${P}; return a ? { at: a.currentTime, paused: a.paused, same: a.dataset.e2e === 'same', stopped: window.__au1?.stopped ?? null, seekable: a.seekable.length ? a.seekable.end(0) : 0 } : null })()`)
      await evaluate(`${P}.scrollIntoView({ block: 'center' })`)
      const bar = await rect(`${A} audio`)
      await click(bar.x + 24, bar.y + bar.h / 2)
      const played = await waitFor(`(() => { const a = ${P}; return !!a && !a.paused && a.currentTime > 0.3 })()`, 8000)
      const selectedNow = await evaluate(`document.querySelectorAll('.blk-editor .blk-selected, .blk-editor .ProseMirror-selectednode').length`)
      check('★ 플레이어의 재생 단추를 누르면 정말 재생된다(currentTime 이 는다) — 눌림을 편집기가 가로채 블록을 고르지 않는다', played && selectedNow === 0, JSON.stringify({ state: await state(), selectedNow, bar }))

      const servedBefore = served.length
      const target = SECONDS * 0.6
      await evaluate(`(() => { ${P}.currentTime = ${target} })()`)
      const jumped = await waitFor(`(() => { const a = ${P}; return !!a && !a.seeking && a.currentTime > ${target} + 0.2 && a.currentTime < ${target} + 6 })()`, 8000)
      const asked = served.filter((r) => r.path.includes(fileId))
      check('★ 가운데로 건너뛰면 거기서 이어 재생된다 — 소리 파일은 모두 206 이고 건너뛴 구간을 따로 묻는다',
        jumped && asked.length > 0 && asked.every((r) => r.status === 206) && asked.some((r) => r.from > 0), JSON.stringify({ state: await state(), servedBefore, asked }))
      await evaluate(`(() => { ${P}.currentTime = 1 })()`)
      await waitFor(`(() => { const a = ${P}; return !a.seeking && a.currentTime > 1.1 && a.currentTime < 8 })()`, 8000)

      // ── 재생 중의 편집 — 내가 캡션을 쓰고, 다른 사람이 문단 · 이 블록의 캡션을 고친다 ──
      const beforeMine = await state()
      await move(bar.x + 200, bar.y - 6)
      await clickSelector(`${A} [data-testid="audio-caption-open"]`)
      const captionBox = await waitFor(`!!document.querySelector('[data-testid="code-caption-input"]')`, 5000)
      if (captionBox) {
        await clickSelector('[data-testid="code-caption-input"]')
        await typeText(`12월 회의 ${stamp}`)
        await key('Enter')
      }
      const captioned = await waitFor(`(document.querySelector('${A} .blk-audio-caption')?.textContent ?? '') === ${JSON.stringify(`12월 회의 ${stamp}`)}`, 5000)
      const afterMine = await state()
      check('★ 캡션 — 코드 · 이미지와 같은 입력칸으로 쓰고 플레이어 아래에 선다 · 쓰는 동안 소리가 이어진다',
        captionBox && captioned && afterMine?.same === true && !afterMine.paused && afterMine.at > beforeMine.at && afterMine.stopped.length === 0, JSON.stringify({ captionBox, captioned, beforeMine, afterMine }))

      const settled = await serverBlocks((blocks) => blocks.some((b) => b.id === blockId && b.properties?.source?.file_id === fileId && (b.properties?.caption ?? []).length > 0))
      const beforeMate = await state()
      const added = randomUUID()
      const theirs = settled.blocks.map((b) => b.id === blockId ? { ...b, properties: { ...b.properties, caption: [textRun(`동료의 캡션 ${stamp}`)] } } : b.id === first ? { ...b, title: [textRun('동료가 고친 문단')] } : b)
      const mateSaved = await savePageBody(mate.ctx, page, { blocks: [block(added, 'paragraph', '동료가 끼운 문단'), ...theirs] })
      const arrived = await waitFor(`!!document.querySelector('[data-block-id="${added}"]') && (document.querySelector('[data-block-id="${first}"]')?.textContent ?? '').includes('동료가 고친 문단')
          && (document.querySelector('${A} .blk-audio-caption')?.textContent ?? '') === ${JSON.stringify(`동료의 캡션 ${stamp}`)}`, 10000)
      const atArrival = await state()
      await sleep(800)
      const afterMate = await state()
      check('★ 재생 중에 다른 사람이 이 페이지와 이 블록의 캡션을 고쳐도 소리가 이어진다 — 같은 <audio> · 멈춤 없음 · 시간이 계속 는다',
        settled.ok && mateSaved.ok && arrived && afterMate?.same === true && !afterMate.paused && afterMate.stopped.length === 0 && atArrival.at >= beforeMate.at && afterMate.at > atArrival.at + 0.3,
        JSON.stringify({ settled: settled.ok, mateSaved: mateSaved.ok, arrived, beforeMate, atArrival, afterMate }))
      await evaluate(`${P}?.pause()`)

      // ── 복사 · 붙여넣기 · 실행 취소 · 메뉴의 복제 ──
      const audios = () => evaluate(`[...document.querySelectorAll('.blk-editor .blk-audio audio')].map((a) => a.getAttribute('src'))`)
      const countIs = (n) => waitFor(`document.querySelectorAll('.blk-editor .blk-audio audio').length === ${n}`, 5000)
      await clickSelector(`${A} .blk-audio-name`)
      await key('Escape')
      const picked = await waitFor(`!!document.querySelector('[data-block-id="${blockId}"].blk-selected, [data-block-id="${blockId}"] .blk-selected, [data-block-id="${blockId}"] .ProseMirror-selectednode, [data-block-id="${blockId}"].ProseMirror-selectednode')`, 3000)
      const copied = await evaluate(`(() => {
          window.__au1.clip = new DataTransfer()
          document.querySelector('.blk-editor').dispatchEvent(new ClipboardEvent('copy', { clipboardData: window.__au1.clip, bubbles: true, cancelable: true }))
          return { types: [...window.__au1.clip.types], text: window.__au1.clip.getData('text/plain') }
        })()`)
      // 고른 블록 위에 붙이면 그 블록을 대체한다(기존 규칙) — 다른 문단에 캐럿을 두고 붙인다
      await clickSelector(`[data-block-id="${first}"] .blk`)
      await key('End')
      await evaluate(`document.querySelector('.blk-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: window.__au1.clip, bubbles: true, cancelable: true }))`)
      const pasted = await countIs(2)
      const twins = await audios()
      await key('z', MOD)
      const undone = await countIs(1)
      check('★ 이름 줄을 눌러 고르고 복사 · 붙여넣기 하면 같은 파일의 오디오 블록이 하나 더 · 실행 취소로 사라진다',
        picked && pasted && new Set(twins).size === 1 && undone, JSON.stringify({ picked, pasted, twins, undone, copied }))
      const l = await line(blockId)
      await move(l.x + 200, l.y + 8)
      await move(l.x + 203, l.y + 10)
      await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000)
      const grip = await rect('.blk-gutter-grip')
      if (grip !== null) await click(grip.x + grip.w / 2, grip.y + grip.h / 2)
      const BLOCK_MENU = '[role="menu"][aria-label="블록 메뉴"]'
      const menuUp = await waitFor(`!!document.querySelector('${BLOCK_MENU}')`, 5000)
      await evaluate(`[...document.querySelectorAll('${BLOCK_MENU} [role="menuitem"]')].find((e) => e.textContent.trim().startsWith('복제'))?.click()`)
      const doubled = await countIs(2)
      await key('z', MOD)
      const single = await countIs(1)
      check('⋮⋮ 메뉴의 복제도 같은 출처로 하나 더 만들고 실행 취소로 돌아온다', menuUp && doubled && single, JSON.stringify({ menuUp, doubled, single }))

      // ── mp3 끌어 놓기 ──
      const spot = await line(first)
      await evaluate(`(() => {
          const bytes = Uint8Array.from(atob(${JSON.stringify(mp3.toString('base64'))}), (c) => c.charCodeAt(0))
          const dt = new DataTransfer()
          dt.items.add(new File([bytes], '노래-${stamp}.mp3', { type: 'audio/mpeg' }))
          document.querySelector('.blk-editor').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${spot.x + 30}, clientY: ${spot.y + spot.h / 2} }))
        })()`)
      const SONG = `[...document.querySelectorAll('.blk-editor .blk-audio')].find((f) => f.querySelector('.blk-audio-name')?.textContent === '노래-${stamp}.mp3')`
      const dropped = await waitFor(`(() => { const f = ${SONG}; const a = f?.querySelector('audio'); return f?.dataset.state === 'ready' && !!a && a.readyState >= 1 && a.duration > 2.5 && a.duration < 4 })()`, 15000)
      check('★ mp3 를 끌어 놓으면 파일 카드가 아니라 오디오 블록 — 올라가고 플레이어가 길이(약 3초)를 읽는다', dropped,
        JSON.stringify(await evaluate(`(() => { const f = ${SONG}; const a = f?.querySelector('audio'); return { state: f?.dataset.state, ready: a?.readyState, duration: a?.duration, error: f?.querySelector('.blk-audio-error')?.textContent, files: document.querySelectorAll('.blk-editor .blk-file').length } })()`)))

      // ── 새로고침 ──
      const kept = await serverBlocks((blocks) => blocks.filter((b) => b.type === 'audio' && b.properties?.source?.type === 'file').length === 2)
      await openPage(`document.querySelector('${A}')?.dataset.state === 'ready' && ${P}?.readyState >= 1`)
      const again = await waitFor(`(document.querySelector('${A} .blk-audio-name')?.textContent ?? '') === ${JSON.stringify(`주간회의-${stamp}.wav`)} && (document.querySelector('${A} .blk-audio-caption')?.textContent ?? '') === ${JSON.stringify(`동료의 캡션 ${stamp}`)}`, 8000)
      const refs = (await dbQuery(`SELECT ref_count FROM file WHERE id = $1`, [fileId]))[0] ?? null
      check('★ 새로고침해도 플레이어 · 이름 · 캡션이 남고 그 파일의 참조 수가 1 이다', kept.ok && again && Number(refs?.ref_count) === 1, JSON.stringify({ kept: kept.ok, again, refs }))
      await evaluate(`document.querySelector('${A}')?.scrollIntoView({ block: 'center' })`)
      await snap('au1-player-1280.png')
      if (photos !== '') {
        const hover = await rect(`${A} .blk-audio-name`)
        await move(hover.x + 40, hover.y + 4)
        await snap('au1-player-hover-1280.png')
        await evaluate(`document.documentElement.dataset.theme = 'dark'`)
        await snap('au1-player-1280-dark.png')
        await evaluate(`document.documentElement.dataset.theme = '${theme ?? 'system'}'`)
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
        await sleep(400)
        await snap('au1-player-390.png')
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      }

      // ── 확인 없이 적힌 옛 행 — AU-1 앞의 파일 길은 말한 audio/mpeg 를 그대로 적었다. 바이트가 HTML · JS 인 행을 만들어 브라우저로 연다 ──
      const script = Buffer.from(`window.__au1leak = 2;`)
      const oldHtml = viaFile.body?.file?.id ?? ''
      const oldScript = (await upload(`옛-${stamp}.mp3`, 'audio/mpeg', script, 'file')).body?.file?.id ?? ''
      await dbQuery(`UPDATE file SET mime = 'audio/mpeg' WHERE id = ANY($1::uuid[])`, [[oldHtml, oldScript]])
      const oldHead = await ask(contentOf(oldHtml), cookieOnly)
      // 내려받기(attachment)로 나가면 새 탭이 문서를 열지 못해 조사 요청이 영영 돌아오지 않는다 — 열지 않고 아래 검사로 떨어뜨린다
      let opened = { type: null, title: '', leak: null, text: '', media: false, scripts: 0 }
      if (oldHead.disposition === 'inline') {
        const tab = await openTab(contentOf(oldHtml))
        await tab.waitFor(`document.readyState === 'complete'`, 8000)
        await sleep(500)
        opened = await tab.evaluate(`({ type: document.contentType, title: document.title, leak: window.__au1leak ?? null, text: document.body?.innerText ?? '', media: !!document.querySelector('video, audio'), scripts: document.scripts.length })`)
        await tab.close()
      }
      const embedded = await evaluate(`(async () => {
          const frame = document.createElement('iframe')
          frame.src = ${JSON.stringify(contentOf(oldHtml))}
          const loaded = new Promise((ok) => { frame.onload = () => ok('load'); setTimeout(() => ok('시간'), 3000) })
          document.body.append(frame)
          const how = await loaded
          let inside = null
          try { inside = { type: frame.contentDocument?.contentType ?? null, leak: frame.contentWindow?.__au1leak ?? null, scripts: frame.contentDocument?.scripts.length ?? null } } catch (e) { inside = { blocked: String(e.name) } }
          frame.remove()
          const tag = document.createElement('script')
          tag.src = ${JSON.stringify(contentOf(oldScript))}
          const ran = new Promise((ok) => { tag.onload = () => ok('load'); tag.onerror = () => ok('error'); setTimeout(() => ok('시간'), 3000) })
          document.body.append(tag)
          const result = await ran
          tag.remove()
          return { how, inside, script: result, leak: window.__au1leak ?? null }
        })()`)
      check('★ 확인 없이 audio/mpeg 로 적힌 옛 행(바이트는 HTML · JS) — 주소로 열어도 재생기뿐 · iframe · <script> 로도 돌지 않는다',
        oldHead.type === 'audio/mpeg' && oldHead.sniff === 'nosniff' && opened.type === 'audio/mpeg' && opened.leak === null && opened.scripts === 0 && opened.title !== 'leaked' && !opened.text.includes('leak')
          && (embedded.inside?.leak ?? null) === null && embedded.script === 'error' && embedded.leak === null,
        JSON.stringify({ oldHead, opened, embedded }))
      console.log(`      (옛 행을 주소로 연 문서: ${JSON.stringify(opened)} · iframe ${JSON.stringify(embedded.inside)} · script ${embedded.script})`)

      // ── 실패 — 재생할 수 없어도 틀 · 이름이 남고 "원본 열기" ──
      const broken = randomUUID()
      const outside = randomUUID()
      await saveBody(page, { blocks: [...(await readBody(page)).doc.blocks,
        { id: broken, type: 'audio', title: [], properties: { source: { type: 'file', file_id: oldHtml }, caption: [textRun('깨진 녹음')] }, format: {}, children: [] },
        { id: outside, type: 'audio', title: [], properties: { source: { type: 'external', url: 'https://audio.invalid/%EB%85%B8%EB%9E%98.mp3' } }, format: {}, children: [] }] })
      const failed = await openPage(`['${broken}', '${outside}'].every((id) => !!document.querySelector('[data-block-id="' + id + '"] .blk-audio-error'))`)
      const failure = await evaluate(`Object.fromEntries(['${broken}', '${outside}'].map((id) => { const f = document.querySelector('[data-block-id="' + id + '"] .blk-audio')
          return [id, { state: f.dataset.state, player: !!f.querySelector('audio'), name: f.querySelector('.blk-audio-name')?.textContent, caption: f.querySelector('.blk-audio-caption')?.textContent ?? null, links: [...f.querySelectorAll('a')].map((a) => [a.textContent, a.target, a.getAttribute('href')]) }] }))`)
      check('★ 재생할 수 없으면 이유와 "원본 열기" — 틀 · 이름 · 캡션은 그대로(올린 파일 · 바깥 주소)',
        failed && failure[broken].player && failure[broken].name === `가짜-${stamp}.mp3` && failure[broken].caption === '깨진 녹음' && failure[broken].links.some(([text, t, href]) => text === '원본 열기' && t === '_blank' && href.endsWith('/content'))
          && failure[outside].name === '노래.mp3' && failure[outside].links.some(([text, t, href]) => text === '원본 열기' && t === '_blank' && href.startsWith('https://audio.invalid/')),
        JSON.stringify(failure))
      await evaluate(`document.querySelector('[data-block-id="${broken}"]')?.scrollIntoView({ block: 'center' })`)
      await snap('au1-failed-1280.png')
      await saveBody(page, { blocks: (await readBody(page)).doc.blocks.filter((b) => b.id !== broken && b.id !== outside) })

      // ── 공개 화면 ──
      const published = await publishPage(ctx, page)
      const token = published.ok ? published.value.token : ''
      const publicAudio = `${BASE}/p/${token}/blocks/${blockId}/audio`
      const pubWhole = await ask(publicAudio, {})
      const pubPart = await ask(publicAudio, { range: 'bytes=0-99' })
      served.length = 0
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      const PUB = `[...document.querySelectorAll('[data-testid="public-audio"]')].find((f) => f.querySelector('audio')?.getAttribute('src')?.includes('${blockId}'))`
      const pubReady = await waitFor(`${PUB}?.querySelector('audio')?.readyState >= 1`, 15000)
      const pubShape = await evaluate(`(() => { const f = ${PUB}; return f ? { name: f.querySelector('.pub-audio-name')?.textContent, caption: f.querySelector('figcaption')?.textContent, controls: f.querySelector('audio').controls } : null })()`)
      await send('Runtime.evaluate', { expression: `(() => { const a = ${PUB}.querySelector('audio'); return a.play().then(() => { a.currentTime = ${target} }) })()`, awaitPromise: true, userGesture: true })
      const pubPlayed = await waitFor(`(() => { const a = ${PUB}.querySelector('audio'); return !a.paused && !a.seeking && a.currentTime > ${target} + 0.2 })()`, 8000)
      check('★ 공개 화면 — 로그인 없이 블록 id 로 이름 · 플레이어 · 캡션 · 206 으로 건너뛰며 재생된다',
        pubWhole.status === 200 && pubWhole.type === 'audio/wav' && pubPart.status === 206 && pubPart.bytes === 100 && pubReady && pubShape?.name === `주간회의-${stamp}.wav`
          && pubShape.caption === `동료의 캡션 ${stamp}` && pubShape.controls && pubPlayed && served.filter((r) => r.path.includes(blockId)).every((r) => r.status === 206),
        JSON.stringify({ pubWhole, pubPart, pubReady, pubShape, pubPlayed, served }))
      await evaluate(`(() => { const a = ${PUB}?.querySelector('audio'); a?.pause() })()`)
      if (photos !== '') {
        const pubTheme = await evaluate(`document.documentElement.dataset.theme ?? null`)
        await snap('au1-public-1280.png')
        await evaluate(`document.documentElement.dataset.theme = 'dark'`)
        await snap('au1-public-1280-dark.png')
        await evaluate(`document.documentElement.dataset.theme = '${pubTheme ?? 'light'}'`)
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
        await snap('au1-public-390.png')
      }
      await unpublishPage(ctx, page)
      const closed = await ask(publicAudio, { range: 'bytes=0-99' })
      check('게시를 끄면 공개 주소는 Range 를 붙여도 404', closed.status === 404 && closed.range === null, JSON.stringify(closed))
    } finally {
      e2e.cdp.ws.removeEventListener('message', watch)
      await evaluate(`document.documentElement.dataset.theme = '${theme ?? 'system'}'`).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride')
      await unpublishPage(ctx, page).catch(() => undefined)
      await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${page}/trash`, { method: 'POST', headers: authed, body: '{}' })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
