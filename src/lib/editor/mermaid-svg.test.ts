/**
 * Mermaid 의 안전 (MM-1) — 진짜 라이브러리로 그려 결과 SVG 를 본다. 워커(`mermaid-worker.ts`)와 같은 설정(`securityLevel: 'strict'`)이다.
 *
 * 그림은 `<img>` 로만 보이므로 안의 스크립트 · 바깥 주소는 어차피 듣지 않는다 — 이것은 그 앞의 두 번째 벽이다(라이브러리를 올릴 때 지킨다).
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import mermaid from 'mermaid'

import { failureOf } from './mermaid-result.ts'

/** 태그 안의 것만 본다 — 라벨의 글자는 이스케이프되어 `onerror=` 가 글자로 남을 수 있다. */
const DANGEROUS_TAG = /^<(script|foreignObject|iframe|image|img)\b|\son[a-z]+\s*=|javascript:|url\(\s*['"]?\s*(https?:)?\/\/|@import/i

async function tagsOf(text: string): Promise<string[]> {
  mermaid.initialize({ securityLevel: 'strict', theme: 'default' })
  const { svg } = await mermaid.render('safety', text)
  return svg.match(/<[^>]*>|<style[\s\S]*?<\/style>/g) ?? []
}

const CASES: Readonly<Record<string, string>> = {
  'img onerror 라벨': 'flowchart LR\n A["<img src=x onerror=alert(1)>"] --> B',
  'click javascript:': 'flowchart LR\n A --> B\n click A "javascript:alert(1)"\n click B href "javascript:alert(2)"',
  'init 으로 strict 끄기': '%%{init: {"securityLevel":"loose"}}%%\nflowchart LR\n A["<script>alert(1)</script>"] --> B\n click A "javascript:alert(1)"\n click B call alert()',
  '머리말 · themeCSS': '---\nconfig:\n  securityLevel: loose\n  themeCSS: "rect{fill:url(http://evil.example/a)}"\n  themeVariables:\n    mainBkg: url(http://evil.example/b)\n---\nflowchart LR\n A --> B',
  'classDef · style 의 바깥 주소': 'flowchart LR\n A:::x --> B\n classDef x fill:#f96\n style B fill:#fff,background:url(http://evil.example/c)',
}

for (const [name, text] of Object.entries(CASES)) {
  test(`★ ${name} — 결과에 스크립트 · 처리기 · 바깥 주소가 없다`, async () => {
    let tags: string[]
    try {
      tags = await tagsOf(text)
    } catch (error) {
      // 라이브러리가 그리기를 거절하는 것도 안전하다
      assert.equal(failureOf(error).kind, 'syntax')
      return
    }
    assert.ok(tags.length > 0)
    assert.deepEqual(tags.filter((tag) => DANGEROUS_TAG.test(tag)), [])
  })
}

test('문법 오류는 줄 번호를 준다', async () => {
  await assert.rejects(tagsOf('flowchart LR\n A -->\n B -->|x C'), (error) => {
    const failure = failureOf(error)
    return failure.kind === 'syntax' && failure.line === 3
  })
})
