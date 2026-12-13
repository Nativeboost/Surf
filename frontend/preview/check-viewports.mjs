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
    async function checkHero(dialog) {
      const phone = dialog.locator('img[src="/images/hero-phone-frame.png"]')
      assert.equal(await phone.count(), 1)
      assert.equal(await phone.isVisible(), width >= 768)
      if (width >= 768) {
        const layers = dialog.locator('div[aria-hidden="true"] img')
        assert.equal(await layers.count(), 6)
        await layers.evaluateAll(images => Promise.all(images.map(image => image.decode())))
        const panel = await phone.locator('../..').boundingBox()
        const frame = await phone.boundingBox()
        assert.ok(frame.x >= panel.x && frame.x + frame.width <= panel.x + panel.width + 1)
      }
    }
    await page.goto('http://127.0.0.1:4173/')
    await page.getByRole('link', {name:'Log in', exact:true}).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', {name:'Log in to Surf Card'}).waitFor()
    await checkHero(dialog)
    await capture('login')
    await dialog.getByRole('link', {name:'Close dialog'}).click()
    await page.getByRole('link', {name:'Sign up', exact:true}).click()
    await dialog.getByRole('heading', {name:'Create your Surf Card account'}).waitFor()
    await capture('signup')
    await dialog.getByLabel('Email', {exact:true}).fill('sample@example.invalid')
    await dialog.getByRole('button', {name:'Continue'}).click()
    await dialog.getByLabel('Verification code').fill('000000')
    await dialog.getByRole('button', {name:'Create account'}).click()
    await dialog.getByRole('alert').waitFor()
    await dialog.getByRole('button', {name:'Change email'}).click()
    await dialog.getByRole('button', {name:'Continue'}).click()
    await dialog.getByLabel('Verification code').fill('123456')
    await dialog.getByRole('button', {name:'Create account'}).click()
    await page.waitForURL('**/dashboard')
    await page.reload()
    await page.getByRole('region', {name:'Total Balance'}).waitFor()
    if (width < 768) await page.getByRole('button', {name:/open.*menu/i}).click()
    await page.getByRole('button', {name:'Log out'}).click()
    await page.goto('http://127.0.0.1:4173/dashboard/cards')
    await dialog.getByLabel('Email', {exact:true}).fill('sample@example.invalid')
    await dialog.getByRole('button', {name:'Continue'}).click()
    await checkHero(dialog)
    await capture('verification')
    await dialog.getByLabel('Verification code').fill('123456')
    await dialog.getByRole('button', {name:'Log in'}).click()
    await page.waitForURL('**/dashboard/cards')
    for (const [path, name] of [['/', 'home'], ['/dashboard','account'], ['/dashboard/cards','cards']]) {
      await page.goto('http://127.0.0.1:4173' + path)
      await page.locator(name === 'account' ? 'section[aria-label="Total Balance"]' : 'h1').first().waitFor()
      await capture(name)
    }
    if (width < 768) await page.getByRole('button', {name:'Continue →'}).click()
    else await page.getByRole('button', {name:'Get a new card',exact:true}).first().click()
    await page.getByRole('button', {name:/USDT.*Tron/i}).first().click()
    await page.getByText('QR preview',{exact:true}).waitFor()
    await capture('invoice')
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally { await browser.close() }
