import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, clickCaret, clickSelector, clickText, evaluate, key, line, saveBody, sectionIf, sectionThrew, send,
    SHIFT, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('겹친 하이라이트 — 그 자리의 스레드 고르기 (HL-1)')) { try {
    const blk = randomUUID()
    const pg = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ title: `겹침 대상 ${Date.now()}` }),
    })).json()).page.id
    await saveBody(pg, {
      blocks: [{ id: blk, type: 'paragraph', title: [textRun('가나다라마바사')], properties: {}, format: {}, children: [] }],
    })
    const PANEL_SEL = '[role="dialog"][aria-label="코멘트"]'
    const choiceCount = () => evaluate(`document.querySelectorAll('[data-testid="comment-overlap-choice"]').length`)
    const panelTxt = () => evaluate(`document.querySelector('${PANEL_SEL}')?.textContent ?? '(패널 없음)'`)
    /** 블록의 n 번째 글자(0 부터) 한가운데 좌표 */
    const charPoint = (n) => evaluate(`(() => {
        const root = document.querySelector('[data-block-id="${blk}"] > *:first-child')
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        let left = ${n}
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
          if (left < t.data.length) {
            const r = document.createRange()
            r.setStart(t, left); r.setEnd(t, left + 1)
            const b = r.getBoundingClientRect()
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
          }
          left -= t.data.length
        }
        return null
      })()`)
    const selectLastN = async (n) => {
      const box = await line(blk)
      await clickCaret(box.x + 4, box.y + box.h / 2, `document.querySelector('.blk-editor [data-block-id="${blk}"]')`)
      await key('End')
      for (let i = 0; i < n; i += 1) await key('ArrowLeft', SHIFT)
      const ok = await waitFor(`window.getSelection().toString().length === ${n}`, 3000)
      await sleep(120)
      return ok
    }
    const addComment = async (n, text) => {
      const ok = await selectLastN(n)
      await waitFor(`!!document.querySelector('[data-testid="comment-selection"]')`, 5000)
      await clickSelector('[data-testid="comment-selection"]')
      await clickSelector('[aria-label="고른 글자에 남길 코멘트"]')
      await typeText(text)
      await clickText('남기기')
      const shown = await waitFor(`(document.querySelector('${PANEL_SEL}')?.textContent ?? '').includes(${JSON.stringify(text)})`, 8000)
      await key('Escape')
      return ok && shown
    }
    /** 글자를 눌러 패널이 서기를 기다린다 — 하이드레이션 전 클릭은 버려진다 */
    const pressChar = async (n) => {
      for (let i = 0; i < 3; i += 1) {
        const p = await charPoint(n)
        if (p === null) return false
        await click(p.x, p.y)
        if (await waitFor(`!!document.querySelector('${PANEL_SEL}')`, 4000)) return true
      }
      return false
    }

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pg}` })
    await waitFor(`!!document.querySelector('[data-block-id="${blk}"]')`, 15000)
    // A: 마지막 4글자(라마바사) · B: 마지막 2글자(바사) — 바사는 둘이 겹친다.
    check('전제 — 범위 A 에 코멘트', await addComment(4, '범위A 코멘트'))
    check('전제 — 겹치는 범위 B 에 코멘트', await addComment(2, '범위B 코멘트'))
    check('전제 — 하이라이트가 둘 그려졌다',
      await waitFor(`document.querySelectorAll('.blk-comment').length >= 2`, 8000))

    // ① 겹친 글자(바 = 5 번째) → 고르개 둘
    check('겹친 글자를 누르면 패널이 선다', await pressChar(5))
    check('★ 고르개에 2개가 보인다', await waitFor(`document.querySelectorAll('[data-testid="comment-overlap-choice"]').length === 2`, 5000), String(await choiceCount()))
    check('제목에 개수가 보인다', (await panelTxt()).includes('이 자리의 코멘트 2개'), await panelTxt())
    check('★ 둘째를 누르면 그 스레드가 눌림 · 테두리로 보인다',
      await (async () => {
        const ids = await evaluate(`[...document.querySelectorAll('[data-testid="comment-overlap-choice"]')].map((b) => b.dataset.discussionId)`)
        const second = ids[1]
        await clickSelector(`[data-testid="comment-overlap-choice"][data-discussion-id="${second}"]`)
        return waitFor(`document.querySelector('[data-testid="comment-overlap-choice"][data-discussion-id="${second}"]')?.getAttribute('aria-pressed') === 'true'`, 3000)
      })())
    check('패널에 두 스레드의 코멘트 글이 있다', (await panelTxt()).includes('범위A 코멘트') && (await panelTxt()).includes('범위B 코멘트'), await panelTxt())
    await key('Escape')

    // ② 겹치지 않은 글자(라 = 3 번째, A 만) → 고르개 없이 그 스레드 하나
    check('겹치지 않은 글자를 누르면 패널이 선다', await pressChar(3))
    check('★ 고르개는 없다', await waitFor(`!document.querySelector('[data-testid="comment-overlap-choice"]')`, 3000), String(await choiceCount()))
    // 다시 연 패널은 글을 새로 읽는다("불러오는 중…") — 설 때까지 기다린다
    check('그 스레드의 글이 보인다',
      await waitFor(`(document.querySelector('${PANEL_SEL}')?.textContent ?? '').includes('범위A 코멘트')`, 8000), await panelTxt())
    await key('Escape')
  } catch (thrown) { await sectionThrew(thrown) } }
}
