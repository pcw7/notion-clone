import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, browseAs, check, clickSelector, clickText, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send,
    session, waitFor, workspaceId,
  } = e2e

  if (sectionIf('데이터베이스 접근 요청 (RQ-2 · F-06-15)')) { try {
    // 동료가(브라우저 세션을 동료로 바꾼다) 볼 수 없는 풀페이지 데이터베이스의 `/db/…` 주소를 열면 권한 없음 화면 → 메시지를 붙여 요청 →
    // 소유자의 인박스 줄이 `/db/…?share=1` 로 데려가 공유 패널의 요청 줄에서 허락 → 동료가 새로 열면 표가 보인다. 그리고 읽기만 받은 동료가
    // 데이터베이스의 공유 패널에서 메시지를 붙여 편집 권한을 요청한다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다. 브라우저
    // 세션과 소유자의 인박스는 끝에 되돌린다.
    const stamp = Date.now()
    const dbName = `요청받을 표 ${stamp}`
    const created = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: dbName, privateTop: true }) })).json()).database
    const dbId = created?.id
    const asker = await joinAs(workspaceId, await createUser(`표 요청하는 동료 ${stamp}`), 'member')
    const reader = await joinAs(workspaceId, await createUser(`표 읽기만 받은 동료 ${stamp}`), 'member')
    const asReader = { ...json, cookie: `nc_session=${reader.token}` }
    const DB_URL = `${BASE}/w/${workspaceId}/db/${dbId}`
    const DIALOG = '[role="dialog"][aria-label="공유 설정"]'
    const REQ_ROW = '[data-testid="access-requests"] [data-testid="access-request-row"]'
    const MESSAGE = `표 링크를 받았어요 ${stamp}`
    const EDIT_MESSAGE = `행을 고치고 싶어요 ${stamp}`
    const typeInto = (selector, text) =>
      evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)})
          if (!el) return false
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(text)})
          el.dispatchEvent(new Event('input', { bubbles: true }))
          return el.value === ${JSON.stringify(text)}
        })()`)

    try {
      check('전제 — 개인 데이터베이스를 만들었다', typeof dbId === 'string', JSON.stringify(created))

      // ① 요청하는 쪽 — 권한 없음 화면(데이터베이스 문구) · 메시지를 붙여 요청
      await browseAs(asker.token)
      await send('Page.navigate', { url: DB_URL })
      check('★ 볼 수 없는 데이터베이스의 `/db/…` 주소가 404 가 아니라 권한 없음 화면이다 — 제목은 싣지 않는다',
        (await waitFor(`!!document.querySelector('[data-testid="no-access"]')`, 15000))
          && (await evaluate(`(document.querySelector('[data-testid="no-access"] h1')?.textContent ?? '').includes('데이터베이스')
              && !document.body.textContent.includes(${JSON.stringify(dbName)})`)),
        await evaluate(`document.body.textContent.slice(0, 120)`))
      let composed = false
      for (let i = 0; i < 10 && !composed; i += 1) {
        await clickSelector('[data-testid="access-request-message-toggle"]')
        composed = await waitFor(`!!document.querySelector('[data-testid="access-request-message-input"]')`, 800)
      }
      check('"메시지 붙이기"가 데이터베이스 화면에서도 선다', composed && (await typeInto('[data-testid="access-request-message-input"]', MESSAGE)))
      let sent = false
      for (let i = 0; i < 10 && !sent; i += 1) {
        await clickSelector('[data-testid="access-request"]')
        sent = await waitFor(`!!document.querySelector('[data-testid="access-requested"]')`, 800)
      }
      check('★ 요청하면 "요청했습니다"로 바뀐다', sent)

      // ② 허락하는 쪽 — 인박스의 줄이 `/db/…?share=1` 로 데려간다
      await browseAs(session)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
      const LINK = `ul[aria-label="알림 목록"] a[href="/w/${workspaceId}/db/${dbId}?share=1"]`
      check('★ 소유자의 인박스 요청 줄이 데이터베이스 주소(`/db/…?share=1`)를 가리킨다', await waitFor(`!!document.querySelector('${LINK}')`, 15000),
        await evaluate(`[...document.querySelectorAll('ul[aria-label="알림 목록"] a')].map((a) => a.getAttribute('href')).slice(0, 4).join(' ')`))
      await clickSelector(LINK)
      check('★ 누르면 데이터베이스가 열리고 공유 패널에 요청 줄과 그 글이 선다',
        (await waitFor(`!!document.querySelector('${DIALOG} ${REQ_ROW}')`, 15000))
          && (await evaluate(`document.querySelector('${DIALOG} ${REQ_ROW} [data-testid="access-request-message"]')?.textContent === ${JSON.stringify(MESSAGE)}`)),
        await evaluate(`document.querySelector('${DIALOG}')?.textContent?.slice(0, 160) ?? '(패널 없음)'`))
      check('데이터베이스의 허락 레벨에는 "내용 편집"이 선다',
        await evaluate(`[...document.querySelectorAll('${DIALOG} ${REQ_ROW} [data-testid="access-request-level"] option')].map((o) => o.value).join() === 'view,comment,edit_content,edit,full_access'`))
      for (let i = 0; i < 10; i += 1) {
        await clickSelector(`${DIALOG} ${REQ_ROW} [data-testid="access-request-approve"]`)
        if (await waitFor(`!document.querySelector('${DIALOG} ${REQ_ROW}')`, 1500)) break
      }
      check('★ 허락하면 읽기를 줬다고 말한다',
        await waitFor(`(document.querySelector('${DIALOG} [role="status"]')?.textContent ?? '').includes('읽기 권한을 줬습니다')`, 10000))

      // ③ 허락된 뒤 — 새로 열면 표가 보인다
      await browseAs(asker.token)
      await send('Page.navigate', { url: DB_URL })
      check('★ 허락된 동료가 `/db/…` 를 새로 열면 권한 없음이 아니라 표가 보인다',
        (await waitFor(`document.body.textContent.includes(${JSON.stringify(dbName)}) && !document.querySelector('[data-testid="no-access"]')`, 15000)),
        await evaluate(`document.body.textContent.slice(0, 120)`))

      // ④ 편집 권한 요청 — 읽기만 받은 동료가 데이터베이스 공유 패널에서 메시지를 붙여
      const granted = await fetch(`${apiUrl}/pages/${dbId}/access`, {
        method: 'POST', headers: authed,
        body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: reader.userId }, level: 'view' }),
      })
      check('전제 — 다른 동료에게 데이터베이스를 읽기로 줬다', granted.ok, String(granted.status))
      await browseAs(reader.token)
      await send('Page.navigate', { url: DB_URL })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`, 15000)
      let opened = false
      for (let i = 0; i < 10 && !opened; i += 1) {
        await clickText('공유')
        opened = await waitFor(`!!document.querySelector('${DIALOG} [data-testid="edit-request-send"]')`, 1500)
      }
      check('★ 읽기만 받은 사람의 데이터베이스 공유 패널에 "편집 권한 요청"과 접힌 "메시지 붙이기"가 선다',
        opened && (await evaluate(`!!document.querySelector('${DIALOG} [data-testid="access-request-message-toggle"]')
            && !document.querySelector('${DIALOG} [data-testid="access-request-message-input"]')`)),
        await evaluate(`document.querySelector('${DIALOG}')?.textContent?.slice(0, 200) ?? '(패널 없음)'`))
      let editComposed = false
      for (let i = 0; i < 10 && !editComposed; i += 1) {
        await clickSelector(`${DIALOG} [data-testid="access-request-message-toggle"]`)
        editComposed = await waitFor(`!!document.querySelector('${DIALOG} [data-testid="access-request-message-input"]')`, 800)
      }
      check('"메시지 붙이기"를 누르면 입력칸과 글자 수가 선다',
        editComposed && (await evaluate(`document.querySelector('${DIALOG} [data-testid="access-request-message-count"]')?.textContent === '0 / 500'`)))
      check('★ 501자를 쓰면 글자 수가 501 / 500 이고 편집 권한 요청 단추가 막힌다',
        (await typeInto(`${DIALOG} [data-testid="access-request-message-input"]`, '가'.repeat(501)))
          && (await waitFor(`document.querySelector('${DIALOG} [data-testid="access-request-message-count"]')?.textContent === '501 / 500'
              && document.querySelector('${DIALOG} [data-testid="edit-request-send"]')?.disabled === true`, 5000)))
      check('글을 쓰면 단추가 풀린다', (await typeInto(`${DIALOG} [data-testid="access-request-message-input"]`, EDIT_MESSAGE))
        && (await waitFor(`document.querySelector('${DIALOG} [data-testid="edit-request-send"]')?.disabled === false`, 5000)))
      await clickSelector(`${DIALOG} [data-testid="edit-request-send"]`)
      check('★ 메시지를 붙여 보내면 "편집 권한을 요청했습니다"로 바뀐다',
        await waitFor(`(document.querySelector('${DIALOG} [data-testid="edit-requested"]')?.textContent ?? '').includes('편집 권한을 요청했습니다')`, 10000))
      const readerView = await (await fetch(`${apiUrl}/pages/${dbId}/access`, { headers: asReader })).json()
      check('서버도 요청했다고 안다', readerView.editRequest?.requested === true, JSON.stringify(readerView.editRequest))
      const ownerView = await (await fetch(`${apiUrl}/pages/${dbId}/access`, { headers: authed })).json()
      const editRow = (ownerView.requests ?? []).find((r) => r.requesterId === reader.userId)
      check('★ 소유자의 요청 목록에 편집 요청 · 요청 레벨은 내용 편집 · 붙인 글',
        editRow?.kind === 'edit_access' && editRow?.requestedLevel === 'edit_content' && editRow?.message === EDIT_MESSAGE, JSON.stringify(editRow))
    } finally {
      await browseAs(session)
      const mine = await (await fetch(`${apiUrl}/inbox`, { headers: authed })).json()
      const ids = (mine.items ?? []).filter((i) => i.pageId === dbId).flatMap((i) => i.notificationIds)
      if (ids.length > 0) {
        await fetch(`${apiUrl}/inbox`, { method: 'PATCH', headers: authed, body: JSON.stringify({ ids, read: true, archived: true }) })
      }
      // 이 절이 만든 개인 데이터베이스를 치운다 — 뒤 절이 개인 섹션이 비었다고 기대한다(FX-8).
      if (typeof dbId === 'string') await fetch(`${apiUrl}/pages/${dbId}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
    await sleep(1000)
  } catch (thrown) { await sectionThrew(thrown) } }
}
