import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, evaluate, key, MOD, pagesUrl, patchPage, saveBody, sectionIf, sectionThrew, send, textRun, typeText, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('편집기 안 참조의 이름 · 아이콘 실시간 (ST-2 · F-07-16)')) { try {
    // 열린 페이지의 하위 페이지 블록 · 페이지 멘션 칩이 가리키는 페이지의 이름 · 아이콘을 다른 쪽(API)이 바꾸면 새로고침 없이 따라간다.
    // 치던 글 · 캐럿은 그대로 · 실행 취소는 그 바꾸기를 되돌리지 않는다(문서를 바꾸지 않는다). 정본 [보강 ST-2].
    const stamp = Date.now().toString(36)
    const mk = async (title, parentPageId) => (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title, ...(parentPageId === undefined ? {} : { parentPageId }) }) })).json()).page.id
    const plain = { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' }
    const host = await mk(`참조 호스트 ${stamp}`)
    const typing = randomUUID()
    const mentionBlock = randomUUID()
    // 멘션 대상은 따로 둔다 — 본문을 쓴 뒤에 하위 페이지를 만들어야 그 블록이 본문에 남는다(본문 저장이 하위 페이지 블록을 지우지 못하게 막는다)
    const target = await mk(`참조 대상 ${stamp}`)
    await saveBody(host, {
      blocks: [
        { id: typing, type: 'paragraph', title: [textRun('시작')], properties: {}, format: {}, children: [] },
        { id: mentionBlock, type: 'paragraph', title: [{ type: 'mention', mention: { type: 'page', page: { id: target } }, plain_text: '', href: null, annotations: plain }], properties: {}, format: {}, children: [] },
      ],
    })
    const child = await mk(`참조 하위 ${stamp}`, host)
    const chip = `.blk-mention-page[data-mention-id="${target.toUpperCase()}"], .blk-mention-page[data-mention-id="${target}"]`
    const linkText = () => evaluate(`document.querySelector('.blk-editor .blk-page-link')?.textContent ?? null`)
    const chipText = () => evaluate(`document.querySelector('${chip}')?.textContent ?? null`)
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
      await waitFor(`!!document.querySelector('.blk-editor .blk-page-link') && !!document.querySelector('${chip}') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitHydrated('nav[aria-label="페이지 트리"] a[href]', 15000)
      await evaluate(`(() => {
          const editor = document.querySelector('.blk-editor')
          editor.focus()
          const p = editor.querySelector('p')
          const range = document.createRange()
          range.selectNodeContents(p)
          range.collapse(false)
          const selection = window.getSelection()
          selection.removeAllRanges()
          selection.addRange(range)
          window.__st2Mark = '${stamp}'
        })()`)
      await typeText('치던 글')
      const caret = () => evaluate(`(() => {
          const pm = document.querySelector('.ProseMirror')
          const s = window.getSelection()
          return { text: pm?.querySelector('p')?.textContent ?? '', offset: s?.anchorOffset ?? -1, inEditor: !!s?.anchorNode && !!pm?.contains(s.anchorNode), mark: window.__st2Mark ?? null }
        })()`)
      const typed = await caret()
      check('전제 — 처음 이름이 블록과 칩에 그려져 있다', (await linkText())?.includes(`참조 하위 ${stamp}`) && (await chipText())?.includes(`참조 대상 ${stamp}`), JSON.stringify([await linkText(), await chipText()]))

      const renamed = `참조 새 이름 ${stamp}`
      await patchPage(child, { title: renamed })
      await patchPage(target, { title: renamed })
      check('★ 다른 쪽이 이름을 바꾸면 하위 페이지 블록과 멘션 칩이 새로고침 없이 따라간다',
        await waitFor(`(document.querySelector('.blk-editor .blk-page-link')?.textContent ?? '').includes(${JSON.stringify(renamed)}) && (document.querySelector('${chip}')?.textContent ?? '').includes(${JSON.stringify(renamed)})`, 15000),
        JSON.stringify([await linkText(), await chipText()]))
      await patchPage(child, { icon: { type: 'emoji', emoji: '🔥' } })
      await patchPage(target, { icon: { type: 'emoji', emoji: '🔥' } })
      check('★ 아이콘을 바꾸면 블록과 칩의 아이콘이 따라간다',
        await waitFor(`(document.querySelector('.blk-editor .blk-page-link .blk-page-icon')?.textContent ?? '').includes('🔥') && (document.querySelector('${chip} .blk-page-icon')?.textContent ?? '').includes('🔥')`, 15000),
        JSON.stringify([await linkText(), await chipText()]))

      const after = await caret()
      check('★ 치던 글 · 캐럿 · 새로 읽지 않음이 그대로다',
        after.text.includes('치던 글') && after.inEditor && after.offset === typed.offset && after.mark === stamp, JSON.stringify({ typed, after }))

      // 실행 취소 — 이름 바꾸기는 기록에 없다(치던 글만 되돌아간다)
      await evaluate(`document.querySelector('.blk-editor')?.focus()`)
      await key('z', MOD)
      await sleep(600)
      check('★ 실행 취소가 이름 · 아이콘 바꾸기를 되돌리지 않는다',
        (await linkText())?.includes(renamed) && (await chipText())?.includes(renamed) && (await chipText())?.includes('🔥'), JSON.stringify([await linkText(), await chipText()]))
    } finally {
      for (const id of [child, target, host]) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
