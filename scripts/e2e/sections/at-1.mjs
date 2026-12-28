import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, COLLAB_URL, evaluate, key, pageErrors, pageMentionRun, pagesUrl, readBody, saveBody, sectionIf,
    sectionThrew, send, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('남이 보낸 적대적 attr (AT-1 · F-05-01)')) { try {
    // 서버의 정규화 · 수선(8a-2)은 적대적 attr 을 고쳐 쓰지만, **수선 update 가 닿기 전** 참여자 화면은 원격 Y 요소의 attr 을 그대로 받는다.
    // Y 의 attr 은 아무 JSON 이다. 노드 뷰 생성자 · toDOM · 플러그인이 던지면 y-prosemirror 의 원격 적용 중 예외가 나 그 참여자의 에디터가 멈춘다
    // (편집 권한자 한 명이 다른 모두의 화면을 죽이는 길). 블록 종류마다 하나씩 + 인라인 멘션 · 수식을 열어 두고, Node 쪽 참여자(서버 경로로
    // 쌓는다 — 검증 없는 쓰기)가 모든 요소의 attr 을 적대값으로 바꾼다 — 통째로 · 키마다. 화면 오류 0 · 에디터가 살아 있다(글자가 서버에 닿는다).
    const stamp = Date.now().toString(36)
    const Y = await import('yjs')
    const { HocuspocusProvider } = await import('@hocuspocus/provider')
    const { collabDocumentName } = await import(new URL('../../../src/lib/collab/collab-protocol.ts', import.meta.url).href)
    const { BODY_FRAGMENT } = await import(new URL('../../../src/lib/collab/ydoc.ts', import.meta.url).href)
    const page = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `적대 attr ${stamp}` }) })).json()).page.id
    const target = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `적대 멘션 대상 ${stamp}` }) })).json()).page.id
    const mk = (type, properties = {}, children = [], text = null) => ({
      id: randomUUID(), type, title: text === null ? [] : [textRun(text)], properties, format: {}, children,
    })
    const barrierId = randomUUID()
    const equationInline = { type: 'equation', annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' }, plain_text: 'a+b', href: null, equation: { expression: 'a+b' } }
    const hostileBlocks = [
      mk('paragraph', {}, [], '문단'),
      { ...mk('paragraph'), title: [textRun('멘션 · 수식 '), pageMentionRun(target), equationInline] },
      mk('heading_1', {}, [], '제목1'), mk('heading_2', {}, [], '제목2'), mk('heading_3', {}, [], '제목3'),
      mk('bulleted_list_item', {}, [], '글머리'), mk('numbered_list_item', {}, [], '번호'),
      mk('to_do', { checked: false }, [], '할 일'),
      mk('toggle', {}, [mk('paragraph', {}, [], '토글 안')], '토글'),
      mk('quote', {}, [], '인용'),
      mk('callout', { icon: { type: 'emoji', emoji: '💡' } }, [], '콜아웃'),
      mk('divider'),
      mk('image', { source: { type: 'external', url: 'https://example.com/a.png' }, caption: [textRun('이미지 캡션')] }),
      mk('code', { language: 'python', caption: [textRun('코드 캡션')] }, [], 'print(1)'),
      mk('table_of_contents'), mk('breadcrumb'),
      mk('equation', { expression: 'x^2' }),
      mk('button', { label: '단추' }),
      mk('file', { source: { type: 'external', url: 'https://example.com/a.pdf' }, caption: [textRun('파일 캡션')] }),
      mk('video', { source: { type: 'external', url: 'https://example.com/a.mp4' }, caption: [textRun('영상 캡션')] }),
      mk('audio', { source: { type: 'external', url: 'https://example.com/a.mp3' }, caption: [textRun('소리 캡션')] }),
      mk('bookmark', { url: 'https://example.com/', caption: [textRun('북마크 캡션')] }),
      mk('embed', { url: 'https://example.com/embed', caption: [textRun('임베드 캡션')] }),
      mk('column_list', {}, [mk('column', {}, [mk('paragraph', {}, [], '왼쪽')]), mk('column', {}, [mk('paragraph', {}, [], '오른쪽')])]),
      mk('table', { has_column_header: true }, [mk('table_row', { cells: [[textRun('가')], [textRun('나')]] }), mk('table_row', { cells: [[textRun('다')], [textRun('라')]] })]),
      mk('ai_block', { kind: 'custom', instruction: '요약해 줘' }),
      mk('synced_block', {}, [mk('paragraph', {}, [], '동기화 원본 안')]),
      mk('synced_block', { synced_from: randomUUID() }),
      { ...mk('paragraph', {}, [], '끝 문단'), id: barrierId },
    ]
    await saveBody(page, { blocks: hostileBlocks })
    await sleep(1500)
    const allIds = []
    const collectIds = (blocks) => { for (const b of blocks) { allIds.push(b.id); collectIds(b.children ?? []) } }
    collectIds(hostileBlocks)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('[data-block-id="${barrierId}"]') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
    await waitHydrated(`[data-block-id="${barrierId}"]`)
    await sleep(1000)

    const domIds = () => evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id]')].length`)
    const baselineCount = await domIds()
    const serverTail = async () => {
      const doc = (await readBody(page)).doc
      const last = doc.blocks.find((b) => b.id === barrierId)
      return last === undefined ? null : (last.title ?? []).map((r) => r.plain_text).join('')
    }
    const caretAtEnd = async (id) => {
      for (let i = 0; i < 6; i += 1) {
        await clickSelector(`[data-block-id="${id}"] p`)
        await key('End')
        const inside = await evaluate(`(() => {
            const n = window.getSelection()?.anchorNode
            const el = n?.nodeType === 1 ? n : n?.parentElement
            return document.activeElement === document.querySelector('.blk-editor') && el?.closest('[data-block-id]')?.getAttribute('data-block-id') === '${id}'
          })()`)
        if (inside) return true
        await sleep(200)
      }
      return false
    }

    // 주고받음 — 서버 경로로 쌓는다(검증 없는 참여자의 쓰기). 협업 서버가 열린 편집기에 퍼뜨린다.
    // Node 쪽 참여자 — 편집 권한자(대표)의 세션으로 협업 서버에 붙는다. 서버는 받은 update 를 곧바로 다른 연결(브라우저)에 퍼뜨리고 수선은 그 뒤에 온다.
    class OwnerSocket extends WebSocket {
      constructor(address) {
        super(address, { headers: { cookie: authed.cookie, origin: BASE } })
      }
    }
    const mateDoc = new Y.Doc()
    const provider = new HocuspocusProvider({ url: COLLAB_URL, name: collabDocumentName(workspaceId, page), document: mateDoc, WebSocketPolyfill: OwnerSocket })
    const closes = []
    let roundNow = ''
    const updateSizes = []
    mateDoc.on('update', (u) => { updateSizes.push([roundNow, u.length]) })
    provider.on('close', ({ event }) => { closes.push({ at: roundNow, code: event?.code, reason: String(event?.reason ?? '').slice(0, 160) }) })
    for (let i = 0; i < 100 && !provider.isSynced; i += 1) await sleep(100)
    if (!provider.isSynced) throw new Error('Node 쪽 참여자가 협업 서버에 붙지 못했다')
    const hostileWrite = async (change) => {
      if (!provider.isSynced) throw new Error('협업 연결이 닫혔다(서버가 적대 쓰기를 거부했다)')
      mateDoc.transact(() => change(mateDoc))
      await sleep(120)
    }
    const PROP_KEYS = ['url', 'caption', 'language', 'wrap', 'checked', 'icon', 'label', 'name', 'size', 'height', 'width', 'expression', 'title', 'description',
      'kind', 'instruction', 'generated', 'source', 'result', 'handle', 'original_type', 'cells', 'payload', 'n', 'has_row_header', 'has_column_header', 'mime', 'text', 'alt']
    const FORMAT_KEYS = ['block_color', 'code_wrap', 'column_ratio', 'alt_text', 'alt_decorative', 'align', 'width']
    const withKeys = (keys, v) => Object.fromEntries(keys.map((k) => [k, v]))
    const BLOCK_CONTAINER = 'blockContainer'
    // 모양은 맞추고 안쪽만 적대값으로 — 읽는 쪽이 "객체다 · 배열이다" 까지 통과한 뒤 안쪽에서 던지는 길(캡션 런 · 셀 · 출처 · 아이콘 · 멘션 …)
    const shapedProps = (h) => ({
      caption: [h, { type: 'text', text: h, plain_text: h, annotations: h, href: h }, { type: 'text', text: { content: h, link: h }, plain_text: 'c', annotations: { bold: h, color: h }, href: null }],
      cells: [h, [h], [{ type: 'text', text: h, plain_text: h, annotations: h, href: h }], [[h]]],
      source: { type: 'external', url: h, file_id: h, name: h },
      icon: { type: 'emoji', emoji: h, custom_emoji: h },
      url: h, label: h, expression: h, language: h, checked: h, height: h, kind: h, instruction: h,
      generated: { at: h, hash: h, source_hash: h, result_hash: h }, result: { hash: h }, handle: { id: h },
      original_type: h, original_properties: h,
    })
    const shapedFormat = (h) => ({ block_color: h, column_ratio: [h, h], alt_text: h, alt_decorative: h, align: h, width: [h], code_wrap: h })
    const propsFor = (mode, v) => (mode === 'whole' ? v : mode === 'shaped' ? shapedProps(v) : withKeys(PROP_KEYS, v))
    const formatFor = (mode, v) => (mode === 'whole' ? v : mode === 'shaped' ? shapedFormat(v) : withKeys(FORMAT_KEYS, v))
    const MARK_NAMES = ['link', 'color', 'bold', 'italic', 'underline', 'strikethrough', 'code', 'suggestion_insert', 'suggestion_delete', 'suggestion_format']
    const markAttrsFor = (mode, v) => {
      if (mode === 'whole') return withKeys(MARK_NAMES, v)
      const one = (copy) => ({
        link: { href: copy(v) }, color: { color: copy(v) },
        suggestion_insert: { sid: copy(v), author_id: copy(v) }, suggestion_delete: { sid: copy(v), author_id: copy(v) },
        suggestion_format: { sid: copy(v), author_id: copy(v), added: copy(v), removed: [copy(v), { type: copy(v), attrs: copy(v) }] },
        bold: copy(v), italic: copy(v), underline: copy(v), strikethrough: copy(v), code: copy(v),
      })
      return one((x) => (x !== null && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : x))
    }
    /** 모든 요소의 attr 을 적대값으로 — 장벽 문단은 건드리지 않는다(글자를 치는 자리). */
    const poison = (ydoc, v, mode, from = 0, to = Infinity) => {
      const hostileProps = propsFor(mode, v)
      const hostileFormat = formatFor(mode, v)
      const copy = (x) => (x !== null && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : x)
      let seen = 0
      const walk = (parent, underBarrier) => {
        for (const child of parent.toArray()) {
          // 글(Y.XmlText) — 마크는 글의 서식(format)으로 산다. 링크 · 색 · 서식 · 제안 마크의 attr 도 적대값으로
          if (child instanceof Y.XmlText) {
            if (!underBarrier) {
              seen += 1
              if (seen - 1 >= from && seen - 1 < to && child.length > 0) child.format(0, child.length, markAttrsFor(mode, v))
            }
            continue
          }
          if (!(child instanceof Y.XmlElement)) continue
          const barrier = underBarrier || (child.nodeName === BLOCK_CONTAINER && child.getAttribute('blockId') === barrierId)
          if (!barrier) {
            seen += 1
            if (seen - 1 < from || seen - 1 >= to) { walk(child, barrier); continue }
            const attrs = child.getAttributes()
            if (child.nodeName === BLOCK_CONTAINER) child.setAttribute('blockId', copy(v))
            else if ('mention' in attrs) {
              child.setAttribute('mention', mode === 'whole' ? copy(v)
                : mode === 'shaped' ? { type: 'page', page: { id: copy(v) }, user: { id: copy(v) }, template_mention: copy(v), date: copy(v) }
                  : { type: copy(v), page_id: copy(v), user_id: copy(v), id: copy(v) })
              child.setAttribute('plainText', copy(v))
              child.setAttribute('marks', mode === 'shaped' ? [copy(v), { type: copy(v), attrs: copy(v) }] : copy(v))
            } else if ('expression' in attrs && !('props' in attrs)) {
              child.setAttribute('expression', copy(v))
              child.setAttribute('marks', copy(v))
            } else if ('colspan' in attrs) {
              child.setAttribute('colspan', copy(v))
              child.setAttribute('rowspan', copy(v))
              child.setAttribute('colwidth', copy(v))
            } else {
              if ('rowId' in attrs) child.setAttribute('rowId', copy(v))
              if ('props' in attrs) child.setAttribute('props', copy(hostileProps))
              if ('format' in attrs) child.setAttribute('format', copy(hostileFormat))
            }
          }
          walk(child, barrier)
        }
      }
      walk(ydoc.getXmlFragment(BODY_FRAGMENT), false)
      return seen
    }

    // 10만 자는 통째(props · format 둘) · 키마다(37칸)는 1.5만 자 — 한 번에 쌓는 update 는 1MB 를 못 넘는다(`MAX_DOC_UPDATE_BYTES`). 큰 값은 나눠 쌓는다.
    // 긴 글은 맨 뒤 — 쌓인 본문(수선이 되돌려도 지운 글자가 이력에 남는다)이 커져 서버의 크기 상한에 닿기 때문이다. 앞의 값들이 그 영향을 받지 않게.
    const HOSTILE = (mode) => [
      ['{}', {}], ['[]', []], ['0', 0], ['null', null], ['true', true], ['-1e308', -1e308],
      ["'javascript:alert(1)'", 'javascript:alert(1)'], ['[null]', [null]], ['{a:{}}', { a: {} }],
      // 글로 바꾸려 하면 던지는 객체 — `String(x)` · `${x}` 가 "Cannot convert object to primitive value"(JSON 이 만들 수 있다)
      ['{toString:1,valueOf:1}', { toString: 1, valueOf: 1 }], ['[{toString:1}]', [{ toString: 1 }]],
    ]
    const LONG = (mode) => [[mode === 'whole' ? '10만 자 글' : '3천 자 글', 'x'.repeat(mode === 'whole' ? 100000 : 3000)]]
    const ROUNDS = [...['whole', 'keys', 'shaped'].flatMap((mode) => HOSTILE(mode).map(([label, value]) => [mode, label, value])),
      ...['shaped', 'keys', 'whole'].flatMap((mode) => LONG(mode).map(([label, value]) => [mode, label, value]))]
    // 전제(양성 대조) — 적대 쓰기가 정말 브라우저의 노드 뷰까지 닿는가: 이미지 블록이 "그림 있음" 상태에서 벗어나는 순간을 관찰기가 잡는다.
    // (수선이 곧 되돌려 놓으므로 끝 상태가 아니라 도중을 본다.) 이 전제가 없으면 "오류 0"이 아무것도 시험하지 않을 수 있다.
    const IMAGE_STATE = `(document.querySelector('.blk-editor [data-block-type="image"]')?.closest('.blk-container')?.querySelector('[data-state]') ?? document.querySelector('.blk-editor .blk-image'))?.getAttribute('data-state') ?? null`
    const imageBefore = await evaluate(IMAGE_STATE)
    await evaluate(`window.__imageStates = new Set(); new MutationObserver(() => { window.__imageStates.add(${IMAGE_STATE}); if (document.querySelector('[data-block-id="[object Object]"]')) window.__imageStates.add('objectId') }).observe(document.querySelector('.blk-editor'), { subtree: true, childList: true, attributes: true })`)
    let barrierN = 0
    const failures = []
    {
      for (const [mode, label, value] of ROUNDS) {
        const errorsBefore = pageErrors.length
        roundNow = `${mode}:${label}`
        const weight = JSON.stringify([propsFor(mode, value), formatFor(mode, value), value]).length
        const per = Math.max(1, Math.floor(500000 / weight))
        try {
          const total = await (async () => { let n = 0; await hostileWrite((ydoc) => { n = poison(ydoc, value, mode, 0, per) }); return n })()
          for (let from = per; from < total; from += per) await hostileWrite((ydoc) => poison(ydoc, value, mode, from, from + per))
        } catch (thrown) {
          failures.push({ mode, label, wrote: String(thrown?.message ?? thrown).slice(0, 200) })
          continue
        }
        await sleep(700)
        barrierN += 1
        const mark = `·${barrierN}`
        const alive = await caretAtEnd(barrierId)
        if (alive) await typeText(mark)
        let saved = false
        for (let i = 0; i < 40 && alive; i += 1) {
          if (((await serverTail()) ?? '').endsWith(mark)) { saved = true; break }
          await sleep(150)
        }
        const errs = pageErrors.slice(errorsBefore)
        if (errs.length > 0 || !alive || !saved) {
          failures.push({ mode, label, errors: errs.length, first: (errs[0] ?? '').toString().slice(0, 300), alive, saved })
        }
      }
    }
    check('★ 남이 보낸 적대적 attr(통째 · 키마다 × 10값)을 받아도 화면 오류 0 · 에디터가 살아 있고 글자가 서버에 닿는다 — 모든 블록 종류 · 인라인 멘션 · 수식',
      failures.length === 0, JSON.stringify(failures.slice(0, 4).map((f) => ({ ...f, wrote: f.wrote === undefined ? undefined : 'closed' })).concat([{ closes: closes.slice(0, 3), failureCount: failures.length, biggest: updateSizes.sort((a, b) => b[1] - a[1]).slice(0, 4) }])))
    provider.destroy()
    const imageStates = await evaluate(`[...window.__imageStates]`)
    check('전제 — 적대 쓰기가 브라우저의 노드 뷰까지 닿았다(이미지 블록이 "ready" 에서 벗어난 적이 있다)',
      imageBefore !== null && imageStates.some((s) => s !== imageBefore), JSON.stringify({ imageBefore, imageStates }))

    // 수선이 닿은 뒤 — 다시 열면 정상으로 그린다(모든 블록이 선다 · 화면 오류 0 · 글자가 닿는다)
    await sleep(3000)
    const reloadErrors = pageErrors.length
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`!!document.querySelector('[data-block-id="${barrierId}"]') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
    await waitHydrated(`[data-block-id="${barrierId}"]`)
    await sleep(1500)
    const after = await domIds()
    const aliveAfter = await caretAtEnd(barrierId)
    if (aliveAfter) await typeText('·끝')
    let savedAfter = false
    for (let i = 0; i < 40 && aliveAfter; i += 1) {
      if (((await serverTail()) ?? '').endsWith('·끝')) { savedAfter = true; break }
      await sleep(150)
    }
    check('수선이 닿은 뒤 다시 열어도 화면 오류 0 · 에디터가 산다', pageErrors.length === reloadErrors && aliveAfter && savedAfter,
      JSON.stringify({ errors: pageErrors.slice(reloadErrors).map((e) => String(e).slice(0, 200)), aliveAfter, savedAfter, baselineCount, after, expected: allIds.length }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
