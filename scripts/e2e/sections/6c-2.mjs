export default async function run(e2e) {
  const { api, BASE, check, clickSelector, clickText, evaluate, sectionIf, sectionThrew, send, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('사이트 주소 — 화면 (6c-2 · F-13-08)')) { try {
    // 설정 → 사이트에서 워크스페이스 주소를 정하고(대문자는 소문자로) · 공유 패널의 웹 게시 절에서 슬러그를 정하면 사이트 주소가 서고
    // 세션 없이 열린다 · 남이 쓰는 슬러그는 그렇다고 말한다. 주소는 끝에 반드시 지운다.
    const stamp = Date.now()
    const domain = `ui-${stamp.toString(36)}`
    const SECTION = '[role="dialog"][aria-label="공유 설정"] [data-testid="publish-section"]'
    const setInput = (selector, value) => evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) return false
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings` })
      await waitFor(`!!document.querySelector('[data-testid="settings-nav-link"][data-section="workspace.sites"]')`, 15000)
      await clickSelector('[data-testid="settings-nav-link"][data-section="workspace.sites"]')
      await waitFor(`!!document.querySelector('[data-testid="site-name"]')`, 15000)
      await waitHydrated('[data-testid="site-name"]') // 하이드레이션 전에 넣은 input 이벤트는 React 가 놓친다 — draft 가 비어 저장이 막힌다
      await setInput('[data-testid="site-name"]', domain.toUpperCase())
      await waitFor(`document.querySelector('[data-testid="site-save"]')?.disabled === false`, 5000)
      await clickSelector('[data-testid="site-save"]')
      const saved = await waitFor(`document.querySelector('[data-testid="site-name"]')?.value === ${JSON.stringify(domain)} && !!document.querySelector('[data-testid="site-example"]')`, 10000)
      check('★ 설정 → 사이트 — 주소를 저장하면 소문자로 받고 주소의 모양을 보인다',
        saved && (await api('GET', '/site-domain')).body?.name === domain, await evaluate(`document.querySelector('[data-testid="site-panel"]')?.textContent ?? ''`))
      // 저장된 주소로 화면을 다시 연다 — 서버가 이름을 그린 채 하이드레이션한다(브라우저의 주소는 그 뒤에 · 어긋나면 React #418 이
      // 이 구간 끝의 "페이지에서 오류가 나지 않았다" 로 잡힌다)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.sites` })
      check('저장된 주소로 다시 열면 예시 줄이 이 앱의 주소로 선다',
        await waitFor(`(document.querySelector('[data-testid="site-example"]')?.textContent ?? '').includes(location.origin + '/s/')`, 15000),
        String(await evaluate(`document.querySelector('[data-testid="site-example"]')?.textContent ?? '(없음)'`)))

      const other = (await api('POST', '/pages', { title: `남의 슬러그 ${stamp}` })).body.page.id
      await api('PUT', `/pages/${other}/publish`)
      await api('PATCH', `/pages/${other}/publish`, { slug: 'taken-one' })
      const page = (await api('POST', '/pages', { title: `사이트 화면 ${stamp}` })).body.page.id
      await api('PUT', `/pages/${page}/publish`)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`, 15000)
      await clickText('공유')
      await waitFor(`!!document.querySelector('${SECTION} [data-testid="publish-slug"]')`, 8000)
      await setInput(`${SECTION} [data-testid="publish-slug"]`, 'taken-one')
      await clickSelector(`${SECTION} [data-testid="publish-slug-save"]`)
      check('남이 쓰는 슬러그 — 그렇다고 말한다',
        await waitFor(`(document.querySelector('${SECTION} [data-testid="publish-error"]')?.textContent ?? '').includes('다른 페이지가 쓰는 슬러그')`, 8000),
        await evaluate(`document.querySelector('${SECTION} [data-testid="publish-error"]')?.textContent ?? '(없음)'`))
      await setInput(`${SECTION} [data-testid="publish-slug"]`, 'Team-Intro')
      await clickSelector(`${SECTION} [data-testid="publish-slug-save"]`)
      const shown = await waitFor(`(document.querySelector('${SECTION} [data-testid="publish-site-url"]')?.value ?? '').endsWith(${JSON.stringify(`/s/${domain}/team-intro`)})`, 8000)
      const address = await evaluate(`document.querySelector('${SECTION} [data-testid="publish-site-url"]')?.value ?? ''`)
      check('★ 슬러그를 저장하면 사이트 주소가 선다(소문자) — 세션 없이 열린다',
        shown && (await fetch(address)).status === 200, address)
    } finally {
      await api('PUT', '/site-domain', { name: null })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
