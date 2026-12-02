/**
 * XML 훑기 — 채팅 첨부 파일 (순수)
 *
 *   ① 접두사 뗀 이름 · 속성은 쓴 그대로의 키와 접두사 뗀 키 둘 다 · 자기닫힘은 여는 사건 + 닫는 사건
 *   ② 엔티티 — 5개 + 숫자 참조만 푼다 · 모르는 것은 그대로
 *   ③ CDATA 는 글 · 주석 · 처리 명령은 지나간다 · DOCTYPE 의 엔티티 선언은 펼치지 않는다
 *   ④ 따옴표 안의 `>` 는 태그 끝이 아니다 · 도중에 끝나면 XmlMalformedError
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { decodeXmlEntities, prefixedAttr, scanXml, XmlMalformedError } from './xml-scan.ts'

const brief = (xml: string): string[] =>
  [...scanXml(xml)].map((e) => (e.kind === 'open' ? `<${e.name}${e.selfClosing ? '/' : ''}>` : e.kind === 'close' ? `</${e.name}>` : `"${e.text}"`))

test('★ ① 접두사 뗀 이름 · 속성 키 둘 다 · 자기닫힘', () => {
  const events = [...scanXml('<w:p w:rsid="1" r:id="rId2" id="256"><w:br/></w:p>')]
  const first = events[0]
  assert.ok(first && first.kind === 'open')
  assert.equal(first.name, 'p')
  assert.equal(first.qname, 'w:p')
  assert.equal(first.attrs['r:id'], 'rId2')
  assert.equal(first.attrs['rsid'], '1')
  assert.equal(first.attrs['id'], '256') // 접두사 없는 쪽이 이긴다
  assert.equal(prefixedAttr(first.attrs, 'id'), 'rId2')
  assert.deepEqual(brief('<w:p><w:br/></w:p>'), ['<p>', '<br/>', '</br>', '</p>'])
})

test('★ ② 엔티티 — 정해진 5개와 숫자 참조만 · 모르는 것은 그대로', () => {
  assert.equal(decodeXmlEntities('&lt;a&gt; &amp; &quot;q&quot; &apos;s&apos; &#65;&#x42; &#x1F600;'), '<a> & "q" \'s\' AB \u{1F600}')
  assert.equal(decodeXmlEntities('&bogus; &#0; &#xD800; &#99999999; & x'), '&bogus; &#0; &#xD800; &#99999999; & x')
  assert.deepEqual(brief('<t a="&lt;&#x41;">x &amp; y</t>'), ['<t>', '"x & y"', '</t>'])
})

test('★ ③ CDATA 는 글 · 주석 · 처리 명령은 지나간다', () => {
  assert.deepEqual(brief('<?xml version="1.0"?><!-- 주석 <b> --><r><![CDATA[<raw> & ]]>끝</r>'), ['<r>', '"<raw> & "', '"끝"', '</r>'])
})

test('★ ③ DOCTYPE 의 엔티티 선언은 펼치지 않는다(내부 부분집합 · 그 안의 `>` 포함)', () => {
  const xml = '<!DOCTYPE r [<!ENTITY a "AAAA>"><!ENTITY b "&a;&a;&a;">]><r>&b;</r>'
  assert.deepEqual(brief(xml), ['<r>', '"&b;"', '</r>'])
})

test('★ ④ 따옴표 안의 `>` 는 태그 끝이 아니다', () => {
  const events = [...scanXml(`<a x="1>2" y='3>4'>t</a>`)]
  const first = events[0]
  assert.ok(first && first.kind === 'open')
  assert.equal(first.attrs['x'], '1>2')
  assert.equal(first.attrs['y'], '3>4')
  assert.deepEqual(brief(`<a x="1>2">t</a>`), ['<a>', '"t"', '</a>'])
})

test('★ ④ 태그 · 주석 · CDATA · 속성 도중에 끝나면 XmlMalformedError', () => {
  for (const xml of ['<a', '<a x="1', '<a><!-- 안 닫힘', '<a><![CDATA[끝', '<a></a', '<?xml', '<!DOCTYPE a [', '<a x=']) {
    assert.throws(() => [...scanXml(xml)], XmlMalformedError, xml)
  }
})

test('★ 깊게 중첩돼도 재귀하지 않는다', () => {
  const depth = 200_000
  const xml = '<a>'.repeat(depth) + 'x' + '</a>'.repeat(depth)
  assert.equal([...scanXml(xml)].length, depth * 2 + 1)
})
