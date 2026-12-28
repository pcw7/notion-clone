// e2e 스크립트의 도우미가 다시 복사로 불어나지 않는가 — 한 고침이 절마다 되풀이되면 여기서 멈춘다.
//
// 절마다 제 도우미를 들고 있던 때 `api` 는 272벌까지 늘었다. 하나를 고치려면 272곳을 고쳐야 했다(실제로 같은 고침을 52곳에 되풀이해 넣은 적이
// 있다). 같은 것은 뼈대(`scripts/e2e-editor.mjs`)의 「여러 절이 함께 쓰는 도우미」에 한 벌만 두고 절에는 `e2e` 로 넘긴다.
// 절 안의 값(그 절의 데이터 소스 · 속성 id)을 붙든 도우미는 글자가 같아도 밖으로 못 나가므로, 0 이 아니라 상한으로 본다.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { readE2eSections } from './e2e-sources.ts'

/** 글자가 똑같은 도우미를 둘 수 있는 벌 수. 넘으면 올리지 말고 공용 묶음으로 옮긴다(절의 값은 인자로 받는다). */
const MOST_COPIES = 15

type Helper = { name: string; at: string }

/** 화살표 함수로 적은 도우미를 몸이 같은 것끼리 모은다 — 이름 · 줄바꿈 · 주석은 보지 않는다. */
function helpersByBody(name: string, text: string, found = new Map<string, Helper[]>()): Map<string, Helper[]> {
  const file = ts.createSourceFile('e2e.mjs', text, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
  const walk = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isArrowFunction(node.initializer)) {
      const body = node.initializer.getText(file).replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ')
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1
      found.set(body, [...(found.get(body) ?? []), { name: node.name.text, at: `${name}:${line}` }])
    }
    ts.forEachChild(node, walk)
  }
  walk(file)
  return found
}

test('몸이 같으면 이름 · 줄바꿈이 달라도 한 묶음이다', () => {
  const found = helpersByBody('x', `const a = (x) => x + 1\n{ const b = (x) =>\n  x + 1 }\nconst c = (x) => x + 2`)
  assert.deepEqual([...found.values()].map((v) => v.map((h) => h.name)), [['a', 'b'], ['c']])
})

test(`e2e 스크립트에 똑같은 도우미가 ${MOST_COPIES}벌을 넘지 않는다`, () => {
  const found = new Map<string, Helper[]>()
  for (const { path, source } of readE2eSections(fileURLToPath(new URL('../../../', import.meta.url)))) {
    helpersByBody(path.slice(path.lastIndexOf('/') + 1), source, found)
  }
  // 읽는 법이 틀려 아무것도 못 찾았는데 통과하는 일을 막는다
  assert.ok(found.size > 500, `도우미를 ${found.size}개밖에 못 찾았다 — 읽는 법이 틀렸다`)
  const tooMany = [...found].filter(([, copies]) => copies.length > MOST_COPIES)
    .map(([body, copies]) => `${copies.length}벌 · ${copies.slice(0, 4).map((c) => `${c.name}(${c.at})`).join(' ')} … ${body.slice(0, 160)}`)
  assert.deepEqual(tooMany, [], '같은 도우미가 여러 절에 복사돼 있다 — 뼈대의 「여러 절이 함께 쓰는 도우미」에 한 벌로 옮기고 `e2e` 로 넘긴다')
})
