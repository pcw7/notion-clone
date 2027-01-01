import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { crc32, deflateSync } from 'node:zlib'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, json, openUntil, sectionIf, sectionThrew, send, session, setDark,
    snap, src, waitFor, waitHydrated,
  } = e2e

  if (sectionIf('워크스페이스 아이콘 (WI-1 · F-17-12)')) { try {
    // 설정에서 이모지 · 올린 그림 · 지우기 → 사이드바 머리 · 스위처(다른 워크스페이스의 것도) · 홈 · 처음 화면. 그림을 못 받으면 첫 글자.
    // 워크스페이스 둘을 스스로 만든다(함께 쓰는 워크스페이스의 머리를 바꾸지 않는다). 끝에 소유자의 세션으로 되돌린다.
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const stamp = String(Date.now()).slice(-6)
    const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-wsicon-'))
    const png = join(dir, 'icon.png')
    // 48x48 의 주황색 PNG — 사진에서 보이게
    const chunk = (type, data) => {
      const body = Buffer.concat([Buffer.from(type), data])
      const out = Buffer.alloc(body.length + 8)
      out.writeUInt32BE(data.length, 0)
      body.copy(out, 4)
      out.writeUInt32BE(crc32(body), body.length + 4)
      return out
    }
    const header = Buffer.from([0, 0, 0, 48, 0, 0, 0, 48, 8, 2, 0, 0, 0])
    const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(48 * 3, Buffer.from([230, 120, 20]))])
    writeFileSync(png, Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(Array(48).fill(line)))), chunk('IEND', Buffer.alloc(0)),
    ]))

    const owner = await createUser(`아이콘 주인 ${stamp}`)
    const viaOwner = await joinAs(e2e.workspaceId, owner, 'member')
    const asOwner = { ...json, cookie: `nc_session=${viaOwner.token}` }
    const createSpace = async (name) =>
      (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asOwner, body: JSON.stringify({ name }) })).json().catch(() => null))?.workspaceId ?? 'missing'
    const NAME = `아이콘 공간 ${stamp}`
    const ws = await createSpace(NAME)
    const other = await createSpace(`다른 공간 ${stamp}`)

    const ROW = '[data-testid="setting-row"][data-setting-key="workspace.icon"]'
    const BUTTON = `${ROW} button[data-testid="setting-control"]`
    const PICKER = '[data-testid="emoji-picker"]'
    const HEAD = '[data-testid="sidebar-workspace-switcher"] [data-testid="workspace-icon"]'
    const MENU = '[data-testid="workspace-switcher-menu"]'
    const menuIcon = (id) => `${MENU} [data-workspace-id="${id}"] [data-testid="workspace-icon"]`
    const HOME = 'main header [data-testid="workspace-icon"]'
    const valueAt = (sel) => evaluate(`document.querySelector('${sel}')?.getAttribute('data-workspace-icon') ?? null`)
    const letterAt = (sel) => evaluate(`document.querySelector('${sel} [data-testid="workspace-letter"]')?.getAttribute('data-letter') ?? null`)
    const decoded = (sel) => `(() => { const i = document.querySelector('${sel} img'); return !!i && i.complete && i.naturalWidth > 0 })()`
    const stored = async () => (await dbQuery(`SELECT icon FROM workspace WHERE id = $1`, [ws]))[0]?.icon ?? null
    const refCountOf = async (fileId) => (await dbQuery(`SELECT ref_count FROM file WHERE id = $1`, [fileId]))[0]?.ref_count ?? -1
    const until = async (read, want) => {
      let got
      for (let i = 0; i < 60; i += 1) {
        got = await read()
        if (JSON.stringify(got) === JSON.stringify(want)) break
        await sleep(150)
      }
      return got
    }

    const narrow = async (on) => {
      if (on) await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      else await send('Emulation.clearDeviceMetricsOverride')
      await waitFor(on ? 'innerWidth === 375' : 'innerWidth > 600', 10000)
      await evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))')
    }
    const photograph = async (name) => {
      await snap(`wi1-${name}.png`)
      await setDark(true)
      await snap(`wi1-${name}-dark.png`)
      await setDark(false)
    }

    const openSettings = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=workspace.general` })
      await waitFor(`!!document.querySelector('${ROW}')`, 20000)
      return waitHydrated(BUTTON)
    }
    const openPicker = async () => {
      await openUntil(BUTTON, PICKER)
      return waitFor(`!!document.querySelector('${PICKER} [role="option"]')`, 15000)
    }
    const openImageTab = async () => {
      await openPicker()
      await clickSelector(`${PICKER} [data-testid="icon-tab-image"]`)
      return waitFor(`!!document.querySelector('[data-testid="icon-image-panel"]')`, 5000)
    }
    const openMenu = async (workspace) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspace}` })
      await waitHydrated('[data-testid="sidebar-workspace-switcher"]', 20000)
      return openUntil('[data-testid="sidebar-workspace-switcher"]', MENU)
    }

    try {
      await browseAs(viaOwner.token)

      // ① 아이콘이 없으면 — 설정은 "아이콘 추가" · 사이드바는 첫 글자 · 홈은 아무것도 없다
      check('전제 — 워크스페이스 둘과 설정의 아이콘 칸', ws !== 'missing' && other !== 'missing' && (await openSettings()), JSON.stringify([ws, other]))
      check('★ 아이콘이 없으면 "아이콘 추가" · 사이드바는 이름의 첫 글자',
        (await valueAt(BUTTON)) === '' && (await letterAt(HEAD)) === '아', JSON.stringify([await valueAt(BUTTON), await letterAt(HEAD)]))

      // ② 이모지 — 고르개는 탭 둘(커스텀 없음) · 주소 칸이 없다
      await openPicker()
      check('★ 고르개의 탭은 이모지 · 이미지 둘',
        (await evaluate(`[...document.querySelectorAll('${PICKER} [role="tab"]')].map((t) => t.textContent).join('|')`)) === '이모지|이미지')
      const emoji = await evaluate(`document.querySelector('${PICKER} [role="option"]').dataset.emoji`)
      await photograph('settings-picker')
      await clickSelector(`${PICKER} [role="option"]`)
      check('★ 이모지를 고르면 고르개가 닫히고 사이드바 머리에 선다',
        await waitFor(`!document.querySelector('${PICKER}') && document.querySelector('${HEAD}')?.getAttribute('data-workspace-icon') === ${JSON.stringify(emoji)}`, 15000),
        JSON.stringify([emoji, await valueAt(HEAD)]))
      check('★ 저장됐다', JSON.stringify(await until(stored, { type: 'emoji', emoji })) === JSON.stringify({ type: 'emoji', emoji }), JSON.stringify(await stored()))

      // ③ 그림 올리기 — 주소 칸은 없다 · 사이드바 · 설정이 그림을 그린다 · 참조 1
      await openImageTab()
      check('★ 그림은 올리기만 — 주소 칸이 없다', await evaluate(`!document.querySelector('[data-testid="icon-link-input"]')`))
      await send('DOM.enable')
      const root = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const input = (await send('DOM.querySelector', { nodeId: root, selector: '[data-testid="icon-upload-input"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: [png], nodeId: input })
      check('★ 올린 그림이 사이드바 머리와 설정 칸에 선다(디코드까지)',
        await waitFor(`${decoded(HEAD)} && ${decoded(BUTTON)}`, 20000), JSON.stringify([await valueAt(HEAD), await valueAt(BUTTON)]))
      const value = String(await valueAt(HEAD))
      const fileId = value.slice('file:'.length)
      check('★ 올린 그림의 참조가 하나다', (await until(() => refCountOf(fileId), 1)) === 1, String(await refCountOf(fileId)))
      await photograph('settings')

      // ④ 스위처 — 이 워크스페이스의 그림 · 아이콘 없는 것은 첫 글자
      await openMenu(ws)
      check('★ 스위처 — 그림 아이콘과, 아이콘 없는 워크스페이스의 첫 글자',
        (await waitFor(decoded(menuIcon(ws)), 10000)) && (await letterAt(menuIcon(other))) === '다',
        JSON.stringify([await valueAt(menuIcon(ws)), await letterAt(menuIcon(other))]))
      const fit = await evaluate(`(() => {
          const nav = document.querySelector('[data-testid="sidebar-nav"]'), menu = document.querySelector('${MENU}')
          return { over: nav.scrollWidth - nav.clientWidth, out: Math.round(menu.getBoundingClientRect().right - nav.getBoundingClientRect().right) }
        })()`)
      check('★ 스위처 메뉴가 사이드바 안에 다 들어온다 — 잘리거나 옆으로 굴러가지 않는다', fit.over <= 0 && fit.out < 0, JSON.stringify(fit))
      await photograph('switcher')

      // ⑤ 홈 — 제목 앞에 그림. 다른 워크스페이스에서도 스위처에 보인다
      check('★ 홈의 제목 앞에 그림', await waitFor(decoded(HOME), 10000), String(await valueAt(HOME)))
      await openMenu(other)
      check('★ 다른 워크스페이스의 스위처에서도 그 그림이 열린다', await waitFor(decoded(menuIcon(ws)), 10000), String(await valueAt(menuIcon(ws))))
      check('★ 아이콘 없는 홈에는 아무것도 서지 않는다', await evaluate(`!document.querySelector('${HOME}')`))
      await send('Page.navigate', { url: `${BASE}/` })
      check('★ 처음 화면의 목록에도 그림', await waitFor(decoded(`a[href="/w/${ws}"]`), 15000))

      // ⑥ 좁은 화면 — 고르개가 화면 안에 있다 · 사이드바를 열면 머리에 그림
      await narrow(true)
      await openSettings()
      await openPicker()
      const fits = await evaluate(`(() => { const r = document.querySelector('${PICKER}').getBoundingClientRect()
        return [Math.round(r.left), Math.round(r.right), document.documentElement.scrollWidth, innerWidth] })()`)
      check('★ 375px — 고르개가 화면 안에 있고 문서가 옆으로 늘지 않는다', fits[0] >= 0 && fits[1] <= fits[3] && fits[2] <= fits[3], JSON.stringify(fits))
      await photograph('settings-375')
      await send('Page.navigate', { url: `${BASE}/w/${ws}` })
      await waitHydrated('[data-testid="sidebar-drawer-toggle"]', 20000)
      const drawerShown = `(document.querySelector('[data-testid="sidebar-workspace-switcher"]')?.getBoundingClientRect().width ?? 0) > 0`
      for (let i = 0; i < 8 && !(await evaluate(drawerShown)); i += 1) {
        await clickSelector('[data-testid="sidebar-drawer-toggle"]')
        await waitFor(drawerShown, 2000)
      }
      check('★ 375px — 사이드바를 열면 머리에 그림', await waitFor(`${drawerShown} && ${decoded(HEAD)}`, 10000))
      await photograph('sidebar-375')
      await openUntil('[data-testid="sidebar-workspace-switcher"]', MENU)
      await waitFor(decoded(menuIcon(ws)), 10000)
      await photograph('switcher-375')
      await narrow(false)
      await send('Page.navigate', { url: `${BASE}/w/${ws}` })
      await waitFor(decoded(HEAD), 15000)
      await photograph('sidebar')

      // ⑦ 그림이 깨졌을 때(없는 파일) — 머리는 첫 글자 · 홈은 아무것도 그리지 않는다. 행만 고친다(이 절이 만든 워크스페이스)
      await dbQuery(`UPDATE workspace SET icon = $2::jsonb WHERE id = $1`, [ws, JSON.stringify({ type: 'file', file_id: randomUUID() })])
      await send('Page.navigate', { url: `${BASE}/w/${ws}` })
      check('★ 그림을 못 받으면 머리는 첫 글자 — 깨진 그림이 없다',
        await waitFor(`!!document.querySelector('${HEAD} [data-testid="workspace-letter"]') && !document.querySelector('${HEAD} img')`, 15000),
        String(await evaluate(`document.querySelector('${HEAD}')?.outerHTML?.slice(0, 200) ?? null`)))
      check('★ 홈에도 깨진 그림이 없다', await waitFor(`!document.querySelector('${HOME} img')`, 10000))
      await dbQuery(`UPDATE workspace SET icon = $2::jsonb WHERE id = $1`, [ws, JSON.stringify({ type: 'file', file_id: fileId })])

      // ⑧ 멤버 — 보기만 한다
      const mate = await joinAs(ws, await createUser(`아이콘 동료 ${stamp}`), 'member')
      await browseAs(mate.token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=workspace.general` })
      check('★ 멤버의 설정 — 아이콘은 보이고 단추가 아니다',
        await waitFor(`!!document.querySelector('${ROW} span[data-testid="setting-control"] img') && !document.querySelector('${BUTTON}')`, 15000))

      // ⑨ 지우기 — 첫 글자로 돌아오고 파일의 참조가 내려간다
      await browseAs(viaOwner.token)
      await openSettings()
      await openPicker()
      await clickSelector(`${PICKER} [data-testid="page-icon-remove"]`)
      check('★ 제거하면 "아이콘 추가"와 첫 글자로 돌아온다',
        await waitFor(`document.querySelector('${BUTTON}')?.getAttribute('data-workspace-icon') === '' && !!document.querySelector('${HEAD} [data-testid="workspace-letter"]')`, 15000),
        JSON.stringify([await valueAt(BUTTON), await valueAt(HEAD)]))
      check('★ 저장됐고 파일의 참조가 0', (await until(stored, null)) === null && (await until(() => refCountOf(fileId), 0)) === 0,
        JSON.stringify([await stored(), await refCountOf(fileId)]))

      // ⑩ 거부 — 바깥 주소는 라우트가 받지 않는다(설정 라우트)
      const refused = await fetch(`${BASE}/api/workspaces/${ws}/settings/workspace.icon`, {
        method: 'PUT', headers: asOwner, body: JSON.stringify({ value: 'https://example.com/icon.png' }),
      })
      check('★ 바깥 주소는 400 invalid_value', refused.status === 400 && (await refused.json().catch(() => ({}))).error === 'invalid_value', String(refused.status))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
      await setDark(false)
      await browseAs(session)
      rmSync(dir, { recursive: true, force: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
