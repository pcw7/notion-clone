import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, failPaused, key, pausedCount, pressEnter, sectionIf, sectionThrew, send, setDark, SHIFT, snap, textRun,
    typeText, until, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('파일 칸의 바깥 링크 (EF-1 · F-03-04)')) { try {
    // 키보드로 링크를 넣고 칩이 선다 → 새로 받아도 남는다 → 잘못된 주소 · 같은 주소는 말하고 저장하지 않는다 → 올린 파일과 섞인 차례 · 링크만 빼기 →
    // 행 페이지 · 공개 화면. 표 · 행 페이지 · 공개 화면을 여는 동안 바깥 주소로 나간 요청이 없다(가로채서 센다). 정본 §3.5 [보강 PT-1] ⑨.
    // 주소는 모두 `files.example.test`(풀리지 않는 이름)이고 바깥 링크는 누르지 않는다.
    const stamp = Date.now().toString(36)
    const OUTSIDE = 'files.example.test'
    const first = `https://${OUTSIDE}/a/%EA%B3%84%ED%9A%8D-${stamp}.pdf`
    const firstName = `계획-${stamp}.pdf`
    // 그림 이름의 링크 — 미리보기를 그리면 여기로 요청이 나간다
    const picture = `https://${OUTSIDE}/b/photo-${stamp}.png`
    const pictureName = `photo-${stamp}.png`
    const link2 = `https://${OUTSIDE}/b/note-${stamp}.pdf`

    const db = (await api('POST', '/databases', { name: `바깥 링크 ${stamp}` })).body.database
    const view = db.defaultViewId
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const prop = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '첨부', type: 'files' })).body.property.id
    const mk = async (title) => (await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
    const r1 = await mk('첫 일')
    const r2 = await mk('둘째 일')
    await api('PATCH', `/views/${view}/columns/${prop}`, { wrap: true })
    const columns = (await api('GET', `/views/${view}`)).body.view.columns
    const colAt = columns.findIndex((c) => c.propertyId === prop)
    const CELL = (rowAt) => `td[data-cell="${rowAt}:${colAt}"]`
    const EDITOR = '[data-testid="db-files-editor"]'
    const INPUT = '[data-testid="db-files-link-input"]'
    const serverFiles = async (row = r1) => (((await api('GET', `/views/${view}/rows`)).body?.rows ?? []).find((r) => r.id === row)?.properties?.[prop]?.files ?? [])
    const serverShape = async () => (await serverFiles()).map((f) => f.url ?? 'file')
    const chips = (scope) => evaluate(`[...document.querySelectorAll('${scope} [data-testid="db-file-chip"]')].map((c) => c.textContent)`)
    const chipsAre = (scope, names, ms = 8000) =>
      waitFor(`JSON.stringify([...document.querySelectorAll('${scope} [data-testid="db-file-chip"]')].map((c) => c.textContent)) === ${JSON.stringify(JSON.stringify(names))}`, ms)
    const focused = () => evaluate(`document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.getAttribute('data-cell') ?? document.activeElement?.tagName`)
    const message = () => evaluate(`document.querySelector('${EDITOR} [role="alert"]')?.textContent ?? null`)
    const clearInput = () => evaluate(`(() => { const i = document.querySelector('${INPUT}'); i.select(); return true })()`)
    const goTable = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length === 2`, 15000)
    }
    // 제목 칸을 골라 화살표로 건너간다 — 파일 칸을 마우스로 누르면 가운데에 선 바깥 링크 칩이 눌릴 수 있다
    const openEditor = async (rowAt) => {
      for (let i = 0; i < 6; i += 1) {
        await waitHydrated(CELL(rowAt))
        await clickSelector(`td[data-cell="${rowAt}:0"]`)
        for (let n = 0; n < colAt; n += 1) await key('ArrowRight')
        await key('Enter')
        if (await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 2000)) return true
        await key('Escape')
      }
      return false
    }

    // 바깥 주소로 가는 요청은 모두 붙잡는다 — 서비스 워커를 지나는 것도 이 탭에서 보게
    await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Fetch.enable', { patterns: [{ urlPattern: `*${OUTSIDE}*`, requestStage: 'Request' }] })
    const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-links-'))
    try {
      const before = pausedCount()
      await goTable()

      // ── 키보드로 넣기 ──
      check('★ 키보드로 파일 칸을 열면 주소 칸에 포커스가 선다', await openEditor(0), String(await focused()))
      await typeText(first.replace('https://', ''))
      await key('Enter')
      check('★ Enter — `https://` 를 붙여 저장하고 칩이 선다(화살표와 주소에서 만든 이름) · 편집기는 열린 채 · 칸은 비워진다',
        (await chipsAre(CELL(0), [`↗${firstName}`]))
          && (await until(async () => { const f = await serverFiles(); return f.length === 1 && f[0].url === first && f[0].name === firstName }))
          && (await evaluate(`document.querySelector('${INPUT}')?.value === '' && document.activeElement === document.querySelector('${INPUT}')`)),
        JSON.stringify({ chips: await chips(CELL(0)), server: await serverFiles(), focus: await focused() }))

      await typeText('javascript:alert(1)')
      await key('Enter')
      check('★ 주소가 아니면 그 자리에 말하고 저장하지 않는다',
        (await waitFor(`!!document.querySelector('${EDITOR} [role="alert"]')`, 4000)) && (await message()).includes('http') && (await serverFiles()).length === 1,
        JSON.stringify({ message: await message(), server: await serverShape() }))
      await clearInput()
      await typeText(first)
      await key('Enter')
      check('같은 주소는 두 번 넣지 않는다',
        (await waitFor(`document.querySelector('${EDITOR} [role="alert"]')?.textContent.includes('이미')`, 4000)) && (await serverFiles()).length === 1,
        JSON.stringify({ message: await message(), server: await serverShape() }))

      // ── Tab 은 편집기 안에서 돈다 ──
      const walk = []
      for (let i = 0; i < 6; i += 1) {
        await key('Tab', i === 5 ? SHIFT : 0)
        walk.push(await evaluate(`[!!document.activeElement?.closest('${EDITOR}'), document.activeElement?.getAttribute('data-testid')]`))
      }
      check('★ Tab · Shift+Tab 은 표로 새지 않고 편집기 안을 돈다', walk.every(([inside]) => inside) && new Set(walk.map(([, id]) => id)).size >= 4, JSON.stringify(walk))
      await key('Escape')
      check('Esc 는 편집기를 닫고 포커스를 칸으로 돌린다',
        await waitFor(`!document.querySelector('${EDITOR}') && document.activeElement === document.querySelector('${CELL(0)}')`, 4000), String(await focused()))

      // ── 새로 받아도 남는다 ──
      await goTable()
      const chip = await evaluate(`(() => { const a = document.querySelector('${CELL(0)} [data-testid="db-file-chip"]')
        return a && { tag: a.tagName, href: a.getAttribute('href'), target: a.target, rel: a.rel, label: a.getAttribute('aria-label'),
          hidden: a.querySelector('[aria-hidden="true"]')?.textContent, images: a.querySelectorAll('img').length } })()`)
      check('★ 새로 받아도 남는다 — 그 주소의 앵커(새 탭 · noopener noreferrer) · 이름표 · 그림 없음',
        chip?.tag === 'A' && chip.href === first && chip.target === '_blank' && chip.rel === 'noopener noreferrer'
          && chip.label === `바깥 링크 열기: ${firstName}` && chip.hidden === '↗' && chip.images === 0,
        JSON.stringify(chip))

      // ── 올린 파일과 섞인 차례 ──
      const pngName = `사진-${stamp}.png`
      const png = join(dir, pngName)
      writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
      check('전제 — 편집기를 다시 연다', await openEditor(0))
      await send('DOM.enable')
      const root = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: root, selector: '[data-testid="db-files-input"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: [png], nodeId: node })
      await until(async () => (await serverFiles()).length === 2)
      await clickSelector(INPUT)
      await typeText(picture)
      await clickSelector('[data-testid="db-files-link-add"]')
      const names = [`↗${firstName}`, pngName, `↗${pictureName}`]
      check('★ 링크 · 올린 파일 · 링크(넣기 단추) — 넣은 차례 그대로',
        (await chipsAre(CELL(0), names)) && (await until(async () => JSON.stringify(await serverShape()) === JSON.stringify([first, 'file', picture]))),
        JSON.stringify({ chips: await chips(CELL(0)), server: await serverShape() }))
      await snap('ef1-editor-light.png')
      // 층은 열 때의 글자색을 옮겨 둔다 — 어두움 · 좁은 화면의 사진은 바꾼 뒤에 다시 열어 찍는다
      await key('Escape')
      await setDark(true)
      if (await openEditor(0)) await snap('ef1-editor-dark.png')
      await key('Escape')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 1, mobile: false })
      if (await openEditor(0)) await snap('ef1-editor-375.png')
      await key('Escape')
      await send('Emulation.clearDeviceMetricsOverride')

      // ── 링크만 빼기(키보드) ──
      check('전제 — 빼기 전에 편집기를 다시 연다', await openEditor(0))
      const removeLabel = `${firstName} 빼기`
      let onRemove = false
      for (let i = 0; i < 8 && !onRemove; i += 1) {
        await key('Tab')
        onRemove = await evaluate(`document.activeElement?.getAttribute('aria-label') === ${JSON.stringify(removeLabel)}`)
      }
      await pressEnter()
      check('★ 키보드로 링크 하나만 뺀다 — 올린 파일과 다른 링크는 남고 편집기는 열린 채 주소 칸으로',
        onRemove && (await chipsAre(CELL(0), [pngName, `↗${pictureName}`]))
          && (await until(async () => JSON.stringify(await serverShape()) === JSON.stringify(['file', picture])))
          && (await evaluate(`document.activeElement === document.querySelector('${INPUT}')`)),
        JSON.stringify({ onRemove, chips: await chips(CELL(0)), server: await serverShape(), focus: await focused() }))
      await key('Enter')
      check('★ 빈 주소 칸의 Enter 는 표의 것 — 편집기를 닫고 아래 칸으로',
        await waitFor(`!document.querySelector('${EDITOR}') && document.activeElement === document.querySelector('${CELL(1)}')`, 4000), String(await focused()))
      await snap('ef1-table-light.png')
      await setDark(true)
      await snap('ef1-table-dark.png')
      await setDark(false)
      await goTable()
      await chipsAre(CELL(0), [pngName, `↗${pictureName}`])
      await sleep(1200)
      check('★ 표를 여는 동안 바깥 주소로 나간 요청이 없다', pausedCount() === before, String(pausedCount() - before))

      // ── 행 페이지 ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${r1}` })
      const recordChips = '[data-testid="db-files"]'
      check('★ 행 페이지에도 같은 칩이 선다', await chipsAre(recordChips, [pngName, `↗${pictureName}`], 15000), JSON.stringify(await chips(recordChips)))
      await sleep(1200)
      check('★ 행 페이지를 여는 동안에도 바깥 요청이 없다', pausedCount() === before, String(pausedCount() - before))

      // 행 페이지의 칸에서도 고친다 — 표와 같은 편집기다(둘째 일은 비어 있다)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${r2}` })
      const recordCell = '[data-cell="0:0"]'
      await waitHydrated(recordCell)
      await evaluate(`(() => { document.querySelector('${recordCell}')?.focus(); return true })()`)
      await key('Enter')
      const recordOpened = await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 5000)
      await typeText(link2)
      await key('Enter')
      let recordSaved = []
      for (let i = 0; i < 40 && recordSaved.length === 0; i += 1) {
        recordSaved = (await serverFiles(r2)).map((f) => f.url ?? 'file')
        if (recordSaved.length === 0) await sleep(150)
      }
      check('★ 행 페이지의 칸에서 링크를 넣는다', recordOpened && JSON.stringify(recordSaved) === JSON.stringify([link2]), JSON.stringify({ recordOpened, recordSaved }))

      // ── 공개 화면 ──
      const fileId = (await serverFiles()).find((f) => f.id !== undefined)?.id
      const token = (await api('PUT', `/pages/${db.id}/publish`)).body?.token
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      const row = `[...document.querySelectorAll('[data-testid="public-db-row"]')].find((tr) => tr.textContent.includes('첫 일'))`
      await waitFor(`!!${row}?.querySelector('[data-testid="public-db-file"]')`, 15000)
      const shown = await evaluate(`[...(${row}?.querySelectorAll('[data-testid="public-db-file"]') ?? [])]
        .map((e) => ({ tag: e.tagName, text: e.textContent, href: e.getAttribute('href'), rel: e.getAttribute('rel') }))`)
      check('★ 공개 화면 — 올린 파일은 이름만 · 바깥 링크는 nofollow 링크 · 파일 id 는 없다',
        JSON.stringify(shown) === JSON.stringify([
          { tag: 'SPAN', text: pngName, href: null, rel: null },
          { tag: 'A', text: `↗ ${pictureName}`, href: picture, rel: 'noopener noreferrer nofollow' },
        ]) && typeof fileId === 'string' && !(await evaluate(`document.documentElement.outerHTML.includes(${JSON.stringify(fileId ?? '-')})`)),
        JSON.stringify(shown))
      await snap('ef1-public-light.png')
      await setDark(true)
      await snap('ef1-public-dark.png')
      await setDark(false)
      await sleep(800)
      check('★ 공개 화면을 여는 동안에도 바깥 요청이 없다', pausedCount() === before, String(pausedCount() - before))

      // 가로채기가 정말 잡는지 — 그림 하나를 일부러 불러 본다(붙잡아 실패시키므로 밖으로 나가지 않는다)
      await evaluate(`(() => { new Image().src = 'https://${OUTSIDE}/probe.png'; return true })()`)
      let caught = false
      for (let i = 0; i < 40 && !caught; i += 1) {
        caught = pausedCount() > before
        if (!caught) await sleep(100)
      }
      check('전제 — 바깥 주소의 그림 요청은 여기서 잡힌다(위의 0건이 뜻을 가진다)', caught, String(pausedCount() - before))
    } finally {
      await failPaused()
      await send('Fetch.disable')
      await send('Network.setBypassServiceWorker', { bypass: false })
      await send('Emulation.clearDeviceMetricsOverride')
      await setDark(false)
      rmSync(dir, { recursive: true, force: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
