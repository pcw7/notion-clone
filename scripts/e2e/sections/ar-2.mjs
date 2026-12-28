export default async function run(e2e) {
  const {
    BASE, browseAs, check, createBareWorkspace, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, waitFor,
    waitHydrated,
  } = e2e

  if (sectionIf('관리 역할(AR-2) — 설정 패널 · 멤버 목록의 배정 · 확인 단계 · 받은 사람의 감사 로그 · 요금제 안내 (F-17-13)')) { try {
    // 정본 [보강 AR-1] · AR-2. 새 워크스페이스(소유자 · 멤버 B) · Enterprise. 소유자의 브라우저로 설정 → 사람에서 "감사 담당"(audit.read)을 만들어 B 에게 준다 →
    // B 의 브라우저로 감사 로그가 서는지 본다 → 소유자가 지운다(확인 단계) → B 가 새로고침하면 없다 → 요금제를 Business 로 내린다. 끝에 원래 세션으로 돌린다.
    const stamp = Date.now()
    const { setWorkspacePlan } = await import(new URL('../../../src/lib/billing/plan.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)

    const ws = await createBareWorkspace(`관리 역할 ${stamp}`)
    const owner = await joinAs(ws, await createUser(`역할소유자 ${stamp}`), 'owner')
    const memberB = await joinAs(ws, await createUser(`역할멤버 ${stamp}`), 'member')
    await setWorkspacePlan(ws, 'enterprise')

    const roleName = `감사 담당 ${stamp}`
    const P = '[data-testid="admin-roles-panel"]'
    const rowOfRole = `${P} [data-testid="admin-role-row"][data-role-name="${roleName}"]`
    const selectOfB = `[data-testid="member-row"][data-user-id="${memberB.userId}"] [data-testid="member-admin-role-select"]`
    const open = async (token, section = 'workspace.people') => {
      await browseAs(token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=${section}` })
    }
    const click = (sel) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true })()`)
    const setField = (sel, value) => evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(sel)})
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
    const navSections = () => evaluate(`[...document.querySelectorAll('[data-testid="settings-nav-link"]')].map((a) => a.dataset.section)`)
    const checked = (cap) => evaluate(`document.querySelector('[data-testid="admin-role-cap-${cap}"]')?.checked === true`)

    try {
      // ① 소유자 — 패널이 서고 · 조치를 켜면 열람이 따라 켜지고 · 열람을 끄면 조치도 꺼진다
      await open(owner.token)
      const stood = await waitFor(`!!document.querySelector('${P}')`, 15000)
      await waitHydrated(`${P} [data-testid="admin-role-name"]`)
      await click(`${P} [data-testid="admin-role-cap-content.moderate"]`)
      const readFollows = await checked('content.read') && await checked('content.moderate')
      await click(`${P} [data-testid="admin-role-cap-content.read"]`)
      const moderateGoes = !(await checked('content.read')) && !(await checked('content.moderate'))
      check('★ 소유자에게 관리 역할 패널이 선다 · 조치를 켜면 열람이 켜지고 열람을 끄면 조치도 꺼진다', stood && readFollows && moderateGoes, JSON.stringify([stood, readFollows, moderateGoes]))

      // ② 만들기 — "감사 담당"(audit.read) · 목록에 이름 · 권한 · 받은 사람 수
      await setField(`${P} [data-testid="admin-role-name"]`, roleName)
      await click(`${P} [data-testid="admin-role-cap-audit.read"]`)
      await click(`${P} [data-testid="admin-role-save"]`)
      const made = await waitFor(`!!document.querySelector(${JSON.stringify(rowOfRole)})`, 15000)
      const rowText = await evaluate(`document.querySelector(${JSON.stringify(rowOfRole)})?.textContent ?? ''`)
      const stored = await dbQuery(`SELECT caps FROM admin_role WHERE workspace_id = $1 AND name = $2`, [ws, roleName])
      check('★ "감사 담당" 을 만들면 목록에 이름 · 권한(감사 로그 열람) · 받은 사람 없음이 서고 DB 에 audit.read 만 담긴다',
        made && rowText.includes('감사 로그 열람') && rowText.includes('받은 사람 없음') && stored.length === 1 && JSON.stringify(stored[0].caps) === JSON.stringify(['audit.read']), JSON.stringify([rowText, stored]))

      // ③ 멤버 목록의 고르개 — B 에게 준다(새로고침 없이 새 역할이 선택지에 있다)
      const hasChoice = await waitFor(`!!document.querySelector(${JSON.stringify(selectOfB)}) && [...document.querySelector(${JSON.stringify(selectOfB)}).options].some((o) => o.textContent === ${JSON.stringify(roleName)})`, 15000)
      const roleId = (await dbQuery(`SELECT id FROM admin_role WHERE workspace_id = $1 AND name = $2`, [ws, roleName]))[0].id
      await evaluate(`(() => {
          const s = document.querySelector(${JSON.stringify(selectOfB)})
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(roleId)})
          s.dispatchEvent(new Event('change', { bubbles: true }))
          return true
        })()`)
      const given = await waitFor(`document.querySelector('[data-testid="member-notice"]')?.textContent.includes(${JSON.stringify(roleName)}) === true`, 15000)
      const assigned = (await dbQuery(`SELECT admin_role_id FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [ws, memberB.userId]))[0]?.admin_role_id
      check('★ 멤버 목록의 고르개에서 B 에게 주면 DB 에 배정되고 안내가 선다 · 소유자 줄에는 고르개가 없다',
        hasChoice && given && assigned === roleId && (await evaluate(`document.querySelectorAll('[data-testid="member-admin-role-select"]').length`)) === 1, JSON.stringify([hasChoice, given, assigned]))

      // ④ B — 감사 로그가 서고 목록이 실제로 뜬다 · 콘텐츠 검색 · 관리 역할 패널은 없다 · 멤버 목록에는 받은 이름이 글로만
      await open(memberB.token, 'workspace.audit')
      const auditUp = await waitFor(`!!document.querySelector('[data-testid="audit-panel"]')`, 15000)
      const auditRows = await waitFor(`document.querySelectorAll('[data-testid="audit-row"]').length > 0`, 15000)
      const navB = await navSections()
      check('★ B 의 설정에 감사 로그 절이 서고 목록이 뜬다 · 콘텐츠 검색 절은 없다', auditUp && auditRows && navB.includes('workspace.audit') && !navB.includes('workspace.content'), JSON.stringify(navB))
      await open(memberB.token)
      await waitFor(`!!document.querySelector('[data-testid="workspace-members"]')`, 15000)
      const bView = await evaluate(`JSON.stringify({
          panel: !!document.querySelector('[data-testid="admin-roles-panel"]'),
          selects: document.querySelectorAll('[data-testid="member-admin-role-select"]').length,
          text: [...document.querySelectorAll('[data-testid="member-admin-role"]')].map((e) => e.textContent),
        })`)
      const parsedB = JSON.parse(bView)
      check('★ 역할을 받아도 B 에게 관리 역할 패널 · 고르개는 없다(받은 이름만 글로)', !parsedB.panel && parsedB.selects === 0 && parsedB.text.includes(roleName), bView)

      // ⑤ 소유자가 지운다 — 확인 단계("받은 1명") 를 거친다 · B 가 새로고침하면 감사 로그 절이 없다
      await open(owner.token)
      await waitFor(`!!document.querySelector(${JSON.stringify(rowOfRole)})`, 15000)
      await waitHydrated(`${P} [data-testid="admin-role-name"]`)
      await click(`${rowOfRole} [data-testid="admin-role-delete"]`)
      const notice = await waitFor(`!!document.querySelector('${rowOfRole} [data-testid="admin-role-delete-notice"]')`, 10000)
      const noticeText = await evaluate(`document.querySelector('${rowOfRole} [data-testid="admin-role-delete-notice"]')?.textContent ?? ''`)
      const stillThere = (await dbQuery(`SELECT 1 FROM admin_role WHERE workspace_id = $1 AND name = $2`, [ws, roleName])).length === 1
      await click(`${rowOfRole} [data-testid="admin-role-delete-confirm"]`)
      const gone = await waitFor(`!document.querySelector(${JSON.stringify(rowOfRole)})`, 15000)
      check('★ 지우기는 확인 단계를 거친다("받은 1명의 권한이 바로 사라집니다") · 확인 전에는 남아 있고 확인하면 지워진다',
        notice && noticeText.includes('1명') && noticeText.includes('바로 사라집니다') && stillThere && gone, noticeText)
      await open(memberB.token, 'workspace.people')
      await waitFor(`!!document.querySelector('[data-testid="workspace-members"]')`, 15000)
      const navAfter = await navSections()
      check('★ 역할을 지운 뒤 B 가 새로고침하면 감사 로그 절이 없다', !navAfter.includes('workspace.audit'), JSON.stringify(navAfter))

      // ⑥ 요금제를 Business 로 내리면 소유자의 패널이 "엔터프라이즈" 만 말한다
      await setWorkspacePlan(ws, 'business')
      await open(owner.token)
      const planGate = await waitFor(`!!document.querySelector('[data-testid="admin-roles-plan-required"]')`, 15000)
      const planText = await evaluate(`document.querySelector('[data-testid="admin-roles-plan-required"]')?.textContent ?? ''`)
      check('★ Business 로 내리면 소유자에게 "엔터프라이즈" 안내만 선다(관리 역할 화면 없음)', planGate && planText.includes('엔터프라이즈') && (await evaluate(`!document.querySelector('${P}')`)), planText)
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
