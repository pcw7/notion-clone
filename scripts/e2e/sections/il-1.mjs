export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, createUser, ctx, evaluate, key, pressEnter, sectionIf, sectionThrew, send, session, setDark,
    snap, src, visitAsOutsider, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('비밀 초대 링크 (IL-1 · F-14-10)')) { try {
    // 정본 [보강 IL-1]. 소유자가 키보드로 링크를 만들고 복사 → 새 계정이 그 링크로 들어온다(기본 teamspace) → 보통 멤버에게는 줄이 없다 →
    // 새 링크로 바꾸면 옛 것이 죽고 → 끄면 새것도 죽는다 · 375px · 어두운 화면. 자기 데이터를 스스로 만들고 끝에 거둔다.
    const stamp = Date.now()
    const { createTeamspace, setDefaultTeamspace, archiveTeamspace } = await import(src('workspace/teamspace.ts'))
    const space = `IL1 전사 ${stamp % 100000}`
    const made = await createTeamspace(ctx, { name: space })
    const spaceId = made.ok ? made.value.id : null
    const defaulted = spaceId !== null && (await setDefaultTeamspace(ctx, spaceId, true)).ok

    const newcomer = await createUser(`링크로 온 사람 ${stamp % 100000}`)
    const visit = await visitAsOutsider(workspaceId, newcomer)
    const people = `${BASE}/w/${workspaceId}/settings?s=workspace.people`
    const ROW = '[data-testid="invite-link"]'
    const at = (id) => `[data-testid="invite-link-${id}"]`
    const textOfRow = () => evaluate(`document.querySelector('${ROW}')?.textContent ?? '(줄 없음)'`)
    const noticeSays = (text) => waitFor(`(document.querySelector('${at('notice')}')?.textContent ?? '').includes(${JSON.stringify(text)})`, 15000)
    const focused = () => evaluate(`document.activeElement?.dataset?.testid ?? document.activeElement?.tagName`)
    const focusIs = (id) => waitFor(`document.activeElement?.dataset?.testid === 'invite-link-${id}'`, 8000)
    const show = () => evaluate(`document.querySelector('${ROW}')?.scrollIntoView({ block: 'center' })`)
    /** 폭을 바꾸고 화면이 그 폭으로 다시 설 때까지 — 부하가 크면 옛 자리의 좌표를 눌러 빗나간다. */
    const narrow = async (on) => {
      if (on) await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 1, mobile: false })
      else await send('Emulation.clearDeviceMetricsOverride')
      await waitFor(on ? 'innerWidth === 375' : 'innerWidth > 600', 10000)
      await evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))')
    }
    const inside = (selector) => evaluate(`(() => { const all = [...document.querySelectorAll('${selector}')]; return all.length > 0 && all.every((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth }) })()`)
    /** 그 상태의 사진 — 밝음 · 어두움 · 375px. */
    const photograph = async (name, scroll = show) => {
      await scroll()
      await snap(`il1-${name}.png`)
      await setDark(true)
      await snap(`il1-${name}-dark.png`)
      await setDark(false)
      await narrow(true)
      await scroll()
      await snap(`il1-${name}-375.png`)
      await narrow(false)
    }
    /** 진짜 클립보드 대신 받아 둔다. */
    const catchClipboard = () => evaluate(`(() => { window.__il1 = null; navigator.clipboard.writeText = async (t) => { window.__il1 = t } })()`)
    const copied = async () => ((await waitFor(`typeof window.__il1 === 'string'`, 5000)) ? evaluate('window.__il1') : null)
    // 로그인하지 않은 요청 — 죽은 링크는 로그인 화면보다 먼저 "유효하지 않은 초대" 다
    const dead = async (url) => (await (await fetch(`${BASE}${new URL(url).pathname}`)).text()).includes('유효하지 않은 초대입니다')

    try {
      check('전제 — 기본 teamspace 를 하나 만들었다', defaulted)
      await send('Page.navigate', { url: people })
      await waitHydrated(at('create'), 20000)
      check('★ 처음에는 꺼져 있다 — 기한 고르개(7일)와 "링크 만들기" · 누구나 들어온다는 말',
        (await evaluate(`document.querySelector('${at('days')}')?.value`)) === '7' && (await textOfRow()).includes('누구나 멤버로 들어옵니다'),
        await textOfRow())
      await photograph('off')
      await narrow(true)
      await show()
      check('375px — 꺼진 줄의 고르개와 단추가 화면 안이다', await inside(`${ROW} select, ${ROW} button`))
      await narrow(false)

      // 키보드만으로: 고르개에서 Tab → 만들기 → Enter → 포커스는 복사 → Enter
      await show()
      await evaluate(`document.querySelector('${at('days')}').focus()`)
      await key('Tab')
      check('★ 키보드 — 고르개에서 Tab 하면 "링크 만들기"다', await focusIs('create'), String(await focused()))
      await pressEnter()
      check('★ Enter 로 만든다 — 결과를 알리고 포커스가 "링크 복사"로 간다',
        (await noticeSays('초대 링크를 만들었습니다')) && (await focusIs('copy')), `${await focused()} · ${await textOfRow()}`)
      await catchClipboard()
      await pressEnter()
      const first = await copied()
      check('★ 복사하면 /invite/ 주소가 간다', typeof first === 'string' && /\/invite\/[A-Za-z0-9_-]{43}$/.test(first), typeof first)
      check('★ 주소를 화면에 글로 펼치지 않는다',
        typeof first === 'string' && !(await evaluate(`document.documentElement.innerHTML.includes(${JSON.stringify(first.split('/').pop())})`)))
      check('아직 아무도 들어오지 않았다', (await textOfRow()).includes('이 링크로 0명이 들어왔습니다'), await textOfRow())
      await photograph('on')
      await narrow(true)
      await show()
      check('375px — 켜진 줄의 단추가 화면 안이다', await inside(`${ROW} button`))
      await narrow(false)

      // 새 계정
      await browseAs(visit.token)
      const invitePath = new URL(first).pathname
      await send('Page.navigate', { url: `${BASE}${invitePath}` })
      await waitHydrated('main button', 20000)
      const shown = await evaluate(`document.querySelector('main')?.innerText ?? ''`)
      check('★ 수락 화면 — 멤버로 들어온다는 말 · 지금 계정의 이메일 · "들어가기" · 다른 계정으로',
        shown.includes('링크를 받은 사람은 멤버로 들어옵니다') && shown.includes(newcomer.email) && shown.includes('들어가기')
          && (await evaluate(`!!document.querySelector('[data-testid="invite-add-account"]')`)), shown)
      check('★ 수락 화면은 검색 엔진에 싣지 않는다', String(await evaluate(`document.querySelector('meta[name="robots"]')?.content`)).includes('noindex'))
      await photograph('accept', async () => {})
      await narrow(true)
      check('375px — 수락 화면이 화면 안이다', await inside('main button, main a, main p'))
      await narrow(false)
      await waitSteady('main button')
      await clickSelector('main button')
      check('★ 들어가면 그 워크스페이스다', await waitFor(`location.pathname === '/w/${workspaceId}'`, 20000), await evaluate('location.pathname'))
      check('★ 들어온 사람의 화면에 기본 teamspace 가 보인다', await waitFor(`document.body.innerText.includes(${JSON.stringify(space)})`, 20000))

      await send('Page.navigate', { url: people })
      await waitFor(`document.querySelectorAll('[data-testid="member-row"]').length > 0`, 20000)
      const asMember = await fetch(`${BASE}/api/workspaces/${workspaceId}/invite-link`, { headers: { cookie: `nc_session=${visit.token}` } })
      check('★ 보통 멤버에게는 초대 링크 줄이 없다(API 도 403)',
        !(await evaluate(`!!document.querySelector('${ROW}')`)) && asMember.status === 403, String(asMember.status))

      await browseAs(session)
      await send('Page.navigate', { url: people })
      await waitHydrated(at('renew'), 20000)
      check('★ 멤버 화면에 그 사람이 서고 · "이 링크로 1명"',
        (await waitFor(`!!document.querySelector('[data-testid="member-row"][data-user-id="${newcomer.userId}"]')`, 15000))
          && (await textOfRow()).includes('이 링크로 1명이 들어왔습니다'), await textOfRow())

      // 바꾸기 — 두 번 누른다. 취소에 포커스가 선다
      await show()
      await evaluate(`document.querySelector('${at('renew')}').focus()`)
      await pressEnter()
      check('★ 바꾸기는 한 번 더 묻고 · 포커스는 "취소"',
        (await waitFor(`!!document.querySelector('${at('confirm')}') && document.activeElement?.textContent === '취소'`, 8000))
          && !(await dead(first)), String(await focused()))
      await photograph('confirm')
      await show()
      await waitSteady(at('confirm'))
      await clickSelector(at('confirm'))
      check('★ 새 링크로 바꾼다', await noticeSays('새 링크로 바꿨습니다'), await textOfRow())
      await waitHydrated(at('copy'))
      await catchClipboard()
      await waitSteady(at('copy'))
      await clickSelector(at('copy'))
      const second = await copied()
      check('★ 옛 링크는 유효하지 않고 · 새 링크는 열린다',
        typeof second === 'string' && second !== first && (await dead(first)) && !(await dead(second)))

      await waitSteady(at('off'))
      await clickSelector(at('off'))
      await waitFor(`!!document.querySelector('${at('confirm')}')`, 8000)
      await waitSteady(at('confirm'))
      await clickSelector(at('confirm'))
      check('★ 끄면 꺼진 줄로 돌아가고 · 새 링크도 유효하지 않다',
        (await noticeSays('초대 링크를 껐습니다')) && (await waitFor(`!!document.querySelector('${at('create')}')`, 8000)) && typeof second === 'string' && (await dead(second)),
        await textOfRow())
    } finally {
      await narrow(false)
      await setDark(false)
      await browseAs(session)
      await api('DELETE', '/invite-link')
      await api('DELETE', `/members/${newcomer.userId}`)
      if (spaceId !== null) {
        await setDefaultTeamspace(ctx, spaceId, false)
        await archiveTeamspace(ctx, spaceId)
      }
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
