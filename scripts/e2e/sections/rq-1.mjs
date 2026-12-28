import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, json, pagesUrl, sectionIf, sectionThrew, send, session,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('접근 요청 메시지 (RQ-1 · F-06-15)')) { try {
    // 동료가(브라우저 세션을 동료로 바꾼다) 볼 수 없는 페이지의 권한 없음 화면에서 메시지를 붙여 요청하고 → 소유자가 공유 패널과
    // 인박스에서 그 글을 본다. 글에 `<script>` 를 넣어 글자 그대로 보이는지(이스케이프) 본다. 자기 데이터를 스스로 만든다 —
    // E2E_ONLY 로 홀로 돈다. 브라우저 세션과 소유자의 인박스는 끝에 되돌린다.
    const stamp = Date.now()
    const askerName = `메시지 쓰는 동료 ${stamp}`
    const asker = await joinAs(workspaceId, await createUser(askerName), 'member')
    const asAsker = { ...json, cookie: `nc_session=${asker.token}` }
    const docTitle = `메시지를 받을 문서 ${stamp}`
    const doc = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: docTitle, privateTop: true }) })).json()).page.id
    const REQ_ROW = '[data-testid="access-requests"] [data-testid="access-request-row"]'
    const MESSAGE = `<script>window.__rq1 = 1</script> 보고서 때문에 필요해요\n둘째 줄 ${stamp}`
    const typeInto = (selector, text) =>
      evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)})
          if (!el) return false
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(text)})
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return el.value === ${JSON.stringify(text)}
        })()`)

    try {
      // ① 요청하는 쪽 — 접힌 "메시지 붙이기"를 펴고 쓴다
      await browseAs(asker.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}` })
      check('★ 권한 없음 화면에 접힌 "메시지 붙이기" 단추 — 입력칸은 아직 없다 · 요청 단추는 그대로 하나',
        (await waitFor(`!!document.querySelector('[data-testid="access-request-message-toggle"]')`, 15000))
          && !(await evaluate(`!!document.querySelector('[data-testid="access-request-message-input"]')`))
          && (await evaluate(`document.querySelectorAll('[data-testid="access-request"]').length === 1`)))
      let opened = false
      for (let i = 0; i < 10 && !opened; i += 1) {
        await clickSelector('[data-testid="access-request-message-toggle"]')
        opened = await waitFor(`!!document.querySelector('[data-testid="access-request-message-input"]')`, 800)
      }
      check('"메시지 붙이기"를 누르면 입력칸과 글자 수가 선다', opened
        && (await evaluate(`document.querySelector('[data-testid="access-request-message-count"]')?.textContent === '0 / 500'`)))
      // 501자 — 글자 수가 넘었다고 알리고 요청 단추가 막힌다(서버도 거부한다)
      const typedLong = await typeInto('[data-testid="access-request-message-input"]', '가'.repeat(501))
      check('★ 501자를 쓰면 글자 수가 501 / 500 이고 요청 단추가 막힌다',
        typedLong && (await waitFor(`document.querySelector('[data-testid="access-request-message-count"]')?.textContent === '501 / 500'
            && document.querySelector('[data-testid="access-request"]')?.disabled === true`, 5000)))
      const overRes = await fetch(`${pagesUrl}/${doc}/access-requests`, { method: 'POST', headers: asAsker, body: JSON.stringify({ message: '가'.repeat(501) }) })
      check('서버도 501자를 400 invalid_message 로 거부한다', overRes.status === 400 && (await overRes.json()).error === 'invalid_message', String(overRes.status))
      check('전제 — 거부한 요청은 줄을 남기지 않는다 · 아직 "요청했습니다"가 아니다',
        !(await evaluate(`!!document.querySelector('[data-testid="access-requested"]')`)))

      const typed = await typeInto('[data-testid="access-request-message-input"]', MESSAGE)
      check('글을 쓰면 글자 수가 바뀐다', typed && (await waitFor(`document.querySelector('[data-testid="access-request-message-count"]')?.textContent === '${[...MESSAGE].length} / 500'`, 5000)))
      let sent = false
      for (let i = 0; i < 10 && !sent; i += 1) {
        await clickSelector('[data-testid="access-request"]')
        sent = await waitFor(`!!document.querySelector('[data-testid="access-requested"]')`, 800)
      }
      check('★ 메시지를 붙여 보내면 "요청했습니다"로 바뀐다', sent)

      // ② 허락하는 쪽 — 공유 패널의 요청 줄 아래에 글이 글자 그대로 선다
      await browseAs(session)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}?share=1` })
      check('★ 공유 패널의 요청 줄 아래에 그 글이 선다 — `<script>` 도 글자 그대로(실행되지 않는다) · 줄바꿈은 그대로',
        (await waitFor(`!!document.querySelector('${REQ_ROW} [data-testid="access-request-message"]')`, 15000))
          && (await evaluate(`(() => {
              const q = document.querySelector('${REQ_ROW} [data-testid="access-request-message"]')
              return q.textContent === ${JSON.stringify(MESSAGE)} && q.querySelector('script') === null && window.__rq1 === undefined
            })()`)),
        await evaluate(`document.querySelector('${REQ_ROW}')?.textContent ?? '(줄 없음)'`))

      // ③ 인박스의 요청 줄 아래에도
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
      const inboxMessage = `([...document.querySelectorAll('ul[aria-label="알림 목록"] li')].find((li) => li.textContent.includes(${JSON.stringify(docTitle)}))?.querySelector('[data-testid="inbox-request-message"]') ?? null)`
      check('★ 인박스의 요청 줄 아래에도 그 글이 글자 그대로 선다',
        await waitFor(`${inboxMessage}?.textContent === ${JSON.stringify(MESSAGE)} && ${inboxMessage}.querySelector('script') === null && window.__rq1 === undefined`, 15000),
        await evaluate(`${inboxMessage}?.textContent ?? '(글 없음)'`))

      // ④ N3 — 알림 목록 API 의 요청 줄은 요청한 사람에게 가지 않는다(요청한 사람의 인박스에는 이 요청이 없다)
      const askerInbox = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, { headers: asAsker })).json()
      check('요청한 사람의 인박스에는 이 요청도 글도 없다', !JSON.stringify(askerInbox).includes('보고서 때문에 필요해요'))
    } finally {
      await browseAs(session)
      const mine = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, { headers: authed })).json()
      const ids = (mine.items ?? []).filter((i) => i.pageId === doc).flatMap((i) => i.notificationIds)
      if (ids.length > 0) {
        await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, {
          method: 'PATCH', headers: authed, body: JSON.stringify({ ids, read: true, archived: true }),
        })
      }
      // 이 절이 만든 개인 페이지를 치운다 — 뒤 절이 개인 페이지 섹션이 비었다고 기대한다(FX-8).
      await fetch(`${pagesUrl}/${doc}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
    await sleep(1000)
  } catch (thrown) { await sectionThrew(thrown) } }
}
