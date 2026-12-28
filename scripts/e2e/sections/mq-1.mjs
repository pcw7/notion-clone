import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, ctx, E2E_NET_LATENCY, evaluate, key, makePage, MOD, move, pagesUrl, photos, saveBody, sectionIf,
    sectionThrew, send, snap, src, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('여백을 끌어 블록 고르기 (MQ-1 · F-01-09)')) { try {
    // 본문 양옆 · 아래의 빈 자리에서 끌면 지나간 블록이 골라진다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now()
    const nameOf = {}
    const make = (name, type = 'paragraph', children = [], text = name) => {
      const id = randomUUID()
      nameOf[id] = name
      return { id, type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children }
    }
    const picked = async () =>
      (await evaluate(`[...document.querySelectorAll('.blk-editor .blk-selected')].map((e) => e.getAttribute('data-block-id'))`)).map((id) => nameOf[id] ?? id).join(' ')
    /** 블록 자신의 줄. */
    const lineOf = (block) => evaluate(`(() => { const r = document.querySelector('.blk-editor [data-block-id="${block.id}"] > *:first-child').getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    const zoneBox = () => evaluate(`(() => { const r = document.querySelector('[data-wide-scope]').getBoundingClientRect(); return { left: r.left, right: r.right } })()`)
    const status = () => evaluate(`[...document.querySelectorAll('section[aria-label="본문"] p[role="status"].sr-only')].map((e) => e.textContent).join('')`)
    const scrollTop = () => evaluate(`document.scrollingElement.scrollTop`)
    const mouse = (type, at, modifiers = 0) =>
      send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' && at.up ? 'none' : 'left', buttons: type === 'mouseReleased' || at.up ? 0 : 1, clickCount: 1, modifiers })
    /** `from` 에서 누르고 `to` 까지 여러 번에 나눠 끈다. `drop: false` 면 누른 채 둔다. */
    const sweep = async (from, to, { drop = true, modifiers = 0 } = {}) => {
      await mouse('mouseMoved', { ...from, up: true })
      await mouse('mousePressed', from, modifiers)
      for (let i = 1; i <= 8; i += 1) {
        await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }, modifiers)
        await sleep(16)
      }
      // 처음 끌 때는 사각형 · 재기를 받는 중일 수 있다
      const drawn = await waitFor(`!!document.querySelector('.blk-marquee')`, 3000)
      if (drop) {
        await mouse('mouseReleased', to, modifiers)
        await sleep(80)
      }
      return drawn
    }
    const tap = async (at) => {
      await click(at.x, at.y)
      await sleep(80)
    }
    const open = async (pageId, count) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length >= ${count}`, 15000)
      await waitHydrated('[aria-label="페이지 제목"]')
      await waitHydrated('section[aria-label="본문"]')
      await sleep(300)
    }
    const pages = []
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

      // ── 여백 · 아래 ──
      const p = Array.from({ length: 7 }, (_, i) => make(`p${i + 1}`))
      const flat = await makePage(`여백 MQ-1 ${stamp}`)
      pages.push(flat)
      await saveBody(flat, { blocks: p })
      await open(flat, 7)
      const zone = await zoneBox()
      const left = async (block) => ({ x: zone.left + 20, y: (await lineOf(block)).y })
      const into = async (block) => { const l = await lineOf(block); return { x: l.left + 60, y: l.y } }

      const drawn = await sweep(await left(p[1]), await into(p[3]), { drop: false })
      check('★ 왼쪽 여백에서 끌면 사각형이 서고 지나간 블록이 골라진다', drawn && (await picked()) === 'p2 p3 p4', await picked())
      const during = await evaluate(`({ text: window.getSelection().toString(), hidden: document.querySelector('.blk-marquee')?.getAttribute('aria-hidden'), events: getComputedStyle(document.querySelector('.blk-marquee') ?? document.body).pointerEvents })`)
      // 브라우저의 선택은 고른 블록을 덮는다(복사가 편집기에 오게) — 보이지 않게 편집기가 숨긴다
      check('끄는 동안 — 글자 선택이 보이지 않고 · 사각형은 읽히지 않고 · 포인터를 받지 않는다 · 수는 아직 읽지 않는다',
        (await evaluate(`document.querySelector('.blk-editor').classList.contains('ProseMirror-hideselection')`)) && during.hidden === 'true' && during.events === 'none' && (await status()) === '', JSON.stringify([during, await status()]))
      await snap('mq1-dragging.png')
      await mouse('mouseReleased', await into(p[3]))
      await sleep(120)
      check('★ 놓으면 사각형이 사라지고 편집기에 포커스 · 고른 수를 읽어 준다',
        (await evaluate(`!document.querySelector('.blk-marquee') && !!document.activeElement?.classList.contains('blk-editor')`)) && (await status()) === '블록 3개 선택됨', await status())

      // Ctrl+C — 브라우저의 선택이 편집기 안에 있어야 복사 사건이 편집기에 온다(`commands` 는 `keyDown` 에서만 그 단축키의 일을 시킨다)
      const copyText = async () => {
        await evaluate(`window.__mq = null; window.addEventListener('copy', (e) => { window.__mq = e.clipboardData.getData('text/plain') }, { once: true })`)
        const base = { key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67, nativeVirtualKeyCode: 67, modifiers: MOD }
        await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, commands: ['copy'] })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
        await sleep(200)
        return evaluate(`window.__mq`)
      }
      const copied = await copyText()
      check('★ 고른 뒤 Mod+C — 그 블록들의 글', typeof copied === 'string' && ['p2', 'p3', 'p4'].every((t) => copied.includes(t)) && !copied.includes('p5') && !copied.includes('p1'), JSON.stringify(copied))

      await key('Backspace')
      check('★ 고른 뒤 Backspace — 지워진다', await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length === 4`, 3000))
      await key('z', MOD)
      check('되돌리면 돌아온다', await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length === 7`, 3000))
      await sleep(100)

      const rightAt = async (block) => ({ x: zone.right - 20, y: (await lineOf(block)).y })
      await sweep(await rightAt(p[4]), await into(p[5]))
      check('★ 오른쪽 여백에서도', (await picked()) === 'p5 p6', await picked())

      await tap(await left(p[0]))
      check('★ 누르기만 하면 고른 블록이 풀린다', (await picked()) === '', await picked())

      const last = await lineOf(p[6])
      const under = { x: last.left + 200, y: last.bottom + 40 }
      const underTag = await evaluate(`(() => { const e = document.elementFromPoint(${under.x}, ${under.y}); return e.tagName + '.' + e.className })()`)
      await sweep(under, await into(p[5]))
      check('★ 마지막 블록 아래에서 위로', (await picked()) === 'p6 p7', `${await picked()} · ${underTag}`)

      await sweep(await left(p[0]), await into(p[1]))
      await sweep(await left(p[3]), await into(p[3]), { modifiers: 8 })
      check('★ Shift 를 누르고 시작하면 지금 고른 것에 더한다', (await picked()) === 'p1 p2 p3 p4', await picked())

      await sweep(await left(p[5]), await into(p[5]), { drop: false })
      check('전제 — 다른 곳을 끄는 중', (await picked()) === 'p6', await picked())
      await key('Escape')
      check('★ Esc — 끌기를 취소하고 끌기 전의 선택으로', (await picked()) === 'p1 p2 p3 p4' && (await evaluate(`!document.querySelector('.blk-marquee')`)), await picked())
      await mouse('mouseReleased', await into(p[5]))

      // 누르기만 한 것은 전과 같은가 — 펜의 것으로 속이면 이 기능이 비켜서므로(터치 · 펜에서는 하지 않는다) 그것이 "전"이다
      const probe = async (at) => {
        await sweep(await left(p[0]), await into(p[1]))
        await tap(at)
        return evaluate(`({ focus: document.activeElement?.tagName + '.' + (document.activeElement?.classList.contains('blk-editor') ? 'editor' : ''), picked: document.querySelectorAll('.blk-editor .blk-selected').length })`)
      }
      const aside = { x: (await left(p[0])).x, y: under.y }
      const ours = await probe(aside)
      await evaluate(`window.__pointerType = Object.getOwnPropertyDescriptor(PointerEvent.prototype, 'pointerType'); Object.defineProperty(PointerEvent.prototype, 'pointerType', { configurable: true, get: () => 'pen' }); 0`)
      await tap(await into(p[2]))
      await tap(aside)
      const native = await evaluate(`({ focus: document.activeElement?.tagName + '.' + (document.activeElement?.classList.contains('blk-editor') ? 'editor' : ''), picked: document.querySelectorAll('.blk-editor .blk-selected').length })`)
      await mouse('mouseMoved', { ...(await left(p[1])), up: true })
      await mouse('mousePressed', await left(p[1]))
      await mouse('mouseMoved', await into(p[3]))
      await sleep(200)
      const penBox = await evaluate(`!!document.querySelector('.blk-marquee')`)
      await mouse('mouseReleased', await into(p[3]))
      await evaluate(`Object.defineProperty(PointerEvent.prototype, 'pointerType', window.__pointerType); 0`)
      check('★ 펜 · 터치에서는 끌어 고르지 않는다', !penBox, String(penBox))
      check('★ 편집기 밖 여백을 누르기만 하면 전처럼 — 고른 것이 없고 · 포커스가 같다', ours.picked === 0 && JSON.stringify(ours) === JSON.stringify(native), JSON.stringify([ours, native, underTag]))

      const short = make('s1')
      const one = await makePage(`여백 한 줄 MQ-1 ${stamp}`)
      pages.push(one)
      await saveBody(one, { blocks: [short] })
      await open(one, 1)
      const s = await lineOf(short)
      const below = { x: s.left + 200, y: s.bottom + 40 }
      const belowTag = await evaluate(`(() => { const e = document.elementFromPoint(${below.x}, ${below.y}); return e.tagName + '.' + e.className })()`)
      await sweep(await left(short), await into(short))
      await tap(below)
      await send('Input.insertText', { text: '아래' })
      await sleep(100)
      const typed = await evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id] > .blk')].map((e) => e.textContent).join('|')`)
      check('★ 편집기 안 마지막 블록 아래를 누르기만 하면 고른 것이 풀리고 이어 쓴다(BE-1)', belowTag.includes('blk-editor') && (await picked()) === '' && typed === 's1|아래', `${belowTag} · ${await picked()} · ${typed}`)
      await open(flat, 7)

      // ── 시작하지 않는 자리 ──
      const l3 = await lineOf(p[2])
      await mouse('mouseMoved', { x: l3.left + 4, y: l3.y, up: true })
      await mouse('mousePressed', { x: l3.left + 4, y: l3.y })
      const l5 = await lineOf(p[4])
      for (let i = 1; i <= 6; i += 1) await mouse('mouseMoved', { x: l3.left + 4 + i * 4, y: l3.y + ((l5.y - l3.y) * i) / 6 })
      const inText = await evaluate(`({ text: window.getSelection().toString(), box: !!document.querySelector('.blk-marquee') })`)
      await mouse('mouseReleased', { x: l3.left + 28, y: l5.y })
      check('★ 글 안에서 시작하면 지금처럼 글자 선택', inText.text.includes('p4') && !inText.box && (await picked()) === '', JSON.stringify(inText))

      const dragFrom = async (from) => {
        await mouse('mouseMoved', { ...from, up: true })
        await mouse('mousePressed', from)
        const to = await into(p[4])
        for (let i = 1; i <= 6; i += 1) await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 6, y: from.y + ((to.y - from.y) * i) / 6 })
        await sleep(200)
        const box = await evaluate(`!!document.querySelector('.blk-marquee')`)
        await mouse('mouseReleased', to)
        await sleep(80)
        return box
      }
      await tap(await left(p[0]))
      const title = await evaluate(`(() => { const r = document.querySelector('[aria-label="페이지 제목"]').getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 } })()`)
      check('★ 제목에서 시작하면 사각형이 없다', !(await dragFrom(title)) && (await picked()) === '', await picked())
      await move(l3.left + 30, l3.y)
      await waitFor(`!!document.querySelector('.blk-gutter-button')`, 3000)
      const plus = await evaluate(`(() => { const r = document.querySelector('.blk-gutter-button').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      check('★ 손잡이(+)에서 시작하면 사각형이 없다', !(await dragFrom(plus)) && (await picked()) === '', await picked())

      // ── 토글 · 중첩 ──
      const kid = make('kid')
      const parent = make('parent', 'paragraph', [kid, make('kid2')])
      const hidden = make('hidden')
      const toggle = make('toggle', 'toggle', [hidden])
      const nested = await makePage(`여백 중첩 MQ-1 ${stamp}`)
      pages.push(nested)
      await saveBody(nested, { blocks: [make('head'), parent, toggle, make('tail')] })
      await open(nested, 7)
      await sweep(await left(parent), await into(kid))
      check('★ 부모와 자식이 함께 닿으면 부모 하나', (await picked()) === 'parent', await picked())
      await tap(await left(parent))
      const kidLine = await lineOf(kid)
      await sweep({ x: zone.right - 20, y: kidLine.y }, { x: kidLine.x, y: kidLine.y + 1 })
      check('★ 부모의 글 줄에 닿지 않고 자식 줄에만 닿으면 자식만', (await picked()) === 'kid', await picked())
      await tap(await left(parent))
      const collapsedNow = await evaluate(`document.querySelector('.blk-editor [data-block-id="${toggle.id}"]').dataset.collapsed === 'true'`)
      if (!collapsedNow) {
        const arrow = await evaluate(`(() => { const r = document.querySelector('.blk-editor [data-block-id="${toggle.id}"] .blk-toggle-arrow').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
        await tap(arrow)
      }
      check('전제 — 토글이 접혀 있다', await waitFor(`document.querySelector('.blk-editor [data-block-id="${toggle.id}"]').dataset.collapsed === 'true'`, 3000))
      await sweep(await left(toggle), await into(toggle))
      check('★ 접힌 토글은 하나', (await picked()) === 'toggle', await picked())

      // ── 두 칸 ──
      const column = (children) => ({ id: randomUUID(), type: 'column', title: [], properties: {}, format: {}, children })
      const a = [make('a1'), make('a2'), make('a3')]
      const b = [make('b1')]
      const top = make('top')
      const end = make('end')
      const cols = await makePage(`여백 컬럼 MQ-1 ${stamp}`)
      pages.push(cols)
      await saveBody(cols, { blocks: [top, { id: randomUUID(), type: 'column_list', title: [], properties: {}, format: {}, children: [column(a), column(b)] }, end] })
      await open(cols, 9)
      const b1 = await lineOf(b[0])
      await sweep({ x: zone.right - 20, y: b1.y }, { x: b1.x, y: b1.y + 2 })
      check('★ 오른쪽 칸에만 닿으면 그 칸의 블록', (await picked()) === 'b1', await picked())
      await tap(await left(top))
      const a1 = await lineOf(a[0])
      await sweep({ x: zone.left + 20, y: a1.y - 14 }, { x: b1.x, y: a1.y + 14 }, { drop: false })
      check('★ 두 칸에 걸쳐 닿지 않은 블록이 딸려 오면 처음 닿은 칸으로', (await picked()) === 'a1', await picked())
      await snap('mq1-columns.png')
      await mouse('mouseReleased', { x: b1.x, y: a1.y + 14 })
      await tap(await left(top))
      await sweep(await left(top), await into(end))
      check('칸을 지나 아래까지면 컬럼 목록째', (await picked()).split(' ').length === 3, await picked())

      // ── 화면보다 긴 문서 ──
      const long = Array.from({ length: 70 }, (_, i) => make(`n${i + 1}`))
      const tall = await makePage(`여백 긴 문서 MQ-1 ${stamp}`)
      pages.push(tall)
      await saveBody(tall, { blocks: long })
      await open(tall, 70)
      const from = await left(long[0])
      const bottom = { x: (await into(long[0])).x, y: 790 }
      await sweep(from, bottom, { drop: false })
      const rolled = await waitFor(`document.scrollingElement.scrollTop > 700`, 8000)
      check('★ 아래 끝에 대고 있으면 저절로 구른다', rolled, String(await scrollTop()))
      await mouse('mouseReleased', bottom)
      await sleep(120)
      const many = (await picked()).split(' ')
      check('★ 시작점은 문서의 자리에 붙는다 — 화면 밖으로 지나간 첫 블록까지 골라져 있다', many[0] === 'n1' && many.length > 20, `${many[0]} … ${many.length}개`)

      // ── 끄는 중의 문서 바뀜 ──
      await evaluate(`document.scrollingElement.scrollTop = 0`)
      await sleep(150)
      await tap(await left(long[0]))
      await sweep(await left(long[1]), await into(long[3]), { drop: false })
      await key('Backspace')
      await sleep(150)
      await mouse('mouseMoved', await into(long[5]))
      await sleep(100)
      const after = await picked()
      check('★ 끄는 중에 블록이 없어져도 자리를 다시 재고 이어진다', after.startsWith('n5') && !after.includes('n2'), after)
      await mouse('mouseReleased', await into(long[5]))

      // ── 어두운 테마 ──
      if (photos !== '') {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
        await open(flat, 7)
        await sweep(await left(p[1]), { x: (await into(p[4])).x + 200, y: (await into(p[4])).y }, { drop: false })
        await snap('mq1-dark.png')
        await mouse('mouseReleased', await into(p[4]))
        await send('Emulation.setEmulatedMedia', { features: [] })
      }

      // ── 읽기 전용 ──
      await fetch(`${pagesUrl}/${flat}/lock`, { method: 'PUT', headers: authed })
      await open(flat, 7)
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 10000)
      await sleep(300)
      await sweep(await left(p[1]), await into(p[2]))
      check('★ 읽기 전용에서도 고른다', (await picked()) === 'p2 p3' && (await evaluate(`document.querySelector('.blk-editor').getAttribute('contenteditable') === 'false'`)), await picked())
      const readCopied = await copyText()
      check('★ 읽기 전용 — Mod+C 가 고른 글을 싣고 지우기는 안 된다', typeof readCopied === 'string' && readCopied.includes('p2') && readCopied.includes('p3') && !readCopied.includes('p4'), JSON.stringify(readCopied))
      await key('Backspace')
      await sleep(200)
      check('읽기 전용 — Backspace 는 지우지 않는다', (await evaluate(`document.querySelectorAll('.blk-editor [data-block-id]').length`)) === 7)

      // ── 몸은 마우스가 움직일 때 미리 받는다 — 회선이 끊겨도 마지막 블록 아래를 누르면 캐럿이 선다 ──
      const plain = await makePage(`여백 캐럿 MQ-1 ${stamp}`)
      pages.push(plain)
      const c = [make('c1'), make('c2')]
      await saveBody(plain, { blocks: c })
      await open(plain, 2)
      const blank = { x: (await lineOf(c[1])).left + 60, y: (await lineOf(c[1])).bottom + 24 }
      await mouse('mouseMoved', { ...blank, up: true })
      await sleep(600)
      await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
      try {
        await tap(blank)
        await send('Input.insertText', { text: '끝' })
        await sleep(80)
        const typed = await evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id] > .blk')].map((e) => e.textContent).join('|')`)
        check('★ 회선이 끊겨도 마지막 블록 아래를 누르고 친 글자가 들어간다 — 몸은 미리 받아 두었다', typed === 'c1|c2|끝', String(typed))
      } finally {
        await send('Network.emulateNetworkConditions', { offline: false, latency: Math.max(0, E2E_NET_LATENCY), downloadThroughput: -1, uploadThroughput: -1 })
      }

      // ── 템플릿 편집 화면 · 옆 보기 — 본문 둘레의 상자가 페이지와 다르다 ──
      const dbMod = await import(src('database/database.ts'))
      const tplMod = await import(src('database/template.ts'))
      const rowMod = await import(src('database/row.ts'))
      const must = (r, what) => { if (!r.ok) throw new Error(`${what}: ${r.reason}`); return r.value }
      const table = must(await dbMod.createDatabase(ctx, { name: `여백 표 ${stamp}` }), '표')
      const template = must(await tplMod.createTemplate(ctx, table.dataSourceId, { title: `여백 틀 ${stamp}` }), '템플릿')
      const row = must(await rowMod.createRow(ctx, table.dataSourceId), '행')
      const inTemplate = [make('t1'), make('t2'), make('t3')]
      const inRow = [make('s1'), make('s2'), make('s3')]
      await saveBody(template.id, { blocks: inTemplate })
      await saveBody(row.id, { blocks: inRow })
      const openAt = async (path) => {
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${table.id}${path}` })
        await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length >= 3`, 15000)
        await waitHydrated('section[aria-label="본문"]')
        await sleep(300)
      }
      await openAt(`/templates/${template.id}`)
      const main = await evaluate(`(() => { const r = document.querySelector('main').getBoundingClientRect(); return { left: r.left } })()`)
      const outside = main.left - 40
      await sweep({ x: outside, y: (await lineOf(inTemplate[0])).y }, await into(inTemplate[1]))
      check('★ 템플릿 편집 화면 — 좁은 본문 상자의 바깥 여백에서도 시작한다', outside > 256 && (await picked()) === 't1 t2', `${outside} · ${await picked()}`)
      await openAt(`?peek=${row.id}`)
      const pane = await evaluate(`(() => { const r = document.querySelector('[data-testid="row-peek"]').getBoundingClientRect(); return { left: r.left } })()`)
      // 왼쪽은 좁아서 블록 손잡이의 자리다 — 오른쪽 여백에서
      const side = async (block) => { const l = await lineOf(block); return { x: l.right + 10, y: l.y } }
      await sweep(await side(inRow[1]), { x: (await side(inRow[2])).x - 60, y: (await side(inRow[2])).y })
      check('★ 옆 보기 — 창 안의 여백에서 시작한다', (await picked()) === 's2 s3', await picked())
      await tap({ x: (await side(inRow[2])).x, y: (await lineOf(inRow[2])).bottom + 24 })
      await sweep({ x: pane.left - 30, y: (await lineOf(inRow[1])).y }, await into(inRow[2]))
      check('★ 옆 보기 — 창 밖(뒤의 표)에서 시작한 끌기는 고르지 않는다', (await picked()) === '', await picked())
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined)
      for (const id of pages) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
