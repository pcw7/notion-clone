import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createBareWorkspace, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session,
    waitFor, waitHydrated,
  } = e2e

  if (sectionIf('관리자 콘텐츠 검색 동작 — 공유 회수 · 게시 취소 · 즉시 영구 삭제 · 확인 창 취소 · 감사 · 멤버 관리자 403 (CS-3 · F-07-15)')) { try {
    // 정본 [보강 CS-3]. 새 워크스페이스(소유자 · 멤버 관리자 · 멤버 · 게스트) · Enterprise. 멤버의 비공개 페이지(게스트와 공유 — 소유자는 못 본다) · 소유자가 게시한 페이지 ·
    // 멤버의 휴지통 페이지. 소유자의 브라우저로 설정 → 콘텐츠 검색에서 한 줄씩 동작한다. 끝에 원래 세션으로 돌린다.
    const stamp = Date.now()
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { createPage, titleFromPlainText } = await import(new URL('../../../src/lib/block/page.ts', import.meta.url).href)
    const { trashPage } = await import(new URL('../../../src/lib/block/trash.ts', import.meta.url).href)
    const { publishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    const { grantAccess } = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)

    const ws = await createBareWorkspace(`콘텐츠 동작 ${stamp}`)
    const owner = await joinAs(ws, await createUser(`동작소유자 ${stamp}`), 'owner')
    const admin = await joinAs(ws, await createUser(`동작관리자 ${stamp}`), 'membership_admin')
    const member = await joinAs(ws, await createUser(`동작멤버 ${stamp}`), 'member')
    const guest = await joinAs(ws, await createUser(`동작게스트 ${stamp}`), 'guest')
    await setWorkspacePlan(ws, 'enterprise')

    const word = `csx${stamp}`
    const pageOf = async (who, title) => (await createPage(who.ctx, { title: titleFromPlainText(`${word} ${title}`), privateTop: true })).id
    const shared = await pageOf(member, '게스트 공유')
    await grantAccess(member.ctx, shared, { type: 'user', id: guest.userId }, 'view')
    const pub = await pageOf(owner, '웹 게시')
    const published = await publishPage(owner.ctx, pub)
    const token = published.ok ? published.value.token : null
    const gone = await pageOf(member, '휴지통')
    await trashPage(member.ctx, gone)

    const R = '[data-testid="admin-content-search"]'
    const rowOf = (id) => `${R} [data-testid="admin-content-row"][data-page-id="${id}"]`
    const rowsAre = (ids) => waitFor(`(() => { const got = [...document.querySelectorAll('${R} [data-testid="admin-content-row"]')].map((r) => r.dataset.pageId).sort(); return JSON.stringify(got) === ${JSON.stringify(JSON.stringify([...ids].sort()))} })()`, 10000)
    const audienceIs = (id, audience) => waitFor(`document.querySelector(${JSON.stringify(rowOf(id))})?.dataset.audience === ${JSON.stringify(audience)}`, 10000)
    const as = (who) => ({ cookie: `nc_session=${who.token}` })
    const status = async (path, who) => (await fetch(`${BASE}${path}`, { headers: who ? as(who) : {}, redirect: 'manual' })).status
    const lifecycleOf = async (id) => (await dbQuery(`SELECT lifecycle FROM block WHERE id = $1`, [id]))[0]?.lifecycle
    const guestEntries = async () => Number((await dbQuery(`SELECT count(*)::int AS n FROM acl_entry WHERE node_kind = 'block' AND node_id = $1 AND principal_id = $2`, [shared, guest.userId]))[0].n)
    const linkEnabled = async () => (await dbQuery(`SELECT enabled FROM public_link WHERE node_id = $1`, [pub]))[0]?.enabled
    const openMenuItem = async (id, action) => {
      await clickSelector(`${rowOf(id)} [data-testid="admin-content-menu"]`)
      await waitFor(`!!document.querySelector(${JSON.stringify(`${rowOf(id)} [data-testid="admin-content-action-${action}"]`)})`, 5000)
      await clickSelector(`${rowOf(id)} [data-testid="admin-content-action-${action}"]`)
    }
    const dialogText = () => evaluate(`document.querySelector('[data-testid="admin-content-confirm-text"]')?.textContent ?? ''`)

    try {
      await browseAs(owner.token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=workspace.content` })
      await waitFor(`!!document.querySelector('${R}')`, 15000)
      await waitHydrated(`${R} [data-testid="admin-content-query"]`)
      await evaluate(`document.querySelector('${R} [data-testid="admin-content-query"]').focus()`)
      await send('Input.insertText', { text: word })
      await clickSelector(`${R} [data-testid="admin-content-submit"]`)
      const listed = await rowsAre([shared, pub, gone])
      const guestView = () => status(`/api/workspaces/${ws}/pages/${shared}/access`, guest) // 볼 수 없는 페이지는 404
      const beforeStatus = await guestView()
      const publicBefore = token === null ? 0 : await status(`/p/${token}`)
      check('전제 — 세 페이지가 찾아지고 게스트는 공유 페이지를 열고 게시 주소는 열린다', listed && beforeStatus === 200 && publicBefore === 200, JSON.stringify([listed, beforeStatus, publicBefore]))

      // ① 공유 보기 → 게스트 항목 회수 — 먼저 확인 창에서 취소하면 아무 일도 없다
      await openMenuItem(shared, 'access')
      const gotEntries = await waitFor(`document.querySelectorAll('[data-testid="admin-content-access-entry"]').length >= 1`, 10000)
      const entryNames = await evaluate(`[...document.querySelectorAll('[data-testid="admin-content-access-entry"]')].map((e) => e.textContent)`)
      check('★ 공유 보기 — 그 페이지의 항목이 이름으로 보인다(게스트 포함 · 소유자는 이 페이지에 권한이 없다)', gotEntries && entryNames.some((t) => t.includes(`동작게스트 ${stamp}`)), JSON.stringify(entryNames))
      await evaluate(`(() => { const rows = [...document.querySelectorAll('[data-testid="admin-content-access-entry"]')]; const r = rows.find((e) => e.textContent.includes(${JSON.stringify(`동작게스트 ${stamp}`)})); r.querySelector('[data-testid="admin-content-revoke"]').click(); return true })()`)
      await waitFor(`!!document.querySelector('[data-testid="admin-content-confirm"]')`, 5000)
      const revokeText = await dialogText()
      await clickSelector(`[data-testid="admin-content-confirm-cancel"]`)
      await sleep(600)
      check('★ 접근 회수 확인 창 — 대상 이름 · "되돌릴 수 없고" 를 말하고 취소하면 아무 일도 없다',
        revokeText.includes(`동작게스트 ${stamp}`) && revokeText.includes('되돌릴 수 없') && (await guestEntries()) === 1 && (await guestView()) === 200,
        JSON.stringify([revokeText.slice(0, 80), await guestEntries()]))
      await evaluate(`(() => { const rows = [...document.querySelectorAll('[data-testid="admin-content-access-entry"]')]; const r = rows.find((e) => e.textContent.includes(${JSON.stringify(`동작게스트 ${stamp}`)})); r.querySelector('[data-testid="admin-content-revoke"]').click(); return true })()`)
      await waitFor(`!!document.querySelector('[data-testid="admin-content-confirm"]')`, 5000)
      await clickSelector(`[data-testid="admin-content-confirm-ok"]`)
      const flipped = await audienceIs(shared, 'private')
      await sleep(300)
      const afterStatus = await guestView()
      const searchedAfter = Number((await dbQuery(`SELECT count(*)::int AS n FROM audit_event WHERE workspace_id = $1 AND event_type = 'admin.content_searched'`, [ws]))[0].n)
      check('★ 게스트 공유 회수 → 그 줄의 audience 가 "비공개" 로 바뀌고 DB 에 항목이 없고 그 게스트로 열면 못 본다 · 검색을 다시 부르지 않았다(감사 검색 한 줄)',
        flipped && (await guestEntries()) === 0 && afterStatus === 404 && searchedAfter === 1, JSON.stringify([flipped, await guestEntries(), afterStatus, searchedAfter]))
      await clickSelector(`[data-testid="admin-content-dialog-close"]`)

      // ② 게시 취소 — 취소 먼저(주소가 그대로 열린다) → 확인 → 공개 주소 404
      await openMenuItem(pub, 'unpublish')
      await waitFor(`!!document.querySelector('[data-testid="admin-content-confirm"]')`, 5000)
      const unpubText = await dialogText()
      await clickSelector(`[data-testid="admin-content-confirm-cancel"]`)
      await sleep(600)
      check('★ 게시 취소 확인 창 — 대상 이름 · "되돌릴 수 없고" 를 말하고 취소하면 공개 주소가 그대로 열린다',
        unpubText.includes(`${word} 웹 게시`) && unpubText.includes('되돌릴 수 없') && (await linkEnabled()) === true && (await status(`/p/${token}`)) === 200,
        JSON.stringify([unpubText.slice(0, 80), await linkEnabled()]))
      await openMenuItem(pub, 'unpublish')
      await waitFor(`!!document.querySelector('[data-testid="admin-content-confirm"]')`, 5000)
      await clickSelector(`[data-testid="admin-content-confirm-ok"]`)
      const unpublished = await waitFor(`document.querySelector(${JSON.stringify(rowOf(pub))})?.dataset.audience !== 'public'`, 10000)
      check('★ 게시 취소 → 공개 주소가 404 · 줄의 audience 가 더는 "웹 공개" 가 아니다', unpublished && (await status(`/p/${token}`)) === 404 && (await linkEnabled()) === false,
        JSON.stringify([unpublished, await status(`/p/${token}`)]))

      // ③ 휴지통 페이지 즉시 영구 삭제 — 취소 먼저 → 확인 → 줄이 빠지고 DB purged
      await openMenuItem(gone, 'purge')
      await waitFor(`!!document.querySelector('[data-testid="admin-content-confirm"]')`, 5000)
      const purgeText = await dialogText()
      await clickSelector(`[data-testid="admin-content-confirm-cancel"]`)
      await sleep(600)
      check('★ 영구 삭제 확인 창 — 대상 이름 · "되살릴 수 없" 을 말하고 취소하면 줄도 DB 도 그대로다',
        purgeText.includes(`${word} 휴지통`) && purgeText.includes('되살릴 수 없') && (await lifecycleOf(gone)) === 'trashed'
          && (await evaluate(`!!document.querySelector(${JSON.stringify(rowOf(gone))})`)),
        JSON.stringify([purgeText.slice(0, 80), await lifecycleOf(gone)]))
      await openMenuItem(gone, 'purge')
      await waitFor(`!!document.querySelector('[data-testid="admin-content-confirm"]')`, 5000)
      await clickSelector(`[data-testid="admin-content-confirm-ok"]`)
      const removed = await waitFor(`!document.querySelector(${JSON.stringify(rowOf(gone))})`, 10000)
      check('★ 휴지통 페이지 영구 삭제 → 줄이 빠지고 DB 는 purged', removed && (await lifecycleOf(gone)) === 'purged', String(await lifecycleOf(gone)))

      // ④ 감사 로그 화면 — 세 동작이 "관리자 콘텐츠 검색에서" 와 함께 보인다
      await browseAs(owner.token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=workspace.audit` })
      await waitFor(`!!document.querySelector('[data-testid="audit-panel"]')`, 15000)
      const lines = await evaluate(`[...document.querySelectorAll('[data-testid="audit-panel"] [data-testid="audit-row"]')].map((r) => r.dataset.type + '|' + r.textContent)`)
      const seen = (type) => lines.some((l) => l.startsWith(`${type}|`) && l.includes('관리자 콘텐츠 검색에서'))
      check('★ 감사 로그 화면에 게스트 공유 회수 · 게시 취소 · 영구 삭제가 "관리자 콘텐츠 검색에서" 로 보인다',
        seen('page.permission_changed') && seen('page.publish_changed') && seen('page.permanently_deleted'), JSON.stringify(lines.map((l) => l.slice(0, 90))))

      // ⑤ 멤버 관리자가 라우트를 부르면 403(소유자만) · 멤버도 같다
      const base = `${BASE}/api/workspaces/${ws}/admin/content-search/pages/${gone}`
      const as403 = async (who) => [
        (await fetch(`${base}/unpublish`, { method: 'POST', headers: { ...json, ...as(who) } })).status,
        (await fetch(`${base}/purge`, { method: 'POST', headers: { ...json, ...as(who) } })).status,
        (await fetch(`${base}/access`, { headers: as(who) })).status,
        (await fetch(`${base}/access`, { method: 'DELETE', headers: { ...json, ...as(who) }, body: JSON.stringify({ principal: { type: 'workspace_everyone' } }) })).status,
      ]
      const adminCodes = await as403(admin)
      const memberCodes = await as403(member)
      check('★ 멤버 관리자 · 멤버가 동작 라우트를 부르면 모두 403', adminCodes.every((c) => c === 403) && memberCodes.every((c) => c === 403), JSON.stringify([adminCodes, memberCodes]))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
