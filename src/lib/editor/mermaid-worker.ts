/**
 * Mermaid 를 그리는 웹 워커 (MM-1) — 큰 도표가 편집기를 멈추지 않게. 라이브러리는 이 워커의 조각에만 있다.
 *
 * `securityLevel: 'strict'` 를 늘 켠다 — 문서 안의 `%%{init}%%` · 머리말은 이 값을 바꾸지 못한다(`mermaid-svg.test.ts`). 결과 SVG 는
 * 문서에 끼우지 않고 `<img>` 로만 보인다(`mermaid-figure.ts`).
 */

import mermaid from 'mermaid'

import { failureOf, sizeSvg } from './mermaid-result.ts'
import type { MermaidReply, MermaidRequest } from './mermaid-queue.ts'

const reply = (message: MermaidReply): void => self.postMessage(message)

self.onmessage = async ({ data: { id, text, theme } }: MessageEvent<MermaidRequest>) => {
  try {
    mermaid.initialize({ securityLevel: 'strict', theme })
    // 도표 종류의 조각을 먼저 받는다 — 받는 시간은 그리는 상한(5초)에 넣지 않는다. 종류를 모르는 글은 render 가 까닭을 말한다.
    try {
      await mermaid.preload({ types: [mermaid.detectType(text)] })
    } catch {
      // 아래 render 가 다시 만난다
    }
    reply({ id, type: 'start' })
    const { svg, width, height } = await mermaid.render(`mermaid-${id}`, text)
    reply({ id, type: 'done', result: { ok: true, svg: sizeSvg(svg, width, height), width, height } })
  } catch (error) {
    reply({ id, type: 'done', result: { ok: false, failure: failureOf(error) } })
  }
}
