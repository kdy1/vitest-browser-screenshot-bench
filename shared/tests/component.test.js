import { test } from 'vitest'
import { component, assertScreenshot, mount } from './pages.js'

const COUNT = 30

for (let i = 0; i < COUNT; i++) {
  const name = `component-${String(i).padStart(2, '0')}`
  test(name, async () => {
    const node = mount(component(1000 + i))
    await assertScreenshot(node, name)
  })
}
