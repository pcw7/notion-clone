import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export default async function run(e2e) {
  const { BASE, check, clickSelector, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('가져오기 — 옛 한글 파일 (KE-1 · F-09-12)')) { try {
    // Windows 가 만든 ZIP(CP949 이름 · CP949 본문)과 macOS 가 만든 ZIP(풀어 쓴 이름) · 메모장의 "유니코드"(UTF-16) 파일. 제목과 본문의 글자가
    // 그대로이고, 모아 쓴 글로 찾으면 나온다. 글로 읽을 수 없는 파일은 까닭을 말한다. ZIP 은 손으로 짠다(우리 쓰기는 UTF-8 이름만 쓴다).
    const { crc32 } = await import('node:zlib')
    const x = String(Date.now()).slice(-7)
    const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-korean-'))
    const rawZip = (files) => {
      const locals = []
      const centrals = []
      let offset = 0
      for (const [name, data] of files) {
        const crc = crc32(data) >>> 0
        const head = Buffer.alloc(30)
        head.writeUInt32LE(0x04034b50, 0)
        head.writeUInt32LE(crc, 14)
        head.writeUInt32LE(data.length, 18)
        head.writeUInt32LE(data.length, 22)
        head.writeUInt16LE(name.length, 26)
        const central = Buffer.alloc(46)
        central.writeUInt32LE(0x02014b50, 0)
        central.writeUInt32LE(crc, 16)
        central.writeUInt32LE(data.length, 20)
        central.writeUInt32LE(data.length, 24)
        central.writeUInt16LE(name.length, 28)
        central.writeUInt32LE(offset, 42)
        locals.push(head, name, data)
        centrals.push(central, name)
        offset += 30 + name.length + data.length
      }
      const body = Buffer.concat(centrals)
      const end = Buffer.alloc(22)
      end.writeUInt32LE(0x06054b50, 0)
      end.writeUInt16LE(files.length, 8)
      end.writeUInt16LE(files.length, 10)
      end.writeUInt32LE(body.length, 12)
      end.writeUInt32LE(offset, 16)
      return Buffer.concat([...locals, body, end])
    }
    const DDOM = Buffer.from([0x8c, 0x63, 0xb9, 0xe6, 0xb0, 0xa2, 0xc7, 0xcf]) // "똠방각하" 의 CP949 — 똠은 확장 영역이라 Node 의 euc-kr 로는 깨진다
    const zipPath = join(dir, `옛-${x}.zip`)
    writeFileSync(zipPath, rawZip([
      [Buffer.concat([DDOM, Buffer.from(`-${x}.txt`)]), Buffer.concat([DDOM, Buffer.from(` ${x}`)])],
      [Buffer.from(`맥 회의록 ${x}.md`.normalize('NFD')), Buffer.from('맥에서 만든 글')],
    ]))
    const unicode = join(dir, `유니코드-${x}.txt`)
    writeFileSync(unicode, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`메모장의 유니코드 ${x}`, 'utf16le')]))
    const broken = join(dir, `못읽음-${x}.md`)
    writeFileSync(broken, Buffer.from([0xff, 0xff, 0x41]))
    const DIALOG = '[data-testid="import-dialog"]'
    const LINKS = `[...document.querySelectorAll('[data-testid="import-page-link"]')]`
    const importOne = async (path) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitFor(`!!document.querySelector('[data-testid="sidebar-import"]')`, 15000)
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('${DIALOG}')`)); i += 1) {
        await clickSelector('[data-testid="sidebar-import"]')
        await waitFor(`!!document.querySelector('${DIALOG}')`, 1500)
      }
      await send('DOM.enable')
      const rootId = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: rootId, selector: '[data-testid="import-files"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: [path], nodeId: node })
      await waitFor(`document.querySelector('[data-testid="import-submit"]')?.disabled === false`, 5000)
      await clickSelector('[data-testid="import-submit"]')
      await waitFor(`${LINKS}.length > 0 || !!document.querySelector('[data-testid="import-error"]')`, 20000)
      return (await evaluate(`${LINKS}.map((a) => ({ id: a.dataset.pageId, title: a.textContent }))`)) ?? []
    }
    const bodyHas = (text) => waitFor(`(document.querySelector('.blk-editor')?.textContent ?? '').includes(${JSON.stringify(text)})`, 15000)

    try {
      const pages = await importOne(zipPath)
      check('★ CP949 이름과 풀어 쓴 이름의 ZIP — 제목이 그대로다(확장 한글 · 모아 쓴 글)',
        JSON.stringify(pages.map((p) => p.title)) === JSON.stringify([`똠방각하-${x}`, `맥 회의록 ${x}`]), JSON.stringify(pages))
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pages[0]?.id}` })
      check('★ CP949 로 쓴 본문이 그대로 보인다', await bodyHas(`똠방각하 ${x}`), String(await evaluate(`document.querySelector('.blk-editor')?.textContent ?? null`)))
      const found = (await evaluate(`fetch('/api/workspaces/${workspaceId}/search?q=' + encodeURIComponent(${JSON.stringify(`맥 회의록 ${x}`)})).then((r) => r.json()).then((j) => j.results)`)) ?? []
      check('★ 풀어 쓴 이름에서 온 페이지도 모아 쓴 글로 찾는다', found.some((r) => r.pageId === pages[1]?.id), JSON.stringify(found.map((r) => r.pageId)))

      const [memo] = await importOne(unicode)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${memo?.id}` })
      check('★ 메모장의 "유니코드"(UTF-16) 파일을 읽는다', memo?.title === `유니코드-${x}` && (await bodyHas(`메모장의 유니코드 ${x}`)), JSON.stringify(memo ?? null))

      const none = await importOne(broken)
      const said = String(await evaluate(`document.querySelector('[data-testid="import-error"]')?.textContent ?? ''`))
      check('글로 읽을 수 없는 파일은 무엇이 왜인지 말한다', none.length === 0 && said.includes(`못읽음-${x}.md`) && said.includes('CP949'), said)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
