import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const { authed, BASE, check, evaluate, saveBody, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('디자인 — 콜아웃의 자식은 상자 안 (디자인-4d)')) { try {
    // 노션처럼 콜아웃의 자식 블록은 상자 안에 서고, 자식의 글자는 콜아웃 글자와 같은 x 다. 상자(바탕 · 둥글기)는 컨테이너가 그리고 줄은 투명하다.
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const stamp = Date.now().toString(36)
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `콜아웃 자식 ${stamp}` }) })).json()).page.id
    const blk = (id, type, words, children = []) => ({ id, type, title: [textRun(words)], properties: {}, format: {}, children })
    const id = { c: randomUUID(), k: randomUUID(), after: randomUUID() }
    await saveBody(page, { blocks: [blk(id.c, 'callout', '콜아웃', [blk(id.k, 'paragraph', '자식')]), blk(id.after, 'paragraph', '뒤')] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('[data-block-id="${id.k}"]') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
    const m = await evaluate(`(() => {
        const firstLeft = (root) => {
          const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.textContent.trim() ? 1 : 3 })
          const n = walk.nextNode(); const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, 1); return r.getBoundingClientRect().left
        }
        const box = document.querySelector('[data-block-id="${id.c}"]')
        const line = box.querySelector(':scope > .blk-callout')
        const words = line.querySelector(':scope > .blk-text')
        const child = document.querySelector('[data-block-id="${id.k}"] > *:first-child')
        const after = document.querySelector('[data-block-id="${id.after}"] > *:first-child')
        const b = box.getBoundingClientRect(), k = child.getBoundingClientRect(), a = after.getBoundingClientRect()
        const bc = getComputedStyle(box)
        return {
          inside: k.top >= b.top && k.bottom <= b.bottom && k.left >= b.left && k.right <= b.right,
          afterOutside: a.top >= b.bottom,
          sameX: Math.round(firstLeft(child) - firstLeft(words)),
          box: [bc.backgroundColor, bc.borderTopLeftRadius].join(' '),
          line: getComputedStyle(line).backgroundColor,
        }
      })()`)
    check('★ 콜아웃의 자식은 상자 안 · 자식의 글자는 콜아웃 글자와 같은 x · 상자는 컨테이너(연회색 · 둥글기 10px) · 줄은 투명 · 뒤 블록은 상자 밖',
      m.inside && m.afterOutside && Math.abs(m.sameX) <= 1 && m.box === 'rgb(249, 248, 247) 10px' && m.line === 'rgba(0, 0, 0, 0)', JSON.stringify(m))
  } catch (thrown) { await sectionThrew(thrown) } }
}
