// Манифест, слой и ресурсы бандла: без запуска dsh и без браузера.
// Проверяем то, от чего зависит установка: имена файлов, форму dsh.client,
// строку в patch-слое и наличие локалей с существующими страницами описания.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

test('манифест: бандл, браузерная часть и ресурсы', () => {
  assert.equal(pkg.name, 'dsh-session-notifications')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web', 'уведомления бывают только в браузерном профиле')
  assert.equal(pkg.dsh.client.immediately, true, 'наблюдатель должен подниматься на загрузке страницы')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.match(pkg.engines.dsh, /0\.2\.2-rc\.5/)
})

test('файлы пакета объявлены в files и существуют', () => {
  // Локальная установка линкует каталог, поэтому files не фильтрует; проверяем,
  // что перечислено именно то, что нужно для работы и для карточки бандла.
  const globs = pkg.files
  const covers = (rel) => globs.some((g) => {
    if (g === rel) return true
    if (!g.includes('*')) return rel.startsWith(g + '/') // "docs" покрывает "docs/…"
    const prefix = g.slice(0, g.indexOf('*'))
    return rel.startsWith(prefix)
  })
  for (const rel of ['index.js', 'client.js', 'cordis.patch.yml', 'locale/en.json', 'locale/ru.json', 'docs/DETAIL.md', 'docs/DETAIL.ru.md', 'docs/preview.svg', 'icon.svg', 'README.md']) {
    assert.ok(fs.existsSync(path.join(root, rel)), `${rel} существует`)
    assert.ok(covers(rel), `${rel} объявлен в files`)
  }
})

test('слой профиля: одна строка плагина', () => {
  // Разбираем слой как текст: yaml-разборщик здесь был бы лишней зависимостью,
  // а слой намеренно состоит из одной записи insert.
  const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  const lines = patch.split('\n').map((line) => line.trim()).filter((line) => line.length > 0 && !line.startsWith('#'))
  assert.deepEqual(lines, [
    '- insert:',
    '- id: dsh-session-notifications',
    "name: 'dsh-session-notifications'",
  ], 'слой — одна запись insert с одной строкой плагина')
})

test('локали: название, описание и существующая страница описания', () => {
  for (const [locale, detail] of [['en.json', 'docs/DETAIL.md'], ['ru.json', 'docs/DETAIL.ru.md']]) {
    const dict = JSON.parse(fs.readFileSync(path.join(root, 'locale', locale), 'utf8'))
    assert.ok(dict.meta.title.length > 0, `${locale}: название`)
    assert.ok(dict.meta.description.length > 0, `${locale}: описание`)
    assert.equal(dict.meta.detail, detail)
    assert.ok(fs.existsSync(path.join(root, detail)), `${locale}: файл ${detail} существует`)
  }
})

test('иконка и картинка описания — самодостаточный SVG нужного размера', () => {
  const icon = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8')
  assert.match(icon, /viewBox="0 0 36 36"/, 'иконка рисуется в 36×36')
  const preview = fs.readFileSync(path.join(root, 'docs/preview.svg'), 'utf8')
  assert.match(preview, /width="640" height="300" viewBox="0 0 640 300"/, 'картинка описания — 640×300')
  for (const [name, svg] of [['icon.svg', icon], ['preview.svg', preview]]) {
    assert.doesNotMatch(svg, /<script|<style|<foreignObject|<image|xlink:href|on\w+=/, `${name}: без скриптов, стилей и внешних ресурсов`)
  }
})
