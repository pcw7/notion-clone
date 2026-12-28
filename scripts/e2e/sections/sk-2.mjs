import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, json, resolveSessionContext, sectionIf, sectionThrew, send,
    session, src, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('스킬 — 메뉴 · 배지 · 목록 · 설정 (SK-2 · F-10-19)')) { try {
    // 정본 §3.10 [보강 SK-2] · 68번 트랙 SK-2. 규칙(설정 · 거부 · 목록 · 복제)은 `skill-creators.db.test.ts` 가 본다.
    // 여기서는 화면: ··· → 스킬로 만들기 → 설명 → 칩 → 설정의 목록 → 끄면 사라진다 · "관리자만"이면 멤버의 줄이 막힌다 · 375px.
    // 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    const { createPage, titleFromPlainText } = await import(src('block/page.ts'))
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`SK-2 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `SK-2 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const mate = await joinAs(ws, await createUser(`SK-2 멤버 ${stamp}`), 'member')
    const pageTitle = `주간 리포트 절차 ${stamp}`
    const page = await createPage(bossCtx, { title: titleFromPlainText(pageTitle) })
    const skillState = async () => (await dbQuery(`SELECT is_skill, skill_description FROM block WHERE id = $1`, [page.id]))[0]
    const description = '매주 월요일에 지난주 일을 정리해 리포트를 만든다'
    try {
      await browseAs(boss.token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${page.id}` })
      check('페이지가 열리고 메뉴에 "스킬로 만들기" 줄이 있다', await waitFor(`!!document.querySelector('[data-testid="page-skill-toggle"]')`, 20000))
      check('처음에는 스킬 칩이 없다', await evaluate(`!document.querySelector('[data-testid="page-skill-badge"]')`))
      await clickSelector('[data-testid="page-skill-toggle"]')
      check('★ 켜면 설명 입력이 바로 열린다', await waitFor(`!!document.querySelector('[data-testid="page-skill-description"]')`, 8000))
      await clickSelector('[data-testid="page-skill-description"]')
      await send('Input.insertText', { text: description })
      await clickSelector('[data-testid="page-skill-save"]')
      check('★ 저장하면 스킬이 되고 설명이 남는다(DB)', await waitFor(`!!document.querySelector('[data-testid="page-skill-badge"]')`, 10000) && (await skillState()).is_skill === true && (await skillState()).skill_description === description, JSON.stringify(await skillState()))
      // 켜기와 설명 저장이 각각 서버 렌더를 다시 받는다(router.refresh) — 칩은 켜기 뒤의 렌더(설명 없음)에서 먼저 선다. 설명이 실린 렌더를 기다린다
      check('★ 제목 아래 "스킬" 칩 — 올리면(title) 설명이 보인다', await waitFor(`document.querySelector('[data-testid="page-skill-badge"]')?.title === ${JSON.stringify(description)}`, 8000), await evaluate(`document.querySelector('[data-testid="page-skill-badge"]')?.title ?? '(칩 없음)'`))
      await clickSelector('[data-testid="page-skill-badge"]')
      check('★ 칩을 누르면 설명이 펼쳐진다', await waitFor(`document.querySelector('[data-testid="page-skill-badge-description"]')?.textContent === ${JSON.stringify(description)}`, 4000))

      // 설정의 "스킬" 절 — 목록에 보인다
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=workspace.skills` })
      check('★ 설정의 스킬 목록에 이름(링크) · 설명이 있다', await waitFor(`(() => { const r = document.querySelector('[data-testid="skills-row"]'); return !!r && r.textContent.includes(${JSON.stringify(pageTitle)}) && r.textContent.includes(${JSON.stringify(description)}) && r.querySelector('a')?.getAttribute('href') === ${JSON.stringify(`/w/${ws}/${page.id}`)} })()`, 15000))
      // 375px — 가로 스크롤 없음(목록 · 설정 항목)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await sleep(300)
      // 문서가 가로로 넘치지 않는다 — 설정 화면은 SV-1 뒤로 좁은 폭에서도 넘치지 않는다. 다른 절의 폭과 견주면 세로 스크롤바가 있고 없고로 어긋난다
      const skillsOver = await evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`)
      check('★ 375px — 스킬 절이 가로로 넘치지 않는다', skillsOver <= 0, `넘침 ${skillsOver}px`)
      check('★ 375px — 스킬 목록이 화면 안(오른쪽 끝이 창 안)', await evaluate(`(() => { const l = document.querySelector('[data-testid="skills-list"]'); return !!l && l.getBoundingClientRect().right <= window.innerWidth + 1 && [...l.querySelectorAll('*')].every((e) => e.getBoundingClientRect().right <= window.innerWidth + 1) })()`))
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${page.id}` })
      await waitFor(`!!document.querySelector('[data-testid="page-skill-badge"]')`, 15000)
      check('★ 375px — 칩이 있는 페이지도 가로 스크롤이 없다', await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`))
      await send('Emulation.clearDeviceMetricsOverride')

      // 끄기 — 확인 없이
      await clickSelector('[data-testid="page-skill-toggle"]')
      check('★ 끄면(확인 없이) 칩이 사라지고 DB 도 스킬이 아니다', await waitFor(`!document.querySelector('[data-testid="page-skill-badge"]')`, 10000) && (await skillState()).is_skill === false && (await skillState()).skill_description === null, JSON.stringify(await skillState()))
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=workspace.skills` })
      check('★ 목록에서 사라지고 빈 안내가 선다', await waitFor(`!!document.querySelector('[data-testid="skills-empty"]') && !document.querySelector('[data-testid="skills-row"]') && /스킬로 만들기/.test(document.querySelector('[data-testid="skills-empty"]').textContent)`, 15000))

      // 설정을 "관리자만" 으로 — 소유자가 화면에서 바꾼다
      const sel = '[data-setting-key="workspace.skill_creators"] [data-testid="setting-control"]'
      // 있는 것만 보고 바로 고르면 화면이 살아나기 전의 change 가 버려진다(KS-1 이 레이아웃에 부품 하나를 더하자 홀로도 늘 떨어졌다) —
      // 처리기가 붙기를(하이드레이션) 기다린다
      check('소유자의 스킬 절에 "스킬을 만들 수 있는 사람" 설정이 있다', await waitHydrated(sel))
      await evaluate(`(() => {
          const s = document.querySelector(${JSON.stringify(sel)})
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'admins')
          s.dispatchEvent(new Event('change', { bubbles: true }))
        })()`)
      let policy = null
      for (let i = 0; i < 40 && policy !== 'admins'; i += 1) {
        await sleep(150)
        policy = (await dbQuery(`SELECT skill_creators FROM security_policy WHERE workspace_id = $1`, [ws]))[0]?.skill_creators ?? null
      }
      check('★ 고르면 저장된다(DB) · 감사 로그가 남는다', policy === 'admins' && (await dbQuery(`SELECT 1 FROM audit_event WHERE workspace_id = $1 AND event_type = 'workspace.setting_changed' AND setting_key = 'workspace.skill_creators'`, [ws])).length === 1)

      // 멤버의 메뉴 — 켜기 줄이 꺼진 채 사유
      await browseAs(mate.token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${page.id}` })
      check('★ "관리자만" — 멤버의 "스킬로 만들기" 줄이 꺼져 있고 사유가 보인다', await waitFor(`(() => { const b = document.querySelector('[data-testid="page-skill-toggle"]'); return !!b && b.disabled && /관리자만/.test(b.textContent) })()`, 20000))
      const refused = await fetch(`${BASE}/api/workspaces/${ws}/pages/${page.id}/skill`, { method: 'PUT', headers: { ...json, cookie: `nc_session=${mate.token}` }, body: JSON.stringify({ isSkill: true }) })
      check('★ 서버도 막는다 — 멤버의 PUT 은 403 · 아무것도 바뀌지 않는다', refused.status === 403 && (await skillState()).is_skill === false, String(refused.status))
      // 소유자는 그대로 켠다 → 멤버는 끌 수 있다(끄기는 설정과 무관)
      const turnedOn = await fetch(`${BASE}/api/workspaces/${ws}/pages/${page.id}/skill`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ isSkill: true, description: '소유자가 세움' }) })
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${page.id}` })
      await waitFor(`!!document.querySelector('[data-testid="page-skill-badge"]')`, 15000)
      check('"관리자만" — 멤버에게도 칩은 보이고 "스킬 끄기" 줄이 켜져 있다 · 설명 고치기 줄은 없다',
        turnedOn.ok && await evaluate(`(() => { const b = document.querySelector('[data-testid="page-skill-toggle"]'); return !!b && !b.disabled && /스킬 끄기/.test(b.textContent) && !document.querySelector('[data-testid="page-skill-describe"]') })()`))
      await clickSelector('[data-testid="page-skill-toggle"]')
      check('★ 멤버가 끈다 — 끄기는 "관리자만" 에서도 된다', await waitFor(`!document.querySelector('[data-testid="page-skill-badge"]')`, 10000) && (await skillState()).is_skill === false, JSON.stringify(await skillState()))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
