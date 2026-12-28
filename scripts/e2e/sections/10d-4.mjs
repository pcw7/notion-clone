export default async function run(e2e) {
  const { BASE, check, clickSelector, evaluate, sectionIf, sectionThrew, send, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('이 기기의 글자 크기 (10d-4 · F-12-13)')) { try {
    // 설정 → 환경설정의 "접근성" — 글자 크기를 고르면 곧바로 루트의 글자 크기가 그 비율 · 새로 읽어도 남는다 · 끝에 쿠키를 지운다.
    const SETTINGS = `${BASE}/w/${workspaceId}/settings?s=account.preferences`
    const rootSize = `parseFloat(getComputedStyle(document.documentElement).fontSize)`
    const pickScale = async (value) => {
      const done = `document.documentElement.dataset.fontScale === ${JSON.stringify(value)} && document.cookie.includes(${JSON.stringify(`nc_font_scale=${value}`)})`
      // 하이드레이트 전에 누른 라디오는 체크만 되고 버려진다 — 그 뒤로는 다시 눌러도 change 가 오지 않는다(새로 읽은 뒤 "보통" 이 125 에 남았다 · 2e7da3e)
      await waitHydrated(`[data-testid="a11y-font-scale"] input[value="${value}"]`)
      for (let i = 0; i < 8 && !(await evaluate(done)); i += 1) {
        await clickSelector(`[data-testid="a11y-font-scale"] input[value="${value}"]`)
        await waitFor(done, 2000)
      }
      return evaluate(done)
    }
    const scaleState = () => evaluate(`JSON.stringify({ scale: document.documentElement.dataset.fontScale ?? null, size: ${rootSize}, cookie: document.cookie })`)
    try {
      await send('Page.navigate', { url: SETTINGS })
      await waitFor(`!!document.querySelector('[data-testid="a11y-font-scale"]')`, 15000)
      const base = await evaluate(rootSize)
      check('처음은 보통(100) — 루트의 글자 크기는 브라우저의 기본',
        (await evaluate(`document.documentElement.dataset.fontScale === '100'`)) && base > 0, await scaleState())
      const picked = await pickScale('125')
      const bigger = picked && (await waitFor(`Math.abs(${rootSize} - ${base * 1.25}) < 0.5`, 5000))
      await send('Page.navigate', { url: SETTINGS })
      check('★ "크게(125%)" — 곧바로 루트의 글자 크기가 1.25배 · 새로 읽어도 남는다(서버가 쿠키를 읽어 싣는다)',
        bigger && (await waitFor(`document.documentElement.dataset.fontScale === '125' && Math.abs(${rootSize} - ${base * 1.25}) < 0.5`, 15000)),
        await scaleState())
      const back = await pickScale('100')
      check('보통으로 되돌리면 처음과 같다', back && (await waitFor(`Math.abs(${rootSize} - ${base}) < 0.5`, 5000)), await scaleState())
    } finally {
      await evaluate(`document.cookie = 'nc_font_scale=; Path=/; Max-Age=0'`)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
