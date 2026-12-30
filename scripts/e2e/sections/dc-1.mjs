import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, evaluate, key, line, MOD, move, readBody, rect, saveBody, sectionIf, sectionThrew, send, setDark, SHIFT, snap, textRun,
    typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('Alt 끌기 복제 (DC-1 · F-01-08)')) { try {
    // 정본 [보강 DC-1]. 진짜 포인터(CDP)의 modifiers 1 이 Alt 다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now().toString(36)
    const made = []
    const blk = (id, type, text, children = []) => ({ id, type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children })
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
      await sleep(300)
    }
    /** 문단 셋(가 · 나 · 다) · 자식이 있는 토글 · 끝 — 장면마다 새 페이지. */
    const fixture = async (name) => {
      const ids = Object.fromEntries(['a', 'b', 'c', 't', 'tc', 'tail'].map((k) => [k, randomUUID()]))
      const page = await newPage(`DC-1 ${name} ${stamp}`)
      await saveBody(page, { blocks: [
        blk(ids.a, 'paragraph', '가'), blk(ids.b, 'paragraph', '나'), blk(ids.c, 'paragraph', '다'),
        blk(ids.t, 'toggle', '토글', [blk(ids.tc, 'paragraph', '자식')]), blk(ids.tail, 'paragraph', '끝'),
      ] })
      await open(page, ids.tail)
      return { page, ids }
    }
    const word = (b) => b.title[0]?.text?.content ?? b.title[0]?.plain_text ?? b.type
    const shapeOf = (blocks) => blocks.map((b) => (b.children.length === 0 ? word(b) : [word(b), shapeOf(b.children)]))
    const flat = (blocks) => blocks.flatMap((b) => [b.id, ...flat(b.children)])
    const START = ['가', '나', '다', ['토글', ['자식']], '끝']
    /** 협업 서버의 저장은 조금 늦다 — 그 모양이 될 때까지 읽는다. */
    const saved = async (page, expected) => {
      let got = null
      for (let i = 0; i < 60; i += 1) {
        const blocks = (await readBody(page)).doc.blocks
        got = { shape: shapeOf(blocks), ids: flat(blocks), blocks }
        if (JSON.stringify(got.shape) === JSON.stringify(expected)) return { ok: true, ...got }
        await sleep(200)
      }
      return { ok: false, ...got }
    }

    const mouse = (type, x, y, alt, buttons) =>
      send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && buttons === 0 ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, modifiers: alt ? 1 : 0 })
    const altKey = (type) => send('Input.dispatchKeyEvent', { type, key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, nativeVirtualKeyCode: 18, modifiers: type === 'keyUp' ? 0 : 1 })
    const gripAt = async (id) => {
      const l = await line(id)
      await move(l.x + 30, l.y + l.h / 2)
      await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000)
      await sleep(80)
      const g = await rect('.blk-gutter-grip')
      return [g.x + g.w / 2, g.y + g.h / 2]
    }
    const grab = async (id, alt) => {
      const [x, y] = await gripAt(id)
      await move(x, y)
      await mouse('mousePressed', x, y, alt, 1)
      await mouse('mouseMoved', x + 12, y + 12, alt, 1)
    }
    /** 그 줄의 위 절반 · 아래 절반 · 오른쪽 옆 구역. */
    const spot = async (id, where) => {
      const l = await line(id)
      if (where === 'side') return [l.x + l.w - 10, l.y + l.h / 2]
      return [l.x + 8, l.y + l.h * (where === 'before' ? 0.25 : 0.75)]
    }
    const drop = async (from, to, where, alt) => {
      await grab(from, alt)
      const [x, y] = await spot(to, where)
      await mouse('mouseMoved', x, y, alt, 1)
      await sleep(60)
      await mouse('mouseReleased', x, y, alt, 0)
      await sleep(200)
    }
    const look = () => evaluate(`(() => {
        const frame = document.querySelector('[data-dragging="true"]')
        const sel = document.querySelector('.blk-editor .blk-selected')
        const grip = document.querySelector('.blk-gutter-grip')
        return { copy: !!frame?.hasAttribute('data-drag-copy'), opacity: sel ? getComputedStyle(sel).opacity : null, cursor: grip ? getComputedStyle(grip).cursor : null, guide: !!document.querySelector('.blk-drop-guide') }
      })()`)
    const isCopyLook = (s) => s.copy && s.opacity === '1' && s.cursor === 'copy' && s.guide
    const isMoveLook = (s) => !s.copy && s.opacity === '0.4' && s.cursor === 'grabbing' && s.guide

    try {
      // ── ① Alt 로 끌면 복제 · Alt 없이 끌면 옮기기 ───────────────────────
      const one = await fixture('복제')
      await gripAt(one.ids.a)
      const title = await evaluate(`document.querySelector('.blk-gutter-grip').title`)
      check('핸들의 도움말이 Alt(⌥) 끌기를 말한다', /(Alt|⌥) 를 누르고 끌면 복제/.test(title), title)
      await grab(one.ids.a, true)
      const [x1, y1] = await spot(one.ids.c, 'after')
      await mouse('mouseMoved', x1, y1, true, 1)
      await sleep(100)
      const during = await look()
      check('★ Alt 로 끄는 동안 — 프레임에 data-drag-copy · 원본은 흐리지 않고 · 커서 copy', isCopyLook(during), JSON.stringify(during))
      await snap('dc1-dragging.png')
      await mouse('mouseReleased', x1, y1, true, 0)
      const copied = await saved(one.page, ['가', '나', '다', '가', ['토글', ['자식']], '끝'])
      check('★ Alt 로 끌면 원본이 남고 사본이 놓은 자리에 선다(사본은 새 id)',
        copied.ok && copied.ids[0] === one.ids.a && copied.ids[3] !== one.ids.a && new Set(copied.ids).size === copied.ids.length, JSON.stringify(copied.shape))
      check('사본이 블록 선택으로 남는다 · 끌기 표시는 걷힌다',
        await evaluate(`JSON.stringify([...document.querySelectorAll('.blk-selected')].map((e) => e.getAttribute('data-block-id'))) === ${JSON.stringify(JSON.stringify([copied.ids[3]]))} && !document.querySelector('[data-dragging], [data-drag-copy]')`))
      await snap('dc1-dropped.png')
      await open(one.page, one.ids.tail)
      check('★ 새로 읽어도 그대로다', (await evaluate(`document.querySelectorAll('.blk-editor [data-block-id]').length`)) === 7)

      const two = await fixture('되돌리기')
      await drop(two.ids.a, two.ids.c, 'after', true)
      const before = await saved(two.page, ['가', '나', '다', '가', ['토글', ['자식']], '끝'])
      await key('z', MOD)
      const undone = await saved(two.page, START)
      check('★ 되돌리기 한 번에 사본이 사라진다', before.ok && undone.ok, JSON.stringify(undone.shape))
      await drop(two.ids.a, two.ids.c, 'after', false)
      const moved = await saved(two.page, ['나', '다', '가', ['토글', ['자식']], '끝'])
      check('★ Alt 없이 같은 자리로 끌면 옮겨진다', moved.ok && moved.ids[2] === two.ids.a, JSON.stringify(moved.shape))

      // ── ② 끄는 중에 Alt 를 눌렀다 뗀다 ──────────────────────────────────
      const three = await fixture('눌렀다 떼기')
      await evaluate(`window.__alt = []; for (const t of ['keydown', 'keyup']) window.addEventListener(t, (e) => { if (e.key === 'Alt') window.__alt.push(e.defaultPrevented) })`)
      await grab(three.ids.a, false)
      const [x3, y3] = await spot(three.ids.c, 'after')
      await mouse('mouseMoved', x3, y3, false, 1)
      await sleep(100)
      const first = await look()
      await altKey('rawKeyDown')
      await sleep(100)
      const pressed = await look()
      await altKey('keyUp')
      await sleep(100)
      const released = await look()
      check('★ 포인터가 가만히 있어도 Alt 를 누르면 복사 모양 · 떼면 옮기기 모양',
        isMoveLook(first) && isCopyLook(pressed) && isMoveLook(released), JSON.stringify({ first, pressed, released }))
      const prevented = await evaluate('window.__alt')
      check('끄는 동안의 Alt 는 누름 · 뗌 모두 preventDefault 다(윈도우 크롬의 메뉴로 가지 않게)', JSON.stringify(prevented) === '[true,true]', JSON.stringify(prevented))
      await altKey('rawKeyDown')
      await altKey('keyUp')
      await mouse('mouseReleased', x3, y3, false, 0)
      const threeMoved = await saved(three.page, ['나', '다', '가', ['토글', ['자식']], '끝'])
      check('★ 뗀 채 놓으면 옮겨진다', threeMoved.ok, JSON.stringify(threeMoved.shape))
      await evaluate('window.__alt = []')
      await altKey('rawKeyDown')
      await altKey('keyUp')
      const after = await evaluate('window.__alt')
      check('끌기가 끝나면 Alt 를 더 듣지 않는다', JSON.stringify(after) === '[false,false]', JSON.stringify(after))

      // 보통의 손놀림 — Alt 를 누른 채 끌고, 손을 먼저 놓고, Alt 를 나중에 뗀다
      await evaluate('window.__alt = []')
      await altKey('rawKeyDown')
      await grab(three.ids.b, true)
      const [x3b, y3b] = await spot(three.ids.c, 'after')
      await mouse('mouseMoved', x3b, y3b, true, 1)
      await mouse('mouseReleased', x3b, y3b, true, 0)
      await altKey('keyUp')
      await altKey('rawKeyDown')
      await altKey('keyUp')
      const late = await evaluate('window.__alt')
      check('★ 손을 놓은 뒤에 떼는 Alt 도 먹고, 그다음부터는 듣지 않는다', JSON.stringify(late) === '[false,true,false,false]', JSON.stringify(late))
      const threeCopied = await saved(three.page, ['나', '다', '나', '가', ['토글', ['자식']], '끝'])
      check('그렇게 놓아도 복제된다', threeCopied.ok, JSON.stringify(threeCopied.shape))

      // 끌지 않은 Alt+클릭은 메뉴
      const [gx, gy] = await gripAt(three.ids.b)
      await move(gx, gy)
      await mouse('mousePressed', gx, gy, true, 1)
      await mouse('mouseReleased', gx, gy, true, 0)
      check('끌지 않은 Alt+클릭은 지금처럼 메뉴를 연다', await waitFor(`!!document.querySelector('.blk-menu')`, 8000))
      await key('Escape')

      // ── ③ 원본 바로 뒤 · 자식이 있는 블록 · 여러 블록 · 옆(컬럼) ────────
      const four = await fixture('바로 뒤')
      await drop(four.ids.a, four.ids.a, 'after', true)
      const inPlace = await saved(four.page, ['가', '가', '나', '다', ['토글', ['자식']], '끝'])
      check('★ 원본 바로 뒤에 놓으면 제자리 복제', inPlace.ok, JSON.stringify(inPlace.shape))

      const five = await fixture('자식')
      await drop(five.ids.t, five.ids.b, 'before', true)
      const subtree = await saved(five.page, ['가', ['토글', ['자식']], '나', '다', ['토글', ['자식']], '끝'])
      check('★ 자식이 있는 블록은 자식까지 새 id 로 복제한다', subtree.ok && new Set(subtree.ids).size === subtree.ids.length && subtree.ids.includes(five.ids.tc), JSON.stringify(subtree.shape))

      const six = await fixture('여러 블록')
      const a = await line(six.ids.a)
      await move(a.x + 8, a.y + a.h / 2)
      await mouse('mousePressed', a.x + 8, a.y + a.h / 2, false, 1)
      await mouse('mouseReleased', a.x + 8, a.y + a.h / 2, false, 0)
      await waitFor(`document.activeElement?.classList.contains('ProseMirror')`, 5000)
      await key('Escape')
      await key('ArrowDown', SHIFT)
      check('전제 — 두 블록이 선택됐다', await waitFor(`document.querySelectorAll('.blk-selected').length === 2`, 5000))
      await drop(six.ids.a, six.ids.tail, 'before', true)
      const many = await saved(six.page, ['가', '나', '다', ['토글', ['자식']], '가', '나', '끝'])
      check('★ 여러 블록을 고른 채 Alt 로 끌면 차례를 지켜 모두 복제한다', many.ok, JSON.stringify(many.shape))

      const seven = await fixture('컬럼')
      await drop(seven.ids.a, seven.ids.a, 'side', true)
      const column = (children) => ['column', children]
      const columns = await saved(seven.page, [['column_list', [column(['가']), column(['가'])]], '나', '다', ['토글', ['자식']], '끝'])
      check('★ 옆에 놓으면 컬럼으로 — 원본 자신의 옆에도', columns.ok && new Set(columns.ids).size === columns.ids.length, JSON.stringify(columns.shape))

      // ── ④ 하위 페이지는 거절 ────────────────────────────────────────────
      const eight = await newPage(`DC-1 하위 ${stamp}`)
      const plain = randomUUID()
      await saveBody(eight, { blocks: [blk(plain, 'paragraph', '글')] })
      await newPage(`DC-1 아이 ${stamp}`, eight)
      const had = (await readBody(eight)).doc.blocks
      const sub = had.find((b) => b.type === 'page')
      check('전제 — 본문에 하위 페이지 블록이 있다', sub !== undefined, JSON.stringify(shapeOf(had)))
      await open(eight, sub.id)
      await drop(sub.id, plain, 'before', true)
      const notice = await waitFor(`[...document.querySelectorAll('[role="alert"]')].some((e) => e.textContent.includes('하위 페이지나 데이터베이스'))`, 5000)
      await sleep(1000)
      const kept = (await readBody(eight)).doc.blocks
      check('★ 하위 페이지가 든 블록은 거절 알림이 뜨고 문서가 그대로다(옮기지도 않는다)', notice && JSON.stringify(flat(kept)) === JSON.stringify(flat(had)), JSON.stringify(shapeOf(kept)))

      // ── ⑤ Esc · 포커스 ──────────────────────────────────────────────────
      const nine = await fixture('취소')
      const b = await line(nine.ids.b)
      await move(b.x + 8, b.y + b.h / 2)
      await mouse('mousePressed', b.x + 8, b.y + b.h / 2, false, 1)
      await mouse('mouseReleased', b.x + 8, b.y + b.h / 2, false, 0)
      await waitFor(`document.activeElement?.classList.contains('ProseMirror')`, 5000)
      await grab(nine.ids.a, true)
      const [x9, y9] = await spot(nine.ids.c, 'after')
      await mouse('mouseMoved', x9, y9, true, 1)
      await key('Escape')
      await mouse('mouseReleased', x9, y9, true, 0)
      await sleep(800)
      const cancelled = await saved(nine.page, START)
      check('★ 끄는 중 Esc 는 아무것도 하지 않는다', cancelled.ok && !(await evaluate(`!!document.querySelector('[data-drag-copy], .blk-drop-guide')`)), JSON.stringify(cancelled.shape))
      const focused = await evaluate(`!!document.activeElement?.closest('.blk-editor')`)
      await key('Enter')
      await typeText('!')
      let typed = false
      for (let i = 0; i < 40 && !typed; i += 1) {
        typed = JSON.stringify((await readBody(nine.page)).doc.blocks.map((x) => x.title)).includes('!')
        if (!typed) await sleep(200)
      }
      check('★ …포커스가 편집기에 남아 뒤에 친 글자가 들어간다', focused && typed, JSON.stringify({ focused, typed }))

      // ── ⑥ 어두운 테마 사진 ─────────────────────────────────────────────
      const ten = await fixture('어두운')
      await setDark(true)
      await sleep(500)
      await grab(ten.ids.a, true)
      const [xt, yt] = await spot(ten.ids.c, 'after')
      await mouse('mouseMoved', xt, yt, true, 1)
      await sleep(200)
      check('어두운 테마에서도 복사 모양', isCopyLook(await look()))
      await snap('dc1-dark.png')
      await key('Escape')
      await mouse('mouseReleased', xt, yt, true, 0)
    } finally {
      await setDark(false).catch(() => undefined)
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
