import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export default async function run(e2e) {
  const { BASE, check, clickSelector, evaluate, ROOT, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('개발자 문서 (API-6 · F-09-15)')) { try {
    // 개발자 문서(정본 §3.1 [보강 API-1] · 09 F-09-15) — 로그인 없이 열리는 공개 화면. 주소 표의 줄이 `/v1` 라우트 파일이 여는 것과 하나도
    // 다르지 않은지(단위 시험과 같은 셈을 화면에서) · "노션과 다른 점" 절 · 예제의 주소가 이 앱의 공개 주소인지 본다. 설정 → 내 계정 →
    // API 토큰의 "API 문서" 링크를 누르면 이 화면으로 간다. 브라우저 세션은 소유자 그대로다.
    const { routeFileToPath, routeHandlers } = await import(new URL('../../../src/lib/api/endpoints.ts', import.meta.url).href)
    const appDir = join(ROOT, 'src', 'app')
    const routeFiles = (dir) => readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? routeFiles(join(dir, e.name)) : e.name === 'route.ts' ? [join(dir, e.name)] : []))
    const served = routeFiles(join(appDir, 'v1')).flatMap((file) => {
      const path = routeFileToPath(file.slice(appDir.length + 1))
      return path === null ? [] : routeHandlers(readFileSync(file, 'utf8')).map((r) => `${r.method} ${path}`)
    }).sort()
    const publicOrigin = new URL(process.env.NEXT_PUBLIC_APP_URL ?? BASE).origin

    const anon = await fetch(`${BASE}/developers`, { redirect: 'manual' })
    const anonHtml = await anon.text()
    check('★ 로그인 없이 열린다 — 200 · 옮기지 않는다 · "API 문서"',
      anon.status === 200 && anonHtml.includes('data-testid="developer-docs"') && anonHtml.includes('노션과 다른 점'),
      `${anon.status} ${anon.headers.get('location') ?? ''}`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=account.api` })
    await waitFor(`!!document.querySelector('[data-testid="api-token-docs-link"]')`, 15000)
    await clickSelector('[data-testid="api-token-docs-link"]')
    const opened = await waitFor(`location.pathname === '/developers' && !!document.querySelector('[data-testid="developer-docs"]')`, 15000)
    check('★ 설정 → 내 계정 → API 토큰의 "API 문서" 링크가 문서를 연다', opened, String(await evaluate('location.href')))

    const shown = await evaluate(`JSON.stringify({
        title: document.title,
        rows: [...document.querySelectorAll('[data-testid="api-endpoint-row"]')].map((tr) => tr.dataset.method + ' ' + tr.dataset.path).sort(),
        diffTitle: document.querySelector('[data-testid="developer-docs-differences"] h2')?.textContent ?? null,
        diffItems: document.querySelectorAll('[data-testid="developer-docs-differences"] li').length,
        curl: document.querySelector('pre[aria-label="curl 예제"]')?.textContent ?? '',
        sdk: document.querySelector('pre[aria-label="SDK 예제"]')?.textContent ?? '',
      })`).then((s) => JSON.parse(s))
    check('★ 제목 "API 문서" · 주소 표의 줄이 /v1 라우트 파일이 여는 것과 같다(메서드 · 주소 — 줄 수 같음)',
      shown.title === 'API 문서 · notion-clone' && served.length >= 20 && shown.rows.length === served.length
        && JSON.stringify(shown.rows) === JSON.stringify(served),
      JSON.stringify({ title: shown.title, rows: shown.rows.length, served: served.length, missing: served.filter((s) => !shown.rows.includes(s)) }))
    check('★ "노션과 다른 점" 절이 있다 · 예제는 이 앱의 공개 주소 · Bearer · Notion-Version 2025-09-03 · SDK 의 baseUrl',
      shown.diffTitle === '노션과 다른 점' && shown.diffItems >= 10 && shown.curl.includes(`${publicOrigin}/v1/users/me`)
        && shown.curl.includes('Authorization: Bearer') && shown.curl.includes('Notion-Version: 2025-09-03')
        && shown.sdk.includes(`baseUrl: '${publicOrigin}'`) && shown.sdk.includes("notionVersion: '2025-09-03'"),
      JSON.stringify({ diffTitle: shown.diffTitle, diffItems: shown.diffItems, curl: shown.curl, publicOrigin }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
