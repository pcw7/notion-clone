export default async function run(e2e) {
  const {
    api, BASE, check, clickOn, evaluate, openTab, sectionIf, sectionThrew, send, setDark, snap, textRun, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('속성 타입 바꾸기 되돌리기 (UC-1 · F-03-14)')) { try {
    // 바꾼 뒤의 안내에서 바로 되돌리기 · 새로 읽은 뒤 타입 고르기의 "되돌리기" 줄 · 다른 탭에서 되돌리면 이 탭이 따라온다. 자기 데이터를 스스로 만든다.
    const db = (await api('POST', '/databases', { name: `타입 되돌리기 ${Date.now()}` })).body.database
    const memo = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수량', type: 'rich_text' })).body.property.id
    for (const text of ['12', '약 3']) {
      await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: memo, value: { type: 'rich_text', rich_text: [textRun(text)] } }] })
    }
    const url = `${BASE}/w/${workspaceId}/db/${db.id}`
    const HEAD = `th[data-property-id="${memo}"]`
    const MENU = `${HEAD} [data-testid="db-column-menu"]`
    const NOTICE = '[data-testid="db-converted"]'
    const shape = (type, cells) => `(document.querySelector('${HEAD}')?.textContent ?? '').includes('${type}')
      && JSON.stringify([...document.querySelectorAll('tbody td[data-property-id="${memo}"]')].map((td) => td.textContent.trim())) === '${JSON.stringify(cells)}'`
    const textOfNode = (selector) => evaluate(`document.querySelector('${selector}')?.textContent ?? '(없음)'`)
    const seen = (selector, part, ms = 10000) => waitFor(`(document.querySelector('${selector}')?.textContent ?? '').includes('${part}')`, ms)
    const openTypes = async () => {
      await waitHydrated(MENU, 20000)
      await clickOn(MENU)
      await waitFor(`!!document.querySelector('[data-testid="db-column-convert"]')`, 3000)
      await clickOn('[data-testid="db-column-convert"]')
      return waitFor(`!!document.querySelector('[data-testid="db-column-convert-number"], [data-testid="db-column-convert-rich_text"]')`, 5000)
    }
    const toNumber = async () => {
      await openTypes()
      await clickOn('[data-testid="db-column-convert-number"]')
      const asked = await seen('[data-testid="db-column-convert-confirm"]', '30일 안에는 되돌릴 수 있습니다', 5000)
      await clickOn('[data-testid="db-column-convert-confirm-button"]')
      return asked
    }

    await send('Page.navigate', { url })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 2`, 15000)
    check('★ 확인 창이 30일 안에는 되돌릴 수 있다고 말한다', await toNumber())
    check('★ 바꾼 뒤의 안내 — 무엇을 바꿨고 몇 칸이 비었는지',
      (await waitFor(shape('숫자', ['12', '']), 10000)) && (await seen(NOTICE, '텍스트 → 숫자로 바꿨습니다')) && (await seen(NOTICE, '1칸이 비었습니다')),
      await textOfNode(NOTICE))
    await snap('uc1_notice.png')
    await setDark(true)
    await snap('uc1_notice_dark.png')
    await setDark(false)
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
    const box = await evaluate(`(() => { const r = document.querySelector('${NOTICE}').getBoundingClientRect(); return { left: r.left, right: r.right, view: innerWidth } })()`)
    check('375px — 안내가 화면을 넘지 않는다', box.left >= 0 && box.right <= box.view, JSON.stringify(box))
    await snap('uc1_notice_375.png')
    await send('Emulation.clearDeviceMetricsOverride')

    await waitSteady('[data-testid="db-convert-undo"]', 10000) // 창 크기를 되돌린 직후에는 단추가 아직 움직인다
    await clickOn('[data-testid="db-convert-undo"]')
    check('★ 안내의 "되돌리기" — 타입과 잃은 값이 돌아온다 · 안내는 되돌렸다고 말한다',
      (await waitFor(shape('텍스트', ['12', '약 3']), 10000)) && (await seen(NOTICE, '되돌렸습니다'))
        && (await waitFor(`!document.querySelector('[data-testid="db-convert-undo"]')`, 3000)),
      `${await textOfNode(HEAD)} · ${await textOfNode(NOTICE)}`)

    await toNumber()
    await waitFor(shape('숫자', ['12', '']), 10000)
    await send('Page.navigate', { url })
    await waitFor(shape('숫자', ['12', '']), 15000)
    await openTypes()
    const UNDO = '[data-testid="db-column-convert-undo"]'
    check('★ 새로 읽은 뒤 — 타입 고르기의 맨 위에 되돌리기 줄',
      (await seen(UNDO, '되돌리기 — 텍스트 (1칸이 비었던 바꾸기 · ', 5000))
        && (await evaluate(`document.querySelector('[data-testid="db-column-convert-list"] [role="menuitem"]')?.dataset.testid === 'db-column-convert-undo'`)),
      await textOfNode(UNDO))
    await snap('uc1_menu.png')
    await setDark(true)
    await snap('uc1_menu_dark.png')
    await setDark(false)
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
    await snap('uc1_menu_375.png')
    await send('Emulation.clearDeviceMetricsOverride')
    await waitSteady(UNDO) // 창 크기를 되돌리면 메뉴가 새 자리로 옮겨 간다 — 옮긴 뒤에 누른다
    await clickOn(UNDO)
    check('★ 메뉴의 되돌리기 — 값이 돌아온다', await waitFor(shape('텍스트', ['12', '약 3']), 10000), await textOfNode(HEAD))

    // 다른 탭(같은 사람의 다른 창)에서 되돌리면 이 탭이 따라온다
    await toNumber()
    await waitFor(shape('숫자', ['12', '']), 10000)
    const tab = await openTab(url)
    const hydrated = (selector) => `(() => { const e = document.querySelector('${selector}'); return !!e && Object.keys(e).some((k) => k.startsWith('__reactProps')) })()`
    let pressed = await tab.waitFor(hydrated(MENU), 20000)
    for (const selector of [MENU, '[data-testid="db-column-convert"]', UNDO]) {
      pressed = pressed && (await tab.waitFor(`!!document.querySelector('${selector}')`, 5000))
      await tab.evaluate(`document.querySelector('${selector}')?.click()`)
    }
    const followed = await tab.waitFor(shape('텍스트', ['12', '약 3']), 10000)
    await tab.close()
    check('★ 다른 탭에서 되돌리면 이 탭의 표가 따라온다', pressed && followed && (await waitFor(shape('텍스트', ['12', '약 3']), 15000)),
      `${pressed} ${followed} ${await textOfNode(HEAD)}`)
  } catch (thrown) { await sectionThrew(thrown) } }
}
