import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, clickSelector, clickText, createUser, ctx, evaluate, joinAs, key, line, makePage, mentionTarget, saveBody,
    sectionIf, sectionThrew, send, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('그룹 멘션 — 본문 · 코멘트 (GM-2)')) { try {
    // 그룹을 만들고 멤버 하나를 넣는다 → 본문 `@` 에 그룹 행("멤버 1명") → Enter → 칩 → 저장 뒤에도 → 멤버의 인박스 → 코멘트에서도 · 고치기로 열었다 저장해도 남는다.
    const { listInbox } = await import(new URL('../../../src/lib/notification/inbox.ts', import.meta.url).href)
    const { listDiscussions } = await import(new URL('../../../src/lib/comment/discussion.ts', import.meta.url).href)
    const stamp = Date.now()
    const groupName = `기획실${stamp}`
    const groupsUrl = `${BASE}/api/workspaces/${workspaceId}/groups`
    const madeGroup = await (await fetch(groupsUrl, { method: 'POST', headers: authed, body: JSON.stringify({ name: groupName }) })).json()
    const groupId = madeGroup.group?.id
    check('전제: 그룹을 만든다', typeof groupId === 'string', JSON.stringify(madeGroup))
    const heir = await joinAs(workspaceId, await createUser(`지명자${stamp}`), 'member')
    const addRes = await fetch(`${groupsUrl}/${groupId}/members`, { method: 'POST', headers: authed, body: JSON.stringify({ userId: heir.userId }) })
    check('전제: 멤버 하나를 그룹에 넣는다', addRes.status === 200, await addRes.text())

    const blockId = randomUUID()
    const bodyPage = await makePage(`그룹 멘션 본문 ${stamp}`)
    await saveBody(bodyPage, { blocks: [{ id: blockId, type: 'paragraph', title: [textRun('담당 ')], properties: {}, format: {}, children: [] }] })
    const typeChars = async (text) => { for (const ch of text) await typeText(ch) }
    const menuText = () => evaluate(`document.querySelector('[role="listbox"][aria-label="멘션"]')?.textContent ?? '(없음)'`)
    const groupChips = `[data-mention-kind="group"][data-mention-id="${groupId}"]`

    // ① 본문
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${bodyPage}` })
    await waitFor(`!!document.querySelector('[data-block-id="${blockId}"]')`, 15000)
    const box = await line(blockId)
    await click(box.x + 4, box.y + box.h / 2)
    await key('End')
    await typeChars(`@기획실${stamp}`)
    check('★ 본문 @ 에 그룹 행이 "멤버 1명" 과 함께 뜬다',
      await waitFor(`(() => { const o = document.querySelector('[data-testid="mention-group-option"][data-group-id="${groupId}"]'); return !!o && o.textContent.includes(${JSON.stringify(`@${groupName}`)}) && o.textContent.includes('멤버 1명') })()`, 8000),
      await menuText())
    await key('Enter')
    check('★ 고르면 그룹 칩이 @그룹이름 으로 선다(data-mention-kind=group)',
      await waitFor(`(document.querySelector(${JSON.stringify(`.blk-mention${groupChips}`)})?.textContent ?? '') === ${JSON.stringify(`@${groupName}`)}`, 5000),
      await evaluate(`[...document.querySelectorAll('.blk-mention')].map((e) => e.textContent).join('|')`))
    check('팝업은 닫힌다', await waitFor(`!document.querySelector('[role="listbox"][aria-label="멘션"]')`, 3000))
    check('그룹 칩은 사람 칩과 구별된다(blk-mention-group)', await evaluate(`document.querySelector(${JSON.stringify(groupChips)})?.classList.contains('blk-mention-group') === true`))

    let inbox = []
    for (let i = 0; i < 40 && !inbox.some((it) => it.kind === 'mention' && it.pageId === bodyPage); i += 1) {
      inbox = await listInbox(heir.ctx)
      if (!inbox.some((it) => it.kind === 'mention' && it.pageId === bodyPage)) await sleep(250)
    }
    check('★ 그 그룹 멤버의 인박스에 멘션 알림이 하나 온다', inbox.filter((it) => it.kind === 'mention' && it.pageId === bodyPage).length === 1, JSON.stringify(inbox))

    await send('Page.reload')
    await waitFor(`!!document.querySelector('[data-block-id="${blockId}"]')`, 15000)
    check('★ 새로 고친 뒤에도 그룹 칩 · 이름이 그대로다',
      await waitFor(`(document.querySelector(${JSON.stringify(groupChips)})?.textContent ?? '') === ${JSON.stringify(`@${groupName}`)}`, 8000))

    // ② 코멘트
    const commentPage = await makePage(`그룹 멘션 코멘트 ${stamp}`)
    const PANEL = '[role="dialog"][aria-label="코멘트"]'
    const THREAD = 'article[aria-label="코멘트 스레드"]'
    const optionG = `[data-testid="comment-mention-option"][data-kind="group"][data-id="${groupId}"]`
    const chipG = `${PANEL} [data-testid="comment-mention"][data-mention-kind="group"][data-group-id="${groupId}"]`
    const valueOf = (label) => evaluate(`document.querySelector('textarea[aria-label="${label}"]')?.value ?? null`)
    const openPanel = async (pageId) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim().startsWith('코멘트'))`, 15000)
      for (let i = 0; i < 3; i += 1) {
        await clickText('코멘트')
        if (await waitFor(`!!document.querySelector('${PANEL}')`, 4000)) return true
      }
      return false
    }
    const clickIn = async (container, text) => {
      const at = await evaluate(`(() => {
          const el = [...(document.querySelector(${JSON.stringify(container)})?.querySelectorAll('button') ?? [])].find((e) => e.textContent.trim() === ${JSON.stringify(text)})
          if (!el) return null
          el.scrollIntoView({ block: 'center' })
          const r = el.getBoundingClientRect()
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })()`)
      if (!at) return false
      await click(at.x, at.y)
      await sleep(150)
      return true
    }
    const saved = async (pageId) => {
      const r = await listDiscussions(ctx, pageId)
      return r.ok ? r.discussions[0]?.comments[0]?.richText ?? [] : []
    }
    const groupIdsIn = (runs) => runs.map((r) => mentionTarget(r)).filter((t) => t !== null && t.kind === 'group').map((t) => t.id)

    check('코멘트 패널이 열린다', await openPanel(commentPage))
    check('새 코멘트 입력칸에 쓴다', await clickSelector('textarea[aria-label="새 코멘트"]'))
    await typeText('공지 @')
    await typeChars(`기획실${stamp}`)
    check('★ 코멘트 @ 에도 그룹 행이 "멤버 1명" 과 함께 뜬다',
      await waitFor(`(document.querySelector('${optionG}')?.textContent ?? '').includes('멤버 1명')`, 8000))
    await key('Enter')
    check('★ 고르면 "@그룹이름 " 이 들어가고 목록이 닫힌다',
      await waitFor(`document.querySelector('textarea[aria-label="새 코멘트"]')?.value === ${JSON.stringify(`공지 @${groupName} `)}`, 5000)
        && (await evaluate(`!document.querySelector('[data-testid="comment-mention-menu"]')`)),
      String(await valueOf('새 코멘트')))
    await typeText('확인 부탁')
    check('코멘트를 남긴다', await clickText('코멘트 남기기'))
    check('★ 남긴 코멘트에 그룹 칩이 서 있다', await waitFor(`(document.querySelector(${JSON.stringify(chipG)})?.textContent ?? '') === ${JSON.stringify(`@${groupName}`)}`, 8000))
    const sent = await saved(commentPage)
    check('★ 서버에는 그룹 멘션 런으로 저장된다', groupIdsIn(sent).join() === groupId, JSON.stringify(sent))
    let inbox2 = []
    for (let i = 0; i < 40 && !inbox2.some((it) => it.kind === 'mention' && it.pageId === commentPage); i += 1) {
      inbox2 = await listInbox(heir.ctx)
      if (!inbox2.some((it) => it.kind === 'mention' && it.pageId === commentPage)) await sleep(250)
    }
    check('★ 코멘트의 그룹 멘션도 그 멤버의 인박스에 멘션 알림이 온다', inbox2.some((it) => it.kind === 'mention' && it.pageId === commentPage), JSON.stringify(inbox2))

    check('고치기를 누른다', await clickIn(THREAD, '고치기'))
    check('고치기 입력칸에 @그룹이름 으로 펼쳐진다',
      await waitFor(`(document.querySelector('textarea[aria-label="코멘트 고치기"]')?.value ?? '').includes(${JSON.stringify(`@${groupName}`)})`, 5000),
      String(await valueOf('코멘트 고치기')))
    await evaluate(`(() => { const t = document.querySelector('textarea[aria-label="코멘트 고치기"]'); t.focus(); t.setSelectionRange(t.value.length, t.value.length) })()`)
    await typeText(' 덧붙임')
    check('저장한다', await clickIn(THREAD, '저장'))
    let afterEdit = []
    for (let i = 0; i < 40 && !afterEdit.some((r) => (r.plain_text ?? '').includes('덧붙임')); i += 1) {
      afterEdit = await saved(commentPage)
      if (!afterEdit.some((r) => (r.plain_text ?? '').includes('덧붙임'))) await sleep(250)
    }
    check('★ 고쳐 저장해도 그룹 멘션 런이 남는다(평문으로 바뀌지 않는다)', groupIdsIn(afterEdit).join() === groupId && afterEdit.some((r) => (r.plain_text ?? '').includes('덧붙임')), JSON.stringify(afterEdit))
    check('★ 고친 뒤에도 그룹 칩으로 보인다', await waitFor(`!!document.querySelector(${JSON.stringify(chipG)})`, 8000))
  } catch (thrown) { await sectionThrew(thrown) } }
}
