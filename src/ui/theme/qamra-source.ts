import { defineTheme } from '@astryxdesign/core/theme'
import { neutralTheme } from '@astryxdesign/theme-neutral'

/** A restrained neutral canvas with Qamra's existing teal identity. */
export const qamraTheme = defineTheme({
  name: 'qamra',
  extends: neutralTheme,
  tokens: {
    '--color-accent': ['#24665d', '#8cd2c2'],
    '--color-on-accent': ['#ffffff', '#162a26'],
  },
})
