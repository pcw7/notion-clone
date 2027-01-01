export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, createUser, ctx, evaluate, pressEnter, sectionIf, sectionThrew, send, session, setDark,
    snap, src, visitAsOutsider, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('허용 이메일 도메인으로 참여 (DJ-1 · F-14-10)')) { try {
    // 정본 [보강 DJ-1]. 소유자가 제안 단추로 넣는다 → 같은 도메인의 새 사람이 첫 화면에서 참여한다 → 공용 메일은 까닭이 선다 →
    // 지우면 낡은 화면의 참여는 거부되고 다른 사람의 첫 화면에서 사라진다 · 375px · 어두운 화면. 도메인은 판마다 새로 만든다.
    const stamp = Date.now()
    const domain = `dj1-${stamp.toString(36)}.example`
    const { query } = await import(src('db/pool.ts'))
    const { randomUUID } = await import('node:crypto')

    // 소유자에게 그 도메인의 별칭을 하나 준다(끝에 이 id 로만 지운다)
    const aliasId = randomUUID()
    await query(`INSERT INTO user_email (id, user_id, email, verified_at, is_primary, added_at) VALUES ($1, $2, $3, now(), false, now())`, [
      aliasId, ctx.userId, `owner-${stamp}@${domain}`,
    ])
    const newcomer = async (name) => {
      const made = await createUser(`${name} ${stamp % 100000}`)
      await query(`UPDATE user_email SET email = $2 WHERE user_id = $1 AND is_primary`, [made.userId, `p-${made.userId.slice(0, 8)}@${domain}`])
      return { ...made, token: (await visitAsOutsider(workspaceId, made)).token }
    }
    const first = await newcomer('도메인으로 온 사람')
    const second = await newcomer('늦게 온 사람')

    const people = `${BASE}/w/${workspaceId}/settings?s=workspace.people`
    const PANEL = '[data-testid="email-domains"]'
    const HOME = '[data-testid="joinable"]'
    const mine = `${HOME} [data-workspace-id="${workspaceId}"]`
    const textOf = (selector) => evaluate(`document.querySelector('${selector}')?.textContent ?? '(없음)'`)
    const noticeSays = (text) =>
      waitFor(`(document.querySelector('[data-testid="email-domains-notice"]')?.textContent ?? '').includes(${JSON.stringify(text)})`, 15000)
    const show = () => evaluate(`document.querySelector('${PANEL}')?.scrollIntoView({ block: 'center' })`)
    const narrow = async (on) => {
      if (on) await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 900, deviceScaleFactor: 1, mobile: false })
      else await send('Emulation.clearDeviceMetricsOverride')
      await waitFor(on ? 'innerWidth === 375' : 'innerWidth > 600', 10000)
      await evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))')
    }
    /** 구역 안의 글 · 단추 · 칸이 화면 폭 안에 있고 문서가 가로로 넘치지 않는다. */
    const inside = (selector) => evaluate(`(() => { const all = [...document.querySelectorAll('${selector} button, ${selector} input, ${selector} p, ${selector} li')]; return all.length > 0 && document.documentElement.scrollWidth <= innerWidth && all.every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth }) })()`)
    const photograph = async (name, scroll = show) => {
      await scroll()
      await snap(`dj1-${name}.png`)
      await setDark(true)
      await snap(`dj1-${name}-dark.png`)
      await setDark(false)
      await narrow(true)
      await scroll()
      await snap(`dj1-${name}-375.png`)
      await narrow(false)
    }
    const suggestion = `${PANEL} [data-testid="email-domain-suggestion"]`
    const press = async (selector) => {
      await waitSteady(selector)
      await clickSelector(selector)
    }
    const openHome = async (token) => {
      await browseAs(token)
      await send('Page.navigate', { url: `${BASE}/` })
      await waitFor(`location.pathname === '/' && document.body.innerText.includes('님')`, 20000)
    }

    try {
      await send('Page.navigate', { url: people })
      await waitHydrated(`${PANEL} [data-testid="email-domain-input"]`, 20000)
      check('★ 처음에는 꺼져 있다 — 안내 한 줄과 "꺼져 있습니다"',
        (await textOf(PANEL)).includes('초대 없이 멤버로 들어올 수 있습니다') && (await textOf(PANEL)).includes('꺼져 있습니다'), await textOf(PANEL))
      await photograph('off')

      // 공용 메일 — 손으로 적고 Enter
      await evaluate(`document.querySelector('[data-testid="email-domain-input"]').focus()`)
      await send('Input.insertText', { text: 'gmail.com' })
      await pressEnter()
      check('★ 공용 메일은 까닭과 할 일이 선다', await noticeSays('누구나 만들 수 있는 메일 도메인은 넣을 수 없습니다'), await textOf(PANEL))
      await photograph('refused')
      check('넣지 않았다', (await textOf(PANEL)).includes('꺼져 있습니다'), await textOf(PANEL))

      // 제안 단추
      const button = `[...document.querySelectorAll('${suggestion}')].find((b) => b.textContent === '${domain} 넣기')`
      check('★ 내 이메일의 도메인이 제안 단추로 선다', await waitFor(`!!(${button})`, 10000), await textOf(PANEL))
      await evaluate(`(${button})?.focus()`)
      await pressEnter()
      check('★ 누르면 목록에 서고 알린다 · 포커스는 넣는 칸',
        (await noticeSays('도메인을 넣었습니다'))
          && (await waitFor(`[...document.querySelectorAll('${PANEL} [data-testid="email-domain"]')].some((li) => li.textContent.includes('${domain}'))`, 10000))
          && (await waitFor(`document.activeElement?.dataset?.testid === 'email-domain-input'`, 5000)),
        await textOf(PANEL))
      await photograph('on')
      await narrow(true)
      await show()
      check('375px — 설정 칸이 화면 안이다', await inside(PANEL))
      await narrow(false)

      // 새 사람의 첫 화면
      await openHome(first.token)
      await waitHydrated(`${mine} [data-testid="joinable-join"]`, 20000)
      check('★ 첫 화면에 참여할 수 있는 워크스페이스가 "만드세요" 위에 선다',
        (await textOf(mine)).includes(`${domain} 이메일로 참여할 수 있습니다`)
          && (await evaluate(`(() => { const t = document.querySelector('main').innerText; return t.indexOf('참여할 수 있는 워크스페이스') >= 0 && t.indexOf('참여할 수 있는 워크스페이스') < t.indexOf('첫 워크스페이스를 만드세요') })()`)),
        await textOf('main'))
      await photograph('home', async () => {})
      await narrow(true)
      check('375px — 첫 화면의 구역이 넘치지 않는다', await inside(HOME))
      await narrow(false)
      await press(`${mine} [data-testid="joinable-join"]`)
      check('★ 참여를 누르면 그 워크스페이스에 닿는다', await waitFor(`location.pathname === '/w/${workspaceId}'`, 20000), await evaluate('location.pathname'))
      await openHome(first.token)
      check('★ 들어온 뒤에는 구역이 없고 목록에 선다',
        !(await evaluate(`!!document.querySelector('${HOME}')`)) && (await evaluate(`!!document.querySelector('main a[href="/w/${workspaceId}"]')`)), await textOf('main'))

      // 낡은 화면 — 소유자가 지운 뒤에 누른다
      await openHome(second.token)
      await waitHydrated(`${mine} [data-testid="joinable-join"]`, 20000)
      await browseAs(session)
      const removed = await api('DELETE', '/email-domains', { domain })
      await browseAs(second.token)
      await press(`${mine} [data-testid="joinable-join"]`)
      check('★ 지운 뒤의 참여는 들어가지 않고 까닭이 그 자리에 선다',
        removed.status === 200 && (await waitFor(`(document.querySelector('${mine} [data-testid="joinable-error"]')?.textContent ?? '').includes('지금은 참여할 수 없습니다')`, 15000))
          && (await evaluate('location.pathname')) === '/',
        `${removed.status} · ${await textOf(mine)}`)
      await photograph('home-error', async () => {})
      await openHome(second.token)
      check('★ 지우면 다른 사람의 첫 화면에서 사라진다', !(await evaluate(`!!document.querySelector('${HOME}')`)), await textOf('main'))

      // 설정에서 지우기(다시 넣고 단추로)
      await browseAs(session)
      await api('POST', '/email-domains', { domain })
      await send('Page.navigate', { url: people })
      await waitHydrated(`${PANEL} [data-testid="email-domain-remove"]`, 20000)
      await press(`${PANEL} [aria-label="${domain} 지우기"]`)
      check('★ 지우기는 한 번에 — 꺼진 칸으로 돌아간다',
        (await noticeSays('도메인을 지웠습니다')) && (await waitFor(`!!document.querySelector('[data-testid="email-domains-off"]')`, 8000)), await textOf(PANEL))
    } finally {
      await narrow(false)
      await setDark(false)
      await browseAs(session)
      await api('DELETE', '/email-domains', { domain })
      await api('DELETE', `/members/${first.userId}`)
      await query(`DELETE FROM user_email WHERE id = $1`, [aliasId])
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
