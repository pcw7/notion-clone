export default async function run(e2e) {
  const {
    api, BASE, check, clickOn, evaluate, pickRelationTarget, sectionIf, sectionThrew, send, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('관계형의 반대쪽 표시를 미리 끈다 (10n-49 · F-03-10)')) { try {
    // 속성 추가 폼의 관계형 — "반대쪽에도 표시" 는 대상 표에 속성을 만든다. 그 표의 구조를 고칠 수 없으면(여기서는 잠금) 고르는 순간 체크가
    // 꺼지고 까닭이 선다 · 열린 표는 다시 켤 수 있다 · 같은 표는 묻지 않는다 · 꺼진 채로 만들면 단방향(대상 표에 속성이 생기지 않는다).
    // HANDOFF §3.2-293.
    const stamp = Date.now()
    // 고른 값이 React 상태에 들었는지 본다 — 제어 select 는 상태에 들지 않은 값을 되돌린다. 전체 판에서만 "잠긴 표를 고르면" 이 네 판 연속
    // 떨어졌고 진단이 `structure: ok`(앞의 열린 표 그대로)였다 — 서버의 답이 늦은 것이 아니라 고르기가 먹지 않았다(FX-12 · FX-11 의 가설이 틀렸다).
    // 안 들었으면 다시 고르고, 다시 고른 판은 그때의 모양을 로그에 남긴다(원인을 다음 판에서 본다).
    const setSelect = async (selector, value) => {
      const sel = JSON.stringify(selector)
      const want = JSON.stringify(value)
      for (let i = 1; i <= 3; i += 1) {
        const before = await evaluate(`(() => {
            const all = document.querySelectorAll(${sel})
            const s = all[0]
            if (!s) return null
            const was = { value: s.value, count: all.length, has: [...s.options].some((o) => o.value === ${want}), options: s.options.length, disabled: s.disabled }
            s.value = ${want}
            s.dispatchEvent(new Event('change', { bubbles: true }))
            return JSON.stringify(was)
          })()`)
        if (before === null) return false
        await new Promise((r) => setTimeout(r, 300))
        if (await evaluate(`document.querySelector(${sel})?.value === ${want}`)) {
          if (i > 1) console.log(`    · 10n-49 고르기가 ${i}번째에 들었다 — ${selector} · 앞의 모양 ${before}`)
          return true
        }
        console.log(`    · 10n-49 고르기가 들지 않았다(${i}번째) — ${selector} · 앞의 모양 ${before} · 지금 ${await evaluate(`document.querySelector(${sel})?.value ?? null`)}`)
      }
      return false
    }
    // 대상 표는 이름으로 찾아 고른다(RL-1) — 전체 판 DB 에는 표가 200 개를 넘어 새로 만든 표가 목록 밖에 있었다(FX-12 · 진단 `has:false · options:200`).
    // 검색 칸에 이름을 넣으면 서버가 거른 목록이 그 표 하나로 줄고(첫째가 고른 것이다) 그 값이 상태에 든다. 안 들었으면 그때의 모양을 남긴다.
    // 공용 도우미 `pickRelationTarget`(파일 위쪽 · FX-13)이 한다.
    const pickTarget = async (table) => {
      const { ok, shape } = await pickRelationTarget(table.name, table.dataSourceId)
      if (!ok) console.log(`    · 10n-49 이름으로 고르기가 들지 않았다 — ${table.name} · 지금 ${shape}`)
      return ok
    }
    const made = async (name) => ({ ...(await api('POST', '/databases', { name })).body.database, name })
    const here = await made(`반대쪽 이 표 ${stamp}`)
    const open = await made(`반대쪽 열린 표 ${stamp}`)
    const locked = await made(`반대쪽 잠긴 표 ${stamp}`)
    const lockedStatus = (await api('PUT', `/databases/${locked.id}/lock`)).status
    check('전제 — 표 셋(이 표 · 열린 표 · 잠긴 표)', lockedStatus === 200, String(lockedStatus))
    const TWOWAY = '[data-testid="db-relation-twoway"]'
    const BLOCKED = '[data-testid="db-relation-twoway-blocked"]'
    const state = () => evaluate(`JSON.stringify({ checked: document.querySelector('${TWOWAY}')?.checked ?? null, disabled: document.querySelector('${TWOWAY}')?.disabled ?? null, blocked: !!document.querySelector('${BLOCKED}'), inverse: !!document.querySelector('[data-testid="db-relation-inverse-name"]'), structure: document.querySelector('${TWOWAY}')?.dataset.structure ?? null, target: document.querySelector('[data-testid="db-relation-target"]')?.value ?? null, ids: { open: ${JSON.stringify(open.dataSourceId)}, locked: ${JSON.stringify(locked.dataSourceId)} } })`)
    const stateIs = (want) => waitFor(`JSON.stringify({ checked: document.querySelector('${TWOWAY}')?.checked ?? null, disabled: document.querySelector('${TWOWAY}')?.disabled ?? null, blocked: !!document.querySelector('${BLOCKED}'), inverse: !!document.querySelector('[data-testid="db-relation-inverse-name"]') }) === ${JSON.stringify(JSON.stringify(want))}`, 20000) // 반대쪽 구조 권한을 묻는 답이 전체 판의 부하(옆의 빌드)에서 8초를 넘었다(FX-11 · 세 판 연속)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${here.id}` })
    await waitHydrated('[data-testid="db-add-column"]', 20000) // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
    await clickOn('[data-testid="db-add-column"]')
    await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
    await typeText('잠긴 표의 행')
    await setSelect('select[aria-label="속성 유형"]', 'relation')
    await waitHydrated('[data-testid="db-relation-target-search"]', 15000)
    await pickTarget(open)
    await clickOn(TWOWAY)
    check('열린 표 — 반대쪽에도 표시를 켜면 반대쪽 이름 칸이 선다', await stateIs({ checked: true, disabled: false, blocked: false, inverse: true }), String(await state()))
    await pickTarget(locked)
    check('★ 잠긴 표를 고르면 — 체크가 꺼지고 막히며 까닭이 선다 · 반대쪽 이름 칸도 없다', await stateIs({ checked: false, disabled: true, blocked: true, inverse: false }), String(await state()))
    await pickTarget(here)
    check('같은 표는 묻지 않는다 — 다시 켜진 채로 열린다(고른 것이 남아 있다)', await stateIs({ checked: true, disabled: false, blocked: false, inverse: true }), String(await state()))
    await pickTarget(locked)
    await stateIs({ checked: false, disabled: true, blocked: true, inverse: false })
    await clickOn('[data-testid="db-add-column-form"] button[type="submit"]')
    const lockedSchema = async () => ((await api('GET', `/data-sources/${locked.dataSourceId}/properties`)).body?.schema?.properties ?? []).map((p) => p.name)
    check('★ 꺼진 채로 만들면 단방향 — 이 표에 열이 서고 잠긴 표에는 속성이 생기지 않는다',
      (await waitFor(`!document.querySelector('[data-testid="db-add-column-form"]') && [...document.querySelectorAll('th')].some((th) => th.textContent.includes('잠긴 표의 행'))`, 8000))
        && !(await lockedSchema()).some((n) => n.includes('반대쪽')) && (await lockedSchema()).length === 1,
      JSON.stringify(await lockedSchema()))
    await api('DELETE', `/databases/${locked.id}/lock`)
  } catch (thrown) { await sectionThrew(thrown) } }
}
