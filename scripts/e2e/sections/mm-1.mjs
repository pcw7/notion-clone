import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, check, click, clickSelector, evaluate, key, makePage, MOD, move, openTab, pageErrors, pagesUrl, photos,
    readBody, saveBody, sectionIf, sectionThrew, send, setDark, setSelect, snap, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('Mermaid 미리보기 (MM-1)')) { try {
    // 정본 §3.4 [보강 MM-1]. 언어를 Mermaid 로 → 그림 → 고치면 바뀜 → 틀리면 한 줄과 앞 그림 → 보기 셋 · 새로 읽기 → 동료 → 읽기 전용 →
    // 테마 → 공개 화면 → 다른 언어 → 375px. 스스로 데이터를 만든다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now()
    const pageId = await makePage(`Mermaid MM-1 ${stamp}`)
    const ids = Object.fromEntries(['top', 'main', 'seq', 'long', 'blank', 'tail'].map((k) => [k, randomUUID()]))
    const code = (id, text, language) => ({ id, type: 'code', title: text === '' ? [] : [textRun(text)], properties: language ? { language } : {}, format: {}, children: [] })
    const CB = (id) => `.blk-editor [data-block-id="${id}"] .blk-code-block`
    const IMG = (id) => `${CB(id)} [data-testid="mermaid-image"]`
    const SELECT = (id) => `${CB(id)} [data-testid="code-view-select"]`
    const NOTE = (id) => `${CB(id)} [data-testid="mermaid-note"]`
    const EDITABLE = `document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`
    /** 그림의 SVG 글 · 크기. 그림이 없거나 못 읽었으면 null. */
    const imageOf = (sel) => `(() => { const i = document.querySelector('${sel}'); if (!i || i.hidden || !i.complete || i.naturalWidth === 0) return null
      const r = i.getBoundingClientRect()
      return { svg: decodeURIComponent(i.src.slice(i.src.indexOf(',') + 1)), natural: i.naturalWidth, width: r.width, height: r.height, attr: i.width, alt: i.alt, scheme: i.src.slice(0, 19) } })()`
    const drawnWith = (sel, word, ms = 20000) => waitFor(`(() => { const i = ${imageOf(sel)}; return !!i && i.svg.includes(${JSON.stringify(word)}) })()`, ms)
    const shown = (sel) => evaluate(`(() => { const e = document.querySelector('${sel}'); if (!e) return null; const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && r.width > 1 && r.height > 1 })()`)
    /** 서버의 그 블록이 조건을 맞출 때까지(투영은 1초쯤 늦다). */
    let last = null
    const settled = async (id, pred, ms = 10000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
        last = (await readBody(pageId)).doc.blocks.find((b) => b.id === id) ?? null
        if (last !== null && pred(last)) return true
      }
      return false
    }
    const dump = () => JSON.stringify(last && { properties: last.properties, format: last.format })
    /** 코드의 마지막 줄 끝에 캐럿을 둔다. */
    const caretAtEnd = async (id) => {
      await evaluate(`document.querySelector('${CB(id)} pre.blk-code').scrollIntoView({ block: 'center' })`)
      const at = await evaluate(`(() => { const p = document.querySelector('${CB(id)} pre.blk-code'); const range = document.createRange(); range.selectNodeContents(p)
        const rects = [...range.getClientRects()].filter((r) => r.width > 0); const r = rects.at(-1); return { x: r.right + 30, y: r.top + r.height / 2 } })()`)
      await click(at.x, at.y)
      await sleep(150)
      await key('End')
      await sleep(80)
    }
    const load = async () => {
      await waitFor(`!!document.querySelector('${CB(ids.main)}')`, 20000)
      await waitHydrated('[aria-label="페이지 제목"]')
      await waitFor(EDITABLE, 15000)
    }
    const centerOfImage = async (id) => {
      await evaluate(`document.querySelector('${IMG(id)}').scrollIntoView({ block: 'center' })`)
      return evaluate(`(() => { const r = document.querySelector('${IMG(id)}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    }
    let other = null
    let published = false
    let locked = false
    const errorsBefore = pageErrors.length
    try {
      await saveBody(pageId, {
        blocks: [
          block(ids.top, 'paragraph', '도표 앞 문단'),
          code(ids.main, 'flowchart LR\n  A[한글 시작] --> B[둘째 단계]', ''),
          block(ids.tail, 'paragraph', '끝'),
        ],
      })
      const url = `${BASE}/w/${workspaceId}/${pageId}`
      await send('Page.navigate', { url })
      await load()
      check('전제 — 언어가 없으면 그림도 보기 고르기도 없다',
        await evaluate(`!document.querySelector('${CB(ids.main)} [data-testid="mermaid-figure"]') && !document.querySelector('${SELECT(ids.main)}')`))

      // ── 언어를 Mermaid 로 ──
      await evaluate(`document.querySelector('${CB(ids.main)}').scrollIntoView({ block: 'center' })`)
      const at = await evaluate(`(() => { const r = document.querySelector('${CB(ids.main)} pre').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await move(at.x, at.y)
      await clickSelector(`${CB(ids.main)} [data-testid="code-language"]`)
      await waitFor(`document.activeElement === document.querySelector('[data-testid="code-language-search"]')`, 10000)
      await typeText('mermaid')
      await key('Enter')
      check('★ 언어를 Mermaid 로 — 그림이 선다', await drawnWith(IMG(ids.main), '둘째 단계'), JSON.stringify(await evaluate(`document.querySelector('${CB(ids.main)}')?.outerHTML.slice(0, 600)`)))
      const first = await evaluate(imageOf(IMG(ids.main)))
      check('★ <img> 의 data 주소 · 대체 글 · 원래 크기보다 늘지 않는다',
        first?.scheme === 'data:image/svg+xml;' && first.alt === 'Mermaid 도표' && first.natural === first.attr && first.width <= first.natural + 0.5 && first.height > 20,
        JSON.stringify(first && { ...first, svg: first.svg.length }))
      check('★ SVG 는 문서에 끼우지 않는다', await evaluate(`!document.querySelector('${CB(ids.main)} [data-testid="mermaid-figure"] svg')`))
      check('★ 기본은 나눠 보기 — 코드와 그림이 함께', (await shown(`${CB(ids.main)} pre`)) && (await shown(IMG(ids.main))) && (await evaluate(`document.querySelector('${SELECT(ids.main)}')?.value`)) === 'split')
      check('★ 보기 고르기의 mousedown 은 막지 않는다(목록이 열린다)',
        await evaluate(`document.querySelector('${SELECT(ids.main)}').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))`))
      await snap('mm1-split-light.png')

      // ── 글을 고치면 ──
      await caretAtEnd(ids.main)
      await key('Enter')
      await typeText('  B --> C[셋째]')
      check('★ 글을 고치면 그림이 바뀐다', await drawnWith(IMG(ids.main), '셋째'))

      // ── 문법을 틀리면 ──
      const good = await evaluate(imageOf(IMG(ids.main)))
      // 되돌리기는 500ms 안의 변경을 한 단계로 묶는다 — 앞의 '셋째' 줄과 갈라 둔다
      await sleep(700)
      await key('Enter')
      await typeText('  C -->|x')
      check('★ 틀리면 몇 번째 줄인지 한 줄', await waitFor(`document.querySelector('${NOTE(ids.main)}')?.textContent === '4번째 줄에서 읽지 못했습니다'`, 10000),
        await evaluate(`document.querySelector('${NOTE(ids.main)}')?.textContent`))
      const stale = await evaluate(`(() => { const i = document.querySelector('${IMG(ids.main)}'); return { opacity: getComputedStyle(i).opacity, svg: decodeURIComponent(i.src.slice(i.src.indexOf(',') + 1)), title: document.querySelector('${NOTE(ids.main)}').title } })()`)
      check('★ 앞 그림이 흐리게 남고 영어 전문은 title', Number(stale.opacity) < 1 && stale.svg === good.svg && stale.title.includes('line 4'), JSON.stringify({ opacity: stale.opacity, title: stale.title }))
      await snap('mm1-error.png')
      await key('z', MOD)
      check('★ 되돌리면 다시 선명하다', await waitFor(`document.querySelector('${NOTE(ids.main)}')?.textContent === '' && getComputedStyle(document.querySelector('${IMG(ids.main)}')).opacity === '1'`, 10000),
        await evaluate(`document.querySelector('${CB(ids.main)} pre').textContent`))

      // ── 보기 셋 ──
      await setSelect(SELECT(ids.main), 'preview')
      check('★ 미리보기 — 그림만(코드는 화면에서만 감춘다)', await waitFor(`document.querySelector('${CB(ids.main)} pre').getBoundingClientRect().width <= 1`, 4000)
        && (await shown(IMG(ids.main))) && (await evaluate(`document.querySelector('${CB(ids.main)} pre').textContent.includes('flowchart')`)))
      check('★ 서버 — code_view: preview', await settled(ids.main, (b) => b.format?.code_view === 'preview'), dump())
      await snap('mm1-preview.png')
      await setSelect(SELECT(ids.main), 'code')
      check('★ 코드 — 그림이 숨는다', (await shown(`${CB(ids.main)} pre`)) && (await shown(IMG(ids.main))) === false)
      check('★ 서버 — code_view: code', await settled(ids.main, (b) => b.format?.code_view === 'code'), dump())
      await setSelect(SELECT(ids.main), 'split')
      check('★ 나눠 보기 — 키가 없다', await settled(ids.main, (b) => b.format?.code_view === undefined), dump())
      await setSelect(SELECT(ids.main), 'preview')
      await settled(ids.main, (b) => b.format?.code_view === 'preview')
      await send('Page.reload', {})
      await load()
      check('★ 새로 읽어도 미리보기', (await drawnWith(IMG(ids.main), '셋째')) && (await evaluate(`document.querySelector('${SELECT(ids.main)}').value`)) === 'preview'
        && (await evaluate(`document.querySelector('${CB(ids.main)} pre').getBoundingClientRect().width <= 1`)))

      let spot = await centerOfImage(ids.main)
      await click(spot.x, spot.y)
      check('★ 미리보기의 그림을 누르면 블록이 선택된다', await waitFor(`!!document.querySelector('.blk-editor [data-block-id="${ids.main}"].blk-selected, .blk-editor [data-block-id="${ids.main}"] .blk-selected')`, 4000))
      await key('Escape')
      spot = await centerOfImage(ids.main)
      for (const clickCount of [1, 2]) {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: spot.x, y: spot.y, button: 'left', buttons: 1, clickCount })
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: spot.x, y: spot.y, button: 'left', buttons: 0, clickCount })
      }
      check('★ 두 번 누르면 나눠 보기', (await waitFor(`document.querySelector('${SELECT(ids.main)}').value === 'split'`, 4000)) && (await settled(ids.main, (b) => b.format?.code_view === undefined)), dump())

      // ── 미리보기와 키보드 ── 오른쪽 화살표로 들어가면(아래 화살표는 감춘 코드를 건너뛴다) 코드가 드러나고, 나오면 다시 그림만 · 보기는 블록 메뉴로도 바꾼다
      await setSelect(SELECT(ids.main), 'preview')
      await waitFor(`document.querySelector('${CB(ids.main)} pre').getBoundingClientRect().width <= 1`, 4000)
      const topAt = await evaluate(`(() => { const e = document.querySelector('.blk-editor [data-block-id="${ids.top}"]'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 } })()`)
      // 두 번 누르기 · 보기 바꾸기가 가라앉은 뒤에 누른다(곧바로 누르면 블록 선택이 남을 때가 있다)
      await sleep(400)
      await click(topAt.x, topAt.y)
      check('전제 — 앞 문단에 캐럿', await waitFor(`!!getSelection().anchorNode?.parentElement?.closest('[data-block-id="${ids.top}"]')`, 4000))
      await sleep(100)
      await key('End')
      await key('ArrowRight')
      check('★ 미리보기에 화살표로 들어가면 코드가 드러난다', await waitFor(`(() => { const r = document.querySelector('${CB(ids.main)} pre').getBoundingClientRect(); return r.width > 100 && r.height > 20 })()`, 4000),
        await evaluate(`document.querySelector('${CB(ids.main)}').outerHTML.slice(0, 300)`))
      await snap('mm1-preview-caret.png')
      await key('ArrowLeft')
      check('★ 나오면 다시 그림만', await waitFor(`document.querySelector('${CB(ids.main)} pre').getBoundingClientRect().width <= 1`, 4000))
      await key('ArrowRight')
      await sleep(150)
      await key('Escape')
      await waitFor(`document.querySelectorAll('.blk-editor .blk-selected').length === 1`, 3000)
      await key('/', MOD)
      await waitFor(`!!document.querySelector('[role="menu"][aria-label="블록 메뉴"]')?.contains(document.activeElement)`, 4000)
      const focused = () => evaluate(`document.activeElement.textContent.replace(/[✓▸]/g, '').trim()`)
      const walkTo = async (label) => {
        for (let i = 0; i < 40 && !(await focused()).startsWith(label); i += 1) await key('ArrowDown')
        return (await focused()).startsWith(label)
      }
      check('★ 블록 메뉴에 `도표 보기`', await walkTo('도표 보기'), await focused())
      await key('ArrowRight')
      check('★ 키보드로 `코드` 를 고른다', await walkTo('코드'), await focused())
      await key('Enter')
      check('★ 메뉴로 바꾼 보기가 저장된다', (await settled(ids.main, (b) => b.format?.code_view === 'code'))
        && (await waitFor(`document.querySelector('${SELECT(ids.main)}').value === 'code'`, 4000)), dump())
      await setSelect(SELECT(ids.main), 'split')

      // ── 동료 화면 ──
      other = await openTab(url)
      check('★ 동료 화면에도 그림', await other.waitFor(`(() => { const i = ${imageOf(IMG(ids.main))}; return !!i && i.svg.includes('셋째') })()`, 30000))
      await send('Page.bringToFront')
      await setSelect(SELECT(ids.main), 'preview')
      check('★ 동료 화면의 보기가 따라온다', await other.waitFor(`document.querySelector('${SELECT(ids.main)}')?.value === 'preview'`, 15000))
      await other.close()
      other = null
      await send('Page.bringToFront')

      // ── 읽기 전용 ──
      await settled(ids.main, (b) => b.format?.code_view === 'preview')
      locked = (await fetch(`${pagesUrl}/${pageId}/lock`, { method: 'PUT', headers: authed })).ok
      await send('Page.reload', {})
      await waitFor(`!!document.querySelector('[data-testid="page-locked"]')`, 20000)
      await waitHydrated('[aria-label="페이지 제목"]')
      check('전제 — 잠근 화면의 그림', await drawnWith(IMG(ids.main), '셋째'))
      check('★ 읽기 전용 — 보기 고르기는 탭으로 닿는다', (await evaluate(`document.querySelector('${SELECT(ids.main)}').tabIndex`)) === 0)
      await setSelect(SELECT(ids.main), 'code')
      check('★ 읽기 전용 — 화면에서만 바뀐다', (await shown(IMG(ids.main))) === false && (await shown(`${CB(ids.main)} pre`)))
      await sleep(1500)
      check('★ 읽기 전용 — 저장하지 않는다', await settled(ids.main, (b) => b.format?.code_view === 'preview'), dump())
      await fetch(`${pagesUrl}/${pageId}/lock`, { method: 'DELETE', headers: authed })
      locked = false

      // ── 테마 ──
      await send('Page.reload', {})
      await load()
      await setSelect(SELECT(ids.main), 'split')
      await drawnWith(IMG(ids.main), '셋째')
      const light = await evaluate(imageOf(IMG(ids.main)))
      await setDark(true)
      const DARK = `(() => { const i = ${imageOf(IMG(ids.main))}; return !!i && i.svg !== ${JSON.stringify(light.svg)} && i.svg.includes('#23254a') })()`
      const figure = () => evaluate(`(() => { const f = document.querySelector('${CB(ids.main)} [data-testid="mermaid-figure"]'); return JSON.stringify({ state: f?.dataset.state, note: f?.querySelector('p')?.textContent, dark: matchMedia('(prefers-color-scheme: dark)').matches }) })()`)
      check('★ 어두워지면 다시 그린다', await waitFor(DARK, 15000), await figure())
      await snap('mm1-split-dark.png')
      await setDark(false)
      check('★ 밝아지면 돌아온다', await waitFor(`(() => { const i = ${imageOf(IMG(ids.main))}; return !!i && i.svg === ${JSON.stringify(light.svg)} })()`, 15000), await figure())
      // 그리는 사이에 바뀐 테마(FX-33) — 새로 열어 라이브러리를 받는 동안 어둡게 한다
      await send('Page.reload', {})
      const caught = await waitFor(`document.querySelector('${CB(ids.main)} [data-testid="mermaid-figure"]')?.dataset.state === 'waiting'`, 20000)
      await setDark(true)
      check('★ 그리는 사이에 어두워져도 어두운 그림이 선다', await waitFor(DARK, 20000), `${caught} ${await figure()}`)
      await setDark(false)
      await load()

      // ── 빈 글 · 여러 도표(시퀀스 · 긴 한글 라벨) ──
      const current = (await readBody(pageId)).doc.blocks
      const extra = await makePage(`Mermaid MM-1 여럿 ${stamp}`)
      await saveBody(extra, {
        blocks: [
          code(ids.seq, 'sequenceDiagram\n  participant 사용자\n  participant 서버\n  사용자->>서버: 안녕하세요, 아주 긴 요청 메시지를 보냅니다\n  Note over 사용자,서버: 한글 메모 — 잘리지 않아야 합니다\n  서버-->>사용자: 응답했습니다', 'mermaid'),
          code(ids.long, 'flowchart TD\n  A[아주 긴 한글 라벨은 줄이 바뀌어도 상자 안에 있어야 합니다] -->|예 그렇습니다| B{결정할 수 있습니까?}\n  B --> C[(데이터베이스 저장소)]\n  B --> D([끝])', 'mermaid'),
          code(ids.blank, '', 'mermaid'),
        ],
      })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${extra}` })
      await waitFor(`!!document.querySelector('${CB(ids.seq)}')`, 20000)
      check('★ 빈 글 — 안내', await waitFor(`document.querySelector('${NOTE(ids.blank)}')?.textContent === 'Mermaid 코드를 적으면 도표가 보입니다'`, 15000),
        await evaluate(`document.querySelector('.blk-editor')?.innerHTML.slice(-600)`))
      for (const [id, word, name] of [[ids.seq, '한글 메모', 'mm1-sequence.png'], [ids.long, '데이터베이스', 'mm1-long.png']]) {
        await evaluate(`document.querySelector('${CB(id)}').scrollIntoView({ block: 'start' })`)
        check(`★ 여러 도표 — ${word}`, await drawnWith(IMG(id), word))
        if (photos !== '') {
          await setSelect(SELECT(id), 'preview')
          await snap(name)
          await setDark(true)
          await drawnWith(IMG(id), '#23254a')
          await snap(name.replace('.png', '-dark.png'))
          await setDark(false)
          await drawnWith(IMG(id), '#f0f1fe')
          await setSelect(SELECT(id), 'split')
        }
      }
      check('전제 — 첫 페이지의 블록 셋', current.length === 3)

      // ── 375px ──
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url })
      await load()
      await evaluate(`document.querySelector('${CB(ids.main)}').scrollIntoView({ block: 'center' })`)
      check('전제 — 폭 375 의 그림', await drawnWith(IMG(ids.main), '셋째'))
      const fits = await evaluate(`(() => { const r = document.querySelector('${IMG(ids.main)}').getBoundingClientRect(); return { right: Math.round(r.right), width: innerWidth, sideways: document.documentElement.scrollWidth > innerWidth } })()`)
      check('★ 폭 375 — 그림이 화면 안', fits.right <= fits.width && !fits.sideways, JSON.stringify(fits))
      await snap('mm1-375.png')
      await send('Emulation.clearDeviceMetricsOverride')

      // ── 공개 화면 ──
      const token = (await (await fetch(`${pagesUrl}/${pageId}/publish`, { method: 'PUT', headers: authed })).json()).token
      published = true
      const PUB = '[data-testid="public-body"]'
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      check('★ 공개 화면 — 그림', await drawnWith(`${PUB} [data-testid="mermaid-image"]`, '셋째'))
      check('★ 공개 화면 — 나눠 보기여도 그림만(코드는 화면에서만 감춘다)', await evaluate(`(() => { const p = document.querySelector('${PUB} .pub-code pre'); return !!p && p.getBoundingClientRect().width <= 1 && p.textContent.includes('flowchart') })()`))
      await snap('mm1-public-light.png')
      await setDark(true)
      await drawnWith(`${PUB} [data-testid="mermaid-image"]`, '#23254a')
      await snap('mm1-public-dark.png')
      await setDark(false)
      // 서버가 보낸 HTML(스크립트가 돌기 전) — 코드가 그대로 있고 서버는 그리지 않는다
      const html = await (await fetch(`${BASE}/p/${token}`)).text()
      check('★ 스크립트가 돌기 전의 화면은 코드다', html.includes('class="pub-mermaid"') && html.includes('flowchart') && !html.includes('mermaid-image') && !html.includes('data:image/svg+xml'))

      // ── 다른 언어로 ──
      await send('Page.navigate', { url })
      await load()
      await setSelect(SELECT(ids.main), 'code')
      check('전제 — 코드 보기가 서버에 닿았다', await settled(ids.main, (b) => b.format?.code_view === 'code', 30000), dump())
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      check('★ 공개 화면 — 코드 보기면 코드만', await waitFor(`!!document.querySelector('${PUB} .pub-code pre')`, 15000)
        && (await sleep(1500), await evaluate(`!document.querySelector('${PUB} [data-testid="mermaid-figure"]')`)) && (await shown(`${PUB} .pub-code pre`)) === true)
      await send('Page.navigate', { url })
      await load()
      await evaluate(`document.querySelector('${CB(ids.main)}').scrollIntoView({ block: 'center' })`)
      const again = await evaluate(`(() => { const r = document.querySelector('${CB(ids.main)} pre').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await move(again.x, again.y)
      await clickSelector(`${CB(ids.main)} [data-testid="code-language"]`)
      await waitFor(`document.activeElement === document.querySelector('[data-testid="code-language-search"]')`, 10000)
      await typeText('python')
      await key('Enter')
      check('★ 다른 언어로 — 그림 · 보기 고르기가 사라진다', await waitFor(`!document.querySelector('${CB(ids.main)} [data-testid="mermaid-figure"]') && !document.querySelector('${SELECT(ids.main)}')`, 8000)
        && (await shown(`${CB(ids.main)} pre`)) === true)
      check('★ 서버 — 언어를 바꾸면 code_view 가 없다', await settled(ids.main, (b) => b.properties?.language === 'python' && b.format?.code_view === undefined), dump())
      check('★ 페이지 오류가 없다', pageErrors.length === errorsBefore, JSON.stringify(pageErrors.slice(errorsBefore)))
    } finally {
      if (other !== null) await other.close().catch(() => undefined)
      await setDark(false).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      if (locked) await fetch(`${pagesUrl}/${pageId}/lock`, { method: 'DELETE', headers: authed }).catch(() => undefined)
      if (published) await fetch(`${pagesUrl}/${pageId}/publish`, { method: 'DELETE', headers: authed }).catch(() => undefined)
      await fetch(`${pagesUrl}/${pageId}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
