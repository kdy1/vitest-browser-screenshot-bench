import { test } from 'vitest'
import { fullPage, assertScreenshot, mount } from './pages.js'

const COUNT = 12

for (let i = 0; i < COUNT; i++) {
  const name = `fullPage-${String(i).padStart(2, '0')}`
  test(name, async () => {
    const node = mount(fullPage(3000 + i))
    await assertScreenshot(node, name)
  })
}
