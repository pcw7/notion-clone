import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, clickText, createUser, evaluate, joinAs, saveBody, sectionIf, sectionThrew, send, typeText, uploadPixel, waitFor, workspaceId,
  } = e2e

  if (sectionIf('친 글자를 그리기 전의 Enter (FX-37 · F-05-05 · F-01-04)')) { try {
    // 편집기에서 뜨는 목록은 친 글자가 화면 상태로 넘어온 **다음** 그려진다. 바쁜 화면에서는 그 전에 Enter 가 먼저 처리돼 앞 말의 첫 줄이 골라지거나
    // Enter 가 사라졌다. 글자와 Enter 를 한 작업에 넣어 그 순간을 만든다 — 편집기는 글자를 받았고(마이크로태스크) 화면은 아직 그리지 못했다(다음 작업).
    const stamp = Date.now()
    const made = []
    const emoji = []
    const typeAndEnter = (text) => evaluate(`(async () => {
      const at = document.activeElement
      document.execCommand('insertText', false, ${JSON.stringify(text)})
      for (let i = 0; i < 5; i += 1) await null
      at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }))
    })()`)
    try {
      const mates = []
      for (const name of [`가동무${stamp}`, `나동무${stamp}`]) mates.push({ name, id: (await joinAs(workspaceId, await createUser(name), 'member')).userId })
      /** 지금 목록의 첫 줄이 아닌 동료 — 앞 말의 첫 줄을 고르면 드러난다. */
      const notFirst = async (option) => {
        const first = await evaluate(`document.querySelector(${JSON.stringify(option)})?.textContent ?? ''`)
        return mates.find((m) => !first.includes(m.name))
      }

      // ① 코멘트의 `@`
      const commentPage = (await api('POST', '/pages', { title: `그리기 전 코멘트 ${stamp}` })).body.page.id
      made.push(commentPage)
      const FIELD = '[aria-label="새 코멘트"]'
      const FIELD_VALUE = `[...document.querySelectorAll('${FIELD} p')].map((p) => p.textContent).join('\\n')`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${commentPage}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim().startsWith('코멘트'))`, 15000)
      for (let i = 0; i < 3 && !(await evaluate(`!!document.querySelector('${FIELD}')`)); i += 1) {
        await clickText('코멘트')
        await waitFor(`!!document.querySelector('${FIELD}')`, 5000)
      }
      await clickSelector(FIELD)
      await typeText('@')
      check('코멘트의 후보 목록이 뜬다', await waitFor(`document.querySelector('[data-testid="comment-mention-menu"]')?.getAttribute('aria-busy') === 'false'`, 8000))
      const told = await notFirst('[data-testid="comment-mention-option"]')
      await typeAndEnter(told.name)
      check('★ 코멘트 — 친 이름을 그리기 전의 Enter 도 그 사람을 넣는다(앞 목록의 첫 줄이 아니다)',
        await waitFor(`${FIELD_VALUE} === ${JSON.stringify(`@${told.name} `)}`, 8000), await evaluate(FIELD_VALUE))

      // ② 본문의 `@` · `/` · `:`
      const bodyPage = (await api('POST', '/pages', { title: `그리기 전 본문 ${stamp}` })).body.page.id
      made.push(bodyPage)
      const lines = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
      await saveBody(bodyPage, { blocks: lines.map((id) => ({ id, type: 'paragraph', title: [], properties: {}, format: {}, children: [] })) })
      for (const name of [`q-${stamp.toString(36)}`, `qq${stamp.toString(36)}`]) {
        emoji.push({ name, id: (await api('POST', '/emoji', { name, fileId: await uploadPixel() })).body.emoji.id })
      }
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${bodyPage}` })
      await waitFor(`!!document.querySelector('section[aria-label="본문"][data-online="true"] [data-block-id="${lines[0]}"] p')`, 20000)
      const caretTo = async (id) => {
        for (let i = 0; i < 20; i += 1) {
          await clickSelector(`[data-block-id="${id}"] p`)
          if (await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${id}"]')?.contains(getSelection().anchorNode)`, 500)) return
        }
      }
      const textOf = (id) => evaluate(`document.querySelector('[data-block-id="${id}"]')?.textContent ?? null`)

      await caretTo(lines[0])
      await typeText('@')
      const MENU = 'ul[role="listbox"][aria-label="멘션"]'
      await waitFor(`document.querySelector('${MENU}')?.getAttribute('aria-busy') === 'false'`, 8000)
      const named = await notFirst(`${MENU} [role="option"]`)
      await typeAndEnter(named.name)
      check('★ 본문 멘션 — 친 이름을 그리기 전의 Enter 도 그 사람을 넣는다',
        await waitFor(`!!document.querySelector('[data-block-id="${lines[0]}"] .blk-mention[data-mention-id="${named.id}"]')`, 8000), await textOf(lines[0]))

      await caretTo(lines[1])
      await typeText('/')
      await waitFor(`!!document.querySelector('[role="listbox"][aria-label="블록 삽입"] [role="option"]')`, 8000)
      await typeAndEnter('할일')
      check('★ 슬래시 — 친 말을 그리기 전의 Enter 는 그 말의 첫 명령이다(전체 목록의 첫 줄이 아니다)',
        await waitFor(`!!document.querySelector('[data-block-id="${lines[1]}"] [data-block-type="to_do"]')`, 5000),
        await evaluate(`document.querySelector('[data-block-id="${lines[1]}"]')?.outerHTML.slice(0, 200) ?? null`))

      await caretTo(lines[2])
      await typeText('/')
      await waitFor(`!!document.querySelector('[role="listbox"][aria-label="블록 삽입"] [role="option"]')`, 8000)
      await typeAndEnter('없는말이다')
      check('슬래시 — 맞는 명령이 없는 말이면 Enter 는 줄을 가른다',
        await waitFor(`document.querySelector('[data-block-id="${lines[2]}"]')?.textContent === '/없는말이다' && document.querySelectorAll('.blk-editor [data-block-id]').length === 5`, 5000), await textOf(lines[2]))

      await caretTo(lines[3])
      await typeText(':')
      await typeText('q')
      const EMOJI = '[role="listbox"][aria-label="커스텀 이모지"] [role="option"]'
      check('이모지 목록이 뜬다', await waitFor(`document.querySelectorAll('${EMOJI}').length >= 2`, 8000))
      const firstEmoji = await evaluate(`document.querySelector('${EMOJI}')?.textContent ?? ''`)
      const wanted = emoji.find((e) => !firstEmoji.includes(e.name))
      await typeAndEnter(wanted.name.slice(1))
      check('★ 이모지 — 친 말을 그리기 전의 Enter 는 그 말의 이모지다',
        await waitFor(`!!document.querySelector('[data-block-id="${lines[3]}"] [data-mention-id="${wanted.id}"]')`, 5000),
        JSON.stringify([firstEmoji, await evaluate(`document.querySelector('[data-block-id="${lines[3]}"]')?.innerHTML.slice(0, 300) ?? null`)]))
    } finally {
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
      for (const { id } of emoji) await api('DELETE', `/emoji/${id}`).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
