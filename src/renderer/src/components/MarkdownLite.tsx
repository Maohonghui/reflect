import type { ReactNode } from 'react'

function inlineText(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`/g
  let last = 0
  let match: RegExpExecArray | null
  let index = 0
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index))
    if (match[1] !== undefined) {
      nodes.push(<strong key={`${keyPrefix}-b-${index}`}>{match[1]}</strong>)
    } else if (match[2] !== undefined) {
      nodes.push(<code key={`${keyPrefix}-c-${index}`}>{match[2]}</code>)
    }
    last = match.index + match[0].length
    index += 1
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

/** A deliberately small, dependency-free Markdown renderer for chat bubbles. It never uses innerHTML. */
export function MarkdownLite({ text }: { text: string }): React.JSX.Element {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: React.JSX.Element[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index] ?? ''
    const trimmed = line.trim()
    if (!trimmed) {
      index += 1
      continue
    }
    if (/^#{1,4}\s/.test(trimmed)) {
      const level = Math.min(4, (trimmed.match(/^#+/) ?? [''])[0].length)
      const content = trimmed.replace(/^#{1,4}\s+/, '')
      const Tag = level <= 2 ? 'h3' : level === 3 ? 'h4' : 'h5'
      blocks.push(<Tag key={`h-${index}`}>{inlineText(content, `h-${index}`)}</Tag>)
      index += 1
      continue
    }
    if (trimmed.startsWith('>')) {
      const quoted: string[] = []
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('>')) {
        quoted.push((lines[index] ?? '').trim().replace(/^>\s?/, ''))
        index += 1
      }
      blocks.push(<blockquote key={`q-${index}`}>{inlineText(quoted.join(' '), `q-${index}`)}</blockquote>)
      continue
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = []
      while (index < lines.length && /^[-*]\s+/.test((lines[index] ?? '').trim())) {
        items.push((lines[index] ?? '').trim().replace(/^[-*]\s+/, ''))
        index += 1
      }
      blocks.push(<ul key={`ul-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{inlineText(item, `ul-${index}-${itemIndex}`)}</li>)}</ul>)
      continue
    }
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = []
      while (index < lines.length && /^\d+[.)]\s+/.test((lines[index] ?? '').trim())) {
        items.push((lines[index] ?? '').trim().replace(/^\d+[.)]\s+/, ''))
        index += 1
      }
      blocks.push(<ol key={`ol-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{inlineText(item, `ol-${index}-${itemIndex}`)}</li>)}</ol>)
      continue
    }
    if (/^-{3,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${index}`} />)
      index += 1
      continue
    }
    const paragraph: string[] = [trimmed]
    index += 1
    while (index < lines.length) {
      const next = (lines[index] ?? '').trim()
      if (!next || /^#{1,4}\s/.test(next) || next.startsWith('>') || /^[-*]\s+/.test(next) || /^\d+[.)]\s+/.test(next) || /^-{3,}$/.test(next)) break
      paragraph.push(next)
      index += 1
    }
    blocks.push(<p key={`p-${index}`}>{inlineText(paragraph.join(' '), `p-${index}`)}</p>)
  }
  return <div className="markdown-lite">{blocks}</div>
}
