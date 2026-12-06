import { Fragment, type ReactNode } from 'react'
import { openExternalUrl } from '../../bridge/hostBridge'

interface MarkdownNotesProps {
  markdown: string
  className?: string
  emptyText?: string
}

const INLINE_TOKEN_SOURCE =
  '(`[^`\\n]+`)|(\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+)\\))|(https?:\\/\\/[^\\s<>()]+)|(\\*\\*([^*\\n]+)\\*\\*)|(__([^_\\n]+)__)|(~~([^~\\n]+)~~)|(\\*([^*\\n]+)\\*)'

const MAX_INLINE_DEPTH = 4

function trimTrailingUrlPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw
  let trailing = ''
  while (url.length > 0 && /[.,;:!?)]$/.test(url)) {
    const last = url[url.length - 1]
    if (last === ')' && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) {
      break
    }
    url = url.slice(0, -1)
    trailing = last + trailing
  }
  return { url, trailing }
}

function formatBareUrlLabel(url: string): string {
  const compareMatch = /^https?:\/\/github\.com\/[^/]+\/[^/]+\/compare\/([^\s?#]+)/i.exec(url)
  if (compareMatch) return compareMatch[1]

  const commitMatch = /^https?:\/\/github\.com\/[^/]+\/[^/]+\/commit\/([0-9a-f]{7,40})/i.exec(url)
  if (commitMatch) return commitMatch[1].slice(0, 7)

  const prIssueMatch = /^https?:\/\/github\.com\/[^/]+\/[^/]+\/(?:pull|issues)\/(\d+)/i.exec(url)
  if (prIssueMatch) return `#${prIssueMatch[1]}`

  return url.replace(/^https?:\/\//i, '')
}

function isCommitUrl(url: string): boolean {
  return /^https?:\/\/github\.com\/[^/]+\/[^/]+\/commit\/[0-9a-f]{7,40}/i.test(url)
}

function renderInline(text: string, keyPrefix: string, depth = 0): ReactNode[] {
  if (!text || depth >= MAX_INLINE_DEPTH) return [text]

  const out: ReactNode[] = []
  const re = new RegExp(INLINE_TOKEN_SOURCE, 'g')
  let lastIndex = 0
  let tokenIdx = 0
  let match: RegExpExecArray | null

  while ((match = re.exec(text)) !== null) {
    if (match[0].length === 0) {
      re.lastIndex++
      continue
    }

    if (match.index > lastIndex) {
      out.push(text.slice(lastIndex, match.index))
    }

    const key = `${keyPrefix}-${tokenIdx++}`
    if (match[1]) {
      out.push(
        <code key={key} className="md-inline-code">
          {match[1].slice(1, -1)}
        </code>,
      )
    } else if (match[2] && match[3] && match[4]) {
      const label = match[3]
      const href = match[4]
      out.push(
        <button
          key={key}
          type="button"
          className="md-inline-link"
          title={href}
          onClick={() => openExternalUrl(href)}
        >
          {label}
        </button>,
      )
    } else if (match[5]) {
      const { url, trailing } = trimTrailingUrlPunctuation(match[5])
      const label = formatBareUrlLabel(url)
      out.push(
        <Fragment key={key}>
          <button
            type="button"
            className={`md-inline-link${isCommitUrl(url) ? ' md-inline-link--mono' : ''}`}
            title={url}
            onClick={() => openExternalUrl(url)}
          >
            {label}
          </button>
          {trailing}
        </Fragment>,
      )
    } else if (match[6] && match[7]) {
      out.push(<strong key={key}>{renderInline(match[7], key, depth + 1)}</strong>)
    } else if (match[8] && match[9]) {
      out.push(<strong key={key}>{renderInline(match[9], key, depth + 1)}</strong>)
    } else if (match[10] && match[11]) {
      out.push(<del key={key}>{renderInline(match[11], key, depth + 1)}</del>)
    } else if (match[12] && match[13]) {
      out.push(<em key={key}>{renderInline(match[13], key, depth + 1)}</em>)
    }

    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    out.push(text.slice(lastIndex))
  }

  return out
}

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'code'; lang: string; content: string }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'quote'; lines: string[] }
  | { type: 'hr' }
  | { type: 'paragraph'; lines: string[] }

function parseBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i++
      continue
    }

    const fenceMatch = /^```([^\n]*)$/.exec(trimmed)
    if (fenceMatch) {
      const lang = (fenceMatch[1] ?? '').trim()
      const codeLines: string[] = []
      i++
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      blocks.push({ type: 'code', lang, content: codeLines.join('\n') })
      continue
    }

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' })
      i++
      continue
    }

    const headingMatch = /^(#{1,4})\s+(.+?)\s*#*$/.exec(trimmed)
    if (headingMatch) {
      blocks.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2] })
      i++
      continue
    }

    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      blocks.push({ type: 'quote', lines: quoteLines })
      continue
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length) {
        const cur = lines[i].trim()
        const m = /^[-*+]\s+(.*)$/.exec(cur)
        if (!m) break
        items.push(m[1])
        i++
      }
      blocks.push({ type: 'ul', items })
      continue
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length) {
        const cur = lines[i].trim()
        const m = /^\d+[.)]\s+(.*)$/.exec(cur)
        if (!m) break
        items.push(m[1])
        i++
      }
      blocks.push({ type: 'ol', items })
      continue
    }

    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i].trim()
      if (
        !cur ||
        /^```/.test(cur) ||
        /^#{1,4}\s+/.test(cur) ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+[.)]\s+/.test(cur) ||
        /^>\s?/.test(cur) ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(cur)
      ) {
        break
      }
      paraLines.push(cur)
      i++
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', lines: paraLines })
    } else {
      // Defensive guarantee: always consume at least one line so parseBlocks can never stall
      blocks.push({ type: 'paragraph', lines: [trimmed] })
      i++
    }
  }

  return blocks
}

export function MarkdownNotes({ markdown, className, emptyText }: MarkdownNotesProps) {
  const trimmed = markdown.trim()
  if (!trimmed) {
    return emptyText ? <p className="md-notes-empty">{emptyText}</p> : null
  }

  const blocks = parseBlocks(trimmed)

  return (
    <div className={`md-notes${className ? ` ${className}` : ''}`}>
      {blocks.map((block, idx) => {
        const key = `b-${idx}`
        switch (block.type) {
          case 'heading': {
            const levelClass = `md-notes-h md-notes-h--${Math.min(4, Math.max(1, block.level))}`
            return (
              <div key={key} className={levelClass} role="heading" aria-level={block.level + 2}>
                {renderInline(block.text, key)}
              </div>
            )
          }
          case 'code':
            return (
              <pre key={key} className="md-notes-codeblock">
                <code>{block.content}</code>
              </pre>
            )
          case 'ul':
            return (
              <ul key={key} className="md-notes-list">
                {block.items.map((item, li) => (
                  <li key={`${key}-${li}`}>{renderInline(item, `${key}-${li}`)}</li>
                ))}
              </ul>
            )
          case 'ol':
            return (
              <ol key={key} className="md-notes-list md-notes-list--ordered">
                {block.items.map((item, li) => (
                  <li key={`${key}-${li}`}>{renderInline(item, `${key}-${li}`)}</li>
                ))}
              </ol>
            )
          case 'quote':
            return (
              <blockquote key={key} className="md-notes-quote">
                {block.lines.map((line, qi) => (
                  <Fragment key={`${key}-${qi}`}>
                    {qi > 0 && <br />}
                    {renderInline(line, `${key}-${qi}`)}
                  </Fragment>
                ))}
              </blockquote>
            )
          case 'hr':
            return <hr key={key} className="md-notes-hr" />
          case 'paragraph':
            return (
              <p key={key} className="md-notes-p">
                {block.lines.map((line, pi) => (
                  <Fragment key={`${key}-${pi}`}>
                    {pi > 0 && <br />}
                    {renderInline(line, `${key}-${pi}`)}
                  </Fragment>
                ))}
              </p>
            )
        }
      })}
    </div>
  )
}
