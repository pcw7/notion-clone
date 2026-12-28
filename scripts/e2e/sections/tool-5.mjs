export default async function run(e2e) {
  const {
    backToBaseline, BASE, check, evaluate, framesRunning, openTab, sectionIf, sectionThrew, send, session, tabs, waitFor, waitStill,
  } = e2e

  if (sectionIf('판 도구 — 기다림의 예외 · 자리가 멈추기 · 흔적 거두기 (도구-5)')) { try {
    // 판 도구 자신을 본다(HANDOFF §3.3-483). ① 기다림은 평가의 예외를 "아직" 으로 읽는다 — 이동 직후의 빈 문서(루트 요소 없음)를 흉내
    // 낸다 ② 끝까지 예외면 그 예외를 그때의 문서와 함께 던진다 ③ 자리가 멈추기를 기다린다 ④ 예외로 끝난 절의 흔적을 거둔다.
    await send('Page.navigate', { url: 'about:blank' })
    // ① 루트 요소를 떼었다가 0.3초 뒤에 되붙인다 — 그 사이의 평가는 `document.documentElement.dataset` 에서 TypeError 를 낸다
    await evaluate(`(() => {
        const html = document.documentElement
        document.removeChild(html)
        setTimeout(() => { html.dataset.probe = 'back'; document.appendChild(html) }, 300)
        return true
      })()`)
    check('★ 기다림은 평가의 예외를 "아직" 으로 읽는다 — 루트 요소가 없던 문서가 차면 참(전에는 그 예외 하나가 판 전체를 끝냈다)',
      await waitFor(`document.documentElement.dataset.probe === 'back'`, 5000))

    // ② 끝까지 예외 — 거짓(false)으로 돌려주지 않는다
    let surfaced = ''
    try {
      await waitFor(`document.querySelector('#e2e-none').dataset.x === '1'`, 400)
    } catch (e) {
      surfaced = e instanceof Error ? e.message : String(e)
    }
    check('★ 끝까지 예외면 그 예외를 던진다 — 그때의 주소 · 문서 상태와 함께(거짓과 "물을 수 없었다" 는 다르다)',
      surfaced.includes('TypeError') && surfaced.includes('"url":"about:blank"') && surfaced.includes('"readyState":"complete"') && surfaced.includes('"root":"HTML"'),
      surfaced || '(던지지 않았다)')

    // ③ 0.48초 동안 80ms 마다 20px 씩 내려가다 멈추는 단추
    await evaluate(`(() => {
        const b = document.createElement('button')
        b.id = 'e2e-moving'
        b.style.cssText = 'position: absolute; left: 10px; top: 0px'
        document.body.appendChild(b)
        let n = 0
        const t = setInterval(() => { n += 1; b.style.top = n * 20 + 'px'; if (n === 6) clearInterval(t) }, 80)
        return true
      })()`)
    const still = await waitStill('#e2e-moving', 5000)
    const top = await evaluate(`document.getElementById('e2e-moving').getBoundingClientRect().top`)
    check('★ 자리가 멈추기를 기다린다 — 움직이던 단추가 멈춘 자리(120px)에서 끝난다', still && top === 120, `멈춤 ${still} · 자리 ${top}`)

    // ④ 둘째 탭 · 미디어 흉내 · 다른 사람의 세션 쿠키를 남긴 채 거둔다
    const reducedNow = `matchMedia('(prefers-reduced-motion: reduce)').matches`
    const before = await evaluate(reducedNow)
    await openTab('about:blank')
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: before ? 'no-preference' : 'reduce' }] })
    const flipped = (await evaluate(reducedNow)) !== before
    await send('Network.setCookie', { name: 'nc_session', value: 'e2e-someone-else', domain: 'localhost', path: '/', httpOnly: true })
    await backToBaseline()
    const cookie = (await send('Network.getCookies', { urls: [BASE] })).cookies.find((c) => c.name === 'nc_session')?.value
    const frames = await framesRunning()
    const reducedAfter = await evaluate(reducedNow)
    check('★ 예외로 끝난 절의 흔적을 거둔다 — 둘째 탭을 닫고(주 탭이 다시 프레임을 받는다) · 미디어 흉내를 지우고 · 세션 쿠키를 되돌린다',
      flipped && tabs.length === 0 && frames && reducedAfter === before && cookie === session,
      JSON.stringify({ flipped, tabs: tabs.length, frames, reducedAfter, before, cookieIsSession: cookie === session }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
