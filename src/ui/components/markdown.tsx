import { Fragment, type ReactNode, memo } from 'react'

/**
 * The small part of Markdown that agents use. It builds React elements only,
 * never HTML, so text from a source cannot become markup or run anything.
 */
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"])/g

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = []
  let from = 0
  for (const match of text.matchAll(INLINE)) {
    const [all, code, bold, label, target, bare] = match
    if (match.index > from) parts.push(text.slice(from, match.index))
    const key = match.index
    if (code) {
      parts.push(
        <code key={key} className="rounded-chip bg-line/50 px-1 py-0.5 font-mono text-[0.92em]">
          {code.slice(1, -1)}
        </code>,
      )
    } else if (bold) {
      parts.push(<strong key={key} className="font-semibold">{inline(bold.slice(2, -2))}</strong>)
    } else {
      parts.push(
        <a key={key} href={target ?? bare} target="_blank" rel="noreferrer" className="break-all">
          {label ?? bare}
        </a>,
      )
    }
    from = match.index + all.length
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts
}

const FENCE = /^\s*(`{3,}|~{3,})/
const HEADING = /^#{1,6}\s+(.*)$/
const BULLET = /^(\s*)[-*+]\s+(.*)$/
const NUMBER = /^(\s*)(\d+)[.)]\s+(.*)$/
const TABLE = /^\s*\|.*\|\s*$/

const Pre = ({ children }: { children: ReactNode }) => (
  <pre className="overflow-x-auto rounded-control border border-line bg-ground p-3 font-mono text-xs">{children}</pre>
)

function render({ text }: { text: string }) {
  const lines = text.replaceAll('\r\n', '\n').split('\n')
  const blocks: ReactNode[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length === 0) return
    const rows = paragraph
    paragraph = []
    blocks.push(
      <p key={blocks.length}>
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index > 0 ? <br /> : null}
            {inline(row)}
          </Fragment>
        ))}
      </p>,
    )
  }
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? ''
    const fence = FENCE.exec(line)?.[1]
    if (fence) {
      flush()
      const code: string[] = []
      for (at += 1; at < lines.length && !(lines[at] ?? '').trim().startsWith(fence); at += 1) code.push(lines[at] ?? '')
      blocks.push(<Pre key={blocks.length}>{code.join('\n')}</Pre>)
      continue
    }
    if (TABLE.test(line)) {
      flush()
      const rows = [line]
      while (TABLE.test(lines[at + 1] ?? '')) rows.push(lines[(at += 1)] ?? '')
      blocks.push(<Pre key={blocks.length}>{rows.join('\n')}</Pre>)
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      flush()
      blocks.push(<p key={blocks.length} className="pt-1 font-semibold">{inline(heading[1] ?? '')}</p>)
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush()
      blocks.push(<hr key={blocks.length} className="border-line" />)
      continue
    }
    const bullet = BULLET.exec(line)
    const numbered = bullet ? null : NUMBER.exec(line)
    const row = bullet ?? numbered
    if (row) {
      flush()
      const deep = (row[1] ?? '').length >= 2
      blocks.push(
        <div key={blocks.length} className={deep ? 'flex gap-2 pl-5' : 'flex gap-2'}>
          <span className="min-w-3 shrink-0 tabular-nums text-ink-soft">{numbered ? `${numbered[2]}.` : '•'}</span>
          <span className="min-w-0 flex-1">{inline(numbered ? (numbered[3] ?? '') : (bullet?.[2] ?? ''))}</span>
        </div>,
      )
      continue
    }
    if (line.trim() === '') flush()
    else paragraph.push(line)
  }
  flush()
  return <div className="space-y-2 break-words text-base">{blocks}</div>
}

/** Text that did not change is not read again while an answer grows below it. */
export const Markdown = memo(render)
