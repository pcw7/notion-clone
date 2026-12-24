/**
 * 여백 끌기를 시작해도 되는 자리 — MQ-1 · F-01-09
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { canStartMarquee } from './marquee-start.ts'

class El {
  children: El[] = []
  parent: El | null = null
  readonly tagName: string
  readonly names: string[]
  text = 0
  constructor(tagName: string, names: string[] = [], children: El[] = []) {
    this.tagName = tagName
    this.names = names
    for (const child of children) {
      child.parent = this
      this.children.push(child)
    }
  }
  get childNodes() {
    return { length: this.children.length + this.text }
  }
  get classList() {
    return { contains: (name: string) => this.names.includes(name) }
  }
  contains(other: El | null): boolean {
    for (let el = other; el !== null; el = el.parent) if (el === this) return true
    return false
  }
}

const paragraph = new El('P', ['blk'])
const container = new El('DIV', ['blk-container'], [paragraph])
const group = new El('DIV', ['blk-group'], [container])
const editor = new El('DIV', ['blk-editor'], [group])
const emptyLine = new El('P')
const textLine = new El('P')
textLine.text = 1
const gutter = new El('BUTTON', ['blk-gutter-button'])
const frame = new El('DIV', [], [editor, gutter])
const section = new El('SECTION', [], [frame, emptyLine, textLine])
const title = new El('TEXTAREA')
const header = new El('DIV', [], [title])
const column = new El('DIV', [], [header, section])
const zone = new El('DIV', [], [column])
const sidebar = new El('NAV')
new El('DIV', [], [sidebar, zone])

const can = (target: El) => canStartMarquee(target, zone, editor, section)

describe('시작하는 자리', () => {
  test('본문을 감싸는 상자 — 여백 · 본문 아래', () => {
    for (const el of [zone, column, section, frame, editor]) assert.equal(can(el), true, el.tagName)
  })
  test('편집기 안의 배치 상자 — 들여쓰기 자리', () => {
    assert.equal(can(group), true)
    assert.equal(can(container), true)
  })
  test('아래의 빈 줄', () => assert.equal(can(emptyLine), true))
  test('글 · 손잡이 · 제목 · 제목 줄 · 글이 든 줄 · 본문 밖은 아니다', () => {
    for (const el of [paragraph, gutter, title, header, textLine, sidebar]) assert.equal(can(el), false, el.tagName)
  })
})
