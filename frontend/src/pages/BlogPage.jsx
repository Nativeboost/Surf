import { useEffect, useState } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import { CTASection } from '../components/HomeSections'
import journal from '../blog/journal.json'
import './BlogPage.css'

const topics = [
  'All stories',
  'Payments',
  'Stablecoins',
  'Banking',
  'Crypto',
  'AI',
]
const stories = new Map(journal.articles.map((a) => [a.slug, a]))
const directoryIcons = [
  'cursor',
  'google-ads',
  'atlassian',
  'spotify',
  'playstation',
]
const pathFor = (a) => '/blog/' + a.slug
const excerpt = (a) =>
  a.standfirst || journal.index.find((p) => p.items[0] === a.slug)?.lead || ''
function Pill({ children }) {
  return <span className="journal-pill">{children}</span>
}

function Card({ a, summary }) {
  return (
    <Link className="journal-card" reloadDocument to={pathFor(a)}>
      <img src={a.cover} alt="" loading="lazy" width="708" height="398" />
      <div>
        <Pill>
          {a.label} / {a.byline.split('·').at(-1).trim()}
        </Pill>
        <h3>{a.title}</h3>
        <p>{summary || excerpt(a)}</p>
        <b>Read story ↗</b>
      </div>
    </Link>
  )
}

function JournalIndex() {
  const [query] = useSearchParams()
  const topic =
    topics.find((t) => t.toLowerCase() === query.get('topic')) || topics[0]
  const filtered = journal.articles.filter((a) => a.category === topic)
  const all = topic === topics[0]
  const count = all
    ? journal.index.length
    : Math.max(1, Math.ceil(filtered.length / 6))
  const requested = Number(query.get('page'))
  const page =
    Number.isInteger(requested) && requested >= 1 && requested <= count
      ? requested
      : 1
  const entry = journal.index[page - 1]
  const selected = all
    ? entry.items.map((slug) => stories.get(slug))
    : filtered.slice((page - 1) * 6, page * 6)
  const [first, ...rest] = selected
  // Use the full-width story only when the two-column grid has an unpaired card.
  const last = all && rest.length % 2 === 1 && rest.at(-1)
  const grid = last ? rest.slice(0, -1) : rest
  const href = (t, n = 1) => {
    const params = new URLSearchParams()
    if (t !== topics[0]) params.set('topic', t.toLowerCase())
    if (n > 1) params.set('page', n)
    return '/blog' + (params.size ? '?' + params : '')
  }
  return (
    <main className="journal">
      <header>
        <h1>
          A smarter way
          <br />
          to pay and explore.
        </h1>
        <p>Fresh perspectives on cards, crypto and the way money moves.</p>
      </header>
      <nav className="journal-topics" aria-label="Journal topics">
        {topics.map((t) => (
          <Link
            key={t}
            aria-current={t === topic ? 'page' : undefined}
            to={href(t)}
          >
            {t}
          </Link>
        ))}
      </nav>
      {first && (
        <Link className="journal-feature" reloadDocument to={pathFor(first)}>
          <div>
            <Pill>Features</Pill>
            <h2>{first.title}</h2>
            <p>{all ? entry.lead : excerpt(first)}</p>
            <b>Read the story ↗</b>
          </div>
          <img src={first.cover} alt="" fetchPriority="high" />
        </Link>
      )}
      {grid.length > 0 && (
        <section>
          <h2 className="journal-subtitle">Latest stories</h2>
          <div className="journal-grid">
            {grid.map((a, i) => (
              <Card
                key={a.slug}
                a={a}
                summary={all ? entry.summaries[i] : undefined}
              />
            ))}
          </div>
        </section>
      )}
      {last && (
        <Link className="journal-explore" reloadDocument to={pathFor(last)}>
          <img src={last.cover} alt="" loading="lazy" />
          <div>
            <Pill>{last.label}</Pill>
            <h2>{last.title}</h2>
            <b>Explore the story ↗</b>
          </div>
        </Link>
      )}
      {count > 1 && (
        <nav className="journal-pagination" aria-label="Journal pages">
          {Array.from({ length: count }, (_, i) => (
            <Link
              key={i}
              to={href(topic, i + 1)}
              aria-current={page === i + 1 ? 'page' : undefined}
              aria-label={'Page ' + (i + 1)}
            >
              {i + 1}
            </Link>
          ))}
        </nav>
      )}
    </main>
  )
}

function Block({ block }) {
  if (block.type === 'screenshots')
    return (
      <div className="journal-screenshots">
        {block.images.map(({ src, alt, width, height, caption }) => (
          <figure key={src}>
            <img src={src} alt={alt} width={width} height={height} loading="lazy" />
            <figcaption>{caption}</figcaption>
          </figure>
        ))}
      </div>
    )
  if (block.type === 'emphasis')
    return <p>{block.text}<em>{block.em}</em></p>
  if (block.type === 'highlight')
    return <p>{block.text}<strong>{block.strong}</strong>{block.after}</p>
  if (block.type === 'product-link')
    return <p><a href="/">{block.label}</a>{block.after}</p>
  if (block.type === 'labelled-list')
    return (
      <ul>
        {block.items.map(([label, text]) => (
          <li key={label}><strong>{label}:</strong> {text}</li>
        ))}
      </ul>
    )
  if (block.type === 'quote')
    return (
      <blockquote>
        {block.text}
        <cite>{block.source}</cite>
      </blockquote>
    )
  if (block.type === 'table')
    return (
      <div className="journal-table">
        <table>
          <thead>
            <tr>
              {block.rows[0].map((c, i) => (
                <th scope="col" key={i}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.slice(1).map((row, i) => (
              <tr key={i}>
                {row.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  if (block.items) {
    const List = block.type === 'ol' ? 'ol' : 'ul'
    return (
      <List>
        {block.items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </List>
    )
  }
  return block.text
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((t, i) => <p key={i}>{t}</p>)
}
function Story({ a }) {
  const [copied, setCopied] = useState(false)
  const articleURL = 'https://surf.cards' + pathFor(a)
  const related = [
    ...journal.articles.filter((b) => b.category === a.category && b !== a),
    ...journal.articles.filter((b) => b.category !== a.category),
  ].slice(0, 2)
  return (
    <main className="journal journal-story">
      <header>
        <Link className="journal-back" reloadDocument to="/blog">
          ← All stories
        </Link>
        <Pill>
          {a.label} /{' '}
          {['WALLET GUIDES', 'SERVICES', 'TOP-UPS'].includes(a.label)
            ? 'Guide'
            : 'Explainer'}
        </Pill>
        <h1>{a.title}</h1>
        {a.standfirst && <p>{a.boldStandfirst ? <strong>{a.standfirst}</strong> : a.standfirst}</p>}
        <small>{a.byline}</small>
      </header>
      <img
        className="journal-cover"
        src={a.cover}
        alt=""
        fetchPriority="high"
      />
      <article>
        {a.notice && <aside>{a.notice}</aside>}
        {a.label === 'WALLET GUIDES' && !a.notice && (
          <aside>
            Wallet setup requires an eligible, issuer-enabled card. Surf pilot
            cards currently use test details.
          </aside>
        )}
        {a.sections.map((s, i) => (
          <section key={i}>
            {s.title && <h2>{s.title}</h2>}
            {s.type === 'walkthrough' && (
              <div className="journal-steps">
                {s.steps.map((step, j) => (
                  <figure key={step}>
                    <figcaption>
                      {j + 1}. {step}
                    </figcaption>
                    <img
                      loading="lazy"
                      alt={step}
                      src={
                        '/images/journal/' + s.family + '-' + (j + 1) + '.webp'
                      }
                    />
                  </figure>
                ))}
              </div>
            )}
            {s.type === 'directory' && (
              <div className="journal-directory">
                {s.items.map(([title, body], index) => (
                  <div key={title}>
                    <img
                      src={'/images/journal/' + directoryIcons[index] + '.svg'}
                      width="64"
                      height="64"
                      alt=""
                      loading="lazy"
                    />
                    <h3>{title}</h3>
                    <p>{body}</p>
                  </div>
                ))}
              </div>
            )}
            {s.blocks?.map((block, j) => (
              <Block key={j} block={block} />
            ))}
          </section>
        ))}
      </article>
      <div className="journal-share">
        <span>Share article</span>
        <a
          href={
            'https://www.linkedin.com/sharing/share-offsite/?url=' +
            encodeURIComponent(articleURL)
          }
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Share on LinkedIn"
        >
          LinkedIn
        </a>
        <a
          href={
            'https://twitter.com/intent/tweet?url=' +
            encodeURIComponent(articleURL) +
            '&text=' +
            encodeURIComponent(a.title)
          }
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Share on X"
        >
          X
        </a>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(window.location.href)
              setCopied(true)
            } catch {
              window.prompt('Copy article link', window.location.href)
            }
          }}
        >
          {copied ? 'Link copied' : 'Copy link'}
        </button>
      </div>
      <section>
        <h2 className="journal-subtitle">Related stories</h2>
        <div className="journal-grid">
          {related.map((b) => (
            <Card a={b} key={b.slug} />
          ))}
        </div>
      </section>
    </main>
  )
}
export default function BlogPage() {
  const { slug } = useParams(),
    a = stories.get(slug),
    loc = useLocation()
  useEffect(() => {
    document.title =
      (a?.title || (slug ? 'Story not found' : 'Blog')) + ' | Surf Card'
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [a, slug, loc.search])
  return (
    <>
      <Navbar showAbout />
      {a ? (
        <Story key={slug} a={a} />
      ) : slug ? (
        <main className="journal">
          <h1>Story not found</h1>
          <Link to="/blog">Back to the journal</Link>
        </main>
      ) : (
        <JournalIndex />
      )}
      <CTASection />
      <Footer reviewsHref="/#reviews" />
    </>
  )
}
