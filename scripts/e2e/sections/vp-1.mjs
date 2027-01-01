export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, setDark,
    setWorkspacePlan, snap, textRun, typeText, waitFor,
  } = e2e

  if (sectionIf('라이브러리의 검증됨 탭 (VP-1 · F-13-13)')) { try {
    // 새 워크스페이스에서 — 빈 말 · 만료 → 곧 만료 → 나머지(무기한은 끝)의 차례 · 상태 링크와 수 · 이름 찾기가 거르기를 지닌다 ·
    // 내가 맡은 것 · 볼 수 없는 사람에게는 서지 않는다 · 375px 에서 제목이 눌리지 않는다.
    const stamp = Date.now().toString(36)
    const wsName = `검증 서재 ${stamp}`
    const created = await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name: wsName }) })
    const ws = (await created.json()).workspaceId
    const api = async (method, path, body) => {
      const r = await fetch(`${BASE}/api/workspaces/${ws}${path}`, {
        method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const LIB = `/w/${ws}/library`
    const ids = `[...document.querySelectorAll('[data-testid="library-item"]')].map((a) => a.getAttribute('data-page-id'))`
    const same = (value) => `JSON.stringify(${ids}) === ${JSON.stringify(JSON.stringify(value))}`
    const textOfId = (testid) => `(document.querySelector('[data-testid="${testid}"]')?.textContent ?? '')`
    const chips = `[...document.querySelectorAll('[data-testid="library-state"]')].map((a) => a.textContent.trim()).join('|')`
    const param = (name) => `new URLSearchParams(location.search).get(${JSON.stringify(name)})`
    const state = () => evaluate(`JSON.stringify({ url: location.pathname + location.search, ids: ${ids}, chips: ${chips},
        count: ${textOfId('library-count')}, empty: ${textOfId('library-empty')},
        rows: [...document.querySelectorAll('[data-testid="library-item"]')].map((a) => a.textContent) })`)
    const open = async (query, until) => {
      await send('Page.navigate', { url: `${BASE}${LIB}${query}` })
      return waitFor(until, 15000)
    }
    // 링크를 누른다 — 수화 전의 누름이 버려져도 다시 누른다(주소가 바뀌면 누르지 않는다)
    const press = async (selector, until) => {
      for (let i = 0; i < 6 && !(await evaluate(until)); i += 1) {
        await clickSelector(selector)
        await waitFor(until, 3000)
      }
      return waitFor(until, 8000)
    }
    try {
      await setWorkspacePlan(ws, 'business')

      // ① 검증한 페이지가 하나도 없다
      const emptyOk = await open('?tab=verified', `${textOfId('library-empty')}.startsWith('검증한 페이지가 없습니다')`)
      const tabOk = await evaluate(`document.querySelector('[data-testid="library-tab"][aria-current="page"]')?.getAttribute('data-tab') === 'verified'`)
      check('★ 검증됨 탭 — 검증한 페이지가 없으면 속성을 더하라고 말한다', emptyOk && tabOk, await state())

      // 표 둘 — 모두가 보는 표 · 나만 보는 표
      const makeTable = async (name, extra = {}) => {
        const db = (await api('POST', '/databases', { name, ...extra })).body.database
        const added = await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '검증', type: 'verification' })
        const columns = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns
        const titleProp = columns.find((c) => c.type === 'title').propertyId
        const ownerProp = columns.find((c) => c.name === '소유자')?.propertyId
        const verified = added.body?.property?.id
        /** `days` 뒤에 만료(음수는 지난 것 · null 은 무기한). 지난 시각은 서버가 받지 않아 검증한 뒤 행을 고친다. */
        const row = async (title, days) => {
          const id = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
          const expiresAt = days === null ? null : new Date(Date.now() + Math.max(days, 1) * 86400000).toISOString()
          const put = await api('PUT', `/rows/${id}/verification`, { propertyId: verified, expiresAt })
          if (put.status !== 200) throw new Error(`검증 실패 ${put.status} ${JSON.stringify(put.body)}`)
          if (days !== null && days < 0) {
            await dbQuery(
              `UPDATE page_property_value SET value = value || jsonb_build_object('verified_at', $3::text, 'expires_at', $4::text) WHERE page_id = $1 AND property_id = $2`,
              [id, verified, new Date(Date.now() - 100 * 86400000).toISOString(), new Date(Date.now() + days * 86400000).toISOString()],
            )
          }
          return id
        }
        return { row, ownerProp }
      }
      const mate = await joinAs(ws, await createUser(`검증 동료 ${stamp}`), 'member')
      const team = await makeTable(`지식창고 ${stamp}`)
      const mine = await makeTable(`나만 ${stamp}`, { privateTop: true })
      const forever = await team.row('무기한 안내', null)
      const later = await team.row('한참 남은 안내 — 좁은 화면에서도 읽혀야 하는 아주 긴 제목의 문서', 30)
      const soon = await team.row('곧 만료 안내', 3)
      const just = await team.row('어제 만료 안내', -1)
      const old = await team.row('오래 전 만료', -10)
      const secret = await mine.row('나만 보는 안내', 5)
      const owned = await api('PATCH', `/rows/${soon}`, { cells: [{ propertyId: team.ownerProp, value: { type: 'people', people: [{ id: mate.userId }] } }] })

      // ② 차례 · 수 · 줄의 글
      const ordered = [old, just, soon, secret, later, forever]
      const listOk = await open('?tab=verified', `${same(ordered)} && ${chips} === '모두 6|만료 2|곧 만료 2|검증됨 2'`)
      check('★ 만료(오래된 것부터) → 곧 만료 → 나머지(무기한은 끝) · 상태마다의 수', owned.status === 200 && listOk && (await evaluate(`${textOfId('library-count')} === '6개'`)), await state())
      const lineOf = (id, testid) => `(document.querySelector('[data-testid="library-item"][data-page-id="${id}"] [data-testid="${testid}"]')?.textContent ?? '')`
      check('★ 줄 — 상태 글 · 소유자(비었으면 검증한 사람) · 데이터베이스 이름',
        await evaluate(`${lineOf(old, 'library-status')}.startsWith('만료') && ${lineOf(soon, 'library-status')}.includes('3일 남음')
            && ${lineOf(forever, 'library-status')}.includes('무기한') && ${lineOf(soon, 'library-owner')} === ${JSON.stringify(`검증 동료 ${stamp}`)}
            && ${lineOf(later, 'library-owner')} !== '' && ${lineOf(later, 'library-where')} === ${JSON.stringify(`지식창고 ${stamp}`)}`),
        await state())
      await snap('vp1-list.png')

      // ③ 상태 링크
      const expiredOk = await press('[data-testid="library-state"][data-state="expired"]', `${param('state')} === 'expired' && ${same([old, just])}`)
      const current = await evaluate(`document.querySelector('[data-testid="library-state"][aria-current="true"]')?.getAttribute('data-state') === 'expired' && ${textOfId('library-count')} === '2개'`)
      const soonOk = await press('[data-testid="library-state"][data-state="soon"]', `${param('state')} === 'soon' && ${same([soon, secret])}`)
      const validOk = await press('[data-testid="library-state"][data-state="valid"]', `${param('state')} === 'valid' && ${same([later, forever])}`)
      const allOk = await press('[data-testid="library-state"][data-state="all"]', `${param('state')} === null && ${same(ordered)}`)
      check('★ 상태 링크 — 만료 · 곧 만료 · 검증됨 · 모두 · 고른 것에 aria-current', expiredOk && current && soonOk && validOk && allOk, await state())

      // ④ 이름으로 찾기 — 폼이 상태를 지닌다
      await open('?tab=verified&state=expired', same([old, just]))
      await evaluate(`document.querySelector('[data-testid="library-query"]')?.focus()`)
      await typeText('어제')
      const found = await press('[data-testid="library-submit"]', `${param('q')} === '어제'`)
      check('★ 이름으로 찾기 — 탭 · 상태를 지니고 수는 찾은 것 안에서',
        found && (await waitFor(`${param('tab')} === 'verified' && ${param('state')} === 'expired' && ${same([just])}
            && ${textOfId('library-count')} === '2개 중 1개' && ${chips} === '모두 1|만료 1|곧 만료 0|검증됨 0'`, 8000)),
        await state())
      const noneOk = await open('?tab=verified&q=' + encodeURIComponent(`없는이름${stamp}`), `${textOfId('library-empty')}.includes(${JSON.stringify(`없는이름${stamp}`)})`)
      check('맞는 이름이 없으면 그렇다고', noneOk, await state())

      // ⑤ 내가 맡은 것 — 동료가 소유자인 행은 빠진다
      await open('?tab=verified', same(ordered))
      const mineOk = await press('[data-testid="library-mine"]', `${param('mine')} === '1' && ${same([old, just, secret, later, forever])}`)
      const mineChips = await evaluate(`${chips} === '모두 5|만료 2|곧 만료 1|검증됨 2' && document.querySelector('[data-testid="library-mine"]')?.getAttribute('aria-current') === 'true'`)
      const kept = await press('[data-testid="library-state"][data-state="soon"]', `${param('state')} === 'soon' && ${param('mine')} === '1' && ${same([secret])}`)
      const off = await press('[data-testid="library-mine"]', `${param('mine')} === null && ${param('state')} === 'soon' && ${same([soon, secret])}`)
      check('★ 내가 맡은 것 — 남이 소유자인 행은 빠지고 · 상태와 함께 걸리고 · 다시 누르면 풀린다', mineOk && mineChips && kept && off, await state())

      // ⑥ 375px · 어두운 화면 — 제목이 눌리지 않고 상태는 둘째 줄
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await open('?tab=verified', same(ordered))
      const shape = JSON.parse(await evaluate(`(() => {
          const a = document.querySelector('[data-testid="library-item"][data-page-id="${later}"]')
          const title = a.querySelector('[data-testid="library-title"]').getBoundingClientRect()
          const status = a.querySelector('[data-testid="library-status"]').getBoundingClientRect()
          return JSON.stringify({ width: title.width, titleBottom: title.bottom, statusTop: status.top, over: document.documentElement.scrollWidth - innerWidth })
        })()`))
      check('★ 375px — 긴 제목이 0폭으로 눌리지 않고 상태는 아랫줄 · 가로 넘침 없음',
        shape.width > 80 && shape.statusTop >= shape.titleBottom - 1 && shape.over <= 0, JSON.stringify(shape))
      await snap('vp1-375.png')
      await setDark(true)
      await snap('vp1-375-dark.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // ⑦ 동료 — 나만 보는 표의 행은 서지 않는다 · 내가 맡은 것은 그가 소유자인 행
      await browseAs(mate.token)
      const seen = await open('?tab=verified', `${same([old, just, soon, later, forever])} && ${chips} === '모두 5|만료 2|곧 만료 1|검증됨 2'`)
      const leak = await evaluate(`document.body.textContent.includes('나만 보는 안내') || document.body.textContent.includes(${JSON.stringify(`나만 ${stamp}`)})`)
      check('★ 볼 수 없는 페이지는 목록에도 수에도 없다(다른 사람)', seen && !leak, await state())
      const theirs = await open('?tab=verified&mine=1', same([soon]))
      check('★ 다른 사람의 "내가 맡은 것" 은 그가 소유자인 행', theirs, await state())
    } finally {
      await browseAs(session).catch(() => undefined)
      await setDark(false).catch(() => undefined)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => undefined)
      await send('Page.navigate', { url: 'about:blank' }).catch(() => undefined)
      await fetch(`${BASE}/api/workspaces/${ws}`, { method: 'DELETE', headers: authed, body: JSON.stringify({ confirmName: wsName }) }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
