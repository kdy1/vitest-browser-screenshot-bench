import { test } from 'vitest'
import { viewport, assertScreenshot, mount } from './pages.js'

const COUNT = 24

for (let i = 0; i < COUNT; i++) {
  const name = `viewport-${String(i).padStart(2, '0')}`
  test(name, async () => {
    const node = mount(viewport(2000 + i))
    await assertScreenshot(node, name)
  })
}
