import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { authed, BASE, block, check, evaluate, line, readBody, saveBody, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('파일 드롭 가이드 (FD-1 · F-01-15)')) { try {
    // 파일을 끌면 블록 끌기와 같은 파란 가이드가 서고(.blk-drop-guide) 놓으면 그 자리에 들어간다 — 첫 블록 앞도 된다. PM 기본 dropCursor 는 파일 끌기에
    // 그리지 않는다(텍스트 끌기에는 그대로) · 편집기 밖으로 나가면 지운다 · 잠긴 페이지는 가이드가 없다. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now().toString(36)
    const made = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `파일 드롭 가이드 ${stamp}` }) })
    const page = (await made.json()).page.id
    const [p1, p2, p3] = [randomUUID(), randomUUID(), randomUUID()]
    await saveBody(page, { blocks: [block(p1, 'paragraph', '첫째'), block(p2, 'paragraph', '둘째'), block(p3, 'paragraph', '셋째')] })
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const fire = (type, x, y, kind = 'png') => evaluate(`(() => {
        const dt = new DataTransfer()
        if (${JSON.stringify(kind)} === 'png') {
          const bytes = Uint8Array.from(atob(${JSON.stringify(PNG)}), (c) => c.charCodeAt(0))
          dt.items.add(new File([bytes], '드롭.png', { type: 'image/png' }))
        } else if (${JSON.stringify(kind)} === 'txt') dt.items.add(new File(['hello'], '메모.txt', { type: 'text/plain' }))
        else dt.setData('text/plain', '글자')
        document.querySelector('.blk-editor').dispatchEvent(new DragEvent(${JSON.stringify(type)}, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y} }))
      })()`)
    const guideRect = () => evaluate(`(() => { const g = document.querySelector('.blk-drop-guide'); if (!g) return null; const r = g.getBoundingClientRect(); return { y: r.y + r.height / 2, h: r.height, orientation: g.dataset.orientation } })()`)
    // 지연 로드된 가이드가 붙을 때까지 같은 자리에서 다시 끈다.
    const overAt = async (x, y, kind = 'png') => {
      for (let i = 0; i < 20; i += 1) {
        await fire('dragover', x, y, kind)
        await sleep(100)
        const g = await guideRect()
        if (g) return g
      }
      return null
    }
    const order = async () => (await readBody(page)).doc.blocks.map((b) => (b.id === p1 ? 'P1' : b.id === p2 ? 'P2' : b.id === p3 ? 'P3' : b.type))
    const orderIs = async (want) => {
      for (let i = 0; i < 60; i += 1) {
        if ((await order()).join(',') === want) return true
        await sleep(250)
      }
      return false
    }
    const dropCursor = () => evaluate(`!!document.querySelector('.prosemirror-dropcursor-block, .prosemirror-dropcursor-inline')`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('[data-block-id="${p3}"]')`, 15000)
    await sleep(1500)
    const l1 = await line(p1)
    const l2 = await line(p2)

    // ① 첫 블록의 위 절반 — 가이드가 첫 블록 위에 선다(블록 끌기와 같은 요소) · PM 기본 선은 없다
    const x = l1.x + 20
    const top = await overAt(x, l1.y + 3)
    check('★ 첫 블록의 위 절반에 파일을 끌면 파란 가이드가 첫 블록 위에 선다(가로 · 블록 끌기와 같은 .blk-drop-guide)',
      top !== null && top.orientation === 'horizontal' && Math.abs(top.y - l1.y) <= 3, JSON.stringify({ top, l1 }))
    check('★ 파일을 끄는 동안에는 PM 기본 dropCursor(글자 사이의 얇은 선)가 없다', (await dropCursor()) === false)

    // ② 놓기 — 가이드가 가리킨 자리(맨 앞)에 이미지가 들어간다 · 서버 저장 순서
    await fire('drop', x, l1.y + 3)
    check('★ 놓으면 이미지가 맨 앞에 들어간다 — 서버 저장 순서(image · P1 · P2 · P3) · 가이드는 사라진다',
      (await orderIs('image,P1,P2,P3')) && (await waitFor(`!document.querySelector('.blk-drop-guide')`, 3000)), (await order()).join(','))

    // ③ 가운데 블록의 아래 절반 — 그 뒤(가이드는 그 블록의 아래 경계). 이미지가 아닌 파일도 같다
    const l2b = await line(p2)
    const under = await overAt(l2b.x + 20, l2b.y + l2b.h - 3, 'txt')
    check('둘째 블록의 아래 절반에 끌면 가이드가 그 블록 아래 경계에 선다', under !== null && Math.abs(under.y - (l2b.y + l2b.h)) <= 3, JSON.stringify({ under, l2b }))
    await fire('drop', l2b.x + 20, l2b.y + l2b.h - 3, 'txt')
    check('★ 놓으면 그 블록 바로 뒤에 들어간다(이미지가 아닌 파일은 파일 블록) — image · P1 · P2 · file · P3',
      await orderIs('image,P1,P2,file,P3'), (await order()).join(','))

    // ④ 편집기 밖으로 나가면 가이드가 사라진다 · 다시 들어오면 선다
    const l3 = await line(p3)
    await overAt(l3.x + 20, l3.y + 3)
    await evaluate(`document.querySelector('.blk-editor').dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null }))`)
    check('★ 끌다가 편집기 밖으로 나가면 가이드가 사라진다', await waitFor(`!document.querySelector('.blk-drop-guide')`, 3000))
    await evaluate(`window.dispatchEvent(new DragEvent('dragend', { bubbles: true }))`)

    // ⑤ 텍스트 끌기에는 PM 기본 dropCursor 가 그대로 · 파란 가이드는 없다
    await fire('dragover', x, l3.y + 3, 'text')
    await sleep(300)
    check('텍스트를 끌 때는 기본 dropCursor 가 그대로 서고 파란 파일 가이드는 없다', (await dropCursor()) && (await guideRect()) === null)
    await fire('dragend', x, l3.y + 3, 'text')

    // ⑥ 잠긴 페이지 — 가이드가 없다
    const lockedPage = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `잠긴 파일 드롭 ${stamp}` }) })).json()
    const lp = lockedPage.page.id
    const q1 = randomUUID()
    await saveBody(lp, { blocks: [block(q1, 'paragraph', '잠긴 첫째'), block(randomUUID(), 'paragraph', '잠긴 둘째')] })
    await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${lp}/lock`, { method: 'PUT', headers: authed })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${lp}` })
    await waitFor(`!!document.querySelector('[data-block-id="${q1}"]')`, 15000)
    await sleep(1500)
    const ql = await line(q1)
    const readonly = await evaluate(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`)
    for (let i = 0; i < 6; i += 1) { await fire('dragover', ql.x + 20, ql.y + 3); await sleep(100) }
    check('★ 잠긴(읽기 전용) 페이지에서는 파일을 끌어도 가이드가 없다', readonly === true && (await guideRect()) === null, String(readonly))
    await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${lp}/lock`, { method: 'DELETE', headers: authed })
  } catch (thrown) { await sectionThrew(thrown) } }
}
