import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export default async function run(e2e) {
  const { BASE, check, clickSelector, evaluate, sectionIf, sectionThrew, send, snap, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('가져오기 — CSV · TSV 는 데이터베이스 (CV-1 · F-09-12)')) { try {
    // 정본 [보강 CV-1]. CSV 를 골라 가져오면 데이터베이스 줄(행 수 · 알아본 유형)이 서고, 누르면 그 데이터베이스의 표에 값이 보인다.
    // CP949(한국어 엑셀의 저장) · TSV 도 같다. 거부되는 파일은 까닭을 말하고 아무것도 남기지 않는다. 파일은 임시 폴더에 쓴다.
    const x = String(Date.now()).slice(-7)
    const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-csv-'))
    const csv = join(dir, `과일-${x}.csv`)
    const excel = join(dir, `엑셀-${x}.csv`)
    const tsv = join(dir, `탭-${x}.tsv`)
    const broken = join(dir, `깨짐-${x}.csv`)
    writeFileSync(csv, `이름,수량,완료,날짜,링크,번호\r\n사과 ${x},1200,Yes,2026-01-02,https://example.com/a,007\r\n배 ${x},3.5,No,2026-02-03,,010\r\n`)
    // "이름,값\r\n한글,똠" 의 CP949 — 똠(8C 63)은 확장 영역이라 Node 의 euc-kr 로는 깨진다
    writeFileSync(excel, Buffer.from([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0xb0, 0xaa, 0x0d, 0x0a, 0xc7, 0xd1, 0xb1, 0xdb, 0x2c, 0x8c, 0x63, 0x0d, 0x0a]))
    writeFileSync(tsv, `항목\t설명\n가 ${x}\t쉼표, 는 그대로\n`)
    writeFileSync(broken, '이름,값\n"닫지 않은 따옴표,1\n')
    const DIALOG = '[data-testid="import-dialog"]'
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitFor(`!!document.querySelector('[data-testid="sidebar-import"]')`, 15000)
      await waitHydrated('[data-testid="sidebar-import"]')
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('${DIALOG}')`)); i += 1) {
        await clickSelector('[data-testid="sidebar-import"]')
        await waitFor(`!!document.querySelector('${DIALOG}')`, 1500)
      }
    }
    const choose = async (paths) => {
      await send('DOM.enable')
      const rootId = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: rootId, selector: '[data-testid="import-files"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: paths, nodeId: node })
      await waitFor(`document.querySelector('[data-testid="import-submit"]')?.disabled === false`, 5000)
    }
    const lines = () => evaluate(`[...document.querySelectorAll('[data-testid="import-page-link"]')].map((a) => ({
        title: a.textContent, href: a.getAttribute('href'), summary: a.parentElement.querySelector('[data-testid="import-database-summary"]')?.textContent ?? null }))`)
    const TABLE = `JSON.stringify([
        [...document.querySelectorAll('th[data-property-id]')].map((th) => th.textContent.trim()),
        [...document.querySelectorAll('td[data-cell]')].map((td) => { const box = td.querySelector('input[type="checkbox"]:not([data-testid="db-row-check"])'); return td.dataset.cell + '=' + (box ? String(box.checked) : td.textContent.trim()) }),
      ])`

    try {
      await open()
      const accept = await evaluate(`document.querySelector('[data-testid="import-files"]')?.getAttribute('accept') ?? ''`)
      check('받는 형식에 CSV · TSV 가 있다', String(accept).split(',').includes('.csv') && String(accept).split(',').includes('.tsv'), String(accept))
      await choose([csv])
      await snap('1-창-CSV-고름.png')
      await clickSelector('[data-testid="import-submit"]')
      const done = await waitFor(`!!document.querySelector('[data-testid="import-database-summary"]')`, 20000)
      const [line] = await lines()
      check('★ CSV → 데이터베이스 줄 — 아이콘 · 이름 · 행 수 · 알아본 유형',
        done && line.title === `🗃️ 과일-${x}` && line.summary === '행 2개 · 열 6개 · 숫자 1 · 체크박스 1 · 날짜 1 · URL 1'
          && String(await evaluate(`document.querySelector('[data-testid="import-done"] p')?.textContent`)) === '1개 데이터베이스를 가져왔습니다.',
        JSON.stringify(line ?? null))
      await snap('2-결과-줄.png')

      await clickSelector('[data-testid="import-page-link"]')
      const opened = await waitFor(`location.pathname === ${JSON.stringify(line?.href)} && document.querySelectorAll('td[data-cell]').length === 12`, 20000)
      const table = String(await evaluate(TABLE))
      const [heads, cells] = JSON.parse(table)
      const cell = (at) => cells.find((c) => c.startsWith(`${at}=`))?.slice(at.length + 1)
      check('★ 결과 줄을 누르면 그 데이터베이스 — 머리 줄이 열 · 첫 열이 제목', opened && ['이름', '수량', '완료', '날짜', '링크', '번호'].every((n, i) => (heads[i] ?? '').includes(n)), table)
      check('★ 표에 값이 보인다 — 제목 · 숫자 · 체크박스 · 날짜 · URL · 앞자리 0 은 글',
        (cell('0:0') ?? '').includes(`사과 ${x}`) && (cell('0:1') ?? '').replace(/,/g, '') === '1200' && cell('0:2') === '✓' && cell('1:2') === ''
          && (cell('0:3') ?? '').includes('2026') && (cell('0:4') ?? '').includes('example.com/a') && cell('0:5') === '007' && (cell('1:0') ?? '').includes(`배 ${x}`),
        table)
      await snap('3-만든-표-밝게.png')
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('4-만든-표-어둡게.png')
      await send('Emulation.setEmulatedMedia', { features: [] })

      await open()
      await choose([excel, tsv])
      await clickSelector('[data-testid="import-submit"]')
      await waitFor(`document.querySelectorAll('[data-testid="import-database-summary"]').length === 2`, 20000)
      const two = await lines()
      check('★ CP949 파일과 TSV — 데이터베이스 둘', two.length === 2 && two[0].title === `🗃️ 엑셀-${x}` && two[1].title === `🗃️ 탭-${x}`, JSON.stringify(two))
      await send('Page.navigate', { url: `${BASE}${two[0]?.href}` })
      check('★ CP949 의 한글이 그대로 보인다(확장 영역의 글자까지)',
        await waitFor(`document.querySelector('td[data-cell="0:0"]')?.textContent.includes('한글') && document.querySelector('td[data-cell="0:1"]')?.textContent.trim() === '똠'`, 20000),
        String(await evaluate(TABLE)))
      await send('Page.navigate', { url: `${BASE}${two[1]?.href}` })
      check('★ TSV — 탭으로 가르고 쉼표는 글', await waitFor(`document.querySelector('td[data-cell="0:1"]')?.textContent.trim() === '쉼표, 는 그대로'`, 20000), String(await evaluate(TABLE)))

      await open()
      await choose([broken])
      await clickSelector('[data-testid="import-submit"]')
      check('★ 거부되는 파일은 무엇이 왜인지 말하고 결과가 없다',
        (await waitFor(`(document.querySelector('[data-testid="import-error"]')?.textContent ?? '') === ${JSON.stringify(`깨짐-${x}.csv — 따옴표가 닫히지 않아 표로 읽을 수 없습니다.`)}`, 10000))
          && !(await evaluate(`!!document.querySelector('[data-testid="import-done"]')`)),
        String(await evaluate(`document.querySelector('[data-testid="import-error"]')?.textContent ?? null`)))
      await snap('5-거부-말.png')
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      rmSync(dir, { recursive: true, force: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
