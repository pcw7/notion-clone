import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, check, clickSelector, evaluate, key, makePage, MOD, pageErrors, pausedCount, photos, readBody, releasePaused, ROOT, saveBody,
    sectionIf, sectionThrew, send, SHIFT, snap, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('마크다운 붙여넣기 (MK-1 · F-01-10)')) { try {
    // 평문 붙여넣기가 마크다운을 알아본다(정본 §3.4 [보강 MK-1]) — 헤딩 · 목록 · 표 · 코드 · 굵게가 블록 · 서식이 된다. 여러 블록 · 되돌리기 한 번 ·
    // 다시 하기 · 줄 가운데에 한 줄 · 블록 선택 대체 · `Mod+Shift+V` 는 글자 그대로 · 보통 글은 줄마다 문단 · 코드 블록 안은 평문 · 같이 온 HTML 의 갈래 ·
    // 탭 표. 그리고 변환기(`marked`)의 청크를 **붙잡은 채**(받기 전) 붙이고 이어서 치기 · 청크가 막힌(받지 못하는) 채 붙이기.
    // 이 PC 의 헤드리스 브라우저는 시스템 클립보드를 못 쓴다 — 붙여넣기 이벤트(DataTransfer)를 직접 보낸다.
    const stamp = Date.now().toString(36)
    const para = (id, text = '') => ({ id, type: 'paragraph', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    const codeBlk = (id, text = '') => ({ id, type: 'code', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    const pageA = await makePage(`마크다운 붙여넣기 ${stamp}`)
    const pageB = await makePage(`마크다운 붙여넣기 늦은 변환기 ${stamp}`)
    const pageC = await makePage(`마크다운 붙여넣기 받지 못함 ${stamp}`)
    const A = Object.fromEntries(['big', 'mid', 'sel', 'keep', 'plain', 'three', 'code', 'shell', 'html', 'tab', 'norm', 'tail'].map((k) => [k, randomUUID()]))
    await saveBody(pageA, { blocks: [para(A.big), para(A.mid, '앞뒤'), para(A.sel, '고를 블록'), para(A.keep, '남는 블록'), para(A.plain), para(A.three), codeBlk(A.code, '코드'), para(A.shell), para(A.html), para(A.tab), para(A.norm), para(A.tail, '끝')] })
    const B = { first: randomUUID(), tail: randomUUID() }
    await saveBody(pageB, { blocks: [para(B.first), para(B.tail, '뒤 블록')] })
    const C = { first: randomUUID(), second: randomUUID(), tail: randomUUID() }
    await saveBody(pageC, { blocks: [para(C.first), para(C.second), para(C.tail, '끝 블록')] })

    const textOf = (b) => (b?.title ?? []).map((r) => r.text?.content ?? r.plain_text ?? '').join('')
    const shapeOfBlocks = (blocks) => blocks.map((b) => `${b.type}(${b.type === 'table' ? '' : textOf(b)})${(b.children ?? []).length > 0 && b.type !== 'table' ? `[${shapeOfBlocks(b.children)}]` : ''}`).join(' ')
    const blocksOnServer = async (page, pred) => {
      for (let i = 0; i < 80; i += 1) {
        const blocks = (await readBody(page)).doc.blocks
        if (pred(blocks)) return blocks
        await sleep(250)
      }
      return null
    }
    const openPage = async (page, firstId) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-block-id="${firstId}"]') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitHydrated(`[data-block-id="${firstId}"]`)
    }
    const focusEnd = async (id, inner = 'p') => {
      for (let i = 0; i < 20; i += 1) {
        await clickSelector(`[data-block-id="${id}"] ${inner}`)
        if (await waitFor(`document.activeElement?.classList.contains('ProseMirror') && !!document.querySelector('[data-block-id="${id}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 1000)) break
      }
      await key('End')
    }
    const paste = (text, { html = '' } = {}) => evaluate(`(() => {
        const dt = new DataTransfer()
        dt.setData('text/plain', ${JSON.stringify(text)})
        ${html === '' ? '' : `dt.setData('text/html', ${JSON.stringify(html)})`}
        const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
        document.querySelector('.ProseMirror').dispatchEvent(ev)
        return ev.defaultPrevented
      })()`)
    // Mod+Shift+V — ProseMirror 가 Shift 눌림을 보고 "서식 없이"로 읽는다(keydown 의 shiftKey · keyup 의 Shift 로 풀린다)
    const pastePlain = (text) => evaluate(`(() => {
        const root = document.querySelector('.ProseMirror')
        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', code: 'KeyV', keyCode: 86, which: 86, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }))
        const dt = new DataTransfer()
        dt.setData('text/plain', ${JSON.stringify(text)})
        const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
        root.dispatchEvent(ev)
        root.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', code: 'ShiftLeft', keyCode: 16, which: 16, bubbles: true, cancelable: true }))
        return ev.defaultPrevented
      })()`)
    /** 편집기의 블록 줄(모든 깊이) — `종류:글`. 표는 칸 글을 `|` 로. */
    const domShape = () => evaluate(`[...document.querySelectorAll('.ProseMirror .blk')].filter((e) => !e.closest('.blk-table') || e.classList.contains('blk-table')).map((e) => e.getAttribute('data-block-type') + ':' + (e.classList.contains('blk-table') ? [...e.querySelectorAll('td, th')].map((c) => c.textContent.trim()).join('|') : e.textContent.replace(/[\\u200b▾▸]/g, '').trim())).join(' ; ')`)
    const blockOrder = () => evaluate(`[...document.querySelectorAll('.ProseMirror [data-block-id]')].map((e) => e.getAttribute('data-block-id'))`)

    await openPage(pageA, A.big)
    // 청크를 받기 전에 붙이지 않게 — 초점이 들면 미리 받는다(여기서는 받은 뒤의 길을 먼저 본다)
    const SAMPLE = '# 장보기 계획\n\n**오늘** 살 것:\n\n- 사과\n  - 부사\n- [x] 우유\n\n| 이름 | 값 |\n|---|---|\n| a | 1 |\n\n```js\nconst a = 1\n```'
    await focusEnd(A.big)
    await sleep(800) // 초점이 든 뒤 변환기를 받아 둔다
    const baseShape = await domShape()
    const handled1 = await paste(SAMPLE)
    const shaped1 = await waitFor(`document.querySelectorAll('.ProseMirror .blk-code').length >= 2`, 8000)
    const server1 = await blocksOnServer(pageA, (bs) => bs.some((b) => b.type === 'code' && textOf(b) === 'const a = 1'))
    const expectedHead = 'heading_1(장보기 계획) paragraph(오늘 살 것:) bulleted_list_item(사과)[bulleted_list_item(부사)] to_do(우유) table() code(const a = 1) paragraph(앞뒤)'
    check('★ ChatGPT 꼴의 글을 붙이면 헤딩 · 문단 · 중첩 목록 · 할 일 · 표 · 코드 블록이 되고 서버에 남는다 (기호가 글자로 남지 않는다)',
      handled1 === true && shaped1 && server1 !== null && shapeOfBlocks(server1).startsWith(expectedHead),
      JSON.stringify({ handled1, shaped1, shape: server1 ? shapeOfBlocks(server1) : null }))
    const boldRuns = server1?.find((b) => textOf(b) === '오늘 살 것:')?.title ?? []
    check('굵게 · 체크 · 표 머리가 서식 · 속성으로 간다', boldRuns.some((r) => r.annotations?.bold && (r.text?.content ?? '') === '오늘')
      && server1?.find((b) => b.type === 'to_do')?.properties?.checked === true
      && server1?.find((b) => b.type === 'table')?.properties?.has_column_header === true,
      JSON.stringify(boldRuns.map((r) => [r.text?.content, r.annotations?.bold])))
    // 사진(E2E_PHOTOS 가 있을 때만) — 붙인 화면을 밝게 · 어둡게
    if (photos !== '') {
      await evaluate(`window.scrollTo(0, 0)`)
      await snap('mk1-paste-light.png')
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('mk1-paste-dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })
    }
    // 되돌리기 한 번 — 한 트랜잭션이라 다 빠진다
    await key('z', MOD)
    const undone = await waitFor(`!document.querySelector('.ProseMirror .blk-code') || document.querySelectorAll('.ProseMirror .blk-code').length === 1`, 5000)
    const undoneShape = await domShape()
    check('★ 되돌리기 한 번이면 붙인 블록이 모두 빠진다', undone && undoneShape === baseShape, JSON.stringify({ baseShape, undoneShape }))
    await key('z', MOD | SHIFT)
    const redone = await waitFor(`document.querySelectorAll('.ProseMirror .blk-code').length >= 2`, 5000)
    check('다시 하기 한 번이면 다시 다 들어온다', redone && (await blocksOnServer(pageA, (bs) => bs.some((b) => b.type === 'code' && textOf(b) === 'const a = 1'))) !== null)
    await key('z', MOD)
    await waitFor(`document.querySelectorAll('.ProseMirror .blk-code').length === 1`, 5000)

    // 줄 가운데에 한 줄 — 새 블록 없이 서식 있는 글로
    await focusEnd(A.mid)
    await key('ArrowLeft')
    await sleep(250) // 선택 변화는 비동기로 편집기에 닿는다 — 기다리지 않으면 붙이기가 옛 자리를 본다
    const before2 = (await blockOrder()).length
    await paste('**굵게** 글')
    const merged = await waitFor(`document.querySelector('[data-block-id="${A.mid}"]')?.textContent.includes('앞굵게 글뒤')`, 5000)
    const boldInLine = await evaluate(`!![...document.querySelectorAll('[data-block-id="${A.mid}"] strong, [data-block-id="${A.mid}"] b')].find((e) => e.textContent === '굵게')`)
    check('★ 한 줄짜리는 새 블록을 만들지 않고 줄 가운데에 서식 있는 글로 든다(앞굵게 글뒤 · 굵게만 굵다)', merged && boldInLine && (await blockOrder()).length === before2,
      JSON.stringify({ merged, boldInLine, before2, after: (await blockOrder()).length, text: await evaluate(`document.querySelector('[data-block-id="${A.mid}"]')?.textContent`), shape: await domShape() }))

    // 블록 선택 위에 붙이기 — 그 블록을 바꾼다
    await focusEnd(A.sel)
    await key('Escape')
    const selected = await waitFor(`!!document.querySelector('[data-block-id="${A.sel}"].blk-selected, [data-block-id="${A.sel}"] .blk-selected')`, 3000)
    await paste('## 대체한 제목\n\n- 대체한 항목')
    const replaced = await blocksOnServer(pageA, (bs) => !bs.some((b) => b.id === A.sel) && bs.some((b) => b.type === 'heading_2' && textOf(b) === '대체한 제목') && bs.some((b) => textOf(b) === '남는 블록'))
    const afterSel = replaced ? shapeOfBlocks(replaced) : ''
    check('★ 블록 선택 위에 붙이면 그 블록이 헤딩 · 목록으로 바뀌고 이웃은 그대로다', selected && replaced !== null && /heading_2\(대체한 제목\) bulleted_list_item\(대체한 항목\) paragraph\(남는 블록\)/.test(afterSel), JSON.stringify({ selected, afterSel }))

    // Mod+Shift+V — 글자 그대로(마크다운도 탭 표도 읽지 않는다)
    await focusEnd(A.plain)
    await pastePlain('## 그대로\n- 가\n- 나')
    const plainBlocks = await blocksOnServer(pageA, (bs) => bs.some((b) => textOf(b) === '## 그대로') && bs.some((b) => textOf(b) === '- 나'))
    check('★ Mod+Shift+V 는 마크다운도 읽지 않는다 — 기호가 글자로 남고 줄마다 문단이다', plainBlocks !== null
      && plainBlocks.every((b) => b.type !== 'heading_2' || textOf(b) === '대체한 제목') && ['## 그대로', '- 가', '- 나'].every((t) => plainBlocks.some((b) => b.type === 'paragraph' && textOf(b) === t)),
      JSON.stringify(plainBlocks?.map((b) => `${b.type}:${textOf(b)}`)))

    // 보통 글 세 줄은 문단 셋(알아보지 않는다) · 잘못 알아보기 쉬운 글
    await focusEnd(A.three)
    await paste('하나\n3 - 2 = 1\n#해시태그')
    const three = await blocksOnServer(pageA, (bs) => bs.some((b) => textOf(b) === '#해시태그'))
    const threeShape = three ? three.filter((b) => ['하나', '3 - 2 = 1', '#해시태그'].includes(textOf(b))).map((b) => `${b.type}:${textOf(b)}`) : null
    check('★ 표시가 없는 보통 글 세 줄은 문단 셋이다(기호처럼 보이는 줄도 그대로)', JSON.stringify(threeShape) === JSON.stringify(['paragraph:하나', 'paragraph:3 - 2 = 1', 'paragraph:#해시태그']), JSON.stringify(threeShape))

    // 코드 블록 안 — 평문
    const codeCountBefore = await evaluate(`document.querySelectorAll('.ProseMirror .blk').length`)
    await focusEnd(A.code, 'pre.blk-code')
    await sleep(250)
    await paste('## 코드 속\n- 항목')
    const codeText = await waitFor(`document.querySelector('[data-block-id="${A.code}"]')?.textContent.includes('## 코드 속')`, 5000)
    check('코드 블록 안에 붙이면 평문이다 — 블록이 늘지 않는다', codeText && (await evaluate(`document.querySelectorAll('.ProseMirror .blk').length`)) === codeCountBefore,
      JSON.stringify({ codeText, before: codeCountBefore, after: await evaluate(`document.querySelectorAll('.ProseMirror .blk').length`), shape: await domShape(), sel: await evaluate(`(() => { const s = window.getSelection(); return s?.anchorNode?.parentElement?.closest('[data-block-id]')?.getAttribute('data-block-id') ?? null })()`), codeId: A.code }))

    // 같이 온 HTML 의 갈래 — 코드 편집기의 색칠뿐이면 평문을 보고, 뜻 있는 HTML 이면 HTML 로 읽는다
    await focusEnd(A.shell)
    await paste('## 색칠한 코드\n- 하나', { html: '<meta charset=\'utf-8\'><div style="color:#ccc"><div><span style="color:#0f0">## 색칠한 코드</span></div><div><span>- 하나</span></div></div>' })
    const shell = await blocksOnServer(pageA, (bs) => bs.some((b) => b.type === 'heading_2' && textOf(b) === '색칠한 코드'))
    check('코드 편집기의 색칠한 HTML(div · span)이 같이 와도 평문의 마크다운을 읽는다', shell !== null, JSON.stringify((await readBody(pageA)).doc.blocks.map((b) => `${b.type}:${textOf(b)}`)))
    await focusEnd(A.html)
    await paste('## 평문 쪽', { html: '<p>HTML 쪽 문단</p>' })
    const htmlWins = await blocksOnServer(pageA, (bs) => bs.some((b) => textOf(b) === 'HTML 쪽 문단'))
    check('뜻 있는 HTML(p)이 같이 오면 지금처럼 HTML 로 읽는다 — 평문의 ## 는 보지 않는다', htmlWins !== null && !htmlWins.some((b) => textOf(b) === '평문 쪽' || textOf(b).includes('## 평문 쪽')),
      JSON.stringify(htmlWins?.map((b) => `${b.type}:${textOf(b)}`)))

    // 탭으로 나뉜 평문 → 표
    await focusEnd(A.tab)
    await paste('이름\t값\n가\t1\n나\t2')
    const tab = await blocksOnServer(pageA, (bs) => bs.some((b) => b.type === 'table' && (b.children ?? []).length === 3 && b.properties?.has_column_header === false))
    check('탭으로 나뉜 평문 두 줄 이상은 일반 표 블록이다(머리 줄 없음)', tab !== null, JSON.stringify((await readBody(pageA)).doc.blocks.map((b) => b.type)))
    // 보통 글 한 줄 · 해시태그는 그대로 — 새 블록 없이 이어 붙는다
    // (앞의 붙여넣기가 빈 문단을 블록으로 바꿔 id 가 달라질 수 있다 — 이 줄은 글로 찾는다)
    await focusEnd(A.norm)
    const blocksBeforeNorm = (await blockOrder()).length
    await paste('그냥 글 #해시태그 2024. 12. 20')
    const normShape = async () => (await domShape()).split(' ; ')
    check('표시 없는 한 줄은 지금처럼 캐럿 자리에 글자로 든다 — 새 블록 없이',
      await waitFor(`[...document.querySelectorAll('.ProseMirror .blk')].some((e) => e.textContent.trim() === '그냥 글 #해시태그 2024. 12. 20')`, 5000) && (await blockOrder()).length === blocksBeforeNorm,
      JSON.stringify({ before: blocksBeforeNorm, after: (await blockOrder()).length, shape: await normShape() }))
    // 날 HTML · 상대 주소 이미지는 글자로 남는다(가져오기는 버리지만 붙여넣기는 글이 사라지면 안 된다)
    await focusEnd(A.tail)
    await paste('<div class="note">안내 글</div>\n\n![스크린샷](./img/shot.png)\n\n## 날 HTML 제목')
    const raw = await blocksOnServer(pageA, (bs) => bs.some((b) => b.type === 'heading_2' && textOf(b) === '날 HTML 제목'))
    const rawTexts = raw ? raw.map(textOf) : []
    check('★ 날 HTML · 상대 주소 이미지는 글자로 남는다 — 글이 사라지지 않는다',
      raw !== null && rawTexts.some((t) => t.includes('<div class="note">안내 글</div>')) && rawTexts.includes('![스크린샷](./img/shot.png)') && !raw.some((b) => b.type === 'image'),
      JSON.stringify(raw?.map((b) => `${b.type}:${textOf(b)}`)))
    const pageAErrors = pageErrors.filter((e) => /paste|markdown|clipboard/i.test(String(e))).length
    check('붙이는 동안 페이지 오류가 없다', pageAErrors === 0, JSON.stringify(pageErrors.slice(-3)))

    // ── 변환기를 아직 못 받은 동안 ──
    const chunkDir = join(ROOT, '.next', 'static', 'chunks')
    const converterChunks = readdirSync(chunkDir).filter((name) => name.endsWith('.js') && readFileSync(join(chunkDir, name), 'utf8').includes('inlineMath'))
    check('전제 — 변환기(marked)의 청크를 빌드에서 찾았다', converterChunks.length > 0, JSON.stringify(converterChunks))
    const patterns = converterChunks.map((name) => ({ urlPattern: `*/_next/static/chunks/${name}*`, requestStage: 'Request' }))
    await send('Network.setCacheDisabled', { cacheDisabled: true })
    await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Fetch.enable', { patterns })
    try {
      await openPage(pageB, B.first)
      await focusEnd(B.first)
      let heldCount = 0
      for (let i = 0; i < 40 && heldCount === 0; i += 1) {
        heldCount = pausedCount()
        if (heldCount === 0) await sleep(150)
      }
      const beforeHeld = await domShape()
      await paste('## 늦은 제목\n\n- 항목 하나\n- 항목 둘')
      await sleep(700)
      const untouched = (await domShape()) === beforeHeld
      await typeText('XY')
      await sleep(900) // 붙인 것과 친 것이 같은 되돌리기 묶음에 들지 않게
      const typedShape = await domShape()
      await releasePaused()
      const arrived = await waitFor(`document.body.innerText.includes('항목 둘')`, 15000)
      await sleep(400)
      const lateBlocks = await blocksOnServer(pageB, (bs) => bs.some((b) => textOf(b).includes('항목 둘')))
      const lateShape = lateBlocks ? shapeOfBlocks(lateBlocks) : ''
      check('★ 변환기를 받는 동안 붙이면 그 사이에는 아무 일이 없고(글이 사라지지 않는다) 받은 뒤 블록으로 들어온다',
        heldCount > 0 && untouched && arrived && lateBlocks !== null, JSON.stringify({ heldCount, untouched, arrived, lateShape }))
      check('★ 그 사이에 친 글자(XY)는 붙인 글 뒤에 남는다 — 자리가 엇갈리지 않는다', typedShape.includes('XY') && /^paragraph\(늦은 제목\) bulleted_list_item\(항목 하나\) bulleted_list_item\(항목 둘XY\) paragraph\(뒤 블록\)$/.test(lateShape),
        JSON.stringify({ typedShape, lateShape }))
      const caretAfter = await evaluate(`(() => { const s = window.getSelection(); const c = s?.anchorNode?.parentElement?.closest('[data-block-id]'); return { text: c?.textContent ?? '', offset: s?.anchorOffset ?? -1 } })()`)
      check('캐럿은 친 글자 뒤에 있다', caretAfter.text.includes('항목 둘XY') && caretAfter.offset === '항목 둘XY'.length, JSON.stringify(caretAfter))
      await key('z', MOD)
      const backShape = await waitFor(`!document.body.innerText.includes('항목 둘') && !document.body.innerText.includes('늦은 제목')`, 5000)
      const afterUndoShape = await domShape()
      check('★ 되돌리기 한 번이면 붙인 블록이 모두 빠지고 친 글자는 남는다', backShape && afterUndoShape.includes('paragraph:XY') && !afterUndoShape.includes('bulleted'), afterUndoShape)
    } finally {
      await send('Fetch.disable').catch(() => undefined)
      await releasePaused()
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      await send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => undefined)
    }

    // ── 변환기를 받지 못할 때(오프라인) ──
    await send('Network.setCacheDisabled', { cacheDisabled: true })
    await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Network.setBlockedURLs', { urls: converterChunks.map((name) => `*/_next/static/chunks/${name}*`) })
    try {
      await openPage(pageC, C.first)
      await focusEnd(C.first)
      await sleep(600)
      const beforeOff = await domShape()
      await paste('## 오프라인 제목\n- 가\n- 나')
      const offBlocks = await blocksOnServer(pageC, (bs) => bs.some((b) => textOf(b) === '- 나'))
      const offShape = offBlocks ? offBlocks.map((b) => `${b.type}:${textOf(b)}`).join(' | ') : ''
      check('★ 변환기를 받지 못하면(오프라인) 지금처럼 줄마다 문단으로 든다 — 글이 사라지지 않는다', offBlocks !== null && offShape.startsWith('paragraph:## 오프라인 제목 | paragraph:- 가 | paragraph:- 나'), offShape)
      await key('z', MOD)
      await waitFor(`!document.body.innerText.includes('오프라인 제목')`, 5000)
      check('그 경우도 되돌리기 한 번이면 다 빠진다', (await domShape()) === beforeOff, JSON.stringify({ beforeOff, now: await domShape() }))
      // 다시 받을 수 있게 되면 다음 붙여넣기는 변환한다(실패를 붙들어 두지 않는다)
      await send('Network.setBlockedURLs', { urls: [] })
      await focusEnd(C.second)
      await paste('## 되살아난 제목\n- 하나')
      const retried = await blocksOnServer(pageC, (bs) => bs.some((b) => b.type === 'heading_2' && textOf(b) === '되살아난 제목'))
      check('받을 수 있게 되면 다음 붙여넣기는 변환기로 읽는다', retried !== null, JSON.stringify((await readBody(pageC)).doc.blocks.map((b) => `${b.type}:${textOf(b)}`)))
    } finally {
      await send('Network.setBlockedURLs', { urls: [] }).catch(() => undefined)
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      await send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
