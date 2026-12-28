import { spawn } from 'node:child_process'

export default async function run(e2e) {
  const { api, BASE, check, clickSelector, clickText, evaluate, ROOT, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('운영자 테이크다운 (6b-2 · F-17-09)')) { try {
    // 운영자 명령(`npm run moderation` — 서버 셸)으로 내리면 공개 주소가 닫히고, 소유자의 공유 패널이 "운영 정책에 따라 내려졌다" 를
    // 말하며 게시 단추가 서지 않는다 · 되살리면 같은 주소로 다시 열린다 · 틀린 까닭은 명령이 거부한다.
    const stamp = Date.now()
    const moderation = (args) => new Promise((resolve) => {
      const child = spawn(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/moderation.mjs', ...args], { cwd: ROOT, env: process.env })
      let out = ''
      child.stdout.on('data', (d) => { out += d })
      child.stderr.on('data', (d) => { out += d })
      child.on('close', (code) => resolve({ code, out }))
    })
    const SECTION = '[role="dialog"][aria-label="공유 설정"] [data-testid="publish-section"]'

    const page = (await api('POST', '/pages', { title: `내려질 페이지 ${stamp}` })).body.page.id
    const token = (await api('PUT', `/pages/${page}/publish`)).body?.token
    const statusOf = async () => (await fetch(`${BASE}/p/${token}`)).status
    const opened = await statusOf()

    const bad = await moderation(['takedown', page, '--reason', '악성', '--by', 'e2e 운영자'])
    const down = await moderation(['takedown', page, '--reason', 'phishing', '--by', 'e2e 운영자', '--note', `e2e ${stamp}`])
    check('★ 운영자 명령으로 내리면 공개 주소가 닫힌다 — 틀린 까닭은 거부',
      opened === 200 && bad.code === 1 && down.code === 0 && down.out.includes('내렸다') && (await statusOf()) === 404,
      JSON.stringify([opened, bad, down]))

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
    await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`, 15000)
    await clickText('공유')
    const notice = await waitFor(`!!document.querySelector('${SECTION} [data-testid="publish-moderated"]')`, 8000)
    await clickSelector(`${SECTION} [data-testid="publish-unpublish"]`)
    await waitFor(`!document.querySelector('${SECTION} [data-testid="publish-url"]')`, 5000)
    const noPublish = await evaluate(`!document.querySelector('${SECTION} [data-testid="publish-publish"]')`)
    const retry = await api('PUT', `/pages/${page}/publish`)
    check('★ 소유자의 공유 패널이 "운영 정책에 따라 내려졌다" 를 말한다 · 게시 단추가 서지 않고 다시 게시는 거부(moderated)',
      notice && noPublish && retry.status === 409 && retry.body?.error === 'moderated', JSON.stringify([notice, noPublish, retry]))

    const back = await moderation(['reinstate', page, '--by', 'e2e 운영자'])
    const republished = await api('PUT', `/pages/${page}/publish`)
    check('되살리면 다시 게시되고 같은 주소로 열린다',
      back.code === 0 && republished.status === 200 && republished.body?.token === token && (await statusOf()) === 200,
      JSON.stringify([back, republished.status]))
  } catch (thrown) { await sectionThrew(thrown) } }
}
