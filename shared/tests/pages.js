// Deterministic pages for the screenshot benchmark. Each function renders
// one page from a seed: text, flex and grid layout, CSS gradients, SVG, and
// canvas "photos" with noise.
import { commands } from 'vitest/browser'
import { expect, inject } from 'vitest'

const WORDS = (
  'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor '
  + 'incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud '
  + 'exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure '
  + 'in reprehenderit voluptate velit esse cillum fugiat nulla pariatur excepteur sint '
  + 'occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est'
).split(' ')

function rng(seed) {
  let a = (seed * 0x9E3779B1) >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function words(r, n) {
  const out = []
  for (let i = 0; i < n; i++) {
    out.push(WORDS[Math.floor(r() * WORDS.length)])
  }
  const s = out.join(' ')
  return s[0].toUpperCase() + s.slice(1)
}

function hue(r) {
  return Math.floor(r() * 360)
}

function el(tag, style, children = []) {
  const node = document.createElement(tag)
  if (style) {
    node.setAttribute('style', style)
  }
  for (const child of [].concat(children)) {
    node.append(child)
  }
  return node
}

// A canvas with a gradient sky, soft shapes, and per-pixel noise, like a
// small photo. Photos make PNG files hard to compress.
function photo(r, width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.style.display = 'block'
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  const ctx = canvas.getContext('2d')
  const h = hue(r)
  const sky = ctx.createLinearGradient(0, 0, 0, height)
  sky.addColorStop(0, `hsl(${h} 70% 75%)`)
  sky.addColorStop(1, `hsl(${(h + 40) % 360} 60% 35%)`)
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, width, height)
  for (let i = 0; i < 12; i++) {
    ctx.beginPath()
    ctx.fillStyle = `hsl(${hue(r)} 65% ${30 + Math.floor(r() * 50)}% / 0.45)`
    ctx.arc(r() * width, r() * height, (0.05 + r() * 0.25) * Math.min(width, height), 0, Math.PI * 2)
    ctx.fill()
  }
  const image = ctx.getImageData(0, 0, width, height)
  const data = image.data
  for (let i = 0; i < data.length; i += 4) {
    const n = Math.floor(r() * 24) - 12
    data[i] += n
    data[i + 1] += n
    data[i + 2] += n
  }
  ctx.putImageData(image, 0, 0)
  return canvas
}

function chart(r, width, height) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  for (let s = 0; s < 3; s++) {
    let d = ''
    let y = height * (0.3 + r() * 0.4)
    for (let x = 0; x <= width; x += width / 24) {
      y = Math.min(height - 4, Math.max(4, y + (r() - 0.5) * height * 0.2))
      d += `${d ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
    }
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', d)
    path.setAttribute('fill', 'none')
    path.setAttribute('stroke', `hsl(${hue(r)} 70% 45%)`)
    path.setAttribute('stroke-width', '2.5')
    svg.append(path)
  }
  return svg
}

const BASE = 'box-sizing:border-box;overflow:hidden;font-family:sans-serif;color:#1d2330;'

// About 400 x 300: a card component.
export function component(seed) {
  const r = rng(seed)
  const h = hue(r)
  const avatar = photo(r, 56, 56)
  avatar.style.borderRadius = '50%'
  return el('div', `${BASE}width:400px;height:300px;padding:20px;border-radius:16px;`
    + `background:linear-gradient(135deg,hsl(${h} 80% 97%),hsl(${(h + 60) % 360} 70% 88%));`
    + 'box-shadow:0 8px 24px rgb(0 0 0 / 0.18);border:1px solid rgb(0 0 0 / 0.08);', [
    el('div', 'display:flex;gap:14px;align-items:center;', [
      avatar,
      el('div', '', [
        el('div', 'font-size:18px;font-weight:700;', words(r, 3)),
        el('div', 'font-size:13px;color:#5b6475;', words(r, 5)),
      ]),
      el('span', `margin-left:auto;padding:3px 10px;border-radius:999px;font-size:12px;color:white;background:hsl(${h} 70% 45%);`, words(r, 1)),
    ]),
    el('p', 'font-size:14px;line-height:1.45;margin:16px 0;', words(r, 28)),
    el('div', 'height:10px;border-radius:5px;background:#e5e8ef;', [
      el('div', `height:100%;width:${20 + Math.floor(r() * 75)}%;border-radius:5px;background:linear-gradient(90deg,hsl(${h} 80% 55%),hsl(${(h + 90) % 360} 80% 55%));`),
    ]),
    el('div', 'display:flex;gap:10px;margin-top:22px;', [
      el('button', `font:600 14px sans-serif;padding:9px 18px;border:0;border-radius:8px;color:white;background:hsl(${h} 70% 45%);`, words(r, 1)),
      el('button', 'font:600 14px sans-serif;padding:9px 18px;border:1px solid #c4cad6;border-radius:8px;background:white;', words(r, 2)),
    ]),
  ])
}

// 1280 x 720: a dashboard that fills the viewport.
export function viewport(seed) {
  const r = rng(seed)
  const h = hue(r)
  const nav = el('div', `display:flex;align-items:center;gap:24px;height:56px;padding:0 24px;color:white;background:linear-gradient(90deg,hsl(${h} 60% 30%),hsl(${(h + 40) % 360} 60% 45%));`, [
    el('strong', 'font-size:20px;', words(r, 2)),
    ...Array.from({ length: 5 }, () => el('span', 'font-size:14px;opacity:0.85;', words(r, 1))),
  ])
  const side = el('div', 'width:220px;padding:16px;background:#f3f5f9;border-right:1px solid #dde1ea;', Array.from({ length: 14 }, (_, i) =>
    el('div', `padding:8px 10px;margin-bottom:4px;border-radius:6px;font-size:14px;${i === 2 ? `background:hsl(${h} 70% 90%);font-weight:600;` : ''}`, words(r, 2))))
  const cards = Array.from({ length: 6 }, () => el('div', 'padding:14px;border-radius:10px;background:white;box-shadow:0 1px 4px rgb(0 0 0 / 0.12);', [
    el('div', 'font-size:12px;color:#6b7385;text-transform:uppercase;letter-spacing:0.06em;', words(r, 2)),
    el('div', 'font-size:28px;font-weight:700;margin:6px 0;', `${Math.floor(r() * 90000).toLocaleString('en-US')}`),
    el('div', `font-size:12px;color:hsl(${r() > 0.5 ? 140 : 0} 60% 38%);`, `${(r() * 20 - 10).toFixed(1)}% ${words(r, 3)}`),
  ]))
  const rows = Array.from({ length: 6 }, (_, i) => el('tr', i % 2 ? 'background:#f7f8fb;' : '', Array.from({ length: 4 }, (_, j) =>
    el('td', 'padding:6px 10px;font-size:13px;border-bottom:1px solid #e6e9f0;', j === 3 ? `$${(r() * 1000).toFixed(2)}` : words(r, j === 0 ? 3 : 1)))))
  const main = el('div', 'flex:1;padding:20px;display:grid;grid-template-columns:repeat(3,1fr);grid-auto-rows:min-content;gap:16px;background:#eef1f6;', [
    ...cards,
    el('div', 'grid-column:span 2;padding:12px;border-radius:10px;background:white;', [chart(r, 640, 200)]),
    el('div', 'border-radius:10px;overflow:hidden;', [photo(r, 320, 224)]),
    el('table', 'grid-column:span 3;border-collapse:collapse;background:white;', rows),
  ])
  return el('div', `${BASE}width:1280px;height:720px;background:white;`, [
    nav,
    el('div', 'display:flex;height:664px;', [side, main]),
  ])
}

// 1920 x 3000: a long landing page.
export function fullPage(seed) {
  const r = rng(seed)
  const h = hue(r)
  const section = (title, children) => el('section', 'padding:56px 120px;', [
    el('h2', 'font:700 36px serif;margin:0 0 24px;', title),
    ...children,
  ])
  return el('div', `${BASE}width:1920px;height:3000px;background:white;`, [
    el('header', `height:620px;padding:120px;color:white;background:radial-gradient(circle at 75% 30%,hsl(${(h + 180) % 360} 80% 60% / 0.7),transparent 45%),linear-gradient(160deg,hsl(${h} 70% 25%),hsl(${(h + 50) % 360} 70% 50%));`, [
      el('h1', 'font:800 72px sans-serif;margin:0 0 24px;max-width:1200px;', words(r, 7)),
      el('p', 'font-size:24px;line-height:1.5;max-width:900px;opacity:0.9;', words(r, 40)),
      el('div', 'display:flex;gap:16px;margin-top:32px;', [
        el('span', 'padding:16px 32px;border-radius:12px;background:white;color:#111;font-weight:700;font-size:20px;', words(r, 2)),
        el('span', 'padding:16px 32px;border-radius:12px;border:2px solid white;font-weight:700;font-size:20px;', words(r, 2)),
      ]),
    ]),
    section(words(r, 4), [
      el('div', 'display:grid;grid-template-columns:repeat(3,1fr);gap:32px;', Array.from({ length: 6 }, () => el('div', 'border-radius:14px;overflow:hidden;box-shadow:0 4px 16px rgb(0 0 0 / 0.15);', [
        photo(r, 534, 250),
        el('div', 'padding:16px 20px;', [
          el('h3', 'margin:0 0 8px;font-size:22px;', words(r, 3)),
          el('p', 'margin:0;font-size:15px;line-height:1.5;color:#4a5263;', words(r, 30)),
        ]),
      ]))),
    ]),
    section(words(r, 3), [
      el('div', 'columns:3;column-gap:48px;font:17px/1.6 serif;', Array.from({ length: 9 }, () => el('p', 'margin:0 0 16px;', words(r, 45)))),
    ]),
    el('div', `display:flex;gap:16px;padding:0 120px;`, Array.from({ length: 4 }, () => photo(r, 408, 260))),
    section(words(r, 2), [
      el('div', 'display:grid;grid-template-columns:repeat(4,1fr);gap:24px;', Array.from({ length: 4 }, (_, i) => el('div', `padding:28px;border-radius:14px;border:2px solid ${i === 1 ? `hsl(${h} 70% 50%)` : '#dfe3eb'};background:linear-gradient(180deg,white,hsl(${h} 60% 97%));`, [
        el('div', 'font-size:20px;font-weight:700;', words(r, 1)),
        el('div', 'font-size:44px;font-weight:800;margin:12px 0;', `$${(i + 1) * 9}`),
        ...Array.from({ length: 4 }, () => el('div', 'font-size:15px;padding:6px 0;border-top:1px solid #e6e9f0;', words(r, 4))),
      ]))),
    ]),
    el('footer', `height:240px;padding:48px 120px;color:#c9cfdb;background:hsl(${h} 25% 14%);display:grid;grid-template-columns:repeat(5,1fr);gap:24px;`, Array.from({ length: 5 }, () => el('div', 'font-size:14px;line-height:2;', [
      el('div', 'color:white;font-weight:700;', words(r, 1)),
      ...Array.from({ length: 4 }, () => el('div', '', words(r, 2))),
    ]))),
  ])
}

export function mount(node) {
  document.body.style.margin = '0'
  document.body.replaceChildren(node)
  return node
}

// Asserts a screenshot. In the mismatch scenario the reference differs, so
// the assertion must fail with a screenshot mismatch. The message goes to
// outcomes.ndjson, so that the correctness check can compare the projects.
export async function assertScreenshot(node, name) {
  const assertion = expect.element(node).toMatchScreenshot(name)
  if (inject('scenario') !== 'mismatch') {
    await assertion
    return
  }
  let error = null
  try {
    await assertion
  } catch (e) {
    error = e
  }
  if (error === null) {
    throw new Error(`${name}: the screenshot matched the changed reference`)
  }
  if (!String(error.message).includes('Screenshot does not match the stored reference')) {
    throw error
  }
  await commands.recordOutcome(name, error.message)
}
