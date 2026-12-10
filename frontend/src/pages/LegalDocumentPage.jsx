import { Link } from 'react-router-dom'
import Navbar from '../components/Navbar.jsx'
import Footer from '../components/Footer.jsx'
import amlPolicy from '../legal/aml-policy.md?raw'
import cookiePolicy from '../legal/cookie-policy.md?raw'
import privacyPolicy from '../legal/privacy-policy.md?raw'
import termsAndConditions from '../legal/terms-and-conditions.md?raw'
import styles from './LegalDocumentPage.module.css'

const documents = {
  terms: {
    title: 'Terms & Conditions',
    dateLabel: 'Effective date',
    date: 'November 17, 2026',
    organization: 'Surf Financial',
    website: 'https://surf.cards',
    email: 'support@surf.cards',
    content: termsAndConditions,
  },
  aml: {
    title: 'Anti-Money Laundering (AML) & Customer Verification Policy',
    dateLabel: 'Last updated',
    date: 'November 17, 2026',
    content: amlPolicy,
  },
  cookies: {
    title: 'Cookie Policy',
    dateLabel: 'Last updated',
    date: 'November 17, 2026',
    content: cookiePolicy,
  },
  privacy: {
    title: 'Privacy Policy',
    dateLabel: 'Last updated',
    date: 'November 17, 2026',
    content: privacyPolicy,
  },
}

function slugify(value) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

function parseMarkdown(markdown) {
  const blocks = []
  let paragraph = []
  let list = null

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: 'p', text: paragraph.join(' ').trim() })
      paragraph = []
    }
  }

  const flushList = () => {
    if (list) {
      blocks.push(list)
      list = null
    }
  }

  for (const rawLine of markdown.replace(/\r/g, '').split('\n')) {
    const line = rawLine.trim()
    if (!line) {
      flushParagraph()
      flushList()
      continue
    }

    const heading = line.match(/^(#{2,3})\s+(.+)$/)
    if (heading) {
      flushParagraph()
      flushList()
      blocks.push({ type: heading[1].length === 2 ? 'h2' : 'h3', text: heading[2] })
      continue
    }

    const unorderedItem = line.match(/^[-*]\s+(.+)$/)
    const orderedItem = line.match(/^\d+\.\s+(.+)$/)
    const item = unorderedItem || orderedItem
    if (item) {
      flushParagraph()
      const type = orderedItem ? 'ol' : 'ul'
      if (!list || list.type !== type) {
        flushList()
        list = { type, items: [] }
      }
      list.items.push(item[1])
      continue
    }

    flushList()
    paragraph.push(line)
  }

  flushParagraph()
  flushList()
  return blocks
}

function renderInline(text) {
  const pattern = /(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*)/g
  const parts = text.split(pattern).filter(Boolean)

  return parts.map((part, index) => {
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
    if (link) {
      const [, label, href] = link
      if (href.startsWith('/')) {
        return <Link to={href} key={`${href}-${index}`}>{label}</Link>
      }
      return <a href={href} key={`${href}-${index}`}>{label}</a>
    }

    const strong = part.match(/^\*\*(.+)\*\*$/)
    if (strong) return <strong key={`strong-${index}`}>{strong[1]}</strong>
    return part
  })
}

export default function LegalDocumentPage({ documentKey }) {
  const document = documents[documentKey]
  const blocks = parseMarkdown(document.content)
  const sections = blocks
    .filter((block) => block.type === 'h2')
    .map((block) => ({ ...block, id: slugify(block.text) }))

  return (
    <>
      <Navbar />
      <main className={styles.page}>
        <header className={styles.hero}>
          <div className={styles.hero__inner}>
            <p className={styles.eyebrow}>Legal</p>
            <h1 className={styles.title}>{document.title}</h1>
            <div className={styles.meta}>
              <span>{document.dateLabel}: {document.date}</span>
              {document.organization ? <span>{document.organization}</span> : null}
              {document.website ? <span>Website: <a href={document.website}>{document.website}</a></span> : null}
              {document.email ? <span>Customer Support: <a href={`mailto:${document.email}`}>{document.email}</a></span> : null}
            </div>
          </div>
        </header>

        <div className={styles.layout}>
          <aside className={styles.contents}>
            <nav className={styles.contents__sticky} aria-label="On this page">
              <h2 className={styles.contents__title}>On this page</h2>
              <ol className={styles.contents__list}>
                {sections.map((section) => (
                  <li key={section.id}>
                    <a href={`#${section.id}`}>{section.text}</a>
                  </li>
                ))}
              </ol>
            </nav>
          </aside>

          <article className={styles.article}>
            {blocks.map((block, index) => {
              if (block.type === 'h2') {
                const id = slugify(block.text)
                return <h2 className={styles.sectionTitle} id={id} key={`${id}-${index}`}>{renderInline(block.text)}</h2>
              }
              if (block.type === 'h3') {
                return <h3 className={styles.subTitle} key={`sub-${index}`}>{renderInline(block.text)}</h3>
              }
              if (block.type === 'ul' || block.type === 'ol') {
                const List = block.type
                return (
                  <List className={styles.list} key={`list-${index}`}>
                    {block.items.map((item, itemIndex) => <li key={`${index}-${itemIndex}`}>{renderInline(item)}</li>)}
                  </List>
                )
              }
              return <p className={styles.paragraph} key={`p-${index}`}>{renderInline(block.text)}</p>
            })}
          </article>
        </div>
      </main>
      <Footer />
    </>
  )
}
