import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, check, click, clickSelector, clickText, createDiscussion, createUser, ctx, evaluate, joinAs, key, makePage, mentionTarget,
    pageMentionRun, sectionIf, sectionThrew, send, textRun, typeText, userMentionRun, waitFor, workspaceId,
  } = e2e

  if (sectionIf('코멘트 안의 멘션 (CM-1)')) { try {
    // 화면에서 `@` 로 사람을 부르고 · 멘션이 든 코멘트를 칩으로 보이고 · 고쳐도 멘션이 남는다(고치면 평문이 되던 데이터 손실의 회귀).
    const { listInbox } = await import(new URL('../../../src/lib/notification/inbox.ts', import.meta.url).href)
    const { listDiscussions } = await import(new URL('../../../src/lib/comment/discussion.ts', import.meta.url).href)
    const stamp = Date.now()
    const targetTitle = `멘션 도착 문서 ${stamp}`
    const pageA = await makePage(`코멘트 멘션 ${stamp}`)
    const pageB = await makePage(`코멘트 멘션 고치기 ${stamp}`)
    const targetPage = await makePage(targetTitle)
    const bName = `코멘트멘션${stamp}`
    const memberB = await joinAs(workspaceId, await createUser(bName), 'member')
    const B = memberB.userId

    const PANEL = '[role="dialog"][aria-label="코멘트"]'
    const THREAD = 'article[aria-label="코멘트 스레드"]'
    const optionB = `[data-testid="comment-mention-option"][data-id="${B}"]`
    // 입력칸(CF-1 — 작은 편집기)의 글은 줄마다의 textContent 다
    const fieldText = (label) => `(() => { const f = document.querySelector('[aria-label="${label}"]')
      return f === null ? null : [...f.querySelectorAll('p')].map((p) => p.textContent).join('\\n') })()`
    const valueOf = (label) => evaluate(fieldText(label))
    const chipB = `${PANEL} [data-testid="comment-mention"][data-user-id="${B}"]`
    const openPanel = async (pageId) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim().startsWith('코멘트'))`, 15000)
      // 하이드레이션 전의 클릭은 버려진다(앞 절들 뒤에 돌 때 첫 입력칸을 못 찾았다) — 패널이 설 때까지 다시 누른다. 열렸으면 다시 누르지 않는다(닫힌다)
      for (let i = 0; i < 3; i += 1) {
        await clickText('코멘트')
        if (await waitFor(`!!document.querySelector('${PANEL}')`, 4000)) return true
      }
      return false
    }
    const clickIn = async (container, text) => {
      const box = await evaluate(`(() => {
          const el = [...(document.querySelector(${JSON.stringify(container)})?.querySelectorAll('button') ?? [])].find((e) => e.textContent.trim() === ${JSON.stringify(text)})
          if (!el) return null
          el.scrollIntoView({ block: 'center' })
          const r = el.getBoundingClientRect()
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })()`)
      if (!box) return false
      await click(box.x, box.y)
      await sleep(150)
      return true
    }
    const saved = async (pageId) => {
      const r = await listDiscussions(ctx, pageId)
      return r.ok ? r.discussions[0]?.comments[0]?.richText ?? [] : []
    }
    const toPlain = (runs) => runs.map((r) => r.plain_text ?? '').join('')
    const mentionIds = (runs) => runs.map((r) => mentionTarget(r)).filter((t) => t !== null).map((t) => `${t.kind}:${t.id}`)

    // ① 새 토론 — `@` → 한글 조합 중의 Enter 는 고르지 않는다 → 조합을 끝낸 뒤의 Enter 는 고른다 → 보낸다.
    check('코멘트 패널이 열린다', await openPanel(pageA))
    check('새 코멘트 입력칸에 쓴다', await clickSelector('[aria-label="새 코멘트"]'))
    await typeText('안녕 @')
    await send('Input.imeSetComposition', { text: '코멘트멘션', selectionStart: 5, selectionEnd: 5 })
    check('조합 중에도 후보가 뜬다(사람)', await waitFor(`!!document.querySelector('${optionB}')`, 8000))
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 })
    await sleep(300)
    check('★ 조합 중의 Enter(229)는 후보를 고르지 않는다 — 목록이 열린 채 · 이름표가 들어가지 않는다',
      (await evaluate(`!!document.querySelector('${optionB}')`)) && !String(await valueOf('새 코멘트')).includes(bName), String(await valueOf('새 코멘트')))
    await send('Input.insertText', { text: '코멘트멘션' })
    await typeText(String(stamp))
    check('이름을 다 치면 후보가 그 사람 하나로 좁혀진다', await waitFor(`!!document.querySelector('${optionB}')`, 8000))
    await key('Enter')
    check('★ 조합을 끝낸 뒤의 Enter 는 고른다 — "@이름 " 이 들어가고 목록이 닫힌다',
      (await waitFor(`${fieldText('새 코멘트')} === ${JSON.stringify(`안녕 @${bName} `)}`, 5000))
        && (await evaluate(`!document.querySelector('[data-testid="comment-mention-menu"]')`)),
      String(await valueOf('새 코멘트')))
    await typeText('확인 부탁')
    check('코멘트를 남긴다', await clickText('코멘트 남기기'))
    check('★ 남긴 코멘트에 멘션 칩이 서 있다(@이름 · 그 사람의 id)',
      await waitFor(`(document.querySelector(${JSON.stringify(chipB)})?.textContent ?? '') === ${JSON.stringify(`@${bName}`)}`, 8000))
    const sentRuns = await saved(pageA)
    check('★ 서버에는 멘션 런으로 저장된다(평문이 아니다)', mentionIds(sentRuns).join() === `user:${B}`, JSON.stringify(sentRuns))
    let inbox = []
    for (let i = 0; i < 40 && !inbox.some((it) => it.kind === 'mention'); i += 1) {
      inbox = await listInbox(memberB.ctx)
      if (!inbox.some((it) => it.kind === 'mention')) await sleep(250)
    }
    check('★ 멘션당한 사람의 인박스에 멘션 알림이 온다', inbox.some((it) => it.kind === 'mention' && it.pageId === pageA), JSON.stringify(inbox))

    // ② 공개 API 로 쓴 멘션 코멘트 — 칩 · 페이지 링크로 보이고, 화면에서 고쳐도 멘션이 남는다.
    const made = await createDiscussion(ctx, {
      pageId: pageB,
      richText: [textRun('API로 쓴 '), userMentionRun(B), textRun(' 와 '), pageMentionRun(targetPage)],
    })
    check('API 로 멘션 코멘트를 남겼다', made.ok, JSON.stringify(made))
    await openPanel(pageB)
    check('★ 사람 멘션은 지금 이름의 칩이다',
      await waitFor(`(document.querySelector(${JSON.stringify(chipB)})?.textContent ?? '') === ${JSON.stringify(`@${bName}`)}`, 8000))
    const pageChip = `${PANEL} a[data-testid="comment-mention"][data-page-id="${targetPage}"]`
    check('★ 페이지 멘션은 그 페이지로 가는 링크이고 지금 제목이다',
      await waitFor(`(document.querySelector(${JSON.stringify(pageChip)})?.textContent ?? '') === ${JSON.stringify(`@${targetTitle}`)}`, 8000)
        && (await evaluate(`document.querySelector(${JSON.stringify(pageChip)}).getAttribute('href')`)) === `/w/${workspaceId}/${targetPage}`)

    check('고치기를 누른다', await clickIn(THREAD, '고치기'))
    check('고치기 입력칸에 @이름 글로 펼쳐진다', await waitFor(`${fieldText('코멘트 고치기')} === ${JSON.stringify(`API로 쓴 @${bName} 와 @${targetTitle}`)}`, 5000),
      String(await valueOf('코멘트 고치기')))
    check('"서식은 사라진다" 안내는 없다', await evaluate(`!document.querySelector('[data-testid="comment-edit-lossy"]')`))
    check('고치기는 입력칸에 포커스를 둔다', await evaluate(`document.activeElement?.getAttribute('aria-label') === '코멘트 고치기'`))
    await key('End')
    await typeText(' 글을 더한다')
    check('저장한다', await clickIn(THREAD, '저장'))
    let afterEdit = []
    for (let i = 0; i < 40 && !toPlain(afterEdit).includes('글을 더한다'); i += 1) {
      afterEdit = await saved(pageB)
      if (!toPlain(afterEdit).includes('글을 더한다')) await sleep(250)
    }
    check('★ 고쳐 저장해도 사람 · 페이지 멘션 런이 그대로 남아 있다(평문으로 바뀌지 않는다)',
      mentionIds(afterEdit).join() === `user:${B},page:${targetPage}` && toPlain(afterEdit).includes('글을 더한다'), JSON.stringify(afterEdit))
    check('★ 고친 뒤에도 칩으로 보인다', await waitFor(`!!document.querySelector(${JSON.stringify(chipB)}) && !!document.querySelector(${JSON.stringify(pageChip)})`, 8000))

    // ③ 멘션을 지우고 글로 치면 평문이다 — 그 사람은 더 이상 멘션되지 않는다(CF-1 — 멘션은 한 글자처럼 통째로 지워진다).
    check('다시 고치기를 누른다', await clickIn(THREAD, '고치기'))
    await waitFor(`!!document.querySelector('[aria-label="코멘트 고치기"]')`, 5000)
    // 첫 멘션 바로 뒤로 — 끝에서 왼쪽으로(좁은 패널에서는 줄이 접혀 `Home` 은 접힌 줄의 앞이다). 뒤의 멘션은 한 글자다
    // 누른 횟수를 세지 않고 캐럿이 선 자리를 본다 — 원자(멘션)를 막 건너뛴 캐럿은 화면에서 같은 자리인 두 DOM 자리를 가져, 빠르게 이어 누르면
    // 한 번이 제자리에서 쓰일 때가 있다(세던 때는 가끔 한 칸 모자라 멘션 대신 띄어쓰기를 지웠다)
    const afterCaret = () => evaluate(`(() => {
      const f = document.querySelector('[aria-label="코멘트 고치기"]')
      const s = getSelection()
      if (!f || !f.contains(s.focusNode)) return null
      const range = document.createRange()
      range.selectNodeContents(f)
      range.setStart(s.focusNode, s.focusOffset)
      return range.toString().length
    })()`)
    const restLength = ' 와 '.length + ' 글을 더한다'.length + (await evaluate(`[...document.querySelectorAll('[aria-label="코멘트 고치기"] [contenteditable="false"]')].at(-1)?.textContent.length ?? 0`))
    let presses = 0
    for (; presses < 24 && ((await afterCaret()) ?? 0) < restLength; presses += 1) await key('ArrowLeft')
    check('전제: 캐럿이 첫 멘션 바로 뒤에 선다', (await afterCaret()) === restLength && presses <= ' 와 '.length + 1 + ' 글을 더한다'.length + 2, `${presses}번 · ${await afterCaret()} / ${restLength}`)
    await key('Backspace')
    check('★ 멘션은 Backspace 한 번에 통째로 지워진다', await waitFor(`${fieldText('코멘트 고치기')}?.startsWith('API로 쓴  와 ') === true`, 5000), String(await valueOf('코멘트 고치기')))
    await send('Input.insertText', { text: '@X' })
    check('저장한다(멘션 자리에 글을 친 채)', await clickIn(THREAD, '저장'))
    let plainRuns = afterEdit
    for (let i = 0; i < 40 && mentionIds(plainRuns).includes(`user:${B}`); i += 1) {
      await sleep(250)
      plainRuns = await saved(pageB)
    }
    check('★ 지우고 글로 친 자리는 평문이 되고 나머지(페이지 멘션)는 남는다',
      mentionIds(plainRuns).join() === `page:${targetPage}` && toPlain(plainRuns).includes('@X'), JSON.stringify(plainRuns))
  } catch (thrown) { await sectionThrew(thrown) } }
}
