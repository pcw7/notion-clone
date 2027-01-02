import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, evaluate, key, MOD, openTab, readBody, saveBody, sectionIf, sectionThrew, send, SHIFT, snap,
    textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('고른 블록 모두를 들여쓴다 (BS-1 · F-01-08)')) { try {
    // 정본 [보강 BS-1]. 진짜 마우스 · 키(CDP) — modifiers 1 Alt · 4 Meta · 8 Shift. 스스로 데이터를 만든다(E2E_ONLY 로 홀로 돈다).
    const stamp = Date.now().toString(36)
    const PICK = (process.platform === 'darwin' ? 4 : 1) | SHIFT
    const made = []
    const blk = (name, children = []) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(name)], properties: {}, format: {}, children })
    const ROW = (id) => `.blk-editor [data-block-id="${id}"]`
    const newPage = async (title) => {
      const id = (await api('POST', '/pages', { title })).body.page.id
      made.push(id)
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
    /** 화면의 모양 — `글(자식…)`. */
    const SHAPE = `(() => { const walk = (group) => [...group.children].map((c) => {
        const head = c.firstElementChild, kids = c.querySelector(':scope > .blk-group')
        const text = head.querySelector('.blk-text')?.textContent ?? head.textContent.trim()
        return kids ? text + '(' + walk(kids) + ')' : text }).join(' ')
      const root = document.querySelector('.blk-editor > .blk-group'); return root ? walk(root) : null })()`
    const shape = (run = evaluate) => run(SHAPE)
    const becomes = async (expected, run = evaluate) => {
      for (let i = 0; i < 60; i += 1) {
        if ((await shape(run)) === expected) return true
        await sleep(100)
      }
      return false
    }
    /** 고른 블록들의 글(그 블록 자신의 줄) — 문서 차례. */
    const picked = () =>
      evaluate(`[...document.querySelectorAll('.blk-editor .blk-selected')].map((c) => c.firstElementChild.querySelector('.blk-text')?.textContent ?? c.textContent).join(' ')`)
    /** 서버에 저장된 모양. */
    const server = async (page) => {
      const walk = (list) => list.map((b) => {
        const text = (b.title ?? []).map((r) => r.text?.content ?? r.plain_text ?? '').join('')
        return b.children?.length ? `${text}(${walk(b.children)})` : text
      }).join(' ')
      return walk((await readBody(page)).doc.blocks)
    }
    const serverBecomes = async (page, expected) => {
      let got = ''
      for (let i = 0; i < 100; i += 1) {
        got = await server(page)
        if (got === expected) return true
        await sleep(150)
      }
      console.log(`    서버의 모양: ${got}`)
      return false
    }
    const center = async (id, run = evaluate) =>
      run(`(() => { const row = document.querySelector('${ROW(id)}'); row.scrollIntoView({ block: 'nearest' })
        const e = row.firstElementChild.querySelector('.blk-text') ?? row.firstElementChild; const r = e.getBoundingClientRect()
        return { x: r.x + Math.min(20, r.width / 2), y: r.y + r.height / 2 } })()`)
    const press = async (at, modifiers) => {
      const base = { x: at.x, y: at.y, button: 'left', clickCount: 1, modifiers }
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'none', buttons: 0, modifiers })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...base })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...base })
      await sleep(90)
    }
    /** 이어진 범위 — 첫 블록을 고르고(`Esc`) 끝 블록을 Shift+클릭. */
    const range = async (first, last) => {
      await press(await center(first.id), 0)
      await key('Escape')
      await press(await center(last.id), SHIFT)
    }

    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── ① 이어진 셋 ──
      const p = ['가', '나', '다', '라', '마'].map((n) => blk(n))
      const page = await newPage(`BS-1 ${stamp}`)
      await saveBody(page, { blocks: p })
      await open(page, p[4].id)
      await range(p[1], p[3])
      check('전제 — 셋을 이어서 고른다', (await picked()) === '나 다 라', await picked())
      await key('Tab')
      check('★ Tab — 셋 모두가 앞 블록의 자식으로, 차례 그대로', await becomes('가(나 다 라) 마'), await shape())
      check('★ 같은 셋이 고른 채', (await picked()) === '나 다 라', await picked())
      check('편집기에 포커스가 남는다', await evaluate(`document.activeElement?.classList.contains('blk-editor')`))
      await snap('bs1-indented.png')
      await key('Tab', SHIFT)
      check('★ Shift+Tab — 셋 모두가 다시 밖으로', await becomes('가 나 다 라 마'), await shape())
      check('고른 채', (await picked()) === '나 다 라', await picked())
      await key('Tab')
      check('다시 들여쓴다', await becomes('가(나 다 라) 마'), await shape())
      await key('z', MOD)
      check('★ 실행 취소 한 번에 셋이 모두 돌아온다', await becomes('가 나 다 라 마'), await shape())
      await key('Tab')
      check('되돌린 뒤에도 선택으로 다시 들여쓴다', await becomes('가(나 다 라) 마'), await shape())
      check('★ 새로고침 전에 서버의 모양이 같다', await serverBecomes(page, '가(나 다 라) 마'))
      await open(page, p[4].id)
      check('★ 새로고침 뒤에도 같은 모양', await becomes('가(나 다 라) 마'), await shape())

      // ── ② 떨어진 둘 ──
      const q = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ'].map((n) => blk(n))
      const page2 = await newPage(`BS-1 떨어진 ${stamp}`)
      await saveBody(page2, { blocks: q })
      await open(page2, q[4].id)
      await press(await center(q[1].id), PICK)
      await press(await center(q[3].id), PICK)
      check('전제 — 떨어진 둘', (await picked()) === 'ㄴ ㄹ', await picked())
      await key('Tab')
      check('★ 저마다 제 앞 블록의 자식으로', await becomes('ㄱ(ㄴ) ㄷ(ㄹ) ㅁ'), await shape())
      check('★ 떨어진 둘이 고른 채', (await picked()) === 'ㄴ ㄹ', await picked())
      await key('z', MOD)
      check('★ 실행 취소 한 번', await becomes('ㄱ ㄴ ㄷ ㄹ ㅁ'), await shape())

      // ── ③ 두 창 — 내가 고른 채 동료가 친다 ──
      const s = ['A', 'B', 'C', 'D', 'E'].map((n) => blk(n))
      const shared = await newPage(`BS-1 두 창 ${stamp}`)
      await saveBody(shared, { blocks: s })
      await open(shared, s[4].id)
      await range(s[1], s[3])
      check('전제 — B C D', (await picked()) === 'B C D', await picked())
      const other = await openTab(`${BASE}/w/${workspaceId}/${shared}`)
      try {
        await other.waitFor(`!!document.querySelector('${ROW(s[4].id)}') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
        await sleep(800)
        const typeAt = async (id, text) => {
          const at = await center(id, other.evaluate)
          await other.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', buttons: 1, clickCount: 1 })
          await other.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1 })
          await sleep(150)
          const end = { key: 'End', code: 'End', windowsVirtualKeyCode: 35, nativeVirtualKeyCode: 35 }
          await other.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...end })
          await other.send('Input.dispatchKeyEvent', { type: 'keyUp', ...end })
          await other.send('Input.insertText', { text })
        }
        await typeAt(s[0].id, '1')
        await typeAt(s[2].id, '2')
        await typeAt(s[3].id, '3')
        check('★ 동료가 앞 · 사이 · 끝을 친 것이 온다', await becomes('A1 B C2 D3 E'), await shape())
        await sleep(300)
        check('★ 내 선택이 그대로다(이어진 범위)', (await picked()) === 'B C2 D3', await picked())
      } finally {
        await other.close()
      }
      await key('Delete')
      check('★ Delete 가 고른 블록들만 지운다', await becomes('A1 E'), await shape())

      // ── ④ 글머리 목록의 가운데 항목에서 Shift+Tab — 뒤 항목은 그 아래로 ──
      const item = (name, children = []) => ({ ...blk(name, children), type: 'bulleted_list_item' })
      const items = ['하나', '둘', '셋'].map((n) => item(n))
      const page4 = await newPage(`BS-1 목록 ${stamp}`)
      await saveBody(page4, { blocks: [item('부', items), item('끝')] })
      await open(page4, items[2].id)
      await press(await center(items[1].id), 0)
      await key('Tab', SHIFT)
      check('★ 가운데 항목 Shift+Tab — 줄 차례 그대로 · 뒤 항목이 그 아래로', await becomes('부(하나) 둘(셋) 끝'), await shape())
      await key('z', MOD)
      check('★ 실행 취소 한 번', await becomes('부(하나 둘 셋) 끝'), await shape())
      // 옮긴 블록의 실행 취소 뒤에는 캐럿이 다른 블록으로 간다(전부터 — 옮기기는 Y.Doc 에서 지우고 넣기다). 다시 누른다
      await press(await center(items[1].id), 0)
      await key('Tab', SHIFT)
      check('다시 내어쓴다', await becomes('부(하나) 둘(셋) 끝'), await shape())
      const saved = await serverBecomes(page4, '부(하나) 둘(셋) 끝')
      await open(page4, items[2].id)
      check('★ 새로고침 뒤 서버의 모양', saved && (await becomes('부(하나) 둘(셋) 끝')), await shape())
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
