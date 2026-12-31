import { defineTheme } from '@astryxdesign/core/theme'
import { neutralTheme } from '@astryxdesign/theme-neutral'

// Apple devices show the real San Francisco. `--font-ui` in styles.css names the same stack.
const FONT = 'var(--font-ui, "Inter Variable", sans-serif)'
const FONTS = { '--font-family-body': FONT, '--font-family-heading': FONT }
const TITLES = { '--text-heading-1-size': '1.75rem', '--text-heading-2-size': '1.1875rem', '--text-heading-3-size': '1rem', '--text-label-size': '0.875rem' }

/**
 * Graphite neutrals and one blue. The values are the sRGB forms of the OKLCH tokens in
 * styles.css, so Astryx controls and Qamra surfaces are one material.
 */
export const qamraTheme = defineTheme({
  name: 'qamra',
  extends: neutralTheme,
  // One scale with styles.css: 13, 14, 16. The same under a finger, so nothing grows out of place.
  // Controls are 14 and titles are 16, so the work reads louder than the buttons around it.
  typography: { scale: { base: 16, ratio: 1.125 } },
  adaptations: { rules: [{ when: { pointer: 'coarse', width: { below: 'lg' } }, value: { typography: { scale: { base: 16, ratio: 1.125 } }, tokens: { ...FONTS, ...TITLES } } }] },
  tokens: {
    ...FONTS,
    '--color-accent': ['#076be3', '#116fe8'],
    '--color-on-accent': ['#ffffff', '#ffffff'],
    '--color-text-accent': ['#0462d3', '#71b1fe'],
    '--color-icon-accent': ['#0462d3', '#71b1fe'],
    '--color-background-body': ['#fbfbfc', '#0e0f11'],
    '--color-background-surface': ['#ffffff', '#18191b'],
    '--color-background-card': ['#ffffff', '#18191b'],
    '--color-background-popover': ['#ffffff', '#222427'],
    '--color-background-muted': ['#ebecee', '#222427'],
    '--color-text-primary': ['#1a1b1c', '#f3f3f5'],
    '--color-text-secondary': ['#56585c', '#a7a9ae'],
    '--color-icon-primary': ['#1a1b1c', '#f3f3f5'],
    '--color-icon-secondary': ['#56585c', '#a7a9ae'],
    '--color-border': ['#dddee0', '#2b2d30'],
    '--color-border-emphasized': ['#afb1b4', '#4d5054'],
    '--color-border-control': ['#8a8c90', '#696c71'],
    // The page title leads. Section titles only name what follows.
    ...TITLES,
  },
  components: {
    // White on blue has little contrast to spare, so a primary button darkens under the pointer in both themes.
    button: { 'variant:primary': { '--color-overlay-hover': '#0000001a', '--color-overlay-pressed': '#00000033' } },
  },
})
