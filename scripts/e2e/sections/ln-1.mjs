import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, evaluate, key, MOD, move, pagesUrl, photos, readBody, rect, saveBody, sectionIf, sectionThrew, send, snap,
    textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('번호 목록의 모양 (LN-1)')) { try {
    // 정본 §3.4 [보강 LN-1]. 보이는 번호는 `::before` 의 `counter()` 라 계산된 스타일로는 글을 알 수 없다 — DOMSnapshot 의 그려진 글을 읽는다.
    // 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만.
    const stamp = Date.now()
    const pageId = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `번호 목록 LN-1 ${stamp}` }) })).json()).page.id
    const ids = Object.fromEntries(['a', 'b', 'c', 'd', 'p', 'e', 'u1', 'u2', 'u3', 'p2', 'five', 'p3', 'abc', 'p4', 'paste', 'tail'].map((k) => [k, randomUUID()]))
    const blk = (bid, type, text, children = []) => ({ id: bid, type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children })
    const num = (bid, text, children = []) => blk(bid, 'numbered_list_item', text, children)
    const bul = (bid, text, children = []) => blk(bid, 'bulleted_list_item', text, children)
    await saveBody(pageId, {
      blocks: [
        num(ids.a, '하나'),
        num(ids.b, '둘', [num(ids.c, '둘의 하나', [num(ids.d, '셋째 단')])]),
        blk(ids.p, 'paragraph', '끊는 문단'),
        num(ids.e, '다시 하나'),
        bul(ids.u1, '점 1', [bul(ids.u2, '점 2', [bul(ids.u3, '점 3')])]),
        blk(ids.p2, 'paragraph', '가름'),
        blk(ids.five, 'paragraph', ''),
        blk(ids.p3, 'paragraph', '가름 둘'),
        blk(ids.abc, 'paragraph', ''),
        blk(ids.p4, 'paragraph', '가름 셋'),
        blk(ids.paste, 'paragraph', ''),
        blk(ids.tail, 'paragraph', '끝'),
      ],
    })
    /** 그려진 목록 표지 — 문서 차례의 `블록이름=글`. */
    const markers = async () => {
      const snap = await send('DOMSnapshot.captureSnapshot', { computedStyles: [] })
      const { nodes, layout } = snap.documents[0]
      const str = (i) => (i >= 0 ? snap.strings[i] : '')
      const attr = (node, name) => {
        const list = nodes.attributes[node] ?? []
        for (let i = 0; i < list.length; i += 2) if (str(list[i]) === name) return str(list[i + 1])
        return null
      }
      const pseudo = new Map(nodes.pseudoType ? nodes.pseudoType.index.map((n, i) => [n, str(nodes.pseudoType.value[i])]) : [])
      const byBlock = new Map()
      layout.nodeIndex.forEach((node, i) => {
        const text = str(layout.text[i])
        if (text === '') return
        let n = node
        while (n >= 0 && pseudo.get(n) !== 'before') n = nodes.parentIndex[n]
        if (n < 0) return
        let block = nodes.parentIndex[n]
        while (block >= 0 && attr(block, 'data-block-id') === null) block = nodes.parentIndex[block]
        if (block < 0) return
        const bid = attr(block, 'data-block-id')
        byBlock.set(bid, (byBlock.get(bid) ?? '') + text)
      })
      const nameOf = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]))
      return [...byBlock].map(([bid, text]) => `${nameOf[bid] ?? 'new'}=${text}`).join(' ')
    }
    const shows = async (want, ms = 8000) => {
      let got = ''
      for (let i = 0; i < ms / 200; i += 1) {
        got = await markers()
        if (got === want) return [true, got]
        await sleep(200)
      }
      return [false, got]
    }
    const expect = async (name, want) => {
      const [ok, got] = await shows(want)
      check(name, ok, `${got}\n      기대 ${want}`)
    }
    const ROW = (bid) => `.blk-editor [data-block-id="${bid}"]`
    const goto = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitHydrated('.ProseMirror', 20000)
      await waitFor(`!!document.querySelector('${ROW(ids.tail)}') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
    }
    /** 그 줄을 누르고 End — 포커스와 캐럿이 그 블록에 선 것까지 본다. */
    const caretEnd = async (bid) => {
      for (let i = 0; i < 8; i += 1) {
        await evaluate(`document.querySelector('${ROW(bid)}')?.scrollIntoView({ block: 'center' })`)
        const r = await rect(`${ROW(bid)} > :first-child`)
        if (r !== null) await click(r.x + Math.min(r.w - 8, 300), r.y + r.h - 12)
        await sleep(80)
        await key('End')
        await sleep(80)
        if (await evaluate(`document.activeElement?.classList.contains('ProseMirror') === true && (getSelection()?.anchorNode?.nodeType === 1 ? getSelection().anchorNode : getSelection()?.anchorNode?.parentElement)?.closest('[data-block-id]')?.getAttribute('data-block-id') === '${bid}'`)) return true
        await sleep(200)
      }
      return false
    }
    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    const SUB = '[role="menu"][aria-label="목록 모양"]'
    const clickItem = async (scope, label) => {
      const at = await evaluate(`(() => {
          // 앞의 글자만 본다 — 단축키 글("Del")이 뒤에 붙는 항목이 있다
          const e = [...document.querySelectorAll('${scope} .blk-menu-item')].find((x) => x.textContent.replace(/[✓▸]/g, '').trim().startsWith(${JSON.stringify(label)}))
          if (!e) return null
          e.scrollIntoView({ block: 'nearest' })
          const r = e.getBoundingClientRect()
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        })()`)
      if (at === null) return false
      await move(at.x, at.y)
      await click(at.x, at.y)
      return true
    }
    /**
     * 하위 메뉴는 키보드로 고른다 — 스크롤하는 메뉴 안에 서 있어, 누르려고 잰 뒤에 메뉴가 굴러 옆 항목이 눌릴 수 있다(겨눈 "시작 번호…" 대신 위
     * 항목이 눌렸다). 포인터는 먼저 비켜 둔다(굴러 온 항목에 올라타면 커서가 옮겨진다).
     */
    const pickSub = async (label) => {
      await move(4, 4)
      for (let i = 0; i < 8; i += 1) {
        const at = await evaluate(`document.activeElement?.closest('${SUB}') ? document.activeElement.textContent.replace(/[✓▸]/g, '').trim() : null`)
        if (at === label) {
          await key('Enter')
          return true
        }
        await key('ArrowDown')
        await sleep(60)
      }
      return false
    }
    const openListMenu = async (bid) => {
      if (!(await caretEnd(bid))) return false
      await key('/', MOD)
      if (!(await waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement)`, 4000))) return false
      if (!(await clickItem(MENU, '목록 모양'))) return false
      return waitFor(`!!document.querySelector('${SUB}')`, 3000)
    }
    const serverProps = async (bid) => {
      const find = (list) => list.flatMap((b) => (b.id === bid ? [b] : find(b.children ?? [])))
      return JSON.stringify(find((await readBody(pageId)).doc.blocks)[0]?.properties ?? null)
    }
    const serverHas = async (bid, want) => {
      for (let i = 0; i < 60; i += 1) {
        if ((await serverProps(bid)) === want) return true
        await sleep(200)
      }
      return false
    }
    const theme = await evaluate(`document.documentElement.dataset.theme ?? null`)
    try {
      await goto()
      await expect('★ 중첩은 1. → a. → i. · 문단이 끼면 다시 1. · 글머리는 • → ◦ → ▪', 'a=1. b=2. c=a. d=i. e=1. u1=• u2=◦ u3=▪')

      // ── 단축 입력 ──
      check('전제 — 빈 줄에 캐럿', await caretEnd(ids.five))
      await typeText('5.')
      await typeText(' ')
      await typeText('다섯')
      check('전제 — 빈 줄에 캐럿(a.)', await caretEnd(ids.abc))
      await typeText('a.')
      await typeText(' ')
      await typeText('에이')
      await expect('★ `5. ` 는 5. 부터 · `a. ` 는 글자 목록', 'a=1. b=2. c=a. d=i. e=1. u1=• u2=◦ u3=▪ five=5. abc=a.')

      // ── 메뉴: 모양 ──
      check('전제 — 목록의 둘째 항목에서 "목록 모양"', await openListMenu(ids.b))
      check('하위 메뉴 — 자동이 지금 값', await evaluate(`[...document.querySelectorAll('${SUB} [role="menuitemradio"][aria-checked="true"]')].map((e) => e.textContent.replace('✓', '')).join() === '자동'`))
      await snap('ln1-menu.png')
      check('전제 — i. ii. iii. 을 고른다', await pickSub('i. ii. iii.'))
      await expect('★ 어느 항목에서 열어도 머리에 적힌다 — 로마 · 하위는 부모의 다음(숫자 → 글자)', 'a=i. b=ii. c=1. d=a. e=1. u1=• u2=◦ u3=▪ five=5. abc=a.')
      check('★ 저장 — 머리에만 `list_format`', (await serverHas(ids.a, '{"list_format":"roman"}')) && (await serverProps(ids.b)) === '{}', `${await serverProps(ids.a)} ${await serverProps(ids.b)}`)

      // ── 메뉴: 시작 번호(키보드) ──
      check('전제 — 다시 "목록 모양"', await openListMenu(ids.b))
      check('전제 — "시작 번호…"', await pickSub('시작 번호…'))
      check('전제 — 입력칸에 포커스 · 지금 값', await waitFor(`!!document.activeElement?.closest('[role="group"][aria-label="시작 번호"]') && document.activeElement.value === '1'`, 3000))
      await evaluate(`document.activeElement.select()`)
      await typeText('4')
      await key('Enter')
      await expect('★ Enter 로 적용 — iv. 부터', 'a=iv. b=v. c=1. d=a. e=1. u1=• u2=◦ u3=▪ five=5. abc=a.')
      await key('z', MOD)
      await expect('★ 되돌리기 한 번 — 시작 번호만 돌아간다', 'a=i. b=ii. c=1. d=a. e=1. u1=• u2=◦ u3=▪ five=5. abc=a.')

      // ── 머리 물려받기: 머리 줄을 문단으로(Backspace) ──
      check('전제 — 머리 끝에 캐럿', await caretEnd(ids.a))
      await key('/', MOD)
      check('전제 — 블록 메뉴', await waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement)`, 3000))
      check('전제 — 삭제', await clickItem(MENU, '삭제'))
      await expect('★ 머리를 지우면 새 머리가 모양을 물려받는다', 'b=i. c=1. d=a. e=1. u1=• u2=◦ u3=▪ five=5. abc=a.')
      await key('z', MOD)
      await expect('되돌리기 — 머리가 돌아온다', 'a=i. b=ii. c=1. d=a. e=1. u1=• u2=◦ u3=▪ five=5. abc=a.')

      // ── 바깥 HTML 의 `<ol>` ──
      check('전제 — 붙일 빈 줄', await caretEnd(ids.paste))
      await evaluate(`(() => {
          const data = new DataTransfer()
          data.setData('text/html', '<ol type="A" start="3"><li>붙인 셋</li><li>붙인 넷<ol><li>안</li></ol></li></ol>')
          data.setData('text/plain', '붙인 셋')
          document.querySelector('.blk-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        })()`)
      // 빈 줄은 붙여 넣은 목록으로 바뀐다 — 항목 셋 모두 새 id
      const PASTED = 'a=i. b=ii. c=1. d=a. e=1. u1=• u2=◦ u3=▪ five=5. abc=a. new=c. new=d. new=i.'
      await expect('★ HTML 붙여넣기 — `<ol type="A" start="3">` 은 c. 부터 · 안의 목록은 자동(로마)', PASTED)

      // ── 새로 고침 ──
      check('전제 — 붙인 것이 서버에 쌓였다', await (async () => {
        for (let i = 0; i < 60; i += 1) {
          if (JSON.stringify((await readBody(pageId)).doc.blocks).includes('붙인 넷')) return true
          await sleep(200)
        }
        return false
      })())
      await goto()
      await expect('★ 새로 고침 뒤에도 같다', PASTED)
      await snap('ln1-editor.png')

      // ── 폭 390 · 어두운 테마 ──
      if (photos !== '') {
        await evaluate(`document.documentElement.dataset.theme = 'dark'`)
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
        await snap('ln1-390-dark.png')
        await send('Emulation.clearDeviceMetricsOverride')
        await evaluate(theme === null ? `delete document.documentElement.dataset.theme` : `document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
      }

      // ── 공개 화면 ──
      const token = (await (await fetch(`${pagesUrl}/${pageId}/publish`, { method: 'PUT', headers: authed })).json())?.token
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      await waitFor(`!!document.querySelector('.pub-body ol')`, 15000)
      const lists = await evaluate(`[...document.querySelectorAll('.pub-body ol')].map((o) => getComputedStyle(o).listStyleType + ':' + o.start).join(' ')`)
      check('★ 공개 화면의 같은 모양 · 시작 번호', lists === 'lower-roman:1 decimal:1 lower-alpha:1 decimal:1 decimal:5 lower-alpha:1 lower-alpha:3 lower-roman:1', lists)
      const bullets = await evaluate(`[...document.querySelectorAll('.pub-body ul')].map((u) => getComputedStyle(u).listStyleType).join(' ')`)
      check('공개 화면의 글머리 • → ◦ → ▪', bullets === 'disc circle square', bullets)
      await snap('ln1-public.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await fetch(`${pagesUrl}/${pageId}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
