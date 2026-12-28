import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createBareWorkspace, createUser, evaluate, joinAs, json, savePageBody, sectionIf, sectionThrew,
    send, session, waitFor, waitHydrated,
  } = e2e

  if (sectionIf('관리자 콘텐츠 검색 화면 — 절 · 경고 · Enter 로만 찾기 · 필터 · 표 · 링크 없음 · CSV · 감사 (CS-2 · F-07-15)')) { try {
    // 정본 [보강 CS-2]. 새 워크스페이스(소유자 · 멤버 관리자 · 멤버 · 게스트) · Enterprise. 멤버의 비공개 페이지(본문에 고유 낱말 — 소유자는 못 본다) ·
    // 게스트와 공유한 페이지 · 웹 게시한 페이지 · 휴지통 페이지. 소유자의 브라우저로 설정 → 콘텐츠 검색을 본다. 끝에 원래 세션으로 돌린다.
    const stamp = Date.now()
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { createPage, titleFromPlainText } = await import(new URL('../../../src/lib/block/page.ts', import.meta.url).href)
    const { trashPage } = await import(new URL('../../../src/lib/block/trash.ts', import.meta.url).href)
    const { publishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    const { inviteGuestToPage } = await import(new URL('../../../src/lib/workspace/guest.ts', import.meta.url).href)
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)

    const ws = await createBareWorkspace(`콘텐츠 검색 ${stamp}`)
    const owner = await joinAs(ws, await createUser(`검색소유자 ${stamp}`), 'owner')
    const admin = await joinAs(ws, await createUser(`검색관리자 ${stamp}`), 'membership_admin')
    const member = await joinAs(ws, await createUser(`검색멤버 ${stamp}`), 'member')
    const guestUser = await createUser(`검색게스트 ${stamp}`)
    await setWorkspacePlan(ws, 'enterprise')

    const secret = `ovlq${stamp}`
    const extra = `qzzextra${stamp}`
    const pageOf = async (who, title, body) => {
      const id = (await createPage(who.ctx, { title: titleFromPlainText(title), privateTop: true })).id
      if (body !== undefined) await savePageBody(who.ctx, id, { blocks: body.map((t) => ({ id: crypto.randomUUID(), type: 'paragraph', title: [textRun(t)] })) })
      return id
    }
    const priv = await pageOf(member, `멤버의 비공개 문서 ${stamp}`, [secret, extra])
    const shared = await pageOf(owner, `게스트와 나눈 문서 ${stamp}`)
    await inviteGuestToPage(owner.ctx, shared, guestUser.email, 'view')
    const pub = await pageOf(owner, `웹에 낸 문서 ${stamp}`)
    await publishPage(owner.ctx, pub)
    const gone = await pageOf(member, `휴지통 문서 ${stamp}`)
    await trashPage(member.ctx, gone)

    const R = '[data-testid="admin-content-search"]'
    const auditCount = async (type) => Number((await dbQuery(`SELECT count(*)::int AS n FROM audit_event WHERE workspace_id = $1 AND event_type = $2`, [ws, type]))[0].n)
    const rowsAre = (ids) => waitFor(`(() => { const got = [...document.querySelectorAll('${R} [data-testid="admin-content-row"]')].map((r) => r.dataset.pageId).sort(); return JSON.stringify(got) === ${JSON.stringify(JSON.stringify([...ids].sort()))} })()`, 10000)
    const rowOf = (id) => `${R} [data-testid="admin-content-row"][data-page-id="${id}"]`
    const setField = (sel, value) => evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(sel)})
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
    const chooseValue = (sel, value) => evaluate(`(() => {
        const s = document.querySelector(${JSON.stringify(sel)})
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)})
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
    const openContent = async (token, section = 'workspace.content') => {
      await browseAs(token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=${section}` })
    }

    try {
      // ① 소유자 — 절 · 경고 · 입력만으로는 찾지 않는다(감사 0줄)
      await openContent(owner.token)
      const stood = await waitFor(`!!document.querySelector('${R}')`, 15000)
      const warning = await evaluate(`document.querySelector('${R} [data-testid="admin-content-warning"]')?.textContent ?? ''`)
      await waitHydrated(`${R} [data-testid="admin-content-query"]`)
      await evaluate(`document.querySelector('${R} [data-testid="admin-content-query"]').focus()`)
      await send('Input.insertText', { text: secret })
      await sleep(1500)
      const beforeEnter = await auditCount('admin.content_searched')
      const tableBefore = await evaluate(`document.querySelectorAll('${R} [data-testid="admin-content-row"]').length`)
      check('★ 소유자에게 절이 서고 경고 문구(감사 · 개인 데이터)가 늘 보인다 · 입력만 하고 Enter 전에는 감사 0줄 · 표도 없다',
        stood && warning.includes('감사 로그') && warning.includes('비공개') && beforeEnter === 0 && tableBefore === 0, JSON.stringify([stood, warning.slice(0, 40), beforeEnter, tableBefore]))

      // ② Enter — 고유 낱말로 찾으면 멤버의 비공개 페이지가 "비공개" · "본문에서" 로 나온다(본문 조각은 없다) · 감사 한 줄
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...enter })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
      const found = await rowsAre([priv])
      const privRow = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(rowOf(priv))}); return r ? { audience: r.dataset.audience, matched: r.querySelector('[data-testid="admin-content-matched"]')?.textContent ?? '', badge: r.querySelector('[data-testid="admin-content-audience"]')?.textContent ?? '', title: r.querySelector('[data-testid="admin-content-title"]')?.textContent ?? '' } : null })()`)
      const panelText = await evaluate(`document.querySelector('${R}').textContent`)
      const afterEnter = await auditCount('admin.content_searched')
      check('★ Enter 로 찾으면 멤버의 비공개 페이지가 audience "비공개" · "본문에서" 로 나오고 패널 글에 본문의 다른 낱말이 없다 · 감사 한 줄',
        found && privRow?.audience === 'private' && privRow.badge === '비공개' && privRow.matched === '본문에서' && privRow.title.includes('멤버의 비공개 문서')
          && !panelText.includes(extra) && afterEnter === 1,
        JSON.stringify([found, privRow, afterEnter]))
      const links = await evaluate(`document.querySelectorAll('${R} [data-testid="admin-content-table"] a[href]').length`)
      check('★ 결과의 제목은 링크가 아니다 — 표 안에 a[href] 가 없다(열어 보는 권한을 주지 않는다)', links === 0, String(links))

      // ③ page id 로 찾기 — 게스트와 나눈 페이지 한 줄(외부)
      await setField(`${R} [data-testid="admin-content-query"]`, shared)
      await clickSelector(`${R} [data-testid="admin-content-submit"]`)
      const byId = await rowsAre([shared])
      const sharedRow = await evaluate(`document.querySelector(${JSON.stringify(rowOf(shared))})?.dataset.audience`)
      check('★ page id 로 찾으면 그 한 줄 · audience "외부" · 감사 한 줄 더', byId && sharedRow === 'external' && (await auditCount('admin.content_searched')) === 2,
        JSON.stringify([byId, sharedRow]))

      // ④ audience 필터(웹 공개) — 게시한 페이지만
      await setField(`${R} [data-testid="admin-content-query"]`, '')
      await clickSelector(`${R} [data-testid="admin-content-filter-audience-public"]`)
      await clickSelector(`${R} [data-testid="admin-content-submit"]`)
      const onlyPub = await rowsAre([pub])
      check('★ audience 필터(웹 공개)로 게시한 페이지만 나온다', onlyPub && (await evaluate(`document.querySelector(${JSON.stringify(rowOf(pub))})?.dataset.audience`)) === 'public')
      await clickSelector(`${R} [data-testid="admin-content-filter-audience-public"]`)

      // ⑤ 상태 "휴지통" — 휴지통 페이지만 · 지금 조건으로 CSV(그 요청의 응답을 잡는다) + 감사
      await chooseValue(`${R} [data-testid="admin-content-filter-status"]`, 'trashed')
      await clickSelector(`${R} [data-testid="admin-content-submit"]`)
      const onlyGone = await rowsAre([gone])
      const goneStatus = await evaluate(`document.querySelector(${JSON.stringify(rowOf(gone))})?.dataset.status`)
      check('★ 상태 "휴지통" 으로 휴지통 페이지만 나온다', onlyGone && goneStatus === 'trashed', JSON.stringify([onlyGone, goneStatus]))

      await evaluate(`(() => { window.__csv = null; const o = window.fetch; window.fetch = async (...a) => { const r = await o(...a); if (String(a[0]).includes('/content-search/csv')) window.__csv = { status: r.status, text: await r.clone().text() }; return r }; return true })()`)
      await send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined)
      const exportedBefore = await auditCount('admin.content_exported')
      await clickSelector(`${R} [data-testid="admin-content-csv"]`)
      const gotCsv = await waitFor(`window.__csv !== null`, 10000)
      const csv = await evaluate(`window.__csv`)
      check('★ CSV 단추 — 지금 조건(휴지통)의 파일이 받아지고 그 페이지 id 가 있다 · 본문 낱말은 없다 · 감사 admin.content_exported 한 줄',
        gotCsv && csv?.status === 200 && csv.text.includes('페이지 ID') && csv.text.includes(gone) && !csv.text.includes(priv) && !csv.text.includes(extra)
          && (await auditCount('admin.content_exported')) === exportedBefore + 1,
        JSON.stringify([csv?.status, csv?.text?.slice(0, 120)]))

      // ⑥ 감사 로그 화면 — 새 이벤트 둘이 한국어로 보인다
      await openContent(owner.token, 'workspace.audit')
      await waitFor(`!!document.querySelector('[data-testid="audit-panel"]')`, 15000)
      const labels = await evaluate(`[...document.querySelectorAll('[data-testid="audit-panel"] [data-testid="audit-row"]')].map((r) => r.dataset.type + '|' + r.textContent)`)
      const searchedLine = labels.find((l) => l.startsWith('admin.content_searched|')) ?? ''
      const exportedLine = labels.find((l) => l.startsWith('admin.content_exported|')) ?? ''
      check('★ 감사 로그 화면에 "관리자 콘텐츠 검색" · "관리자 콘텐츠 검색 내려받기" 가 한국어로 보인다(질의 · 줄 수와 함께)',
        searchedLine.includes('관리자 콘텐츠 검색') && searchedLine.includes('결과') && exportedLine.includes('내려받기') && exportedLine.includes('줄'),
        JSON.stringify([searchedLine.slice(0, 120), exportedLine.slice(0, 120)]))

      // ⑦ 멤버 관리자에게는 절이 없다(API 도 forbidden) · Free 로 내리면 소유자에게 "엔터프라이즈" 안내
      const adminHtml = await (await fetch(`${BASE}/w/${ws}/settings?s=workspace.content`, { headers: { cookie: `nc_session=${admin.token}` } })).text()
      const adminApi = await fetch(`${BASE}/api/workspaces/${ws}/admin/content-search`, { method: 'POST', headers: { ...json, cookie: `nc_session=${admin.token}` }, body: JSON.stringify({ query: secret }) })
      check('★ 멤버 관리자에게는 절이 없다 · API 는 403 forbidden',
        !adminHtml.includes('data-testid="admin-content-search"') && !adminHtml.includes('admin-content-plan-required') && adminApi.status === 403 && (await adminApi.json()).error === 'forbidden',
        String(adminApi.status))

      await setWorkspacePlan(ws, 'free')
      await openContent(owner.token)
      const planGate = await waitFor(`!!document.querySelector('[data-testid="admin-content-plan-required"]')`, 15000)
      const planText = await evaluate(`document.querySelector('[data-testid="admin-content-plan-required"]')?.textContent ?? ''`)
      const noPanel = await evaluate(`!document.querySelector('${R}')`)
      check('★ Free 로 내리면 소유자에게 "엔터프라이즈" 안내만 선다(검색 화면 없음)', planGate && planText.includes('엔터프라이즈') && noPanel, planText)
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
