import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, browseAs, check, click, clickSelector, createUser, evaluate, joinAs, key, MOD, move, pagesUrl, press, rect,
    release, saveBody, sectionIf, sectionThrew, selected, send, session, snap, textRun, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('이미지 크게 보기 (IZ-1 · F-01-15)')) { try {
    // 화면 가득 크게 — 고칠 수 있으면 두 번 누르기 · "크게 보기" 단추 · Space(한 번 누르기는 고르기만) · 볼 수만 있는 사람과 공개 화면은 한 번.
    // 맞춤 · 확대(가리킨 점이 제자리) · 끌기 · 문서 순서로 넘기기(접힌 토글 안 포함) · 열린 동안 뒤의 문서는 바뀌지 않는다 · 폭 390 의 두 손가락.
    // 정본 §3.4 [보강 IZ-1]. 자기 데이터를 스스로 만든다. E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now().toString(36)
    const page = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `크게 보기 ${stamp}`, privateTop: true }) })).json()).page.id
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('.blk-editor')`, 15000)
    // 진짜 큰 PNG 를 브라우저에서 그려 올린다 — 화면보다 커야 맞춤과 원본 크기가 갈린다
    const upload = (w, h, label) => evaluate(`(async () => {
        const c = new OffscreenCanvas(${w}, ${h}); const g = c.getContext('2d')
        g.fillStyle = '#e8eef7'; g.fillRect(0, 0, ${w}, ${h})
        g.strokeStyle = '#4a6fa5'; g.lineWidth = 4
        for (let x = 0; x <= ${w}; x += 200) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, ${h}); g.stroke() }
        for (let y = 0; y <= ${h}; y += 200) { g.beginPath(); g.moveTo(0, y); g.lineTo(${w}, y); g.stroke() }
        g.fillStyle = '#111'; g.font = '48px sans-serif'
        for (let y = 100; y < ${h}; y += 200) for (let x = 20; x < ${w}; x += 400) g.fillText(${JSON.stringify(label)} + ' ' + x + ',' + y, x, y)
        const form = new FormData(); form.append('file', new File([await c.convertToBlob({ type: 'image/png' })], 'iz1.png', { type: 'image/png' }))
        const res = await fetch('/api/workspaces/${workspaceId}/files', { method: 'POST', body: form })
        return (await res.json()).file?.id ?? null
      })()`)
    const [file1, file3] = [await upload(2400, 1500, '첫째'), await upload(1600, 900, '셋째')]
    const [img1, img2, img3, toggle, para] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    const image = (id, source, extra = {}) => ({ id, type: 'image', title: [], properties: { source, ...extra }, format: {}, children: [] })
    await saveBody(page, {
      blocks: [
        image(img1, { type: 'file', file_id: file1 }, { caption: [textRun('큰 그림 설명')] }),
        block(para, 'paragraph', '그림 뒤 문단'),
        block(toggle, 'toggle', '토글', [image(img2, { type: 'external', url: `${BASE}/globe.svg` })]),
        image(img3, { type: 'file', file_id: file3 }),
      ],
    })
    const IMG = (id) => `[data-block-id="${id}"] figure.blk-image img`
    const DIALOG = '[data-testid="image-viewer"]'
    const viewerState = () => evaluate(`(() => {
        const d = document.querySelector('${DIALOG}'); if (!d) return null
        const i = d.querySelector('img'); const r = i.getBoundingClientRect()
        const s = d.querySelector('[data-testid="image-viewer-stage"]').getBoundingClientRect()
        const a = d.querySelector('a')
        return { count: d.querySelector('[data-testid="image-viewer-count"]').textContent, x: r.x, y: r.y, w: r.width, h: r.height, nw: i.naturalWidth, nh: i.naturalHeight,
          src: i.getAttribute('src'), sx: s.x, sy: s.y, sw: s.width, sh: s.height, label: d.getAttribute('aria-label'),
          caption: d.querySelector('[data-testid="image-viewer-caption"]')?.textContent ?? null, focusIn: d.contains(document.activeElement),
          link: a?.textContent ?? null, href: a?.getAttribute('href') ?? null, rel: a?.rel ?? null, target: a?.target ?? null, download: a?.hasAttribute('download') ?? null,
          next: d.querySelector('[aria-label="다음 이미지"]')?.disabled ?? null, prev: d.querySelector('[aria-label="이전 이미지"]')?.disabled ?? null }
      })()`)
    const ready = () => waitFor(`(() => { const i = document.querySelector('${DIALOG} img'); return !!i && i.naturalWidth > 0 && i.style.width !== '' })()`, 15000)
    const closed = () => waitFor(`!document.querySelector('${DIALOG}')`, 5000)
    const near = (a, b, t = 2) => Math.abs(a - b) <= t
    const fitted = (s) => near(s.w, s.nw * Math.min(1, s.sw / s.nw, s.sh / s.nh))
    const center = async (selector) => {
      await evaluate(`document.querySelector('${selector}').scrollIntoView({ block: 'center' })`)
      await waitSteady(selector)
      const r = await rect(selector)
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 }
    }
    const dbl = async (selector) => {
      const p = await center(selector)
      await move(p.x, p.y)
      for (const clickCount of [1, 2]) {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount })
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount })
      }
    }
    const press1 = async (selector) => { const p = await center(selector); await click(p.x, p.y) }
    const charKey = async (name, code, vk, text) => {
      const base = { key: name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      await sleep(80)
    }
    const drag = async (from, dx, dy) => {
      await move(from.x, from.y)
      await press(from.x, from.y)
      for (let i = 1; i <= 8; i += 1) await move(from.x + (dx * i) / 8, from.y + (dy * i) / 8, true)
      await release(from.x + dx, from.y + dy)
      await sleep(80)
    }
    const docShape = () => evaluate(`JSON.stringify([[...document.querySelectorAll('.blk-editor [data-block-id]')].map((e) => e.getAttribute('data-block-id')), document.querySelector('[data-block-id="${para}"]')?.textContent])`)

    await waitFor(`!!document.querySelector('${IMG(img1)}')?.naturalWidth && !!document.querySelector('${IMG(img3)}')?.naturalWidth`, 15000)
    // 토글을 접는다 — 접힌 안의 그림도 넘기는 목록에 든다
    const arrow = await center(`[data-block-id="${toggle}"] .blk-toggle-arrow`)
    await click(arrow.x, arrow.y)
    const folded = await waitFor(`(document.querySelector('${IMG(img2)}')?.getClientRects().length ?? 0) === 0`, 5000)

    // ① 한 번 누르기는 고르기만
    await press1(IMG(img1))
    await sleep(700)
    check('★ 고칠 수 있으면 한 번 누르기는 블록 고르기만 — 창이 열리지 않는다',
      folded && (await viewerState()) === null && (await evaluate(`!!document.querySelector('[data-block-id="${img1}"] .ProseMirror-selectednode, [data-block-id="${img1}"].ProseMirror-selectednode')`)), String(folded))
    // ② 눌러서 고른 채 Space
    await charKey(' ', 'Space', 32, ' ')
    const bySpaceNode = (await ready()) && (await viewerState())
    check('★ 눌러서 고른 이미지에서 Space — 열린다 · 그림은 그대로', bySpaceNode !== false && bySpaceNode.count === '1 / 3', JSON.stringify(bySpaceNode))
    await key('Escape')
    await closed()

    // ③ 두 번 누르기 — 맞춤
    const before = await docShape()
    await dbl(IMG(img1))
    const fit = (await ready()) && (await viewerState())
    check('★ 두 번 누르면 화면에 맞춰 열린다 — 원본보다 작게 · 1 / 3 · 캡션 · 이름 · 포커스는 창 안',
      fit !== false && fitted(fit) && fit.w < fit.nw && fit.count === '1 / 3' && fit.caption === '큰 그림 설명' && fit.label === '큰 그림 설명' && fit.focusIn, JSON.stringify(fit))
    check('올린 그림은 "내려받기" — 같은 파일 주소에 ?download=1', fit.link === '내려받기' && fit.download === true && fit.href === `${fit.src}?download=1`, JSON.stringify(fit))
    await snap('iz1_fit.png')

    // ⑤ 그림을 누르면 원본 크기 — 가리킨 점이 제자리
    const s0 = await viewerState()
    const point = { x: s0.sx + s0.sw / 2 + 150, y: s0.sy + s0.sh / 2 + 80 }
    const under = (s) => [(point.x - s.x) / s.w, (point.y - s.y) / s.h]
    await click(point.x, point.y)
    await sleep(150)
    const actual = await viewerState()
    check('★ 그림을 누르면 원본 크기 — 누른 점 아래의 그림이 제자리에 있다',
      actual !== null && near(actual.w, actual.nw) && near(under(actual)[0], under(s0)[0], 0.01) && near(under(actual)[1], under(s0)[1], 0.01),
      JSON.stringify({ before: under(s0), after: actual && under(actual), w: actual?.w }))
    await snap('iz1_zoom.png')
    // ⑥ 끌어 옮기기와 한계
    await drag(point, -100, -60)
    const dragged = await viewerState()
    check('★ 확대한 그림은 끌어서 옮긴다 — 놓아도 창이 닫히지 않는다', dragged !== null && near(dragged.x, actual.x - 100) && near(dragged.y, actual.y - 60), JSON.stringify({ actual, dragged }))
    // 화면 안에서 두 번에 나눠 멀리 끈다(화면 밖의 첫 이동은 창이 받지 못한다)
    for (let i = 0; i < 2; i += 1) await drag({ x: s0.sx + 300, y: s0.sy + 200 }, 600, 400)
    const held = await viewerState()
    check('★ 멀리 끌어도 그림의 가장자리가 보는 칸 안으로 들어오지 않는다', held !== null && near(held.x, held.sx) && near(held.y, held.sy), JSON.stringify(held))
    // ⑦ 키와 휠
    await charKey('0', 'Digit0', 48, '0')
    const zero = await viewerState()
    for (let i = 0; i < 20; i += 1) await charKey('+', 'Equal', 187, '+')
    const max = await viewerState()
    for (let i = 0; i < 24; i += 1) await charKey('-', 'Minus', 189, '-')
    const min = await viewerState()
    check('★ 0 은 맞춤 · + 는 400% 에서 멈추고 - 는 맞춤에서 멈춘다', fitted(zero) && near(max.w, max.nw * 4) && fitted(min), JSON.stringify({ zero: zero.w, max: max.w, min: min.w }))
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY: -200, modifiers: 2 })
    const wheeled = await waitFor(`document.querySelector('${DIALOG} img').getBoundingClientRect().width > ${min.w * 1.2}`, 3000)
    check('Ctrl+휠로 확대된다', wheeled, JSON.stringify(await viewerState()))

    // ⑧ 넘기기 — 문서 순서(접힌 토글 안) · 끝에서 멈춤 · 넘기면 맞춤
    await key('ArrowRight')
    await waitFor(`(document.querySelector('${DIALOG} img')?.getAttribute('src') ?? '').endsWith('/globe.svg')`, 5000)
    const second = (await ready()) && (await viewerState())
    check('★ → 는 다음 그림(접힌 토글 안의 것) · 바깥 주소는 "원본 열기"(새 탭 · noopener noreferrer)',
      second !== false && second.count === '2 / 3' && fitted(second) && second.link === '원본 열기' && second.target === '_blank' && second.rel === 'noopener noreferrer', JSON.stringify(second))
    await key('ArrowRight')
    await ready()
    await key('ArrowRight')
    const last = await viewerState()
    await key('ArrowLeft')
    await key('ArrowLeft')
    await key('ArrowLeft')
    const first = await viewerState()
    check('★ 끝에서 멈춘다(돌지 않는다) · 끝의 단추는 꺼진다', last.count === '3 / 3' && last.next === true && first.count === '1 / 3' && first.prev === true, JSON.stringify({ last, first }))
    for (let i = 0; i < 6; i += 1) await key('Tab')
    check('Tab 은 창 안에서만 돈다', (await viewerState())?.focusIn === true)

    // ⑨ Esc — 연 블록을 고른 채 편집기로
    await key('ArrowRight')
    await key('Escape')
    const back = (await closed()) && (await waitFor(`document.activeElement?.classList.contains('ProseMirror') === true && !!document.querySelector('[data-block-id="${img1}"].blk-selected')`, 5000))
    check('★ Esc 로 닫으면 연 이미지 블록을 고른 채 편집기에 포커스 · 문서는 그대로', back && (await docShape()) === before, JSON.stringify({ selected: await selected() }))
    await charKey(' ', 'Space', 32, ' ')
    const bySpace = (await ready()) && (await viewerState())
    check('★ 이미지 블록 하나를 고른 채 Space — 열린다', bySpace !== false && bySpace.count === '1 / 3' && (await docShape()) === before, JSON.stringify(bySpace))
    // 열린 동안 뒤의 문서는 그대로 — 뒤에는 이미지 블록이 골라져 있다(Backspace 면 지워질 자리). 포커스가 편집기로 돌아가도
    await key('Backspace')
    await key('z', MOD)
    await evaluate(`document.querySelector('.blk-editor').focus()`)
    await key('Backspace')
    await evaluate(`document.querySelector('.blk-editor').focus()`)
    await key('z', MOD)
    await evaluate(`document.querySelector('.blk-editor').focus()`)
    await evaluate(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', '끼어든 글'); document.querySelector('.blk-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })()`)
    await sleep(400)
    check('★ 열린 동안 Backspace · Ctrl+Z · 붙여넣기가 뒤의 문서를 바꾸지 않는다(포커스를 편집기로 옮겨도)',
      (await docShape()) === before && (await viewerState()) !== null, JSON.stringify({ before, after: await docShape() }))
    await click(bySpace.sx + 6, bySpace.sy + 6)
    check('바탕을 누르면 닫힌다', await closed())

    // ⑩ 단추 · 닫기 단추
    await move((await center(IMG(img3))).x, (await center(IMG(img3))).y)
    const BUTTON = `[data-block-id="${img3}"] [data-testid="image-view-open"]`
    const first0 = await evaluate(`document.querySelector('${BUTTON}').parentElement.firstElementChild === document.querySelector('${BUTTON}')`)
    await press1(BUTTON)
    const byButton = (await ready()) && (await viewerState())
    check('★ 단추 줄 맨 앞의 "크게 보기" — 그 그림부터 연다', first0 && byButton !== false && byButton.count === '3 / 3', JSON.stringify(byButton))
    await press1(`${DIALOG} [aria-label="닫기"]`)
    check('닫기 단추로 닫힌다', await closed())

    // ⑪ 폭 손잡이를 두 번 눌러도 열리지 않는다
    await move((await center(IMG(img3))).x, (await center(IMG(img3))).y)
    await dbl(`[data-block-id="${img3}"] [data-testid="image-resize-right"]`)
    await sleep(700)
    check('★ 폭 손잡이를 두 번 눌러도 열리지 않는다', (await viewerState()) === null)

    // ⑪-2 행 피크 안의 그림 — Esc 는 보는 창만 닫는다(옆 보기 · 가운데 보기 모두) · Tab 은 피크의 가두기로 새지 않는다
    const api = async (method, path, body) =>
      (await fetch(`${BASE}/api/workspaces/${workspaceId}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json().catch(() => null)
    const db = (await api('POST', '/databases', { name: `그림 표 ${stamp}` })).database
    const titleId = (await api('GET', `/views/${db.defaultViewId}`)).view.columns.find((c) => c.type === 'title').propertyId
    const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('그림 행')] } }] })).row
    const rowImage = randomUUID()
    await saveBody(row.id, { blocks: [image(rowImage, { type: 'file', file_id: file1 })] })
    const PEEK = '[data-testid="row-peek"]'
    const OPENER = `tr[data-row-id="${row.id}"] [data-testid="db-row-open"]`
    for (const mode of ['side_peek', 'center_peek']) {
      await api('PATCH', `/views/${db.defaultViewId}`, { openPagesIn: mode })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitHydrated(OPENER, 15000)
      await clickSelector(OPENER)
      const shown = await waitFor(`!!document.querySelector('${PEEK} ${IMG(rowImage)}')?.naturalWidth`, 15000)
      await dbl(`${PEEK} ${IMG(rowImage)}`)
      const inPeek = (await ready()) && (await viewerState())
      await key('Tab')
      await key('Tab')
      const tabbed = (await viewerState())?.focusIn === true
      await key('Escape')
      const gone = await closed()
      await sleep(500)
      const kept = await evaluate(`JSON.stringify([!!document.querySelector('${PEEK}'), location.search.includes('peek=${row.id}'), document.querySelector('${PEEK} .blk-editor')?.contains(document.activeElement) === true])`)
      check(`★ ${mode === 'side_peek' ? '옆' : '가운데'} 보기로 연 행의 그림 — 크게 열리고 Tab 은 창 안 · Esc 는 보는 창만 닫는다(행은 열린 채 · 포커스는 그 본문)`,
        shown && inPeek !== false && inPeek.label !== null && tabbed && gone && kept === '[true,true,true]', JSON.stringify({ shown, inPeek, tabbed, gone, kept }))
    }

    // ⑫ 볼 수만 있는 사람 — 한 번
    const mate = await joinAs(workspaceId, await createUser(`보는 동료 ${stamp}`), 'member')
    try {
      await fetch(`${pagesUrl}/${page}/access`, { method: 'POST', headers: authed, body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' }) })
      await browseAs(mate.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false' && !!document.querySelector('${IMG(img1)}')?.naturalWidth`, 15000)
      const cursor = await evaluate(`getComputedStyle(document.querySelector('${IMG(img1)}')).cursor`)
      const hidden = await evaluate(`getComputedStyle(document.querySelector('[data-block-id="${img1}"] [data-testid="image-view-open"]')).display`)
      await press1(IMG(img1))
      const viewed = (await ready()) && (await viewerState())
      check('★ 볼 수만 있으면 한 번 누르면 열린다 — 커서 zoom-in · 단추는 없다', cursor === 'zoom-in' && hidden === 'none' && viewed !== false && viewed.count === '1 / 3', JSON.stringify({ cursor, hidden, viewed }))
      await key('Escape')
      await closed()
    } finally {
      await browseAs(session)
    }

    // ⑬ 공개 화면 — 한 번 · Esc 뒤 포커스 · 폭 390 의 두 손가락
    const token = (await (await fetch(`${pagesUrl}/${page}/publish`, { method: 'PUT', headers: authed })).json())?.token
    const PUB = '.pub-image img'
    try {
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      await waitFor(`!!document.querySelector('${PUB}')?.naturalWidth`, 15000)
      await waitHydrated(PUB)
      await press1(PUB)
      const pub = (await ready()) && (await viewerState())
      check('★ 공개 화면은 한 번 누르면 열린다 — 1 / 3 · 캡션 · 올린 그림은 download', pub !== false && pub.count === '1 / 3' && fitted(pub) && pub.caption === '큰 그림 설명' && pub.download === true && pub.href === pub.src, JSON.stringify(pub))
      await key('ArrowRight')
      const pubNext = await viewerState()
      check('공개 화면의 바깥 이미지는 "원본 열기"', pubNext.count === '2 / 3' && pubNext.link === '원본 열기' && pubNext.download === false, JSON.stringify(pubNext))
      await key('Escape')
      check('★ 공개 화면에서 Esc — 연 그림으로 포커스', (await closed()) && (await evaluate(`document.activeElement === document.querySelector('${PUB}')`)))
      await charKey('Enter', 'Enter', 13, '\r')
      check('공개 화면의 그림에서 Enter 로도 연다', await ready())
      await key('Escape')
      await closed()

      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
      await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      await waitFor(`!!document.querySelector('${PUB}')?.naturalWidth && innerWidth === 390`, 15000)
      await waitHydrated(PUB)
      const tapAt = await center(PUB)
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tapAt.x, y: tapAt.y, id: 1 }] })
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      const small = (await ready()) && (await viewerState())
      await snap('iz1_public_390.png')
      const cx = small.sx + small.sw / 2
      const cy = small.sy + small.sh / 2
      const fingers = (d, shift = 0) => [{ x: cx - d + shift, y: cy, id: 1 }, { x: cx + d + shift, y: cy, id: 2 }]
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(40) })
      for (let i = 1; i <= 8; i += 1) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(40 + i * 10) })
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await sleep(300)
      const pinched = await viewerState()
      check('★ 폭 390 — 두 손가락을 벌리면 확대된다(3배 · 가운데 점 그대로) · 창은 열린 채',
        small !== false && fitted(small) && pinched !== null && near(pinched.w, small.w * 3, small.w * 0.15) && near(pinched.x + pinched.w / 2, cx, 4),
        JSON.stringify({ small, pinched }))
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] })
      for (let i = 1; i <= 6; i += 1) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - i * 10, y: cy, id: 1 }] })
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await sleep(300)
      const panned = await viewerState()
      check('★ 한 손가락으로 끌면 옮겨진다', panned !== null && near(panned.x, pinched.x - 60, 6), JSON.stringify({ pinched, panned }))
    } finally {
      await send('Emulation.setTouchEmulationEnabled', { enabled: false })
      await send('Emulation.clearDeviceMetricsOverride')
      await fetch(`${pagesUrl}/${page}/publish`, { method: 'DELETE', headers: authed })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
