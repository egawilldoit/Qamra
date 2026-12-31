import { defineTheme } from '@astryxdesign/core/theme'
import { neutralTheme } from '@astryxdesign/theme-neutral'

/**
 * Qamra's teal identity on neutrals tinted towards the same hue. The neutral values
 * are the sRGB forms of the OKLCH tokens in styles.css, so Astryx controls and
 * Qamra surfaces are one material instead of a warm grey on a cool page.
 */
export const qamraTheme = defineTheme({
  name: 'qamra',
  extends: neutralTheme,
  tokens: {
    '--color-accent': ['#24665d', '#8cd2c2'],
    '--color-on-accent': ['#ffffff', '#162a26'],
    '--color-background-body': ['#f7fbfb', '#0c1415'],
    '--color-background-surface': ['#ffffff', '#141d1e'],
    '--color-background-card': ['#ffffff', '#141d1e'],
    '--color-background-popover': ['#ffffff', '#1c2526'],
    '--color-background-muted': ['#e8eeef', '#1c2526'],
    '--color-text-primary': ['#0e1b1c', '#e5eded'],
    '--color-text-secondary': ['#495556', '#99a4a5'],
    '--color-icon-primary': ['#0e1b1c', '#e5eded'],
    '--color-icon-secondary': ['#495556', '#99a4a5'],
    '--color-border': ['#d0dada', '#252f30'],
    '--color-border-emphasized': ['#a5b1b1', '#414d4e'],
    '--color-border-control': ['#a5b1b1', '#4f5d5e'],
    // The page title leads. Section titles only name what follows.
    '--text-heading-2-size': '1.0625rem',
    '--text-heading-3-size': '0.9375rem',
  },
})
