import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const browser = await chromium.launch({ channel: 'chrome' })
await mkdir('screenshots', { recursive: true })
try {
  for (const [width, height] of [[1366, 768], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      return url.hostname === '127.0.0.1' || url.protocol === 'data:' ? route.continue() : route.abort()
    })
    async function capture(name) {
      await page.evaluate(() => document.fonts.ready)
      console.log(width, name, await page.evaluate(() => ({ viewport: innerWidth, contentWidth: document.documentElement.scrollWidth })))
      await page.screenshot({path: 'screenshots/' + width + '-' + name + '.png'})
    }
    for (const [path, name] of [['/', 'home'], ['/dashboard','account'], ['/dashboard/cards','cards']]) {
      await page.goto('http://127.0.0.1:4173' + path)
      await page.locator(name === 'account' ? 'section[aria-label="Total Balance"]' : 'h1').first().waitFor()
      await capture(name)
    }
    await page.getByRole('button', {name:'Get Virtual Card',exact:true}).click()
    await page.getByRole('button', {name:/USDT.*Tron/i}).first().click()
    await page.getByText('QR preview',{exact:true}).waitFor()
    await capture('invoice')
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally { await browser.close() }
