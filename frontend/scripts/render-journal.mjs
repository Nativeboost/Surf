import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { createServer } from 'vite'

const journal = JSON.parse(await readFile('src/blog/journal.json', 'utf8'))
const template = await readFile('dist/index.html', 'utf8')
const blogStyles = (await readdir('dist/assets')).find((name) =>
  /^BlogPage-.*\.css$/.test(name),
)
if (!blogStyles) throw Error('Journal stylesheet missing')
const site = 'https://surf.cards'
const urls = [
  site + '/blog',
  ...journal.articles.map((a) => site + '/blog/' + a.slug),
]
const escape = (text) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
})
try {
  const { default: BlogPage } = await server.ssrLoadModule(
    '/src/pages/BlogPage.jsx',
  )
  for (const article of [null, ...journal.articles]) {
    const path = article ? '/blog/' + article.slug : '/blog'
    const title = (article?.title || 'Blog') + ' | Surf Card'
    const url = 'https://surf.cards' + path
    const description =
      article?.standfirst ||
      article?.title ||
      'Fresh perspectives on cards, crypto and the way money moves.'
    const cover =
      article?.cover ||
      journal.articles.find((a) => a.slug === journal.index[0].items[0]).cover
    const markup = renderToString(
      h(
        MemoryRouter,
        { initialEntries: [path] },
        h(
          Routes,
          null,
          h(Route, { path: '/blog/:slug?', element: h(BlogPage) }),
        ),
      ),
    )
    const meta =
      '<link rel="stylesheet" href="/assets/' +
      blogStyles +
      '"/><link rel="sitemap" type="application/xml" href="/blog/sitemap.xml"/><link rel="canonical" href="' +
      url +
      '"/><meta property="og:type" content="' +
      (article ? 'article' : 'website') +
      '"/><meta property="og:url" content="' +
      url +
      '"/><meta property="og:title" content="' +
      escape(title) +
      '"/><meta property="og:description" content="' +
      escape(description) +
      '"/><meta property="og:image" content="https://surf.cards' +
      cover +
      '"/>'
    const html = template
      .replace(
        /<title>[^<]*<\/title>/,
        () => '<title>' + escape(title) + '</title>',
      )
      .replace(
        /(<meta\s+name="description"\s+content=")[^"]*"/,
        (_, prefix) => prefix + escape(description) + '"',
      )
      .replace('</head>', () => meta + '</head>')
      .replace(
        '<div id="root"></div>',
        () => '<div id="root">' + markup + '</div>',
      )
    await mkdir('dist' + path, { recursive: true })
    await writeFile('dist' + path + '/index.html', html)
  }
  const sitemap =
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    urls.map((url) => '<url><loc>' + escape(url) + '</loc></url>').join('') +
    '</urlset>\n'
  await writeFile('dist/blog/sitemap.xml', sitemap)
} finally {
  await server.close()
}
