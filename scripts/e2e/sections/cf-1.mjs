import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, check, click, clickSelector, clickText, createDiscussion, createUser, ctx, evaluate, joinAs, key, line, makePage, mentionTarget,
    MOD, pageMentionRun, saveBody, sectionIf, sectionThrew, send, setDark, SHIFT, snap, textRun, typeText, userMentionRun, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('댓글의 서식과 링크 (CF-1 · F-05-07 · F-05-08)')) { try {
    // 정본 §3.9 [보강 CF-1]. 입력칸은 작은 편집기다 — 서식 · 링크 · 평문 주소 · 무손실 고치기 · 본문 창의 `@` · 두 줄 · 실패해도 남는 글.
    const { listInbox } = await import(new URL('../../../src/lib/notification/inbox.ts', import.meta.url).href)
    const { listDiscussions } = await import(new URL('../../../src/lib/comment/discussion.ts', import.meta.url).href)
    const { dateMentionRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const stamp = Date.now()
    const mateName = `서식동료${stamp}`
    const mate = await joinAs(workspaceId, await createUser(mateName), 'member')

    const PANEL = '[role="dialog"][aria-label="코멘트"]'
    const THREAD = 'article[aria-label="코멘트 스레드"]'
    const NEW = '[aria-label="새 코멘트"]'
    const EDIT = '[aria-label="코멘트 고치기"]'
    const BODY = `${PANEL} [data-testid="comment-text"]`
    const fieldText = (selector) => `(() => { const f = document.querySelector('${selector}')
      return f === null ? null : [...f.querySelectorAll('p')].map((p) => p.textContent).join('\\n') })()`
    const textsOf = (selector) => evaluate(`JSON.stringify([...document.querySelectorAll('${selector}')].map((e) => e.textContent))`)
    const openPanel = async (pageId) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim().startsWith('코멘트'))`, 15000)
      for (let i = 0; i < 3; i += 1) {
        await clickText('코멘트')
        if (await waitFor(`!!document.querySelector('${PANEL}')`, 4000)) break
      }
      return waitFor(`!!document.querySelector('${NEW}')`, 8000)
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
    /** 그 페이지의 마지막 스레드의 첫 코멘트 — `until` 이 참일 때까지 기다린다. */
    const saved = async (pageId, until = (runs) => runs.length > 0) => {
      let runs = []
      for (let i = 0; i < 40; i += 1) {
        const r = await listDiscussions(ctx, pageId)
        runs = r.ok ? r.discussions.at(-1)?.comments[0]?.richText ?? [] : []
        if (until(runs)) break
        await sleep(250)
      }
      return runs
    }
    const plain = (runs) => runs.map((r) => r.plain_text ?? '').join('')
    const toggled = async (name, text, modifiers = MOD) => {
      await key(name, modifiers)
      await typeText(text)
      await key(name, modifiers)
    }

    // ① 굵게 · 코드 · 마크다운 입력 · Ctrl+Enter.
    const rich = await makePage(`댓글 서식 ${stamp}`)
    check('전제 — 코멘트 패널이 열린다', await openPanel(rich))
    check('새 코멘트 입력칸을 누른다', await clickSelector(NEW))
    await toggled('b', '굵게')
    await typeText(' 와 ')
    await toggled('e', 'npm')
    await typeText(' 그리고 ')
    for (const ch of '**별표**') await typeText(ch)
    check('★ 입력칸에서 바로 보인다(WYSIWYG) · `**별표**` 는 굵게가 된다',
      await waitFor(`${fieldText(NEW)} === '굵게 와 npm 그리고 별표'`, 5000)
        && (await textsOf(`${NEW} strong`)) === JSON.stringify(['굵게', '별표']) && (await textsOf(`${NEW} code`)) === JSON.stringify(['npm']),
      String(await evaluate(`document.querySelector('${NEW}')?.innerHTML`)))
    await key('Enter', MOD)
    check('★ Ctrl+Enter 로 보내면 패널에 굵게 · 코드로 보인다',
      await waitFor(`JSON.stringify([...document.querySelectorAll('${BODY} strong')].map((e) => e.textContent)) === ${JSON.stringify(JSON.stringify(['굵게', '별표']))}`, 8000)
        && (await textsOf(`${BODY} code`)) === JSON.stringify(['npm']), String(await textsOf(BODY)))
    const richRuns = await saved(rich)
    check('★ 서버의 런에 annotations 가 있다',
      richRuns.some((r) => r.plain_text === '굵게' && r.annotations.bold) && richRuns.some((r) => r.plain_text === 'npm' && r.annotations.code), JSON.stringify(richRuns))
    check('보낸 뒤 입력칸은 비어 있다', await waitFor(`${fieldText(NEW)} === ''`, 8000))

    // ② 링크 — 고른 글에 Ctrl+K. 위험한 주소는 거절한다.
    const linked = await makePage(`댓글 링크 ${stamp}`)
    await openPanel(linked)
    await clickSelector(NEW)
    await typeText('문서')
    await key('Home', SHIFT)
    await waitFor(`window.getSelection().toString() === '문서'`, 3000)
    await sleep(150)
    await key('k', MOD)
    const INPUT = '[data-testid="comment-link-input"]'
    check('★ Ctrl+K 는 입력칸 아래에 주소 칸을 연다', await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 5000))
    await typeText('javascript:alert(1)')
    await key('Enter')
    check('★ javascript: 는 거절되고 까닭을 말한다 · 링크가 걸리지 않는다',
      await waitFor(`(document.querySelector('[data-testid="comment-link-error"]')?.textContent ?? '').includes('http · https · mailto')`, 3000)
        && (await evaluate(`!document.querySelector('${NEW} a')`)) && (await listDiscussions(ctx, linked)).discussions.length === 0)
    await evaluate(`document.querySelector('${INPUT}').select()`)
    await typeText('example.com/cf1')
    await key('Enter')
    check('★ Enter 로 건다 — 스킴이 없으면 https · 포커스는 입력칸으로',
      await waitFor(`document.querySelector('${NEW} a')?.getAttribute('href') === 'https://example.com/cf1' && document.activeElement === document.querySelector('${NEW}') && !document.querySelector('${INPUT}')`, 5000))
    // 포커스를 막 돌려받은 편집기는 잠깐 뒤 제 선택을 다시 쓴다 — 지난 다음에 옮기고, 캐럿이 접힌 것을 보고 간다
    await sleep(150)
    await key('End')
    await waitFor(`window.getSelection().toString() === '' && document.querySelector('${NEW}')?.dataset.caretLink === 'true'`, 5000)
    await sleep(150)
    await key('k', MOD)
    check('★ 캐럿만 링크에 있으면 Ctrl+K 가 그 링크를 고친다(검색 창이 아니다)',
      await waitFor(`document.querySelector('${INPUT}')?.value === 'https://example.com/cf1'`, 5000)
        && (await evaluate(`!document.querySelector('[role="dialog"][aria-label="검색"]')`)))
    await key('Escape')
    check('Esc 는 주소 칸만 닫는다', await waitFor(`!document.querySelector('${INPUT}') && !!document.querySelector('${PANEL}')`, 3000))
    // 고른 글에 주소를 붙이면 링크
    await sleep(150)
    await typeText(' 붙임')
    for (let i = 0; i < 2; i += 1) await key('ArrowLeft', SHIFT)
    await waitFor(`window.getSelection().toString() === '붙임'`, 3000)
    await sleep(150)
    await evaluate(`(() => { const data = new DataTransfer(); data.setData('text/plain', 'https://example.com/pasted')
      document.querySelector('${NEW}').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })) })()`)
    check('★ 고른 글에 주소를 붙이면 그 글이 링크가 된다',
      await waitFor(`[...document.querySelectorAll('${NEW} a')].some((a) => a.textContent === '붙임' && a.getAttribute('href') === 'https://example.com/pasted') && ${fieldText(NEW)} === '문서 붙임'`, 5000),
      String(await evaluate(`document.querySelector('${NEW}')?.innerHTML`)))
    await clickText('코멘트 남기기')
    const anchorOk = `(() => { const a = [...document.querySelectorAll('${BODY} a')].find((e) => e.textContent === '문서')
      return !!a && a.getAttribute('href') === 'https://example.com/cf1' && a.target === '_blank' && ['noopener', 'noreferrer', 'nofollow'].every((r) => a.rel.includes(r)) })()`
    check('★ 패널의 링크는 새 탭 · rel', await waitFor(anchorOk, 8000), String(await evaluate(`document.querySelector('${BODY}')?.innerHTML`)))

    // ③ 옛 평문 댓글의 주소 — 그릴 때만 링크 · 끝의 마침표는 밖.
    const old = await makePage(`댓글 평문 주소 ${stamp}`)
    const made = await createDiscussion(ctx, { pageId: old, richText: [textRun('주소는 https://example.com/old. 끝')] })
    check('전제 — API 로 평문 댓글을 만들었다', made.ok, JSON.stringify(made))
    await openPanel(old)
    check('★ 평문 주소가 누를 수 있게 보이고 마침표는 링크 밖이다',
      await waitFor(`(() => { const a = document.querySelector('${BODY} a'); return !!a && a.textContent === 'https://example.com/old' && a.getAttribute('href') === 'https://example.com/old' && a.target === '_blank'
        && document.querySelector('${BODY}').textContent === '주소는 https://example.com/old. 끝' })()`, 8000), String(await evaluate(`document.querySelector('${BODY}')?.innerHTML`)))
    check('저장은 그대로다(링크 없음)', (await saved(old)).every((r) => r.text.link === null))

    // ④ ★ 서식 · 멘션 · 색 · 날짜 · 빈 줄이 든 댓글을 고쳐 한 글자를 더해도 나머지 런이 그대로다.
    const kept = await makePage(`댓글 고치기 ${stamp}`)
    const url = 'https://example.com/kept'
    await createDiscussion(ctx, {
      pageId: kept,
      richText: [
        textRun('굵게', { bold: true }), textRun(' '), textRun('색', { color: 'red' }), textRun(' '), textRun('배경', { color: 'blue_background', italic: true }),
        { ...textRun('링크', { underline: true }), href: url, text: { content: '링크', link: { url } } },
        textRun('\n\n', { bold: true }), userMentionRun(mate.userId, { bold: true }), textRun(' '), pageMentionRun(rich), textRun(' '),
        dateMentionRun({ start: '2026-01-02' }), textRun('\n'), textRun('code', { code: true, strikethrough: true }), textRun(' 끝'),
      ],
    })
    const before = await saved(kept)
    await openPanel(kept)
    check('★ 패널이 색 · 배경색 · 날짜 · 링크를 보인다',
      await waitFor(`!!document.querySelector('${BODY} .blk-color[data-color="red"]') && !!document.querySelector('${BODY} .blk-color[data-color="blue_background"]')
        && (document.querySelector('${BODY}')?.textContent ?? '').includes('1월 2일') &&!!document.querySelector('${BODY} a[href="${url}"]')
        && !!document.querySelector('${BODY} [data-testid="comment-mention"][data-user-id="${mate.userId}"]')`, 8000), String(await evaluate(`document.querySelector('${BODY}')?.innerHTML`)))
    check('고치기를 누른다', await clickIn(THREAD, '고치기'))
    check('★ 고치기 입력칸이 서식째 · 글 끝에 캐럿', await waitFor(`document.activeElement === document.querySelector('${EDIT}') && !!document.querySelector('${EDIT} strong') && !!document.querySelector('${EDIT} .blk-color[data-color="red"]')`, 5000))
    await typeText('!')
    check('저장한다', await clickIn(THREAD, '저장'))
    const after = await saved(kept, (runs) => plain(runs).endsWith('끝!'))
    const expected = before.map((r, i) => (i === before.length - 1 ? { ...r, plain_text: ' 끝!', text: { ...r.text, content: ' 끝!' } } : r))
    check('★ 한 글자를 더한 것 말고는 런이 그대로다', before.length > 10 && JSON.stringify(after) === JSON.stringify(expected), JSON.stringify([before, after]))

    // ⑤ 두 줄 — Enter 는 줄바꿈이고 저장은 \n.
    const two = await makePage(`댓글 두 줄 ${stamp}`)
    await openPanel(two)
    await clickSelector(NEW)
    await typeText('첫 줄')
    await key('Enter')
    await typeText('둘째 줄')
    check('Enter 는 보내지 않는다', (await listDiscussions(ctx, two)).discussions.length === 0)
    await clickText('코멘트 남기기')
    const twoRuns = await saved(two)
    check('★ 저장은 \\n 이다', twoRuns.length === 1 && plain(twoRuns) === '첫 줄\n둘째 줄', JSON.stringify(twoRuns))
    check('★ 두 줄로 보인다', await waitFor(`document.querySelector('${BODY}')?.innerText === '첫 줄\\n둘째 줄'`, 8000), String(await evaluate(`document.querySelector('${BODY}')?.innerText`)))

    // ⑥ 보내기가 실패하면 친 글이 서식째 남는다.
    await clickSelector(NEW)
    await toggled('b', '남을 글')
    await send('Network.setBlockedURLs', { urls: [`*/pages/${two}/discussions*`] })
    try {
      await key('Enter', MOD)
      check('★ 보내기가 거절되면 까닭을 말하고 친 글이 서식째 남는다',
        await waitFor(`(document.querySelector('${PANEL} [role="alert"]')?.textContent ?? '').includes('연결에 실패') && document.querySelector('${NEW} strong')?.textContent === '남을 글'`, 8000))
    } finally {
      await send('Network.setBlockedURLs', { urls: [] })
    }
    await clickText('코멘트 남기기')
    check('다시 보내면 간다', (await plain(await saved(two, (runs) => plain(runs) === '남을 글'))) === '남을 글')

    // ⑦ 본문의 "고른 글자에 코멘트" 창 — `@` 로 부르고 Ctrl+Enter.
    const bodyPage = await makePage(`댓글 본문 창 ${stamp}`)
    const block = randomUUID()
    await saveBody(bodyPage, { blocks: [{ id: block, type: 'paragraph', title: [textRun('가나다라마바사')], properties: {}, format: {}, children: [] }] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${bodyPage}` })
    await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
    for (let attempt = 0; attempt < 3 && (await evaluate('window.getSelection().toString()')) !== '마바사'; attempt += 1) {
      const box = await line(block)
      await click(box.x + 4, box.y + box.h / 2)
      await sleep(200)
      await key('End')
      for (let i = 0; i < 3; i += 1) await key('ArrowLeft', SHIFT)
      await waitFor(`window.getSelection().toString() === '마바사'`, 2000)
    }
    check('전제 — "코멘트 달기" 가 뜬다', await waitFor(`!!document.querySelector('[data-testid="comment-selection"]')`, 8000))
    await clickSelector('[data-testid="comment-selection"]')
    const COMPOSE = '[aria-label="고른 글자에 남길 코멘트"]'
    check('★ 창을 열면 입력칸에 포커스', await waitFor(`document.activeElement === document.querySelector('${COMPOSE}')`, 8000))
    await typeText('@')
    for (const ch of mateName) await typeText(ch)
    check('★ 본문의 창에서도 @ 후보가 뜬다', await waitFor(`!!document.querySelector('[data-testid="comment-mention-option"][data-id="${mate.userId}"]')`, 8000))
    await key('Enter')
    check('고르면 "@이름 " 이 들어간다', await waitFor(`${fieldText(COMPOSE)} === ${JSON.stringify(`@${mateName} `)}`, 5000), String(await evaluate(fieldText(COMPOSE))))
    await typeText('봐 주세요')
    await key('Enter', MOD)
    const bodyRuns = await saved(bodyPage)
    check('★ Ctrl+Enter 로 보낸다 — 멘션 런', bodyRuns.map((r) => mentionTarget(r)?.id).includes(mate.userId), JSON.stringify(bodyRuns))
    let inbox = []
    for (let i = 0; i < 40 && !inbox.some((it) => it.kind === 'mention' && it.pageId === bodyPage); i += 1) {
      inbox = await listInbox(mate.ctx)
      if (!inbox.some((it) => it.kind === 'mention' && it.pageId === bodyPage)) await sleep(250)
    }
    check('★ 그 사람에게 멘션 알림이 간다', inbox.some((it) => it.kind === 'mention' && it.pageId === bodyPage), JSON.stringify(inbox))

    // ⑧ 사진 — 밝게 · 어둡게 · 375px.
    const shots = async (suffix) => {
      await openPanel(kept)
      await waitFor(`!!document.querySelector('${BODY} [data-testid="comment-mention"]')`, 8000)
      await clickIn(THREAD, '고치기')
      await waitFor(`!!document.querySelector('${EDIT}')`, 5000)
      await snap(`cf1-${suffix}.png`)
    }
    await shots('light')
    await setDark(true)
    await shots('dark')
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 1, mobile: false })
    try {
      await shots('375-dark')
      check('★ 375px — 입력칸이 화면 안이다', await evaluate(`(() => { const r = document.querySelector('${EDIT}').getBoundingClientRect(); return r.left >= 0 && r.right <= 375 })()`))
    } finally {
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
