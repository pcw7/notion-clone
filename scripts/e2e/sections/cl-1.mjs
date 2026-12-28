import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    afterFocusTimer, api, BASE, browseAs, check, click, clickSelector, clickText, createDiscussion, createUser, ctx, evaluate, gap, joinAs, key,
    line, makePage, openTab, openUntil, para, saveBody, sectionIf, sectionThrew, send, session, setDark, SHIFT, snap, textRun, typeText,
    userMentionRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('댓글 링크 복사 (CL-1 · F-05-08)')) { try {
    // 정본 [보강 CL-1]. 글자에 댓글 → 링크 복사(가짜 클립보드) → 새 탭 → 해결된 스레드 → 없는 스레드 → 인박스 → 행 페이지 · 피크 → 보기 권한
    // 동료 → 375px · 어두운 화면. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const src = (path) => new URL(`../../../src/lib/${path}`, import.meta.url).href
    const comments = await import(src('comment/discussion.ts'))
    const acl = await import(src('permissions/acl.ts'))
    const { query } = await import(src('db/pool.ts'))
    const stamp = Date.now()
    const mate = await joinAs(workspaceId, await createUser(`링크 동료 ${stamp}`), 'member')

    const page = await makePage(`댓글 링크 ${stamp}`)
    const other = await makePage(`댓글 링크 다른 ${stamp}`)
    const target = randomUUID()
    await saveBody(page, { blocks: [...gap(40, '위 문단'), { ...para('목표 문장 가나다라마'), id: target }, ...gap(25, '아래 문단')] })

    const PANEL = '[role="dialog"][aria-label="코멘트"]'
    const article = (id) => `${PANEL} article[data-discussion-id="${id}"]`
    const copyButton = (id) => `${article(id)} [data-testid="comment-copy-link"]`
    const panelText = `(document.querySelector('${PANEL}')?.textContent ?? '')`
    const panelHas = (text) => waitFor(`${panelText}.includes(${JSON.stringify(text)})`, 10000)
    const focusedJs = (id) => `!!document.querySelector('${article(id)}')?.className.includes('border-neutral-900')`
    // 붙박이 상단 바(44px) 밑에 숨으면 보이는 것이 아니다
    const inViewJs = (id) => `(() => { const r = document.querySelector('.blk-editor [data-block-id="${id}"]')?.getBoundingClientRect(); return !!r && r.top >= 44 && r.bottom <= innerHeight })()`
    const linkOf = (pageId, id) => `${BASE}/w/${workspaceId}/${pageId}?d=${id}`
    const fakeClipboard = () => evaluate(`(() => { window.__copied = null; navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve() } })()`)
    const go = async (url) => {
      await send('Page.navigate', { url })
      await waitHydrated('[data-testid="comment-panel-toggle"]', 20000)
    }
    const noDialog = `!document.querySelector('${PANEL}')`
    const look = () => evaluate(`JSON.stringify({ at: location.pathname + location.search + location.hash, y: Math.round(scrollY), panel: ${panelText}.slice(0, 200) })`)
    const listOf = async (pageId) => {
      const listed = await comments.listDiscussions(ctx, pageId)
      return listed.ok ? listed.discussions : []
    }

    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      // ① 글자에 댓글 — 고른 세 글자에 코멘트를 달고 링크를 복사한다.
      await go(`${BASE}/w/${workspaceId}/${page}`)
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      // 쓸 수 있는지(canComment)는 편집기가 스레드 목록을 읽은 뒤에 안다 — 그 전에 고르면 "코멘트 달기"가 뜨지 않는다
      await waitFor(`performance.getEntriesByType('resource').some((r) => r.name.includes('/discussions?resolved=false') && r.responseEnd > 0)`, 15000)
      await evaluate(`document.querySelector('[data-block-id="${target}"]').scrollIntoView({ block: 'center' })`)
      const box = await line(target)
      await click(box.x + 4, box.y + box.h / 2)
      await afterFocusTimer()
      await key('End')
      for (let i = 0; i < 3; i += 1) await key('ArrowLeft', SHIFT)
      check('전제 — 세 글자를 골랐다', await waitFor('window.getSelection().toString().length === 3', 3000))
      await sleep(120)
      check('전제 — "코멘트 달기" 가 뜬다', await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '코멘트 달기')`, 5000))
      // 화면 가운데의 선택에서는 서식 툴바가 이 단추를 덮는다(CL-1 의 것이 아니다 — 보고) — 좌표로 누르지 않는다
      await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '코멘트 달기').click()`)
      await clickSelector('textarea[aria-label="고른 글자에 남길 코멘트"]')
      await typeText('이 문장 봐 주세요')
      await clickText('남기기')
      check('전제 — 스레드가 패널에 열린다', await panelHas('이 문장 봐 주세요'))
      const [anchored] = await listOf(page)
      const url = linkOf(page, anchored.id)
      await fakeClipboard()
      await clickSelector(copyButton(anchored.id))
      check('★ 스레드의 "링크 복사" 가 페이지 주소에 ?d= 를 붙여 복사한다', await waitFor(`window.__copied === ${JSON.stringify(url)}`, 5000), String(await evaluate('window.__copied')))
      check('★ 복사했다고 알린다', await panelHas('댓글 링크를 복사했습니다.'))
      await snap('cl1-copied.png')
      await evaluate(`(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('거부')); document.execCommand = () => false })()`)
      await clickSelector(copyButton(anchored.id))
      check('★ 복사가 막히면 주소를 보여 직접 복사하게 한다', await panelHas(`이 링크를 직접 복사하세요: ${url}`), await look())

      // ② 새 탭에서 열기 — 패널 · 강조 · 본문 자리 · 주소 정리 · #블록 은 남는다 · 새로 고침은 닫힌 채.
      const tab = await openTab(`${url}#없는블록`)
      check('★ 새 탭에서 열면 그 스레드가 열리고 강조된다', await tab.waitFor(focusedJs(anchored.id), 20000), await tab.evaluate(panelText))
      check('★ 글에 붙은 스레드면 본문의 그 자리가 화면에 들어온다(맨 위가 아니다)',
        await tab.waitFor(`${inViewJs(target)} && scrollY > 300`, 15000), String(await tab.evaluate('Math.round(scrollY)')))
      check('★ 주소에서 d 가 사라지고 #… 은 남는다',
        await tab.waitFor(`location.search === '' && location.hash === ${JSON.stringify(`#${encodeURIComponent('없는블록')}`)}`, 5000), await tab.evaluate('location.href'))
      check('★ 블록을 고르지는 않는다', await tab.evaluate(`document.querySelectorAll('.blk-selected').length === 0`))
      await tab.send('Page.reload')
      const reloaded = await tab.waitFor(`(() => { const t = document.querySelector('[data-testid="comment-panel-toggle"]'); return !!t && Object.keys(t).some((k) => k.startsWith('__reactProps')) && location.search === '' })()`, 20000)
      await sleep(1000)
      check('★ 새로 고쳐도 패널은 닫힌 채', reloaded && (await tab.evaluate(noDialog)), await tab.evaluate(panelText))
      await tab.send('Page.close')

      await go(url)
      await waitFor(focusedJs(anchored.id), 15000)
      await waitFor(inViewJs(target), 15000)
      await sleep(800)
      await snap('cl1-open.png')

      // ③ 해결된 스레드 — "해결됨" 탭으로 연다.
      await comments.setDiscussionResolved(ctx, anchored.id, true)
      await go(url)
      check('★ 해결된 스레드의 링크는 "해결됨" 목록으로 연다',
        await waitFor(`${focusedJs(anchored.id)} && [...document.querySelectorAll('${PANEL} [role="group"] button')].some((b) => b.textContent.trim() === '해결됨' && b.getAttribute('aria-pressed') === 'true')`, 15000), await look())
      check('★ 해결된 스레드에도 링크 복사가 있고 본문 자리가 보인다',
        (await evaluate(`!!document.querySelector('${copyButton(anchored.id)}')`)) && (await waitFor(inViewJs(target), 15000)), await look())
      await snap('cl1-resolved.png')

      // ④ 없는 스레드 — 지운 것 · 남의 페이지의 것 · 아무 글자. 셋 다 같은 한 줄이고 페이지는 읽힌다.
      const made = async (pageId, text) => (await createDiscussion(ctx, { pageId, richText: [textRun(text)] })).discussionId
      const gone = await made(page, '지울 글')
      const [doomed] = (await listOf(page)).filter((d) => d.id === gone)
      await comments.deleteComment(ctx, doomed.comments[0].id)
      const elsewhere = await made(other, '다른 페이지의 글')
      for (const [name, id] of [['지운 스레드', gone], ['다른 페이지의 스레드', elsewhere], ['잘못된 id', 'nope']]) {
        await go(linkOf(page, id))
        check(`★ ${name} — "이 코멘트를 찾을 수 없습니다" · 페이지는 읽힌다`,
          (await panelHas('이 코멘트를 찾을 수 없습니다.')) && (await waitFor(`!!document.querySelector('[data-block-id="${target}"]') && location.search === ''`, 10000))
            && !(await evaluate(`${panelText}.includes('다른 페이지의 글')`)),
          await look())
      }
      await snap('cl1-missing.png')

      // ⑤ 인박스 — 답글 · 댓글 안 멘션 알림이 같은 주소로 가고, 눌러 열면(화면 안 이동) 그 스레드가 열린다.
      await query(
        `UPDATE notification SET read_at = coalesce(read_at, now()), archived_at = coalesce(archived_at, now()) WHERE recipient_id = $1 AND workspace_id = $2`,
        [ctx.userId, workspaceId])
      const mine = await made(page, '답을 기다립니다')
      await comments.replyToDiscussion(mate.ctx, mine, [textRun('답합니다')])
      const mentioned = (await createDiscussion(mate.ctx, { pageId: other, richText: [userMentionRun(ctx.userId), textRun(' 여기요')] })).discussionId
      const href = (id, pageId) => `ul[aria-label="알림 목록"] a[href="/w/${workspaceId}/${pageId}?d=${id}"]`
      const openInbox = async () => {
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
        return waitFor(`!!document.querySelector('${href(mine, page)}')`, 20000)
      }
      check('★ 답글 알림이 그 스레드의 주소를 가리킨다', await openInbox(), await evaluate(`[...document.querySelectorAll('ul[aria-label="알림 목록"] a')].map((a) => a.getAttribute('href')).join()`))
      check('★ 댓글 안 멘션 알림도 같은 주소다', await waitFor(`!!document.querySelector('${href(mentioned, other)}')`, 10000))
      await waitHydrated(href(mine, page), 15000)
      await evaluate('window.__kept = true')
      await clickSelector(href(mine, page))
      check('★ 알림을 누르면(새로 받지 않고 옮겨) 그 스레드가 열리고 d 가 지워진다',
        await waitFor(`${focusedJs(mine)} && location.search === '' && window.__kept === true`, 20000), await look())
      await evaluate('history.back()')
      await waitFor(`location.pathname.endsWith('/inbox')`, 10000)
      await evaluate('history.forward()')
      await waitFor(`location.pathname.endsWith('/${page}') && !!document.querySelector('[data-block-id="${target}"]')`, 15000)
      await sleep(1000)
      check('★ 뒤로 · 앞으로 가도 다시 열리지 않는다(Next 의 히스토리가 온전하다 — 새로 받지 않았다)',
        await evaluate(`location.search === '' && window.__kept === true && ${noDialog}`), await look())

      // ⑥ 행 페이지 · 피크 — 피크에서 복사해도 행 페이지의 주소.
      const db = (await api('POST', '/databases', { name: `링크 표 ${stamp}`, privateTop: true })).body.database
      const titleId = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('행 하나')] } }] })).body.row.id
      const onRow = await made(row, '행의 댓글')
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${db.defaultViewId}&peek=${row}` })
      const PEEK_TOGGLE = '[data-testid="row-peek"] [data-testid="comment-panel-toggle"]'
      await waitHydrated(PEEK_TOGGLE, 20000)
      await openUntil(PEEK_TOGGLE, copyButton(onRow))
      await waitFor(`!!document.querySelector('${copyButton(onRow)}')`, 15000)
      await fakeClipboard()
      await clickSelector(copyButton(onRow))
      check('★ 피크에서 복사하면 행 페이지의 주소다', await waitFor(`window.__copied === ${JSON.stringify(linkOf(row, onRow))}`, 5000), String(await evaluate('window.__copied')))
      await go(linkOf(row, onRow))
      check('★ 행 페이지의 링크도 그 스레드를 연다', await waitFor(focusedJs(onRow), 15000), await look())

      // ⑦ 보기 권한의 동료 — 링크가 열리고 복사할 수 있다(쓰는 단추는 없다).
      await acl.stopInheriting(ctx, page)
      await acl.grantAccess(ctx, page, { type: 'user', id: ctx.userId }, 'full_access')
      await acl.grantAccess(ctx, page, { type: 'user', id: mate.userId }, 'view')
      await acl.revokeAccess(ctx, page, { type: 'workspace_everyone' })
      await browseAs(mate.token)
      await go(linkOf(page, mine))
      check('★ 보기 권한의 동료에게도 그 스레드가 열린다', await waitFor(focusedJs(mine), 20000), await look())
      await fakeClipboard()
      await clickSelector(copyButton(mine))
      check('★ 동료도 링크를 복사한다 · 답글 단추는 없다',
        (await waitFor(`window.__copied === ${JSON.stringify(linkOf(page, mine))}`, 5000))
          && (await evaluate(`![...document.querySelectorAll('${article(mine)} button')].some((b) => b.textContent.trim() === '답글')`)))

      // ⑧ 375px · 어두운 화면.
      await browseAs(session)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 1, mobile: true })
      await setDark(true)
      await go(linkOf(page, mine))
      await waitFor(focusedJs(mine), 20000)
      await fakeClipboard()
      await clickSelector(copyButton(mine))
      await panelHas('댓글 링크를 복사했습니다.')
      const fits = await evaluate(`(() => { const r = document.querySelector('${copyButton(mine)}').getBoundingClientRect(); return { right: Math.round(r.right), width: innerWidth, doc: document.documentElement.scrollWidth } })()`)
      check('★ 375px 에서도 단추가 화면 안이고 가로로 넘치지 않는다', fits.right <= fits.width && fits.doc <= fits.width, JSON.stringify(fits))
      await snap('cl1-375-dark.png')
    } finally {
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
      await browseAs(session)
      await key('Escape')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
