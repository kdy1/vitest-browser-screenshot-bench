import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'
import { createConfig } from '../shared/config.mjs'

export default defineConfig(createConfig(import.meta.url, playwright))
