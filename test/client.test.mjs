// Логика браузерной части без браузера: бандл исполняется в node:vm с
// заглушками window и Notification. Проверяем то, ради чего плагин написан:
// на какой смене статуса появляется уведомление, кого оно пропускает и что
// делает с разрешением.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const CLIENT = path.join(here, '..', 'client.js')
const SOURCE = fs.readFileSync(CLIENT, 'utf8')

/** Заглушка окружения: уведомления, окно, словари и сервис сессий. */
function harness({ permission = 'granted', withNotifications = true, lang = 'ru' } = {}) {
  const shown = []
  const listeners = new Map()
  const permissionCalls = []
  const events = []
  const dictionaries = new Map()

  class Notification {
    static get permission() { return current.permission }
    static requestPermission() {
      permissionCalls.push(current.permission)
      return Promise.resolve(current.permission)
    }
    constructor(title, options = {}) {
      if (current.permission !== 'granted') throw new Error('нет разрешения')
      this.title = title
      this.body = options.body
      this.tag = options.tag
      this.closed = false
      shown.push(this)
    }
    close() { this.closed = true }
  }

  const win = {
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push({ fn, capture: true })
      events.push(['add', type])
    },
    removeEventListener: (type, fn) => {
      const list = listeners.get(type) || []
      listeners.set(type, list.filter(entry => entry.fn !== fn))
      events.push(['remove', type])
    },
    focus: () => { events.push(['focus']) },
  }

  const current = { permission, lang }

  const sandbox = {
    console,
    Promise,
    Object,
    Symbol,
    Notification: withNotifications ? Notification : undefined,
    window: { ...win, __ModuleLoader__: { load: (registration) => { sandbox.__registration = registration } } },
  }
  sandbox.window.Notification = sandbox.Notification
  sandbox.globalThis = sandbox
  vm.runInNewContext(SOURCE, sandbox, { filename: CLIENT })

  const registration = sandbox.__registration
  const mod = registration.factory()

  // Сервис сессий: снимок списка и подписка, как у ctx.sessions.list.
  let snapshot = { ids: [], byId: {}, phase: 'ready' }
  const subscribers = []
  const list = {
    getSnapshot: () => snapshot,
    subscribe: (fn) => { subscribers.push(fn); return () => { subscribers.splice(subscribers.indexOf(fn), 1) } },
  }
  const disposers = []
  const ctx = {
    sessions: { list },
    locale: {
      register: (ns, dicts) => { dictionaries.set(ns, dicts); return () => {} },
      bind: (ns) => (key, params) => {
        const dict = (dictionaries.get(ns) || {})[current.lang] || {}
        const template = dict[key] === undefined ? key : dict[key]
        return template.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? ''))
      },
    },
    effect: (fn) => { const dispose = fn(); disposers.push(dispose); return dispose },
  }

  mod.apply(ctx)
  const setList = (rows, phase = 'ready') => {
    const ids = rows.map(row => row.id)
    snapshot = { ids, byId: Object.fromEntries(rows.map(row => [row.id, row])), phase }
    for (const fn of [...subscribers]) fn()
  }
  const fire = (type) => { for (const { fn } of listeners.get(type) || []) fn() }

  return {
    shown, permissionCalls, events, dictionaries, setList, fire, current,
    subscribers, disposers, win: sandbox.window,
  }
}

const row = (over = {}) => ({ id: 's1', displayTitle: 'Правка регламента', running: true, ...over })

test('остановка сессии даёт системное уведомление', () => {
  const h = harness()
  h.setList([row()])
  assert.equal(h.shown.length, 0, 'на первом снимке уведомления нет')
  h.setList([row({ running: false })])
  assert.equal(h.shown.length, 1)
  assert.equal(h.shown[0].title, 'Сессия остановилась')
  assert.equal(h.shown[0].body, 'Правка регламента')
  assert.equal(h.shown[0].tag, 'dsh-session-s1', 'тег по сессии заменяет прошлое уведомление')
})

test('первый снимок не уведомляет о уже работающих и уже стоящих сессиях', () => {
  const h = harness()
  h.setList([row({ id: 'a', running: true }), row({ id: 'b', running: false })])
  assert.equal(h.shown.length, 0)
  h.setList([row({ id: 'a', running: false }), row({ id: 'b', running: false })])
  assert.equal(h.shown.length, 1, 'уведомляет только переход running → остановка')
  assert.equal(h.shown[0].tag, 'dsh-session-a')
})

test('сессии подагентов не уведомляют', () => {
  const h = harness()
  h.setList([row({ id: 'sub', origin: 'subagent' })])
  h.setList([row({ id: 'sub', origin: 'subagent', running: false })])
  assert.equal(h.shown.length, 0)
})

test('повторная остановка той же сессии заменяет уведомление тем же тегом', () => {
  const h = harness()
  h.setList([row()])
  h.setList([row({ running: false })])
  h.setList([row({ running: true })])
  h.setList([row({ running: false })])
  assert.equal(h.shown.length, 2)
  assert.equal(h.shown[0].tag, h.shown[1].tag)
})

test('сессия, пропавшая из списка, забывается и не уведомляет при возврате', () => {
  const h = harness()
  h.setList([row()])
  h.setList([], 'ready')
  h.setList([row({ running: false })])
  assert.equal(h.shown.length, 0, 'после забвения первый снимок снова только запоминает состояние')
})

test('без разрешения уведомление не показывается и не роняет наблюдение', () => {
  const h = harness({ permission: 'denied' })
  h.setList([row()])
  h.setList([row({ running: false })])
  assert.equal(h.shown.length, 0)
  h.setList([row({ running: true })])
  h.setList([row({ running: false })])
  assert.equal(h.shown.length, 0, 'наблюдение продолжает работать без разрешения')
})

test('среда без Notification не роняет плагин', () => {
  const h = harness({ withNotifications: false })
  assert.doesNotThrow(() => {
    h.setList([row()])
    h.setList([row({ running: false })])
  })
  assert.equal(h.shown.length, 0)
})

test('разрешение запрашивается при загрузке, повтор — на первое действие', () => {
  const h = harness({ permission: 'default' })
  assert.deepEqual(h.permissionCalls, ['default'], 'первый запрос — при запуске плагина')
  assert.ok((h.events.filter(e => e[0] === 'add').map(e => e[1])).includes('pointerdown'), 'ждём первое действие автора')
  h.permissionCalls.length = 0
  h.current.permission = 'default'
  h.fire('pointerdown')
  assert.deepEqual(h.permissionCalls, ['default'], 'повтор на клик')
})

test('при выданном и при отозванном разрешении повтор не подписывается', () => {
  for (const permission of ['granted', 'denied']) {
    const h = harness({ permission })
    assert.deepEqual(h.permissionCalls, [], `при "${permission}" запрос не нужен`)
    assert.equal(h.events.length, 0, `при "${permission}" слушатели не ставятся`)
  }
})

test('клик по уведомлению возвращает фокус окну', () => {
  const h = harness()
  h.setList([row()])
  h.setList([row({ running: false })])
  h.shown[0].onclick()
  assert.ok(h.events.some(e => e[0] === 'focus'))
  assert.equal(h.shown[0].closed, true)
})

test('словари зарегистрированы, текст следует активному языку', () => {
  const h = harness()
  assert.ok(h.dictionaries.has('session-notifications'), 'словарь отдан сервису locale')
  assert.deepEqual(Object.keys(h.dictionaries.get('session-notifications')).sort(), ['en', 'ru'])
  h.setList([row()])
  h.setList([row({ running: false })])
  assert.equal(h.shown[0].title, 'Сессия остановилась')
  h.current.lang = 'en'
  h.setList([row({ running: true })])
  h.setList([row({ running: false })])
  assert.equal(h.shown[1].title, 'Session stopped', 'язык читается в момент показа')
})
