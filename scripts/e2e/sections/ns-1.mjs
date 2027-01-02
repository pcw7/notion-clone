import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, click, drag, evaluate, key, line, MOD, move, openTab, photos, readBody, saveBody, sectionIf, sectionThrew, send, setDark, SHIFT, snap,
    textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('떨어진 블록 여러 개 고르기 (NS-1 · F-01-09)')) { try {
    // 정본 [보강 NS-1]. 진짜 마우스(CDP)의 modifiers — 1 Alt · 2 Ctrl · 4 Meta · 8 Shift. 스스로 데이터를 만든다(E2E_ONLY 로 홀로 돈다).
    const stamp = Date.now().toString(36)
    const PICK = (process.platform === 'darwin' ? 4 : 1) | SHIFT
    const made = []
    const nameOf = {}
    const blk = (name, type = 'paragraph', children = [], properties = {}, text = name) => {
      const id = randomUUID()
      nameOf[id] = name
      return { id, type, title: text === '' ? [] : [textRun(text)], properties, format: {}, children }
    }
    const ROW = (id) => `.blk-editor [data-block-id="${id}"]`
    const newPage = async (title, parentPageId) => {
      const id = (await api('POST', '/pages', parentPageId === undefined ? { title } : { title, parentPageId })).body.page.id
      if (parentPageId === undefined) made.push(id)
      return id
    }
    const open = async (page, first) => {
      await send('Page.navigate', { url: 'about:blank' })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('${ROW(first)}')`, 20000)
      await waitHydrated(ROW(first))
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await sleep(400)
    }
    /** 고른 블록의 이름들 — 문서 차례. */
    const picked = async (run = evaluate) =>
      (await run(`[...document.querySelectorAll('.blk-editor .blk-selected')].map((e) => e.getAttribute('data-block-id'))`)).map((id) => nameOf[id] ?? id).join(' ')
    /** 본문의 모양 — 블록마다 자기 줄의 글(자식은 괄호). */
    const shape = () => evaluate(`(() => { const walk = (group) => [...group.children].map((c) => {
        const head = c.firstElementChild, kids = c.querySelector(':scope > .blk-group')
        const text = head.querySelector('.blk-text')?.textContent ?? head.textContent.replace(/[▾▸]/g, '').trim()
        return kids ? text + '(' + walk(kids) + ')' : text }).join(' ')
      const root = document.querySelector('.blk-editor > .blk-group'); return root ? walk(root) : null })()`)
    const becomes = async (expected) => {
      for (let i = 0; i < 40; i += 1) {
        if ((await shape()) === expected) return true
        await sleep(100)
      }
      return false
    }
    const typesNow = () => evaluate(`[...document.querySelectorAll('.blk-editor > .blk-group > [data-block-id]')].map((c) => c.firstElementChild.dataset.blockType ?? '')`)

    const center = async (id, run = evaluate) =>
      run(`(() => { const row = document.querySelector('${ROW(id)}'); row.scrollIntoView({ block: 'nearest' })
        const head = row.firstElementChild; const e = head.querySelector('.blk-text') ?? head; const r = e.getBoundingClientRect()
        return { x: r.x + Math.min(20, r.width / 2), y: r.y + r.height / 2 } })()`)
    const press = async (at, modifiers, tabSend = send, clickCount = 1) => {
      const base = { x: at.x, y: at.y, button: 'left', clickCount, modifiers }
      await tabSend('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'none', buttons: 0, modifiers })
      await tabSend('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...base })
      await tabSend('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...base })
      await sleep(90)
    }
    const pick = async (...blocks) => {
      for (const b of blocks) await press(await center(b.id), PICK)
    }
    /** 고른 것 · 글 선택을 풀고 캐럿만 남긴다 — 되돌리기 뒤의 글 선택에는 서식 툴바가 떠 윗 블록을 가린다. 캐럿 상태의 Esc 는 블록을 **고르므로** 쓰지 않는다. */
    const drop = async (rest) => {
      // ProseMirror 는 포커스를 받은 20ms 뒤 옛 선택을 DOM 에 다시 쓴다 — 메뉴가 닫히자마자(사람은 못 내는 속도로) 누르면 캐럿이 되돌려진다
      await sleep(100)
      await press(await center(rest.id), 0)
      await waitFor(`!document.querySelector('.blk-editor .blk-selected')`, 3000)
    }

    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    /** 블록 메뉴(`Mod+/`) › 위 항목 › 아래 항목(글이 `want` 로 시작). */
    const menuPick = async (top, want) => {
      await key('/', MOD)
      if (!(await waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement)`, 10000))) return 'menu'
      const spot = (selector, text) => evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})]
          .find((x) => { const t = x.textContent.replace('✓', '').trim(); return t.startsWith(${JSON.stringify(text)}) || t.endsWith(${JSON.stringify(text)}) })
        if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      const parent = await spot(`${MENU} .blk-menu-item`, top)
      if (parent === null) return 'top'
      await click(parent.x, parent.y)
      const SUB = `[role="menu"][aria-label="${top}"]`
      if (!(await waitFor(`!!document.querySelector(${JSON.stringify(SUB)})`, 10000))) return 'submenu'
      await sleep(200)
      const child = await spot(`${SUB} .blk-menu-item`, want)
      if (child === null) return await evaluate(`[...document.querySelectorAll(${JSON.stringify(`${SUB} .blk-menu-item`)})].map((x) => x.textContent).join(',')`)
      await move(child.x, child.y)
      await sleep(150)
      await click(child.x, child.y)
      return (await waitFor(`!document.querySelector('${MENU}')`, 10000)) ? 'ok' : 'open'
    }

    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── ① 더하기 · 빼기 · 지우기 ──
      const p = ['가', '나', '다', '라', '마', '바', '사'].map((n) => blk(n))
      const flat = await newPage(`NS-1 ${stamp}`)
      await saveBody(flat, { blocks: p })
      await open(flat, p[6].id)
      const ALL = '가 나 다 라 마 바 사'

      await click((await center(p[0].id)).x, (await center(p[0].id)).y)
      await pick(p[1])
      check('★ 캐럿이 있던 블록은 더해지지 않는다 — 누른 것 하나만', (await picked()) === '나', await picked())
      await pick(p[3], p[5])
      check('★ 셋을 떨어뜨려 고른다 — 칠이 셋에만', (await picked()) === '나 라 바', await picked())
      check('★ 글자 선택이 비치지 않고 · 편집기에 포커스 · 수를 읽어 준다',
        (await evaluate(`document.querySelector('.blk-editor').classList.contains('ProseMirror-hideselection') && document.activeElement?.classList.contains('blk-editor')`)) &&
          (await waitFor(`[...document.querySelectorAll('section[aria-label="본문"] p[role="status"].sr-only')].some((e) => e.textContent === '블록 3개 선택됨')`, 3000)))
      await snap('ns1-picked.png')
      if (photos !== '') {
        await setDark(true)
        await snap('ns1-picked-dark.png')
        await setDark(false)
      }
      await pick(p[3])
      check('★ 고른 것을 다시 누르면 빠진다', (await picked()) === '나 바', await picked())
      await pick(p[3])
      await key('Backspace')
      check('★ 지우면 고른 것만 — 사이의 블록은 그대로', await becomes('가 다 마 사'), await shape())
      await key('z', MOD)
      check('★ 실행 취소 한 번으로 돌아온다', await becomes(ALL), await shape())

      // ── ② 복제 · 모으기 ──
      await pick(p[0], p[2])
      await key('d', MOD)
      check('★ Mod+D — 사본이 저마다 원본 바로 아래', await becomes('가 가 나 다 다 라 마 바 사'), await shape())
      check('★ 사본들만 고른 채', (await evaluate(`[...document.querySelector('.blk-editor > .blk-group').children].map((c) => (c.classList.contains('blk-selected') ? 1 : 0)).join('')`)) === '010010000')
      await key('z', MOD)
      check('되돌린다', await becomes(ALL), await shape())
      await drop(p[6])

      await pick(p[0], p[2])
      await key('ArrowDown', MOD | SHIFT)
      check('★ Mod+Shift+↓ — 끝 블록의 다음 블록 뒤에 모인다', await becomes('나 라 가 다 마 바 사'), await shape())
      check('모인 둘이 고른 채', (await picked()) === '가 다', await picked())
      await key('z', MOD)
      check('되돌린다', await becomes(ALL), await shape())
      await drop(p[6])

      // ── ③ 블록 메뉴 — 변환 · 색 ──
      await pick(p[1], p[4])
      const turned = await menuPick('변환', '할 일')
      check('★ 블록 메뉴 › 변환 — 고른 둘만 할 일', turned === 'ok' && (await waitFor(`document.querySelectorAll('.blk-editor .blk-to_do').length === 2`, 5000)) &&
        JSON.stringify((await typesNow()).map((t) => t === 'to_do')) === JSON.stringify([false, true, false, false, true, false, false]), `${turned} ${JSON.stringify(await typesNow())}`)
      check('바꾼 뒤에도 떨어진 채', (await picked()) === '나 마', await picked())
      // 할 일의 체크 상자를 떨어진 블록 누르기로 눌러도 체크되지 않는다
      await drop(p[6])
      const box = await evaluate(`(() => { const r = document.querySelector('${ROW(p[1].id)} input[type="checkbox"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await press(box, PICK)
      check('★ 체크 상자를 눌러도 체크되지 않고 블록이 골라진다', (await picked()) === '나' && (await evaluate(`!document.querySelector('${ROW(p[1].id)} input[type="checkbox"]').checked`)), await picked())
      await pick(p[3])
      const colored = await menuPick('색', '빨강')
      const colors = await evaluate(`[...document.querySelector('.blk-editor > .blk-group').children].map((c) => (c.innerHTML.includes('red') ? 1 : 0)).join('')`)
      check('★ 블록 메뉴 › 색 — 고른 둘만', colored === 'ok' && colors === '0101000', `${colored} · ${colors}`)
      await key('z', MOD)
      await key('z', MOD)
      await drop(p[6])

      // ── ④ Shift 는 전과 같다 ──
      await pick(p[5], p[1])
      check('전제 — 바 · 나(마지막에 누른 것은 나)', (await picked()) === '나 바', await picked())
      await press(await center(p[3].id), SHIFT)
      check('★ Shift+클릭 — 마지막에 누른 블록에서 이어진 범위로 새로', (await picked()) === '나 다 라', await picked())

      // ── 그냥 클릭 = 풀고 캐럿 ──
      for (const [what, i] of [['안 고른 블록', 4], ['마지막에 누른 고른 블록', 2], ['먼저 고른 블록', 0]]) {
        await drop(p[6])
        await pick(p[0], p[2])
        await drop(p[i])
        await send('Input.insertText', { text: 'x' })
        await sleep(150)
        const words = ((await shape()) ?? '').split(' ')
        check(`★ ${what}을 그냥 클릭하면 선택이 풀리고 캐럿이 거기 선다 — 이어서 친 글자가 그 블록에만 들어간다`,
          (await picked()) === '' && words[i]?.includes('x') && words.map((w) => w.replace('x', '')).join(' ') === ALL, `${await picked()} · ${await shape()}`)
        await key('Backspace')
        check('친 글자를 지운다', await becomes(ALL), await shape())
      }

      // ── ⑤ 잘라내 다른 자리에 붙이기 ──
      await open(flat, p[6].id)
      await pick(p[0], p[2])
      await evaluate(`window.__ns = null; window.addEventListener('cut', (e) => { window.__ns = Object.fromEntries([...e.clipboardData.types].map((t) => [t, e.clipboardData.getData(t)])) }, { once: true })`)
      const cutKey = { key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, nativeVirtualKeyCode: 88, modifiers: MOD }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...cutKey, commands: ['cut'] })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...cutKey })
      const cutOk = await becomes('나 라 마 바 사')
      const clip = await evaluate(`window.__ns`)
      check('★ 잘라내기 — 고른 것만 빠지고 클립보드에도 둘만', cutOk && clip?.['text/plain'] === '가\n다', `${await shape()} · ${JSON.stringify(clip?.['text/plain'])}`)
      const last = await center(p[6].id)
      await click(last.x, last.y)
      await key('End')
      await sleep(150)
      await evaluate(`(() => { const dt = new DataTransfer(); for (const [t, v] of Object.entries(window.__ns)) dt.setData(t, v)
        document.querySelector('.blk-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })()`)
      // 캐럿이 든 블록 끝에 붙이면 첫 줄은 그 블록에 이어지고 다음 줄은 새 블록이다(전부터의 붙여넣기)
      check('★ 다른 자리에 붙는다', await becomes('나 라 마 바 사가 다'), await shape())

      // ── ⑥ 핸들로 끌기 ──
      const drags = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ'].map((n) => blk(n))
      const dragPage = await newPage(`NS-1 끌기 ${stamp}`)
      await saveBody(dragPage, { blocks: drags })
      await open(dragPage, drags[4].id)
      await pick(drags[0], drags[3])
      const to = await line(drags[1].id)
      await drag(drags[3].id, to.x + 8, to.y + to.h * 0.75)
      check('★ 고른 것의 핸들을 끌면 모두 딸려 가 차례대로 모인다', await becomes('ㄴ ㄱ ㄹ ㄷ ㅁ'), await shape())
      check('모인 둘이 고른 채', (await picked()) === 'ㄱ ㄹ', await picked())

      // ── ⑦ 그림 · 하위 페이지 · 링크를 눌러도 열리지 않는다 ──
      const img = { ...blk('그림', 'image', [], { source: { type: 'external', url: `${BASE}/globe.svg` } }, ''), format: { block_width: 0.5 } }
      const linked = { ...blk('링크'), title: [{ ...textRun('바깥 링크'), text: { content: '바깥 링크', link: { url: 'https://example.com/ns1' } }, href: 'https://example.com/ns1' }] }
      const top = blk('머리')
      const atoms = await newPage(`NS-1 원자 ${stamp}`)
      await saveBody(atoms, { blocks: [top, img, linked] })
      await newPage(`NS-1 아이 ${stamp}`, atoms)
      const sub = (await readBody(atoms)).doc.blocks.at(-1)
      nameOf[sub.id] = '아이'
      await open(atoms, sub.id)
      await waitFor(`(document.querySelector('${ROW(img.id)} img')?.naturalWidth ?? 0) > 0`, 10000)
      const imgAt = await evaluate(`(() => { const r = document.querySelector('${ROW(img.id)} img').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      await press(imgAt, 0)
      await press(imgAt, 0, send, 2)
      const opened = await waitFor(`!!document.querySelector('[data-testid="image-viewer"]')`, 5000)
      check('전제 — 두 번 누르면 크게 보기가 선다', opened)
      await key('Escape')
      await waitFor(`!document.querySelector('[data-testid="image-viewer"]')`, 5000)
      await open(atoms, sub.id)
      await pick(top)
      await press(imgAt, PICK)
      await press(imgAt, PICK, send, 2)
      await sleep(500)
      check('★ 그림을 눌러도 크게 보기가 서지 않는다', await evaluate(`!document.querySelector('[data-testid="image-viewer"]')`))
      await press(imgAt, PICK)
      const where = await evaluate(`location.pathname`)
      const subAt = await evaluate(`(() => { const r = document.querySelector('${ROW(sub.id)} .blk-page-link').getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 } })()`)
      await press(subAt, PICK)
      await sleep(800)
      check('★ 하위 페이지를 눌러도 열리지 않고 골라진다', (await evaluate(`location.pathname`)) === where && (await picked()) === '머리 그림 아이', `${await evaluate('location.pathname')} · ${await picked()}`)
      const linkAt = await evaluate(`(() => { const r = document.querySelector('${ROW(linked.id)} a').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      const tabs = () => send('Target.getTargets').then((r) => r.targetInfos.filter((t) => t.type === 'page').length)
      const before = await tabs()
      await press(linkAt, PICK)
      await sleep(800)
      check('★ 글 속 링크를 눌러도 열리지 않는다', (await evaluate(`location.pathname`)) === where && (await tabs()) === before && (await picked()).includes('링크'), await picked())

      // ── ⑧ 컬럼 · 토글 ──
      const a = blk('왼')
      const b = blk('오1')
      const c = blk('오2')
      const col = (children) => ({ id: randomUUID(), type: 'column', title: [], properties: {}, format: {}, children })
      const kid1 = blk('자1')
      const kid2 = blk('자2')
      const parent = blk('토글', 'toggle', [kid1, kid2])
      const head = blk('위')
      const cols = await newPage(`NS-1 컬럼 ${stamp}`)
      await saveBody(cols, { blocks: [head, { id: randomUUID(), type: 'column_list', title: [], properties: {}, format: {}, children: [col([a]), col([b, c])] }, parent] })
      await open(cols, kid2.id)
      await pick(head, c)
      check('★ 컬럼 안의 블록 — 그 블록만', (await picked()) === '위 오2', await picked())
      await pick(c, head)
      await pick(kid1, head)
      check('토글의 자식을 고른다', (await picked()) === '위 자1', await picked())
      await pick(parent)
      check('★ 부모를 누르면 부모가 들어오고 자식은 빠진다', (await picked()) === '위 토글', await picked())
      await pick(kid2)
      check('★ 고른 것의 자손을 누르면 그 루트가 빠진다', (await picked()) === '위', await picked())

      // ── ⑨ 다른 탭에서 고른 것 하나를 지운다 ──
      const two = ['A', 'B', 'C', 'D', 'E'].map((n) => blk(n))
      const shared = await newPage(`NS-1 두 탭 ${stamp}`)
      await saveBody(shared, { blocks: two })
      await open(shared, two[4].id)
      await pick(two[0], two[2], two[4])
      const other = await openTab(`${BASE}/w/${workspaceId}/${shared}`)
      try {
        await other.waitFor(`!!document.querySelector('${ROW(two[4].id)}') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
        await sleep(800)
        await press(await center(two[2].id, other.evaluate), PICK, other.send)
        const back = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 }
        await other.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...back })
        await other.send('Input.dispatchKeyEvent', { type: 'keyUp', ...back })
        await other.waitFor(`!document.querySelector('${ROW(two[2].id)}')`, 10000)
      } finally {
        await other.close()
      }
      await waitFor(`!document.querySelector('${ROW(two[2].id)}')`, 10000)
      await sleep(300)
      check('★ 그것만 빠지고 나머지 둘은 고른 채', (await picked()) === 'A E', await picked())
      await key('Backspace')
      check('★ 이어서 지워도 사이의 블록은 그대로', await becomes('B D'), await shape())
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined)
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
