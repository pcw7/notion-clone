import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const { authed, BASE, check, evaluate, move, rect, saveBody, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('디자인 — 블록 손잡이 (디자인-4b)')) { try {
    // 손잡이가 노션 앱 실측과 같다 — `+` 24×24 와 끌기 18×24 가 붙어 있다 · 둥글기 4px · 아이콘 20px rgb(173, 169, 163) · 끌기의 오른쪽 끝이
    // 문단 글자보다 18px 왼쪽 · 위는 첫 줄과 같은 선(제목은 첫 줄의 가운데) · 마우스를 올리면 따뜻한 회색 5% · 오른쪽 컬럼 블록의 손잡이는 폭 손잡이와
    // 겹치지 않는다.
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const stamp = Date.now().toString(36)
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `손잡이 ${stamp}` }) })).json()).page.id
    const blk = (id, type, words, children = []) => ({ id, type, title: words === '' ? [] : [textRun(words)], properties: {}, format: {}, children })
    const id = { p: randomUUID(), h: randomUUID(), list: randomUUID(), left: randomUUID(), right: randomUUID(), l: randomUUID(), r: randomUUID() }
    await saveBody(page, { blocks: [
      blk(id.p, 'paragraph', '손잡이 문단'),
      blk(id.h, 'heading_1', '손잡이 제목'),
      blk(id.list, 'column_list', '', [blk(id.left, 'column', '', [blk(id.l, 'paragraph', '왼쪽')]), blk(id.right, 'column', '', [blk(id.r, 'paragraph', '오른쪽')])]),
    ] })
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-block-id="${id.r}"]') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
      const rowOf = (bid) => rect(`[data-block-id="${bid}"] > *:first-child`)
      const gripIn = (bid) => `(() => { const g = document.querySelector('.blk-gutter-grip')?.getBoundingClientRect(); const b = document.querySelector('[data-block-id="${bid}"] > *:first-child')?.getBoundingClientRect()
          return !!g && !!b && g.top >= b.top - 1 && g.bottom <= b.bottom + 1 })()`
      // 첫 줄의 위 · 높이 — 블록 요소의 위 + 안쪽 여백 · 줄 높이
      const lineOf = (bid) => `(() => { const b = document.querySelector('[data-block-id="${bid}"] > *:first-child'); const c = getComputedStyle(b)
          return { top: b.getBoundingClientRect().top + parseFloat(c.paddingTop), height: parseFloat(c.lineHeight) } })()`

      const p = await rowOf(id.p)
      await move(p.x + 30, p.y + p.h / 2)
      await waitFor(gripIn(id.p), 3000)
      const g = await evaluate(`(() => {
          const grip = document.querySelector('.blk-gutter-grip')
          const plus = document.querySelector('.blk-gutter-button:not(.blk-gutter-grip)')
          const gr = grip.getBoundingClientRect(), pr = plus.getBoundingClientRect()
          const row = document.querySelector('[data-block-id="${id.p}"] > *:first-child')
          const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT); const n = walk.nextNode(); const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, 1)
          const line = ${lineOf(id.p)}
          const svg = grip.querySelector('svg')
          return {
            size: [Math.round(pr.width), Math.round(pr.height), Math.round(gr.width), Math.round(gr.height)].join(' '),
            touch: Math.round(gr.left - pr.right),
            look: [getComputedStyle(grip).borderRadius, getComputedStyle(grip).color, svg ? Math.round(svg.getBoundingClientRect().width) : null].join(' '),
            fromText: Math.round(r.getBoundingClientRect().left - gr.right),
            fromLine: Math.round(gr.top - line.top),
          }
        })()`)
      check('★ 손잡이 — + 24×24 와 끌기 18×24 가 붙는다 · 둥글기 4px · 아이콘 20px rgb(173, 169, 163)',
        g.size === '24 24 18 24' && g.touch === 0 && g.look === '4px rgb(173, 169, 163) 20', JSON.stringify(g))
      check('★ 끌기의 오른쪽 끝은 문단 글자보다 18px 왼쪽 · 위는 첫 줄과 같은 선', Math.abs(g.fromText - 18) <= 1 && Math.abs(g.fromLine) <= 1, JSON.stringify(g))

      const gr = await rect('.blk-gutter-grip')
      await move(gr.x + gr.w / 2, gr.y + gr.h / 2)
      const warm = await waitFor(`getComputedStyle(document.querySelector('.blk-gutter-grip')).backgroundColor === 'rgba(33, 27, 23, 0.05)'`, 2000)

      const h = await rowOf(id.h)
      await move(h.x + 30, h.y + h.h / 2)
      await waitFor(gripIn(id.h), 3000)
      const headCenter = await evaluate(`(() => { const g = document.querySelector('.blk-gutter-grip').getBoundingClientRect(); const line = ${lineOf(id.h)}
          return Math.round((g.top + g.height / 2) - (line.top + line.height / 2)) })()`)

      const r = await rowOf(id.r)
      await move(r.x + 30, r.y + r.h / 2)
      await waitFor(gripIn(id.r), 3000)
      const clear = await evaluate(`(() => {
          const plus = document.querySelector('.blk-gutter-button:not(.blk-gutter-grip)').getBoundingClientRect()
          const resize = document.querySelector('[data-block-id="${id.right}"] > .blk-column-resize')?.getBoundingClientRect()
          const leftRow = document.querySelector('[data-block-id="${id.l}"] > *:first-child').getBoundingClientRect()
          return { resize: !!resize, fromResize: resize ? Math.round(plus.left - resize.right) : null, fromLeftColumn: Math.round(plus.left - leftRow.right) }
        })()`)
      check('★ 마우스를 올리면 따뜻한 회색 5% · 제목에서는 첫 줄의 가운데 · 오른쪽 컬럼 블록의 손잡이는 폭 손잡이 · 왼쪽 컬럼과 겹치지 않는다',
        warm && Math.abs(headCenter) <= 1 && clear.resize && clear.fromResize >= 0 && clear.fromLeftColumn >= 0, JSON.stringify({ warm, headCenter, clear }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
