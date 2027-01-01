// 문서의 attr 을 `String(x)` 로 읽지 않는가(FX-38) — 정본 [보강 AT-1] ①: `{"toString":1}` 에 던진다. 읽는 길은 `editor/attr-read.ts`.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'

const SRC = resolve(import.meta.dirname, '../..')

/** `String(… .attrs …)` — 안쪽 괄호는 두 겹까지 본다. */
const STRING_OF_ATTR = /\bString\((?:[^()\n]|\((?:[^()\n]|\([^()\n]*\))*\))*\.attrs\b/

test('규칙이 잡는 모양', () => {
  for (const bad of ['String(mark.attrs.sid)', "String(doc.nodeAt(pos)?.attrs.blockId ?? '')", "String(tr.doc.resolve(at(1)).parent.attrs.x ?? '')"]) {
    assert.match(bad, STRING_OF_ATTR)
  }
  for (const good of ['asString(mark.attrs.sid)', 'String(pos)', "attrString(node, 'rowId')", 'String(n) + node.attrs.x']) {
    assert.doesNotMatch(good, STRING_OF_ATTR)
  }
})

test('제품 코드는 attr 을 `String()` 으로 읽지 않는다', () => {
  const found: string[] = []
  for (const entry of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    const path = entry.replaceAll('\\', '/')
    if (!/\.tsx?$/.test(path) || /\.test\.tsx?$/.test(path)) continue
    readFileSync(resolve(SRC, entry), 'utf8')
      .split('\n')
      .forEach((line, index) => {
        const code = line.trim()
        if (!/^(?:\/\/|\/?\*)/.test(code) && STRING_OF_ATTR.test(code)) found.push(`src/${path}:${index + 1}`)
      })
  }
  assert.deepEqual(found, [], '`asString` · `attrString` · `blockIdOf`(`src/lib/editor/attr-read.ts`)로 읽는다')
})
