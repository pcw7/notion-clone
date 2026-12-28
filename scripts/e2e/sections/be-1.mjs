import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, evaluate, key, MOD, pagesUrl, saveBody, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('본문 아래 빈 자리 — 이어 쓰기 (BE-1 · F-01-09)')) { try {
    // 짧은 글은 편집기 상자가 128px 에서 끝난다 — 그 아래를 눌러도 이어 쓸 수 있어야 한다.
    const stamp = Date.now()
    const pages = []
    const make = (type, text) => ({ id: randomUUID(), type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    const open = async (name, blocks) => {
      const id = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `${name} BE-1 ${stamp}` }) })).json()).page.id
      pages.push(id)
      await saveBody(id, { blocks })
      await reopen(id, blocks.length)
      return id
    }
    const reopen = async (id, count) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${id}` })
      await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length >= ${count}`, 15000)
      await waitHydrated('section[aria-label="본문"]')
      await sleep(300)
    }
    /** 블록마다 "타입:글". */
    const shape = () => evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id] > .blk')].map((e) => (e.getAttribute('data-block-type') ?? [...e.classList].find((c) => c.startsWith('blk-')) ?? '') + ':' + e.textContent).join('|')`)
    const count = () => evaluate(`document.querySelectorAll('.blk-editor [data-block-id]').length`)
    const inEditor = () => evaluate(`document.activeElement?.classList.contains('blk-editor') === true`)
    const type = async (text) => { await send('Input.insertText', { text }); await sleep(80) }
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
      const page = await open('이어 쓰기', [make('paragraph', '첫 줄')])
      const box = await evaluate(`(() => { const r = document.querySelector('.blk-editor').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom } })()`)
      const far = { x: (box.left + box.right) / 2, y: 740 }
      await click(far.x, far.y)
      await sleep(150)
      await type('이어서')
      check('★ 편집기 상자보다 한참 아래를 눌러도 새 문단에서 이어 쓴다', far.y > box.bottom + 100 && (await count()) === 2 && (await shape()).endsWith(':이어서') && (await inEditor()), `${box.bottom} · ${await shape()}`)
      await sleep(1200)
      await reopen(page, 2)
      check('★ 서버에 저장된다', (await shape()).endsWith(':이어서'), await shape())

      const empty = await open('빈 문단', [make('paragraph', '첫 줄'), make('paragraph', '')])
      await click(far.x, far.y)
      await sleep(150)
      await click(far.x, far.y)
      await sleep(150)
      await type('여기')
      check('★ 마지막이 빈 문단이면 늘리지 않고 거기에 — 거듭 눌러도', (await count()) === 2 && (await shape()).endsWith(':여기'), await shape())

      await open('구분선', [make('paragraph', '첫 줄'), make('divider', '')])
      await click(far.x, far.y)
      await sleep(150)
      await type('선 아래')
      check('★ 마지막이 구분선이어도 그 뒤에 이어 쓴다', (await count()) === 3 && (await shape()).endsWith(':선 아래'), await shape())
      await key('z', MOD)
      await sleep(100)
      await key('z', MOD)
      await sleep(150)
      check('되돌리면 만든 문단이 사라진다', (await count()) === 2, await shape())

      await open('여백', [make('paragraph', '첫 줄')])
      await click(box.right + 60, far.y)
      await sleep(200)
      check('★ 본문 칸 옆의 여백을 누른 것은 만들지 않는다', (await count()) === 1 && !(await inEditor()), await shape())

      // 손가락 — 끌어 고르기는 하지 않지만 누르기는 같다
      await open('손가락', [make('paragraph', '첫 줄')])
      await send('Emulation.setTouchEmulationEnabled', { enabled: true })
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: far.x, y: far.y }] })
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      const touched = await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length === 2`, 5000)
      await type('손가락으로')
      check('★ 손가락으로 눌러도 이어 쓴다', touched && (await shape()).endsWith(':손가락으로') && (await inEditor()), await shape())
      await send('Emulation.setTouchEmulationEnabled', { enabled: false })

      await fetch(`${pagesUrl}/${empty}/lock`, { method: 'PUT', headers: authed })
      await reopen(empty, 2)
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false'`, 10000)
      await click(far.x, far.y)
      await sleep(300)
      check('★ 잠긴 페이지에서는 만들지 않는다', (await count()) === 2, await shape())
    } finally {
      await send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      for (const id of pages) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
