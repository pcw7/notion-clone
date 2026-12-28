import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, block, check, clickSelector, createUser, evaluate, joinAs, json, key, saveBody, sectionIf, sectionThrew, send, textRun,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('잠금의 나머지 (LO-1)')) { try {
    // ① 페이지를 동료가 잠그면 고칠 수 있는 사람(소유자)의 화면에는 "OOO 님이 잠금" · 볼 수만 있는 사람에게는 잠김만(이름 · 문구가 없다)
    // ② 행 하나를 잠그면 표에서 그 행에 자물쇠 · 칸을 누르면 미리 알림(편집기가 열리지 않는다) · 다른 행은 고쳐진다
    // ③ 인라인 데이터베이스의 메뉴에서 잠그면 구조 편집(속성 더하기)이 막히고 풀면 된다 · 볼 수만 있는 사람에게는 단추가 없다.
    // 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const lockerName = `잠근이${stamp}`
    const locker = await joinAs(workspaceId, await createUser(lockerName), 'member')
    const viewer = await joinAs(workspaceId, await createUser(`보기만${stamp}`), 'member')
    const as = (who) => ({ ...json, cookie: `nc_session=${who.token}` })
    const grant = (id, who, level) => api('POST', `/pages/${id}/access`, { action: 'grant', principal: { type: 'user', id: who.userId }, level })

    // ① 누가 · 언제
    const doc = (await api('POST', '/pages', { title: `누가 잠갔나 ${stamp}`, privateTop: true })).body.page.id
    await saveBody(doc, { blocks: [block(randomUUID(), 'paragraph', '잠글 본문')] })
    await grant(doc, locker, 'edit')
    await grant(doc, viewer, 'view')
    const put = await api('PUT', `/pages/${doc}/lock`, undefined, as(locker))
    check('전제 — 편집자 동료가 페이지를 잠갔다', put.status === 200 && put.body?.changed === true, JSON.stringify(put))
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}` })
    check('★ 고칠 수 있는 사람(소유자)의 화면에 "OOO 님이 잠금 · …" — 상단 바의 잠김 옆',
      await waitFor(`(document.querySelector('[data-testid="page-lock-note"]')?.textContent ?? '').includes(${JSON.stringify(`${lockerName} 님이 잠금`)})`, 15000),
      await evaluate(`document.querySelector('[data-testid="page-locked"]')?.textContent ?? null`))
    const viewerHtml = await (await fetch(`${BASE}/w/${workspaceId}/${doc}`, { headers: as(viewer) })).text()
    check('★ 볼 수만 있는 사람의 서버 렌더에는 잠김만 — 잠근 사람의 이름도 "님이 잠금" 도 없다',
      viewerHtml.includes('data-testid="page-locked"') && !viewerHtml.includes('page-lock-note') && !viewerHtml.includes('님이 잠금') && !viewerHtml.includes(lockerName))
    await api('DELETE', `/pages/${doc}/lock`)

    // ② 표에서 잠긴 행
    const db = (await api('POST', '/databases', { name: `행 잠금 표 ${stamp}` })).body.database
    const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const titleCell = (text) => ({ propertyId: titleProp, value: { type: 'title', title: [textRun(text)] } })
    const lockedRow = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [titleCell(`잠글 행 ${stamp}`)] })).body.row.id
    const freeRow = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [titleCell(`그대로 행 ${stamp}`)] })).body.row.id
    check('전제 — 행 페이지를 잠갔다', (await api('PUT', `/pages/${lockedRow}/lock`)).status === 200)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    check('★ 표에서 잠긴 행에만 자물쇠(aria-label "잠긴 페이지") — 다른 행에는 없다',
      await waitFor(`document.querySelectorAll('td[data-cell="0:0"] [data-testid="db-row-locked"][aria-label="잠긴 페이지"]').length === 1
          && document.querySelectorAll('td[data-cell="1:0"] [data-testid="db-row-locked"]').length === 0
          && document.querySelectorAll('[data-testid="db-row-locked"]').length === 1`, 15000))
    await waitHydrated('td[data-cell="0:0"]')
    const NOTICE = `(document.querySelector('[data-testid="db-notice"]')?.textContent ?? '')`
    let warned = false
    for (let i = 0; i < 6 && !warned; i += 1) {
      await clickSelector('td[data-cell="0:0"]')
      await key('Enter')
      warned = await waitFor(`${NOTICE}.includes('잠겨 있어 고칠 수 없습니다')`, 1500)
    }
    check('★ 잠긴 행의 칸을 누르면 "잠겨 있어 고칠 수 없습니다" 를 미리 알린다 — 편집기가 열리지 않고 읽기 전용으로 그려진다',
      warned && (await evaluate(`!document.querySelector('td[data-cell="0:0"][data-editing]') && document.querySelector('td[data-cell="0:0"]')?.getAttribute('aria-readonly') === 'true'`)),
      await evaluate(NOTICE))
    let opened = false
    for (let i = 0; i < 6 && !opened; i += 1) {
      await clickSelector('td[data-cell="1:0"]')
      await key('Enter')
      opened = await waitFor(`!!document.querySelector('td[data-cell="1:0"][data-editing]')`, 1500)
    }
    check('★ 다른 행의 칸은 편집기가 열린다', opened && (await evaluate(`document.querySelector('td[data-cell="1:0"]')?.getAttribute('aria-readonly') !== 'true'`)))
    await key('Escape')
    const lockedPatch = await api('PATCH', `/rows/${lockedRow}`, { cells: [titleCell('서버도 거부')] })
    const freePatch = await api('PATCH', `/rows/${freeRow}`, { cells: [titleCell('다른 행은 고친다')] })
    check('서버 판정이 진실이다 — 잠긴 행 409 locked · 다른 행 200', lockedPatch.status === 409 && lockedPatch.body?.error === 'locked' && freePatch.status === 200,
      JSON.stringify([lockedPatch.status, freePatch.status]))

    // ③ 인라인 데이터베이스의 잠금
    const host = (await api('POST', '/pages', { title: `인라인 잠금 ${stamp}`, privateTop: true })).body.page.id
    await saveBody(host, { blocks: [block(randomUUID(), 'paragraph', '앞 글')] })
    await grant(host, viewer, 'view')
    const inline = (await api('POST', `/pages/${host}/databases`, { name: `인라인 잠글 표 ${stamp}` })).body.database
    const BOX = `[data-block-id="${inline.id}"] .blk-database-preview`
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
    check('전제 — 인라인 표가 그려졌고 잠그기 단추가 있다',
      await waitFor(`document.querySelector('${BOX}')?.dataset.state === 'ready' && (document.querySelector('${BOX} [data-testid="inline-db-lock-toggle"]')?.textContent ?? '') === '잠그기'`, 15000))
    const addBefore = await api('POST', `/data-sources/${inline.dataSourceId}/properties`, { name: '잠그기 전', type: 'number' })
    check('전제 — 잠그기 전에는 속성을 더한다', addBefore.status === 200 || addBefore.status === 201, String(addBefore.status))

    let lockedInline = false
    for (let i = 0; i < 8 && !lockedInline; i += 1) {
      await waitHydrated(`${BOX} [data-testid="inline-db-lock-toggle"]`)
      await clickSelector(`${BOX} [data-testid="inline-db-lock-toggle"]`)
      lockedInline = await waitFor(`!!document.querySelector('${BOX} [data-testid="inline-db-locked"]')`, 2000)
    }
    check('★ 인라인 데이터베이스의 "잠그기" — 잠김 표시와 "님이 잠금" 한 줄 · 단추는 "잠금 풀기"',
      lockedInline && (await waitFor(`(document.querySelector('${BOX} [data-testid="inline-db-locked"]')?.textContent ?? '').includes('님이 잠금')
          && (document.querySelector('${BOX} [data-testid="inline-db-lock-toggle"]')?.textContent ?? '') === '잠금 풀기'`, 10000)),
      await evaluate(`document.querySelector('${BOX} [data-testid="inline-db-lock-bar"]')?.textContent ?? null`))
    const addLocked = await api('POST', `/data-sources/${inline.dataSourceId}/properties`, { name: '잠근 뒤', type: 'number' })
    check('★ 잠그면 구조 편집(속성 더하기)이 막힌다 (409 locked)', addLocked.status === 409 && addLocked.body?.error === 'locked', JSON.stringify([addLocked.status, addLocked.body?.error]))
    const viewerState = await api('GET', `/databases/${inline.id}/lock`, undefined, as(viewer))
    check('★ 볼 수만 있는 사람의 잠금 상태 — 잠겼다는 것만(단추 · 이름 · 문구가 없다)',
      viewerState.status === 200 && viewerState.body?.locked === true && viewerState.body?.canToggle === false && viewerState.body?.note === null, JSON.stringify(viewerState))

    let unlockedInline = false
    for (let i = 0; i < 8 && !unlockedInline; i += 1) {
      await waitHydrated(`${BOX} [data-testid="inline-db-lock-toggle"]`)
      await clickSelector(`${BOX} [data-testid="inline-db-lock-toggle"]`)
      unlockedInline = await waitFor(`!document.querySelector('${BOX} [data-testid="inline-db-locked"]')`, 2000)
    }
    const addAfter = await api('POST', `/data-sources/${inline.dataSourceId}/properties`, { name: '푼 뒤', type: 'number' })
    check('★ "잠금 풀기" 를 누르면 잠김 표시가 사라지고 구조 편집이 된다', unlockedInline && (addAfter.status === 200 || addAfter.status === 201), String(addAfter.status))
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
