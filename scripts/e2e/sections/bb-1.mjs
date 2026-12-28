import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, click, clickSelector, evaluate, key, line, move, readBody, rect, saveBody, sectionIf, sectionThrew, send, textRun,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('버튼 블록 복제 (BB-1 · F-08-06)')) { try {
    // 액션이 있는 버튼 블록을 ⋮⋮ 메뉴로 복제 → 사본을 누르면 같은 동작(원본이 쓰던 블록 넣기) · 복사 · 붙여넣기도 · 페이지 복제도.
    // 자기 데이터를 스스로 만든다(API 로 페이지 · 버튼 · 액션을 세운다).
    const stamp = Date.now()
    const page = (await api('POST', '/pages', { title: `버튼 복제 ${stamp}` })).body.page.id
    const original = randomUUID()
    const tail = randomUUID()
    const MARK = `복제 결과 ${stamp}`
    await saveBody(page, {
      blocks: [
        { id: original, type: 'button', title: [], properties: { label: `복제할 버튼 ${stamp}` }, format: {}, children: [] },
        { id: tail, type: 'paragraph', title: [textRun('끝 문단')], properties: {}, format: {}, children: [] },
      ],
    })
    const saved = await api('PUT', `/pages/${page}/buttons/${original}`, {
      actions: [{ type: 'insert_blocks', config: { v: 1, position: 'bottom', blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun(MARK)], properties: {}, format: {}, children: [] }] } }],
    })
    check('전제 — 원본 버튼에 액션(블록 넣기)이 저장됐다', saved.status === 200 && saved.body?.actions?.length === 1, JSON.stringify(saved))

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('[data-block-id="${original}"] div.blk-button')`, 15000)
    const buttonIds = () => evaluate(`[...document.querySelectorAll('div.blk-button')].map((e) => e.closest('[data-block-id]').getAttribute('data-block-id'))`)
    const markCount = async (p) => (await readBody(p)).doc.blocks.filter((b) => b.title?.some((r) => r.plain_text === MARK)).length
    const pressResult = async (id) => {
      await clickSelector(`[data-block-id="${id}"] div.blk-button .blk-button-press`)
      return waitFor(`(document.querySelector('[data-block-id="${id}"] div.blk-button .blk-button-result')?.textContent ?? '') === '완료'`, 10000)
    }
    const gripOf = async (id) => {
      const at = await line(id)
      await move(at.x + 30, at.y + at.h / 2)
      await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 3000)
      const g = await rect('.blk-gutter-grip')
      await click(g.x + g.w / 2, g.y + g.h / 2)
    }

    // ① ⋮⋮ 메뉴의 "복제"
    await gripOf(original)
    await waitFor(`!!document.querySelector('[role="menu"][aria-label="블록 메뉴"]')?.contains(document.activeElement)`, 3000)
    const duplicated = await evaluate(`(() => {
        const item = [...document.querySelectorAll('[role="menu"][aria-label="블록 메뉴"] [role="menuitem"]')].find((e) => e.textContent.trim().startsWith('복제'))
        if (!item) return false
        item.click()
        return true
      })()`)
    const two = await waitFor(`document.querySelectorAll('div.blk-button').length === 2`, 8000)
    const afterDup = await buttonIds()
    const copyId = afterDup.find((id) => id !== original)
    check('★ ⋮⋮ 메뉴의 복제 — 버튼이 둘이 된다(사본은 새 블록 id)', duplicated && two && afterDup.length === 2 && copyId !== undefined, JSON.stringify(afterDup))

    // 사본을 누르면 같은 동작 — 서버가 표시를 보고 액션을 복사한다(투영이 밀렸어도 누르는 길이 따라잡는다)
    let pressed = false
    for (let i = 0; i < 20 && !pressed; i += 1) {
      const r = await api('POST', `/pages/${page}/buttons/${copyId}/press`, { idempotencyKey: randomUUID() })
      pressed = r.status === 200
      if (!pressed) await sleep(400)
    }
    await sleep(600)
    const copyState = (await api('GET', `/pages/${page}/buttons/${copyId}`)).body
    check('★ 사본 버튼도 같은 액션을 갖는다 — 블록 넣기 1 · 눌렀더니 그 글이 본문 끝에 섰다',
      pressed && copyState?.actions?.length === 1 && copyState.actions[0].type === 'insert_blocks' && (await markCount(page)) === 1,
      JSON.stringify([pressed, copyState?.actions?.length, await markCount(page)]))
    const origState = (await api('GET', `/pages/${page}/buttons/${original}`)).body
    check('원본의 액션은 그대로다(독립 — 둘 다 하나씩)', origState?.actions?.length === 1 && origState.automationId !== copyState?.automationId, JSON.stringify([origState?.automationId, copyState?.automationId]))

    // ② 사본을 화면에서도 누른다 — 누르면 또 한 줄(사본의 액션이 살아 있다)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`document.querySelectorAll('div.blk-button').length === 2`, 15000)
    const viaScreen = await pressResult(copyId)
    let marks = 0
    for (let i = 0; i < 30 && marks < 2; i += 1) { marks = await markCount(page); if (marks < 2) await sleep(300) }
    check('★ 화면에서 사본을 누르면 같은 동작 — "완료" · 같은 글이 한 줄 더', viaScreen && marks === 2, JSON.stringify([viaScreen, marks]))

    // ③ 복사 · 붙여넣기 — 원본을 골라 복사하고 끝 문단에 캐럿을 두어 붙인다
    await gripOf(original)
    await waitFor(`!!document.querySelector('[role="menu"][aria-label="블록 메뉴"]')?.contains(document.activeElement)`, 3000)
    await key('Escape')
    await sleep(80)
    const payload = await evaluate(`(() => {
        const dt = new DataTransfer()
        document.querySelector('.blk-editor').dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
        return dt.getData('application/x-notion-clone-blocks+json')
      })()`)
    const tailAt = await line(tail)
    for (let i = 0; i < 5; i += 1) {
      await click(tailAt.x + 40, tailAt.y + tailAt.h / 2)
      if (await waitFor(`!document.querySelector('.ProseMirror-hideselection')`, 1500)) break
    }
    await sleep(150)
    await evaluate(`(() => {
        const dt = new DataTransfer()
        dt.setData('application/x-notion-clone-blocks+json', ${JSON.stringify(payload)})
        document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
      })()`)
    const three = await waitFor(`document.querySelectorAll('div.blk-button').length === 3`, 8000)
    const pasteDiag = await evaluate(`({ active: document.activeElement?.className ?? null, sel: String(window.getSelection()?.anchorNode?.parentElement?.closest('[data-block-id]')?.getAttribute('data-block-id') ?? null), tail: ${JSON.stringify(tail)}, blocks: document.querySelectorAll('[data-block-id]').length })`)
    const afterPaste = await buttonIds()
    const pastedId = afterPaste.find((id) => id !== original && id !== copyId)
    let pastedPressed = false
    for (let i = 0; i < 20 && !pastedPressed; i += 1) {
      const r = await api('POST', `/pages/${page}/buttons/${pastedId}/press`, { idempotencyKey: randomUUID() })
      pastedPressed = r.status === 200
      if (!pastedPressed) await sleep(400)
    }
    const pastedState = (await api('GET', `/pages/${page}/buttons/${pastedId}`)).body
    check('★ 복사 · 붙여넣기 — 붙은 버튼도 같은 액션을 갖고 눌린다', three && pastedId !== undefined && pastedPressed && pastedState?.actions?.length === 1 && pastedState.actions[0].type === 'insert_blocks',
      JSON.stringify([three, afterPaste, pastedPressed, pastedState?.actions?.length, payload?.length ?? null, pasteDiag]))

    // ④ 페이지 복제 — 사본 페이지의 버튼 블록에 같은 액션
    const dup = await api('POST', `/pages/${page}/duplicate`, {})
    const dupPage = dup.body?.page?.id
    const dupButtons = dupPage ? (await readBody(dupPage)).doc.blocks.filter((b) => b.type === 'button') : []
    const dupStates = await Promise.all(dupButtons.map(async (b) => (await api('GET', `/pages/${dupPage}/buttons/${b.id}`)).body))
    check('★ 페이지 복제 — 사본 페이지의 버튼 셋 모두 같은 액션(블록 넣기)을 갖는다',
      dup.status === 201 && dupButtons.length === 3 && dupStates.every((s) => s?.actions?.length === 1 && s.actions[0].type === 'insert_blocks'),
      JSON.stringify([dup.status, dupButtons.length, dupStates.map((s) => s?.actions?.length)]))
  } catch (thrown) { await sectionThrew(thrown) } }
}
