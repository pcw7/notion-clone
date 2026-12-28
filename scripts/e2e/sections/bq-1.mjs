import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, evaluate, key, makePage, MOD, move, openTab, pagesUrl, patchPage, photos, readBody, saveBody,
    sectionIf, sectionThrew, send, setDark, SHIFT, snap, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('큰 인용 (BQ-1)')) { try {
    // 정본 §3.4 [보강 BQ-1]. 블록 메뉴 `인용 크기 › 크게` → 글자만 1.2배(16 → 19.2px) · 선 · 여백 · 자식은 그대로 → 새로 열어도 → 되돌리기 한 번 →
    // 여러 인용 한 번에 → 섞어 고르면 항목이 없다 → 문단으로 바꿨다 다시 인용(기본) → 작은 글씨 → 동료 화면 → 공개 화면 → 어두운 화면 · 375px.
    // 스스로 데이터를 만든다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now()
    const pageId = await makePage(`큰 인용 BQ-1 ${stamp}`)
    const ids = Object.fromEntries(['a', 'child', 'b', 'c', 'p', 'tail'].map((k) => [k, randomUUID()]))
    const blk = (id, type, text, children = [], format = {}) => ({ id, type, title: [textRun(text)], properties: {}, format, children })
    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    const TOP_ITEM = `${MENU} > .blk-menu-row > .blk-menu-item`
    const SUB = `${MENU} .blk-submenu`
    const elOf = (id) => `.blk-editor [data-block-id="${id}"] .blk`
    const centerOf = (scope, label) => evaluate(`(() => {
        const e = [...document.querySelectorAll('${scope}')].find((x) => x.textContent.replace(/[✓▸]/g, '').trim().startsWith(${JSON.stringify(label)}))
        if (!e) return null
        e.scrollIntoView({ block: 'nearest' })
        const r = e.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      })()`)
    const styleOf = (id) => evaluate(`(() => {
        const e = document.querySelector('${elOf(id)}')
        if (!e) return null
        const s = getComputedStyle(e), bar = getComputedStyle(e, '::before')
        return { tag: e.tagName, size: parseFloat(s.fontSize), ratio: Math.round(parseFloat(s.lineHeight) / parseFloat(s.fontSize) * 100) / 100, pad: s.paddingLeft, top: s.paddingTop, bar: bar.width, left: bar.left }
      })()`)
    const sizeOf = async (id) => (await styleOf(id))?.size ?? null
    const sizeIs = (id, px, ms = 6000) => waitFor(`(() => { const e = document.querySelector('${elOf(id)}'); return !!e && Math.abs(parseFloat(getComputedStyle(e).fontSize) - ${px}) < 0.05 })()`, ms)
    /** 서버에 저장된 `quote_size` — 아래 · 자식까지 `[id, 값]` 으로. */
    const saved = async () => {
      const out = {}
      const walk = (blocks) => { for (const b of blocks) { out[b.id] = b.format?.quote_size ?? null; walk(b.children ?? []) } }
      walk((await readBody(pageId)).doc.blocks)
      return out
    }
    const settled = async (want, ms = 12000) => {
      let got = {}
      for (let i = 0; i < ms / 150; i += 1) {
        got = await saved()
        if (Object.entries(want).every(([k, v]) => got[ids[k]] === v)) return true
        await sleep(150)
      }
      return false
    }
    const dump = async () => JSON.stringify(await saved())
    /** 그 블록에 캐럿을 둔다. */
    const caretIn = async (id) => {
      await evaluate(`document.querySelector('${elOf(id)}')?.scrollIntoView({ block: 'center' })`)
      const at = await evaluate(`(() => { const r = document.querySelector('${elOf(id)}').getBoundingClientRect(); return { x: r.x + 34, y: r.y + r.height / 2 } })()`)
      await move(at.x, at.y)
      await click(at.x, at.y)
      // 편집기가 커서 자리를 받아들일 틈
      await sleep(120)
    }
    const closeMenu = async () => {
      await key('Escape')
      await key('Escape')
      await waitFor(`!document.querySelector('${MENU}')`, 3000)
    }
    /** `id` 부터 아래로 `more` 개를 더 골라 메뉴를 연다. */
    const openMenu = async (id, more = 0) => {
      await caretIn(id)
      if (more > 0) {
        await key('Escape')
        await waitFor(`document.querySelectorAll('.blk-editor .blk-selected').length === 1`, 3000)
        for (let i = 0; i < more; i += 1) await key('ArrowDown', SHIFT)
        await waitFor(`document.querySelectorAll('.blk-editor .blk-selected').length >= ${more + 1}`, 3000)
      }
      await key('/', MOD)
      return waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement)`, 4000)
    }
    const hasItem = (label) => evaluate(`[...document.querySelectorAll('${TOP_ITEM}')].some((x) => x.textContent.replace(/[✓▸]/g, '').trim().startsWith(${JSON.stringify(label)}))`)
    /** 위 항목에 올려 하위 메뉴를 열고 그 안의 것을 누른다. */
    const pick = async (top, label) => {
      const at = await centerOf(TOP_ITEM, top)
      if (at === null) return false
      await move(at.x, at.y)
      if (!(await waitFor(`!!document.querySelector('${SUB}')`, 3000))) return false
      const item = await centerOf(`${SUB} .blk-menu-item`, label)
      if (item === null) return false
      await move(item.x, item.y)
      await click(item.x, item.y)
      return waitFor(`!document.querySelector('${MENU}')`, 3000)
    }
    const checkedLabels = () => evaluate(`[...document.querySelectorAll('${SUB} [aria-checked="true"]')].map((x) => x.textContent.replace(/[✓▸]/g, '').trim())`)
    let other = null
    let published = false
    try {
      await saveBody(pageId, {
        blocks: [
          blk(ids.a, 'quote', '첫째 인용 — 크게 만든다', [blk(ids.child, 'paragraph', '인용의 자식 문단')]),
          blk(ids.b, 'quote', '둘째 인용'),
          blk(ids.c, 'quote', '셋째 인용'),
          blk(ids.p, 'paragraph', '보통 문단'),
          blk(ids.tail, 'paragraph', '끝'),
        ],
      })
      const url = `${BASE}/w/${workspaceId}/${pageId}`
      await send('Page.navigate', { url })
      await waitFor(`document.querySelectorAll('.blk-editor [data-block-id]').length >= 6`, 20000)
      await waitHydrated('[aria-label="페이지 제목"]')

      const before = await styleOf(ids.a)
      check('전제 — 처음 인용은 16px', before?.size === 16 && before.tag === 'BLOCKQUOTE', JSON.stringify(before))
      check('전제 — 인용에서 메뉴가 열린다', await openMenu(ids.a))
      check('★ `인용 크기` 가 있다', await hasItem('인용 크기'))
      const item = await centerOf(TOP_ITEM, '인용 크기')
      await move(item.x, item.y)
      await waitFor(`!!document.querySelector('${SUB}')`, 3000)
      check('★ 지금 것(기본)에 체크', JSON.stringify(await checkedLabels()) === '["기본"]', JSON.stringify(await checkedLabels()))
      await snap('bq1-menu.png')
      check('★ 크게를 누른다', await pick('인용 크기', '크게'))
      check('★ 글자가 1.2배(19.2px)', await sizeIs(ids.a, 19.2), JSON.stringify(await styleOf(ids.a)))
      const after = await styleOf(ids.a)
      check('★ 줄 높이 비율 · 선 · 여백은 그대로', after.ratio === before.ratio && after.pad === before.pad && after.top === before.top && after.bar === before.bar && after.left === before.left,
        JSON.stringify({ before, after }))
      check('★ 자식 블록은 커지지 않는다', (await sizeOf(ids.child)) === 16, String(await sizeOf(ids.child)))
      check('★ 다른 인용은 그대로', (await sizeOf(ids.b)) === 16)
      check('★ 서버에 저장된다 — 큰 것만 키', await settled({ a: 'large', b: null, c: null, child: null }), await dump())

      await send('Page.reload', {})
      await waitFor(`!!document.querySelector('${elOf(ids.a)}')`, 20000)
      await waitHydrated('[aria-label="페이지 제목"]')
      check('★ 새로 읽어도 크다', await sizeIs(ids.a, 19.2), JSON.stringify(await styleOf(ids.a)))
      check('전제 — 다시 연 메뉴', await openMenu(ids.a))
      const again = await centerOf(TOP_ITEM, '인용 크기')
      await move(again.x, again.y)
      await waitFor(`!!document.querySelector('${SUB}')`, 3000)
      check('★ 큰 인용에서는 크게에 체크', JSON.stringify(await checkedLabels()) === '["크게"]', JSON.stringify(await checkedLabels()))
      await closeMenu()

      // ── 여러 인용 한 번에 · 되돌리기 한 번 ──
      check('전제 — 둘째 · 셋째를 함께 고른다', await openMenu(ids.b, 1))
      check('★ 모두 인용이면 `인용 크기` 가 있다', await hasItem('인용 크기'))
      check('★ 함께 크게', await pick('인용 크기', '크게'))
      check('★ 둘 다 커진다', (await sizeIs(ids.b, 19.2)) && (await sizeIs(ids.c, 19.2)))
      check('★ 서버 — 셋 다 large', await settled({ a: 'large', b: 'large', c: 'large' }), await dump())
      await key('z', MOD)
      check('★ Ctrl+Z 한 번에 둘 다 돌아온다(첫째는 그대로)', (await sizeIs(ids.b, 16)) && (await sizeIs(ids.c, 16)) && (await sizeOf(ids.a)) === 19.2,
        JSON.stringify([await sizeOf(ids.a), await sizeOf(ids.b), await sizeOf(ids.c)]))
      check('★ 서버도 돌아온다', await settled({ a: 'large', b: null, c: null }), await dump())

      check('전제 — 셋째와 문단을 함께 고른다', await openMenu(ids.c, 1))
      check('★ 섞어 고르면 `인용 크기` 가 없다', (await hasItem('색')) && !(await hasItem('인용 크기')))
      await closeMenu()
      check('전제 — 문단만', await openMenu(ids.p))
      check('★ 문단에는 `인용 크기` 가 없다', (await hasItem('색')) && !(await hasItem('인용 크기')))
      await closeMenu()

      // ── 문단으로 바꿨다가 다시 인용 ──
      check('전제 — 첫째를 문단으로', (await openMenu(ids.a)) && (await pick('변환', '텍스트')))
      check('★ 문단은 16px · 키가 없다', (await sizeIs(ids.a, 16)) && (await settled({ a: null })), await dump())
      check('전제 — 다시 인용으로', (await openMenu(ids.a)) && (await pick('변환', '인용')))
      check('★ 다시 인용은 기본', (await waitFor(`document.querySelector('${elOf(ids.a)}')?.tagName === 'BLOCKQUOTE'`, 4000)) && (await sizeOf(ids.a)) === 16 && (await settled({ a: null })), await dump())
      check('전제 — 첫째를 다시 크게', (await openMenu(ids.a)) && (await pick('인용 크기', '크게')) && (await settled({ a: 'large' })), await dump())

      // ── 동료 화면 ──
      other = await openTab(url)
      check('★ 동료 화면도 크다 · 자식은 그대로', await other.waitFor(`(() => {
          const a = document.querySelector('${elOf(ids.a)}'), c = document.querySelector('${elOf(ids.child)}')
          return !!a && !!c && Math.abs(parseFloat(getComputedStyle(a).fontSize) - 19.2) < 0.05 && getComputedStyle(c).fontSize === '16px' })()`, 20000))
      await send('Page.bringToFront')
      check('전제 — 이 탭에서 둘째를 크게', (await openMenu(ids.b)) && (await pick('인용 크기', '크게')))
      check('★ 연 채인 동료 화면이 따라 커진다', await other.waitFor(`Math.abs(parseFloat(getComputedStyle(document.querySelector('${elOf(ids.b)}')).fontSize) - 19.2) < 0.05`, 15000))
      await other.close()
      other = null
      await send('Page.bringToFront')
      await settled({ a: 'large', b: 'large', c: null })

      // ── 사진(밝음 · 어두움) · 작은 글씨 · 375px ──
      if (photos !== '') {
        await caretIn(ids.tail)
        await snap('bq1-editor-light.png')
        await setDark(true)
        await snap('bq1-editor-dark.png')
        await setDark(false)
      }
      await patchPage(pageId, { appearance: { smallText: true } })
      await send('Page.reload', {})
      await waitFor(`!!document.querySelector('[data-page-small-text] ${elOf(ids.a)}')`, 20000)
      check('★ 작은 글씨 페이지에서는 14px 의 1.2배(16.8px)', await sizeIs(ids.a, 16.8), JSON.stringify(await styleOf(ids.a)))
      await patchPage(pageId, { appearance: { smallText: false } })

      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.reload', {})
      await waitFor(`!!document.querySelector('${elOf(ids.a)}')`, 20000)
      await waitHydrated('[aria-label="페이지 제목"]')
      await sizeIs(ids.a, 19.2)
      const fits = await evaluate(`(() => { const e = document.querySelector('${elOf(ids.a)}'); const r = e.getBoundingClientRect()
          return { right: Math.round(r.right), width: innerWidth, sideways: document.documentElement.scrollWidth > innerWidth } })()`)
      check('★ 폭 375 — 큰 인용이 화면 안에 선다', fits.right <= fits.width && !fits.sideways, JSON.stringify(fits))
      await snap('bq1-editor-375.png')
      check('전제 — 폭 375 에서 메뉴', await openMenu(ids.c))
      const narrow = await centerOf(TOP_ITEM, '인용 크기')
      await move(narrow.x, narrow.y)
      await click(narrow.x, narrow.y)
      await waitFor(`!!document.querySelector('${SUB}')`, 3000)
      const sub = await evaluate(`(() => { const s = document.querySelector('${SUB}'); if (!s) return null; const r = s.getBoundingClientRect()
          return { inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight } })()`)
      check('★ 폭 375 — 하위 메뉴가 화면 안', sub?.inside === true, JSON.stringify(sub))
      await snap('bq1-menu-375.png')
      await closeMenu()
      await send('Emulation.clearDeviceMetricsOverride')

      // ── 공개 화면 ──
      const token = (await (await fetch(`${pagesUrl}/${pageId}/publish`, { method: 'PUT', headers: authed })).json()).token
      published = true
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      await waitFor(`!!document.querySelector('[data-testid="public-body"] blockquote.pub-quote')`, 15000)
      const pub = await evaluate(`(() => [...document.querySelectorAll('[data-testid="public-body"] blockquote.pub-quote')].map((q) => {
          const text = q.querySelector(':scope > .pub-quote-text')
          const child = q.querySelector('.pub-children p')
          return { large: q.classList.contains('large'), text: parseFloat(getComputedStyle(text ?? q).fontSize), base: parseFloat(getComputedStyle(q).fontSize), child: child ? parseFloat(getComputedStyle(child).fontSize) : null }
        }))()`)
      check('★ 공개 화면 — 첫째 · 둘째만 1.2배 · 자식은 그대로',
        pub.length === 3 && pub[0].large && pub[1].large && !pub[2].large && Math.abs(pub[0].text - pub[0].base * 1.2) < 0.05 && pub[0].child === pub[0].base && pub[2].text === pub[2].base,
        JSON.stringify(pub))
      await snap('bq1-public-light.png')
      await setDark(true)
      await snap('bq1-public-dark.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await snap('bq1-public-375.png')
    } finally {
      if (other !== null) await other.close().catch(() => undefined)
      await setDark(false).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      if (published) await fetch(`${pagesUrl}/${pageId}/publish`, { method: 'DELETE', headers: authed }).catch(() => undefined)
      await fetch(`${pagesUrl}/${pageId}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
