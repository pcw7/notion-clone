import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, clickText, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session, typeText,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 로 데이터베이스 만들기 — 화면 (BA-2 · F-10-15)')) { try {
    // 정본 [보강 BA-2]. 새 Free 워크스페이스(체험 20) · 소유자. 공급자는 러너의 가짜 — `[formula]` 는 수식 · 관계가 섞여 빠지고 `[bad]` 는 JSON 이 아니고
    // `[slow]` 는 오래 걸려 멈추기를 볼 수 있다. 꺼져 있으면 진입점이 없다 → 켜면 사이드바에 "AI로 만들기" → 창 · 예시 칩 → 제안 → 미리보기에서
    // 프로퍼티 하나를 지우고 이름을 고쳐 만들기 → 새 데이터베이스(표 머리 · 뷰 탭 · 사이드바). 뺀 것 · 읽지 못한 답 · 멈추기 · 버리기 · teamspace 의 자리.
    const stamp = Date.now()
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const boss = await joinAs(workspaceId, await createUser(`AI 만들기의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `AI 만들기 ${stamp}` }) })).json()).workspaceId
    const team = (await (await fetch(`${BASE}/api/workspaces/${ws}/teamspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `만들기팀 ${stamp}` }) })).json()).teamspace?.id
    const DIALOG = '[data-testid="ai-build-dialog"]'
    const phaseIs = (p) => waitFor(`document.querySelector('${DIALOG}')?.dataset.phase === '${p}'`, 20000)
    const textsOf = (sel) => evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent.trim())`)
    const textOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent?.trim() ?? null`)
    const databaseCount = async () => Number((await dbQuery(`SELECT count(*)::int AS n FROM block WHERE workspace_id = $1 AND type = 'database' AND lifecycle = 'live'`, [ws]))[0].n)
    const runCount = async (status) => Number((await dbQuery(`SELECT count(*)::int AS n FROM ai_build_run WHERE workspace_id = $1 AND status = $2`, [ws, status]))[0].n)
    // "제안 받기" — 설명이 상태에 들어가 단추가 풀릴 때까지 기다린 뒤 누른다
    const propose = async () => {
      const enabled = await waitFor(`document.querySelector('[data-testid="ai-build-propose"]')?.disabled === false`, 5000)
      if (!enabled) throw new Error('제안 받기가 풀리지 않았다')
      await clickSelector('[data-testid="ai-build-propose"]')
    }
    const openWs = async (path = '') => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}${path}` })
      return waitFor(`!!document.querySelector('[data-testid="sidebar-nav"]')`, 20000)
    }
    const typeInto = async (sel, text) => {
      await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.select() })()`)
      await typeText(text)
    }

    try {
      await browseAs(boss.token)
      // ① 꺼짐 — 진입점이 없다(기본 끔)
      await openWs()
      check('★ AI 가 꺼져 있으면 사이드바에 "AI로 만들기"가 없다', !(await evaluate(`!!document.querySelector('[data-testid="sidebar-ai-build"]')`)))
      const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))

      // ② 사이드바에서 창 열기 · 예시 칩 · 제안
      await openWs()
      const entry = await textsOf('[data-testid="sidebar-ai-build"]')
      check('★ 켜져 있으면 사이드바 "+ 새 데이터베이스" 곁에 "AI로 만들기"가 선다', entry.length === 1 && entry[0].includes('AI로 만들기'), JSON.stringify(entry))
      await clickSelector('[data-testid="sidebar-ai-build"]')
      check('창이 열리고 입력 단계다', await waitFor(`document.querySelector('${DIALOG}')?.dataset.phase === 'input'`, 10000))
      check('제안 받기는 설명이 있어야 눌린다', await evaluate(`document.querySelector('[data-testid="ai-build-propose"]').disabled`) === true)
      const chips = await textsOf('[data-testid="ai-build-example"]')
      await clickSelector('[data-testid="ai-build-example"]')
      const filled = await evaluate(`document.querySelector('[data-testid="ai-build-prompt"]').value`)
      const remaining = await textOf('[data-testid="ai-build-remaining"]')
      check('★ 예시 칩이 셋이고 누르면 설명 칸을 채우며 남은 글자가 준다',
        JSON.stringify(chips) === JSON.stringify(['프로젝트 관리', '독서 기록', '채용 지원자 관리']) && filled === '프로젝트 관리' && remaining === `${2000 - filled.length}자 남음`,
        JSON.stringify({ chips, filled, remaining }))
      await clickSelector('[data-testid="ai-build-propose"]')
      check('제안이 오면 미리보기 단계다', await phaseIs('preview'))

      const propNames = await evaluate(`[...document.querySelectorAll('[data-testid="ai-build-prop-name"]')].map((e) => e.value)`)
      const propTypes = await textsOf('[data-testid="ai-build-prop-type"]')
      const options = await textsOf('[data-testid="ai-build-option"]')
      const viewRows = await textsOf('[data-testid="ai-build-view"]')
      const removers = await evaluate(`document.querySelectorAll('[data-testid="ai-build-prop-remove"]').length`)
      const name0 = await evaluate(`document.querySelector('[data-testid="ai-build-name"]').value`)
      check('★ 미리보기 — 이름 · 프로퍼티(이름 · 타입 라벨 · 옵션 칩) · 뷰(이름 · 타입 라벨)가 보이고 제목 줄은 지울 수 없다',
        name0 === '프로젝트 관리' && JSON.stringify(propNames) === JSON.stringify(['작업', '상태', '마감일', '완료 여부'])
          && JSON.stringify(propTypes) === JSON.stringify(['제목', '선택', '날짜', '체크박스']) && JSON.stringify(options) === JSON.stringify(['할 일', '진행 중', '완료'])
          && viewRows.length === 3 && viewRows[0].includes('전체') && viewRows[0].includes('표') && viewRows[1].includes('보드') && viewRows[2].includes('캘린더') && removers === 3,
        JSON.stringify({ name0, propNames, propTypes, options, viewRows, removers }))
      check('뺀 것이 없으면 "만들 수 없어 뺀 것" 칸이 없다', !(await evaluate(`!!document.querySelector('[data-testid="ai-build-dropped"]')`)))

      // ③ 프로퍼티 하나 지우기 · 이름 고치기 → 만들기
      await clickSelector('[data-testid="ai-build-prop"][data-prop="완료 여부"] [data-testid="ai-build-prop-remove"]')
      await typeInto('[data-testid="ai-build-prop"][data-prop="마감일"] [data-testid="ai-build-prop-name"]', '기한')
      await typeInto('[data-testid="ai-build-name"]', `내 프로젝트 ${stamp}`)
      const afterEdit = await evaluate(`[...document.querySelectorAll('[data-testid="ai-build-prop-name"]')].map((e) => e.value)`)
      check('전제 — 지운 줄은 사라지고 고친 이름이 칸에 있다', JSON.stringify(afterEdit) === JSON.stringify(['작업', '상태', '기한']), JSON.stringify(afterEdit))
      const before = await databaseCount()
      await clickSelector('[data-testid="ai-build-apply"]')
      const moved = await waitFor(`/^\\/w\\/${ws}\\/db\\/[0-9a-f-]{36}$/.test(location.pathname)`, 20000)
      const dbId = await evaluate(`location.pathname.split('/').pop()`)
      await waitFor(`document.querySelectorAll('th[data-property-id]').length >= 3`, 20000)
      const heads = await textsOf('th[data-property-id]')
      const tabs = await textsOf('[data-testid="db-view-tab"]')
      check('★ 만들면 새 데이터베이스 주소로 가고 표 머리에 지운 것이 없고 고친 이름이 있다',
        moved && heads.length === 3 && heads.some((h) => h.includes('기한')) && !heads.some((h) => h.includes('완료 여부') || h.includes('마감일')) && heads.some((h) => h.includes('상태')),
        JSON.stringify({ moved, heads }))
      check('★ 뷰 탭이 제안대로(전체 · 상태별 · 일정)', ['전체', '상태별', '일정'].every((t) => tabs.some((x) => x.includes(t))), JSON.stringify(tabs))
      check('창이 닫혔고 데이터베이스가 하나 늘었다 · 사이드바에 고친 이름', !(await evaluate(`!!document.querySelector('${DIALOG}')`)) && (await databaseCount()) === before + 1
        && await waitFor(`!![...document.querySelectorAll('[data-testid="sidebar-nav"] a[href="/w/${ws}/db/${dbId}"]')].find((a) => a.textContent.includes('내 프로젝트 ${stamp}'))`, 15000))

      // ④ [formula] — 만들 수 없어 뺀 것
      const clicked = await clickSelector('[data-testid="sidebar-ai-build"]')
      const reopened = await phaseIs('input')
      check('전제 — 데이터베이스 화면의 사이드바에서도 창이 다시 열린다', clicked && reopened, JSON.stringify({ clicked, reopened, dialog: await evaluate(`document.querySelector('${DIALOG}')?.dataset.phase ?? null`), button: await evaluate(`!!document.querySelector('[data-testid="sidebar-ai-build"]')`) }))
      await typeInto('[data-testid="ai-build-prompt"]', '[formula] 점수가 있는 목록')
      await propose()
      const formulaPhase = await phaseIs('preview')
      if (!formulaPhase) check('전제 — [formula] 제안이 미리보기에 닿는다', false, JSON.stringify({ phase: await evaluate(`document.querySelector('${DIALOG}')?.dataset.phase ?? null`), error: await textOf('[data-testid="ai-build-error"]'), prompt: await evaluate(`document.querySelector('[data-testid="ai-build-prompt"]')?.value ?? null`), usage: (await dbQuery(`SELECT feature, status FROM ai_usage WHERE workspace_id = $1 ORDER BY created_at`, [ws])).map((u) => `${u.feature}:${u.status}`) }))
      const dropped =await textsOf('[data-testid="ai-build-dropped-item"]')
      const keptNames = await evaluate(`[...document.querySelectorAll('[data-testid="ai-build-prop-name"]')].map((e) => e.value)`)
      check('★ 수식 · 관계는 "만들 수 없어 뺀 것"에 이름과 까닭으로 나오고 프로퍼티 표에는 없다',
        dropped.length === 2 && dropped.some((d) => d.includes('점수') && d.includes('실행되는 속성')) && dropped.some((d) => d.includes('관련 작업')) && !keptNames.includes('점수'),
        JSON.stringify({ dropped, keptNames }))

      // ⑤ 버리기 — 닫히고 데이터베이스가 늘지 않는다(제안은 discarded)
      const dbsBefore = await databaseCount()
      const discardedBefore = await runCount('discarded')
      await clickSelector('[data-testid="ai-build-discard"]')
      check('★ 버리기 — 창이 닫히고 데이터베이스가 늘지 않으며 제안은 버려진다',
        (await waitFor(`!document.querySelector('${DIALOG}')`, 10000)) && (await databaseCount()) === dbsBefore
          && await (async () => { for (let i = 0; i < 40; i++) { if ((await runCount('discarded')) === discardedBefore + 1) return true; await sleep(250) } return false })())

      // ⑥ [bad] — 문구 · 입력 그대로
      await clickSelector('[data-testid="sidebar-ai-build"]')
      await phaseIs('input')
      await typeInto('[data-testid="ai-build-prompt"]', '[bad] 읽을 수 없는 답')
      await propose()
      const shown = await waitFor(`!!document.querySelector('[data-testid="ai-build-error"]')`, 20000)
      const badText = await textOf('[data-testid="ai-build-error"]')
      const kept = await evaluate(`document.querySelector('[data-testid="ai-build-prompt"]').value`)
      check('★ 읽지 못한 답은 문구로 알리고 입력 단계에 설명이 그대로 남는다',
        shown && badText === '제안을 읽지 못했습니다. 다시 시도해 주세요.' && kept === '[bad] 읽을 수 없는 답' && (await evaluate(`document.querySelector('${DIALOG}').dataset.phase`)) === 'input',
        JSON.stringify({ badText, kept }))

      // ⑦ 멈추기 — 오류 모양이 아니고 입력으로 돌아간다
      await typeInto('[data-testid="ai-build-prompt"]', '[slow] 오래 걸리는 제안')
      await propose()
      const waiting = await phaseIs('waiting')
      const waitText = await textOf('[data-testid="ai-build-waiting"]')
      await clickSelector('[data-testid="ai-build-stop"]')
      const back = await phaseIs('input')
      check('★ 기다리는 동안 "제안을 만드는 중…" · 멈추기를 누르면 오류 없이 입력으로 돌아가 설명이 남는다',
        waiting && waitText === '제안을 만드는 중…' && back && !(await evaluate(`!!document.querySelector('[data-testid="ai-build-error"]')`))
          && (await evaluate(`document.querySelector('[data-testid="ai-build-prompt"]').value`)) === '[slow] 오래 걸리는 제안')
      await clickText('닫기', `${DIALOG} button`)
      await waitFor(`!document.querySelector('${DIALOG}')`, 5000)

      // ⑧ teamspace 화면에서 만들면 그 teamspace 아래
      await openWs(`/teamspaces/${team}`)
      await waitFor(`!!document.querySelector('[data-testid="ai-build-open"]')`, 15000)
      await clickSelector('[data-testid="ai-build-open"]')
      await phaseIs('input')
      await clickText('독서 기록', '[data-testid="ai-build-example"]')
      await clickSelector('[data-testid="ai-build-propose"]')
      await phaseIs('preview')
      await clickSelector('[data-testid="ai-build-apply"]')
      await waitFor(`/^\\/w\\/${ws}\\/db\\/[0-9a-f-]{36}$/.test(location.pathname)`, 20000)
      const teamDb = await evaluate(`location.pathname.split('/').pop()`)
      const parent = (await dbQuery(`SELECT parent_type, parent_id FROM block WHERE id = $1`, [teamDb]))[0]
      check('★ teamspace 화면의 "AI로 만들기"는 그 teamspace 의 최상위에 만든다', parent?.parent_type === 'teamspace' && parent?.parent_id === team, JSON.stringify(parent))

      // ⑨ 끄면(소유자 스위치) 진입점이 둘 다 없다
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=workspace.ai` })
      await waitFor(`!!document.querySelector('[data-testid="ai-switch"]')`, 15000)
      await clickSelector('[data-testid="ai-switch"]')
      await waitFor(`document.querySelector('[data-testid="ai-switch"]')?.checked === false`, 10000)
      await openWs()
      const sideOff = !(await evaluate(`!!document.querySelector('[data-testid="sidebar-ai-build"]')`))
      await openWs(`/teamspaces/${team}`)
      await waitFor(`!!document.querySelector('[data-testid="teamspace-create"]')`, 15000)
      const teamOff = !(await evaluate(`!!document.querySelector('[data-testid="ai-build-open"]')`))
      check('★ 소유자가 AI 를 끄면 사이드바 · teamspace 화면 모두 진입점이 없다', sideOff && teamOff, JSON.stringify({ sideOff, teamOff }))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
