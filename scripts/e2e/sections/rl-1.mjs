export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('relation 대상 표를 이름으로 찾는다 (RL-1 · F-03-10)')) { try {
    // 속성 추가 폼의 관계형 — 대상 표 고르기에 검색 칸. 서버가 이름으로 거른다(목록 상한 200 밖의 표도 찾는다) · 검색어가 맞는 것 없으면 그렇게 말한다 ·
    // 키보드로 고른다(검색 칸에서 ↓ → 목록 → ↓) · 고르고 만들면 relation 의 대상이 그 표다(서버 스키마).
    const stamp = Date.now()
    const made = async (name) => ({ ...(await api('POST', '/databases', { name })).body.database, name })
    const host = await made(`RL1 본체 ${stamp}`)
    const first = await made(`RL1 ${stamp} 대상 가`)
    const second = await made(`RL1 ${stamp} 대상 나`)
    check('전제 — 표 셋(본체 · 대상 둘)', [host, first, second].every((t) => typeof t.dataSourceId === 'string'), JSON.stringify([host.id, first.id, second.id]))
    const SEARCH = '[data-testid="db-relation-target-search"]'
    const TARGET = '[data-testid="db-relation-target"]'
    const search = (text) => evaluate(`(() => {
        const input = document.querySelector('${SEARCH}')
        if (!input) return false
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
    const shape = () => evaluate(`(() => { const s = document.querySelector('${TARGET}'); return JSON.stringify({ value: s?.value ?? null, options: [...(s?.options ?? [])].map((o) => o.value), disabled: s?.disabled ?? null, text: s?.options[0]?.textContent ?? null, active: document.activeElement?.dataset?.testid ?? document.activeElement?.tagName ?? null }) })()`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${host.id}` })
    await waitHydrated('[data-testid="db-add-column"]', 20000)
    await clickSelector('[data-testid="db-add-column"]')
    await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
    await typeText('찾아 고른 관계')
    await evaluate(`(() => { const s = document.querySelector('select[aria-label="속성 유형"]'); s.value = 'relation'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await waitHydrated(SEARCH, 15000)

    await search(`RL1 ${stamp} 대상`)
    check('이름으로 찾으면 — 그 표들만 후보다(이름순)',
      await waitFor(`(() => { const s = document.querySelector('${TARGET}'); return !!s && s.options.length === 2 && s.options[0].value === ${JSON.stringify(first.dataSourceId)} && s.options[1].value === ${JSON.stringify(second.dataSourceId)} })()`, 20000), String(await shape()))
    await search(`RL1 없는 이름 ${stamp}`)
    check('맞는 표가 없으면 — 그렇게 말하고 목록이 막힌다',
      await waitFor(`(() => { const s = document.querySelector('${TARGET}'); return !!s && s.disabled && s.options.length === 1 && s.options[0].textContent.includes('맞는 데이터베이스가 없습니다') })()`, 20000), String(await shape()))

    // 키보드 — 검색 칸에서 ↓ 로 목록에 가고 ↓ 로 둘째를 고른다(Enter 는 폼을 보내지 않는다)
    await search(`RL1 ${stamp} 대상`)
    await waitFor(`document.querySelector('${TARGET}')?.options.length === 2`, 20000)
    await evaluate(`document.querySelector('${SEARCH}').focus()`)
    await key('Enter')
    const toList = await waitFor(`document.activeElement?.matches('${TARGET}')`, 3000)
    await key('ArrowDown')
    const picked = await waitFor(`document.querySelector('${TARGET}')?.value === ${JSON.stringify(second.dataSourceId)}`, 5000)
    check('키보드로 고른다 — 검색 칸에서 Enter 로 목록으로 가고 ↓ 로 둘째를 고른다 · 폼은 그대로 열려 있다',
      toList && picked && (await evaluate(`!!document.querySelector('[data-testid="db-add-column-form"]')`)), String(await shape()))

    await clickSelector('[data-testid="db-add-column-form"] button[type="submit"]')
    const created = async () => ((await api('GET', `/data-sources/${host.dataSourceId}/properties`)).body?.schema?.properties ?? []).find((p) => p.name === '찾아 고른 관계')
    const done = await waitFor(`!document.querySelector('[data-testid="db-add-column-form"]')`, 10000)
    const prop = await created()
    check('★ 만들면 relation 의 대상이 고른 표다(서버 스키마)',
      done && prop?.type === 'relation' && prop?.config?.target_data_source_id === second.dataSourceId, JSON.stringify(prop?.config ?? null))
  } catch (thrown) { await sectionThrew(thrown) } }
}
