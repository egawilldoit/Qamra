import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

const TREE_ROW = /^<(?:li [^>]*role="treeitem"|a [^>]*aria-labelledby="[^"]+" aria-describedby=)/

/**
 * Serious and critical WCAG A and AA findings. One check is skipped, for tree rows and their links only. It wants
 * all text inside a row in the row's name, also its description and the rows below it. The name is the row's own
 * visible title, and the description is announced apart, as the ARIA tree pattern asks.
 */
export async function severeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations
    .filter((found) => found.impact === 'serious' || found.impact === 'critical')
    .map(({ id, nodes }) => ({
      id,
      target: nodes
        .filter((node) => id !== 'label-content-name-mismatch' || !TREE_ROW.test(node.html))
        .slice(0, 3)
        .map((node) => node.target),
    }))
    .filter((found) => found.target.length > 0)
}
