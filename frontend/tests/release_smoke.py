"""Exercise the production bundle at the public origin with an isolated account API."""
import base64
import os
import re
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

dist = Path(__file__).resolve().parents[1] / 'dist'
origin = 'https://surf.cards'
reference = '56dccb55-93c0-4013-b944-38c259866270'
challenge = 'c' * 48
email = 'release@example.invalid'
# Keep the original API labels for previously issued cards and invoices.
product = dict(name='Virtual Card', slug='virtual-card', priceUsd=49)
card = dict(productName='Virtual Card', saleReference=reference, cardNumber=1,
            balanceCents=0, retailBps=350, activeSince='2026-12-01T10:00:00Z')
invoice = dict(reference=reference, productName='Virtual Card', quantity=1, totalCents=4900,
               mode='simulation', address='SIM-56dccb55', qr='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
               expiresAt='2099-12-01T10:00:00Z')

def check_card_plans(page):
    plans = page.locator('#pricing article')
    expect(page.locator('#pricing article > [inert][aria-hidden="true"]')).to_have_count(3)
    expect(plans.locator('h3')).to_have_text(['Flex', 'Business', 'Physical Crypto Card'])
    expect(plans.first).not_to_contain_text('Apple Pay')
    for plan in ('virtual', 'wallet'):
        expect(page.locator(f'#pricing article[data-plan="{plan}"]')).to_contain_text('3.5% crypto top-up fee')
    expect(page.locator('#fees tbody tr').filter(has_text='Crypto top-up fee').locator('td')).to_have_text(['3.5%', '3.5%', '3%'])
    expect(page.locator('footer a[href="/virtual-card"]')).to_have_text('Virtual card')
    expect(plans.nth(1)).to_contain_text('Apple Pay & Google Pay')
    expect(plans.last.locator('strong')).to_have_text('$450.00')
    expect(plans.last.get_by_text('/ Coming soon', exact=True)).to_be_visible()
    expect(page.locator('#fees thead th')).to_have_text(['FEATURES', 'FLEX', 'BUSINESS', 'PHYSICAL CRYPTO CARD'])


def check_laptop_layout(page):
    original = page.viewport_size
    for path in ('/', '/virtual-card', '/cards-for-igaming', '/cards-for-ai-tools',
                 '/cards-for-ads', '/cards-for-saas', '/cards-for-subscriptions',
                 '/pricing', '/about-us', '/terms-and-conditions', '/aml-policy',
                 '/privacy-policy', '/cookie-policy', '/blog/', '/blog/how-to-top-up-your-account/'):
        page.set_viewport_size({'width': 1920, 'height': 1080})
        page.goto(origin + path)
        expect(page.locator('main h1').first).to_be_visible()
        page.evaluate('document.fonts.ready')
        measure = """() => Array.from(document.querySelectorAll(
            'main h1, main h2, #pricing article, [aria-label="Supported services"] button, footer'
        )).map(el => {
            const r = el.getBoundingClientRect()
            return [r.x, r.width, r.height].map(n => n * 1920 / innerWidth)
        })"""
        full = page.evaluate(measure)
        page.set_viewport_size({'width': 1366, 'height': 768})
        laptop = page.evaluate(measure)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), path
        assert len(full) == len(laptop) > 0
        for index, (ref, actual) in enumerate(zip(full, laptop)):
            assert max(abs(a-b) for a,b in zip(ref, actual)) < 5, (path, index, ref, actual)
        print('Laptop parity', path)
    page.set_viewport_size(original)


def check_public_layout(page):
    original = page.viewport_size
    for width in (1680, 1024, 390):
        page.set_viewport_size({'width':width, 'height':900})
        for path in ('/', '/virtual-card', '/cards-for-igaming', '/cards-for-ai-tools',
                     '/cards-for-ads', '/cards-for-saas', '/cards-for-subscriptions',
                     '/pricing', '/about-us', '/terms-and-conditions', '/aml-policy',
                     '/privacy-policy', '/cookie-policy', '/blog/', '/blog/how-to-top-up-your-account/'):
            page.goto(origin + path)
            expect(page.locator('main h1').first).to_be_visible()
            page.evaluate('document.fonts.ready')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), (path, width)
            wave = width >= 768 and (path in ('/', '/virtual-card') or path.startswith('/cards-for-'))
            main = page.locator('main')
            assert main.evaluate("el => getComputedStyle(el).backgroundImage.includes('faq-wave.webp')") == wave, (path, width)
            if wave:
                wave_size = main.evaluate("""async el => {
                    const image = new Image()
                    image.src = getComputedStyle(el).backgroundImage.split('"')[1]
                    await image.decode()
                    return [image.naturalWidth, image.naturalHeight]
                }""")
                assert wave_size == [1680, 1196]
                if path in ('/', '/cards-for-igaming'):
                    banner = page.get_by_role('region', name='Get a Surf Card')
                    banner.scroll_into_view_if_needed()
                    # Check actual pixels around the CTA, including any opaque overlays.
                    strip = banner.bounding_box()
                    clip = dict(x=8, y=strip['y'] + strip['height']/2, width=12, height=40)
                    first = page.screenshot(clip=clip)
                    assert first != page.screenshot(clip=clip, style='main {background-image:none!important}'), (path, width)
            if path == '/pricing':
                expect(page.locator('header').first).to_have_css('background-color', 'rgb(255, 255, 255)')
            if path == '/about-us':
                intro = page.locator('main section').first
                assert abs(intro.bounding_box()['y']) < 1
                expect(page.locator('header').first).to_have_css('background-color', 'rgba(0, 0, 0, 0)')
                expect(intro).to_have_css('background-image', re.compile('closing/map-'))
            if path in ('/', '/virtual-card') or path.startswith('/cards-for-'):
                fan = page.get_by_role('region', name='Supported services')
                expect(fan.locator('button:visible')).to_have_count(18)
                fan.scroll_into_view_if_needed()
                expect(fan.locator('i').first).to_have_css('background-image', re.compile('services-'))
                assert fan.evaluate("""async el => {
                    const box = el.getBoundingClientRect()
                    const tiles = [...el.querySelectorAll('button')]
                    const urls = new Set(tiles.map(t => getComputedStyle(t.querySelector('i')).backgroundImage))
                    await Promise.all([...urls].map(src => {
                        const img = new Image()
                        img.src = src.split('"')[1]
                        return img.decode()
                    }))
                    return tiles.every(t => {
                        const r = t.getBoundingClientRect()
                        return r.top >= box.top + 10 && r.bottom <= box.bottom + 1 &&
                            r.left >= 0 && r.right <= innerWidth && Math.abs(r.width - r.height) < 1
                    })
                }"""), (path, width)
            if path.startswith('/cards-for-') or path == '/virtual-card':
                expect(page.get_by_role('region', name='Guides & News')).to_be_visible()
            if path in ('/', '/pricing'):
                card = page.locator('#pricing article').first.bounding_box()
                assert abs(card['width'] - {1680:464, 1024:304, 390:348}[width]) < 2, (path, width, card)
            if (path.startswith('/cards-for-') or path == '/virtual-card') and width >= 1024:
                heading = page.locator('main h1').bounding_box()
                assert heading['height'] <= (137 if width == 1680 else 107), (path, heading)
            if path == '/terms-and-conditions':
                assert page.locator('main aside').bounding_box()['y'] < page.locator('main article').bounding_box()['y']
            if path.startswith('/blog/how-'):
                cover = page.locator('.journal-cover').bounding_box()
                assert abs(cover['width'] - {1680:1440, 1024:960, 390:342}[width]) < 2, cover
            print('Public layout', path, width, flush=True)
    page.set_viewport_size(original)


def check_responsive_storefront(page):
    original = page.viewport_size
    for width in (320, 375, 390, 430, 768, 1024, 1025, 1366, 1920):
        page.set_viewport_size({'width': width, 'height': 844})
        page.goto(origin)
        mobile = width < 768
        expect(page.locator('#reviews')).to_have_count(0)
        page.locator('#markets').scroll_into_view_if_needed()
        artwork = page.locator('#markets img[src$="wallet.svg"]')
        expect(artwork).to_be_visible()
        artwork.evaluate("img => img.decode()")
        if mobile:
            assert abs(artwork.bounding_box()['x'] - 12) < 1
            assert abs(artwork.bounding_box()['width'] - width + 24) < 1
        plans = page.locator('#pricing article')
        expect(plans).to_have_count(3)
        page.evaluate('document.fonts.ready')
        flow = page.locator('section[aria-labelledby="flow-title"] article')
        expect(flow).to_have_count(3)
        for card in flow.all():
            icon = card.locator('img').bounding_box()
            title = card.locator('h3')
            box = title.bounding_box()
            assert box['y'] > icon['y'] + icon['height'], (width, icon, box)
            assert abs(box['x'] - icon['x']) < 1, (width, icon, box)
            assert title.evaluate("e => e.scrollWidth <= e.clientWidth+1"), (width, title.inner_text())
        panel = page.locator('section[aria-label="Get a Surf Card"] > div')
        panel.scroll_into_view_if_needed()
        variant = 'mobile' if mobile else 'tablet' if width <= 1024 else 'desktop'
        expect(panel).to_have_css('background-image', re.compile(f'labels-{variant}'))
        panel.evaluate("""async el => Promise.all([...getComputedStyle(el).backgroundImage.matchAll(/url\\("([^"]+)"\\)/g)].map(m => {
            const img = new Image()
            img.src = m[1]
            return img.decode()
        }))""")
        pixels = base64.b64encode(panel.screenshot(
            style='section[aria-label="Get a Surf Card"] > div > div { visibility: hidden !important; }'
        )).decode()
        levels = panel.evaluate("""async (el, pixels) => {
            const img = new Image()
            img.src = 'data:image/png;base64,' + pixels
            await img.decode()
            const ctx = document.createElement('canvas').getContext('2d')
            ctx.drawImage(img, 0, 0, 240, 50)
            return [0,25,49].map(y => ctx.getImageData(120,y,1,1).data[2])
        }""", pixels)
        assert min(levels[0],levels[2]) > levels[1]+20, levels
        print('CTA and flow aligned', width, levels, flush=True)
        if mobile:
            checks = page.evaluate("""
              () => {
                const rect = el => el.getBoundingClientRect()
                const center = el => rect(el).top + rect(el).height / 2
                const cards = [...document.querySelectorAll('section[aria-labelledby="flow-title"] article')]
                const heads = [...document.querySelectorAll('#fees thead th')].slice(1).map(rect)
                const rows = [...document.querySelectorAll('#fees tbody tr')]
                return {
                  gutter: Math.abs(rect(document.querySelector('#fees')).left - 21) < 1,
                  titles: cards.length > 0 && cards.every(c =>
                    rect(c.querySelector('img')).bottom < rect(c.querySelector('h3')).top),
                  header: heads.length === 3 && heads.every(h => h.height === heads[0].height),
                  columns: rows.length > 0 && rows.every(row =>
                    [...row.querySelectorAll('td')].every((td,i) =>
                      Math.abs(rect(td).x - heads[i].x) < 1 && td.scrollWidth <= td.clientWidth + 1))
                }
              }
            """)
            assert all(checks.values()), (width, checks)
        boxes = plans.evaluate_all("""
            cards => cards.map(card => {
                const { x, y, bottom } = card.getBoundingClientRect()
                return { x, y, bottom }
            })
        """)
        for first, second in zip(boxes, boxes[1:]):
            if mobile:
                assert second['y'] >= first['bottom'], (width, boxes)
            else:
                assert abs(second['y'] - first['y']) < 1 and second['x'] > first['x'], (width, boxes)
        assert page.get_by_role('button', name='Open navigation menu').is_visible() == mobile
        if mobile:
            page.get_by_role('button', name='Open navigation menu').click()
            expect(page.locator('#mobile-navigation a[href="/virtual-card"]')).to_have_text(
                re.compile(r'^Virtual card\s*Instant card for online payments
            page.get_by_role('button', name='Close menu', exact=True).click()
        else:
            page.get_by_role('button', name='Product', exact=True).hover()
            expect(page.locator('#product-menu svg path')).to_have_count(7)
            expect(page.locator('#product-menu a[href="/virtual-card"]')).to_contain_text('Virtual card')
            page.keyboard.press('Escape')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.get_by_role('link', name='About Us', exact=True).click()
        expect(page).to_have_url(origin + '/about-us')
        expect(page.get_by_role('heading', level=1)).to_contain_text('cryptocurrency payments')
        check_card_plans(page)
        page.get_by_role('link', name='See plans', exact=True).click()
        expect(page.get_by_role('heading', level=1)).to_have_text('Choose Your Card')
        check_card_plans(page)
    page.set_viewport_size(original)


def check_step_animations(page, reduced_motion):
    page.emulate_media(reduced_motion=reduced_motion)
    section = page.locator('#how-it-works')
    expect(section.locator('button, [role="button"], video[controls]')).to_have_count(0)
    for slug in ('create-account', 'top-up-crypto', 'pay-anytime'):
        image = section.locator(f'img[src="/images/how-it-works/{slug}.gif"]')
        image.scroll_into_view_if_needed()
        image.evaluate('image => image.decode()')
        first = image.screenshot()
        for _ in range(8):
            page.wait_for_timeout(250)
            if image.screenshot() != first:
                break
        else:
            raise AssertionError(f'{slug} stayed on one frame ({reduced_motion})')
    page.emulate_media(reduced_motion='no-preference')


def check_motion_alignment(card, section):
    errors = card.evaluate("""(tile, plans) => {
        const layer = tile.querySelector(':scope > [inert]')
        const originals = plans ? [...tile.children].filter(n => n !== layer)
            : [...tile.querySelectorAll('h2, h3, p')].filter(n => !layer.contains(n))
        const copies = plans ? [...layer.children]
            : [...layer.querySelectorAll('h2, h3, p')]
        if (!originals.length || originals.length !== copies.length) return ['missing cells']
        return originals.flatMap((node,i) => {
            const a = node.getBoundingClientRect(), b = copies[i].getBoundingClientRect()
            return ['left','top','width','height'].filter(k => Math.abs(a[k]-b[k]) > 2)
                .map(k => [i,k,a[k],b[k]])
        })
    }""", section == '#pricing')
    assert not errors, (section, errors)


def check_card_reveals(page, width, preference):
    page.emulate_media(reduced_motion=preference)
    page.mouse.move(1, 1)
    page.goto(origin)
    page.evaluate('document.fonts.ready')
    expect(page.get_by_role('button', name=re.compile(r'^(Enable animations|Включить анимацию)$'))).to_have_count(0)
    print('Card motion preference', preference, width, flush=True)
    for section, index, shape in [('#built-for-business', 0, 'circle'), ('#pricing', int(width >= 768), 'polygon')]:
        tile = page.locator(section + ' article').nth(index)
        tile.evaluate("node => node.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(200)
        assert not tile.locator(':scope > [inert]').evaluate("el => el.getAnimations().some(a=>a.effect.getKeyframes()[0].clipPath)")
        tile.focus()
        tile.press('Escape')
        tile.locator(':scope > [data-closing]').wait_for(state='detached')
        tile.press('Enter')
        page.wait_for_function("""([selector, index, shape]) => {
          const layer = document.querySelectorAll(selector+' article')[index].querySelector(':scope > [inert]')
          return layer && layer.getAnimations().some(a => a.playState==='running' &&
            a.effect.getKeyframes().some(k => k.clipPath?.startsWith(shape)))
        }""", arg=[section, index, shape], timeout=5000)
        layer = tile.locator(':scope > [inert]')
        clips = layer.evaluate("""async el => {
            const a = el.getAnimations().find(a=>a.effect.getKeyframes()[0].clipPath)
            await a.ready
            a.pause()
            await a.ready
            const samples = [.15,.55,.95].map(t=>{
              a.currentTime = t*a.effect.getTiming().duration
              return getComputedStyle(el).clipPath
            })
            a.play()
            return samples
        }""")
        assert len(set(clips)) == 3 and all(x.startswith(shape) for x in clips), clips
        print('Verified reveal', width, section, shape, flush=True)
        tile.press('Escape')
        if width >= 1025:
            for i in [index] + [n for n in range(page.locator(section+' article').count()) if n != index]:
                card = page.locator(section+' article').nth(i)
                card.evaluate("el => el.scrollIntoView({block:'center',behavior:'instant'})")
                page.wait_for_timeout(200)
                pos = card.bounding_box()
                x, y = pos['x']+pos['width']/2, pos['y']+pos['height']/2
                surface = card.locator(':scope > [inert]')
                for attempt in range(2):
                    page.mouse.move(x, y)
                    sample = surface.evaluate("""async el => {
                      const a = el.getAnimations().find(a=>a.effect.getKeyframes()[0].clipPath)
                      if (!a) return null
                      await a.ready
                      const start = a.currentTime / a.effect.getTiming().duration
                      const first = getComputedStyle(el).clipPath
                      await new Promise(resolve=>setTimeout(resolve, 180))
                      return [start, first, getComputedStyle(el).clipPath, a.playbackRate]
                    }""")
                    assert sample and sample[0] < .35 and sample[3] > 0, (section,i,attempt,sample)
                    assert sample[1] != sample[2] and sample[2].startswith(shape), (section,i,attempt,sample)
                    check_motion_alignment(card, section)
                    page.mouse.move(1, 1)
                    assert surface.evaluate("""el => el.hasAttribute('data-closing') &&
                      el.getAnimations().some(a => a.effect.getKeyframes()[0].clipPath)""")
                    page.wait_for_timeout(100)
                    check_motion_alignment(card, section)
                print('Pointer entry and re-entry OK', width, section, i, flush=True)



def check_stationary_hover(page, width):
    page.set_viewport_size({'width': width, 'height': 768 if width == 1366 else 1080})
    page.goto(origin)
    page.evaluate('document.fonts.ready')
    for section in ('#built-for-business', '#pricing'):
        page.mouse.move(2, 2)
        card = page.locator(section + ' article').first
        card.evaluate("el => window.scrollBy({top:el.getBoundingClientRect().top-innerHeight*.78, behavior:'instant'})")
        page.wait_for_timeout(160)
        box = card.bounding_box()
        page.mouse.move(box['x'] + box['width']/2, page.viewport_size['height']*.38)
        # Keep the physical mouse still, scroll the card under it in 24 frames.
        stats = card.evaluate("""async el => {
            const layer = el.querySelector(':scope > [inert]')
            const start = scrollY, delta = el.getBoundingClientRect().top - innerHeight*.24
            const frames = []
            let early = 0, last = 0, stopped = 0
            const record = () => { stopped = performance.now() }
            window.addEventListener('scroll', record)
            for (let i=1;i<=24;i++) {
                const now = await new Promise(requestAnimationFrame)
                if (last) frames.push(now-last)
                last = now
                if (el.className.includes('isLit')) early++
                scrollTo({top:start + delta*i/24, behavior:'instant'})
            }
            await new Promise(requestAnimationFrame)
            window.removeEventListener('scroll', record)
            const deadline = performance.now()+1500
            while (!el.className.includes('isLit') && performance.now()<deadline)
                await new Promise(requestAnimationFrame)
            const delay = performance.now()-stopped
            const active = el.className.includes('isLit')
            const clip = () => getComputedStyle(layer).clipPath
            const before = clip()
            await new Promise(resolve=>setTimeout(resolve,200))
            return {early,active,delay:Math.round(delay),moving:before!==clip(),
                    fps:Math.round(1000*frames.length/frames.reduce((a,b)=>a+b)),
                    longFrames:frames.filter(t=>t>50).length}
        }""")
        print('Stationary hover', width, section, stats, flush=True)
        assert not stats['early'] and stats['active'] and stats['moving'] and stats['delay'] >= 105, stats
        check_motion_alignment(card, section)
        page.mouse.wheel(0, 40)
        # Sample each frame before the 120 ms idle timer can reverse the exit.
        page.wait_for_function("""selector => {
            const layer = document.querySelector(selector + ' article > [inert]')
            return layer.dataset.closing === 'true' && layer.getAnimations().some(a =>
                a.effect.getKeyframes()[0].clipPath)
        }""", arg=section, polling='raf', timeout=1500)
        page.mouse.move(2, 2)
        page.wait_for_timeout(220)
        assert not card.evaluate("el => el.className.includes('isLit')")


def check_public_waves(page):
    paths = ('/', '/virtual-card', '/cards-for-igaming', '/cards-for-ai-tools',
             '/cards-for-ads', '/cards-for-saas', '/cards-for-subscriptions')
    for path in paths:
        page.goto(origin + path)
        check_card_plans(page)
        for heading in ('#flow-title', '#steps-title'):
            intro = page.locator(heading).locator('..')
            intro.wait_for(state='visible')
            page.evaluate('document.fonts.ready')
            intro.evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")
            first = intro.screenshot()
            for _ in range(4):
                page.wait_for_timeout(250)
                if first != intro.screenshot():
                    break
            else:
                raise AssertionError(f'Wave stayed still at {path} {heading}')


def check_gaming_guides(page):
    guides = page.get_by_role('region', name='Guides & News')
    expect(guides.get_by_role('heading', name='Guides & News')).to_be_in_viewport()
    links = guides.get_by_role('link')
    paths = ('/blog/how-to-top-up-your-account/', '/blog/how-to-add-a-card-to-google-wallet/',
             '/blog/crypto-security-the-weak-link-is-not-always-the-chain/',
             '/blog/how-to-add-a-card-to-apple-wallet/')
    expect(links).to_have_count(len(paths))
    expect(links.first).to_have_accessible_name('How to top up your account')
    expect(links.nth(2)).to_have_accessible_name('The crypto security race is changing')
    for index, path in enumerate(paths):
        link = links.nth(index)
        expect(link).to_have_attribute('href', path if index == 0 else origin + path)
        title = link.inner_text()
        link.click()
        expect(page).to_have_url(origin + path)
        heading = page.get_by_role('heading', level=1)
        if index == 2:
            expect(heading).to_contain_text(title)
        else:
            expect(heading).to_have_text(title)
        if index == 0:
            expect(page.locator('.journal-story tbody td:first-child')).to_have_text([
                'TRON', 'BNB Smart Chain', 'Ethereum', 'Polygon', 'Solana',
            ])
            expect(page.locator('.journal-story aside')).to_contain_text('simulated')
            expect(page.locator('.journal-story')).to_contain_text('100 USDT with a 3.5% fee, you pay $3.50')
            expect(page.locator('.journal-story')).to_contain_text('$96.50')
            page.locator('.journal-back').click()
            feature = page.locator('.journal-feature')
            expect(feature.get_by_role('heading')).to_have_text(title)
            expect(feature).to_have_attribute('href', path.rstrip('/'))
            page.go_back()
            expect(heading).to_have_text(title)
        page.go_back()
        expect(guides).to_be_visible()


def check_mobile_dock(page):
    dock = page.get_by_role('navigation', name='Mobile dashboard')
    menu = dock.get_by_role('button', name='Open menu')
    panel = page.get_by_role('complementary', name='Account menu')
    original = page.viewport_size
    for width, height in ((320, 568), (390, 844), (844, 390), (1024, 768)):
        page.set_viewport_size({'width': width, 'height': height})
        expect(dock.locator('a, button')).to_have_text(['Home', 'Cards', 'Add money', 'Menu'])
        bounds = dock.bounding_box()
        assert 0 <= bounds['y'] and bounds['y'] + bounds['height'] <= height
        for item in dock.locator('button, a').all():
            box = item.bounding_box()
            assert box['width'] >= 44 and box['height'] >= 44
        menu.click()
        expect(panel.get_by_role('link', name='Support')).to_be_focused()
        assert panel.bounding_box()['y'] + panel.bounding_box()['height'] <= bounds['y']
        page.keyboard.press('Escape')
        expect(menu).to_be_focused()
        expect(panel).to_be_hidden()
    menu.click()
    page.set_viewport_size({'width': 1366, 'height': 768})
    expect(dock).to_be_hidden()
    expect(page.locator('nav[aria-label="Mobile dashboard"]')).to_have_attribute('data-open', 'false')
    expect(panel).to_be_visible()
    page.set_viewport_size(original)
    expect(panel).to_be_hidden()
    menu.click()
    dock.get_by_role('link', name='Home').click()
    expect(dock.get_by_role('link', name='Home')).to_have_attribute('aria-current', 'page')
    expect(panel).to_be_hidden()

    balance = page.get_by_role('region', name='Total Balance')
    style = 'e => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]'
    get_card = balance.get_by_role('link', name='Get a card', exact=True)
    assert get_card.evaluate(style) == balance.get_by_role('link', name='Add money').evaluate(style)
    assert get_card.evaluate(style) == balance.get_by_role('button', name='Activity').evaluate(style)
    dismiss = page.get_by_role('button', name='Dismiss new card offer')
    dismiss.click()
    expect(dismiss).to_have_count(0)
    menu.click()
    panel.get_by_role('link', name='Settings').click()
    offer = page.get_by_role('checkbox', name='Show the new card offer on mobile Home')
    expect(offer).not_to_be_checked()
    offer.check()
    dock.get_by_role('link', name='Home').click()
    expect(dismiss).to_be_visible()
    menu.click()
    panel.get_by_role('link', name='Support').click()
    expect(page.get_by_role('heading', name='Support', exact=True).first).to_be_visible()
    expect(menu).to_have_attribute('aria-expanded', 'false')


def check(browser, width, height):
    context = browser.new_context(viewport=dict(width=width, height=height), device_scale_factor=1)
    page = context.new_page()
    errors = []
    calls = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    signed_in = paid = funded = False
    extra_card = False
    expire_code = fail_restore = expire_account = fail_logout = False
    rotations = 0

    live_ref = 'live-' + 'a' * 32
    received = False
    simulation_active = False
    issued_card = False
    def serve(route):
        nonlocal signed_in, paid, funded, rotations, fail_restore, expire_account, fail_logout
        request = route.request
        nonlocal simulation_active
        url = urlparse(request.url)
        def reply(data, status=200):
            route.fulfill(status=status, json=data)
        if url.hostname == 'api.surf.cards':
            body = request.post_data_json or {}
            if url.path == '/api/auth/email-code/request':
                calls.append('request-code')
                assert body == {'email': email}
                field = page.get_by_role('dialog').get_by_label('Verification code')
                expect(field).to_be_focused()
                expect(field).to_be_editable()
                login = page.get_by_role('dialog').get_by_role('button', name='Log in')
                expect(login).to_be_disabled()
                if calls.count('request-code') == 1:
                    return reply({'code': 'mail_unavailable'}, 503)
                if calls.count('request-code') == 2:
                    # Simulate an AutoFill suggestion arriving before the API returns.
                    field.evaluate("""el => {
                        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
                        setValue.call(el, '012345')
                        el.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertReplacementText'}))
                    }""")
                    expect(field).to_have_value('012345')
                    expect(login).to_be_disabled()
                    field.evaluate('el => el.form.requestSubmit()')
                return reply({'challenge': challenge})
            if url.path == '/api/auth/email-code/verify':
                assert body['challenge'] == challenge and body['email'] == email
                calls.append('verify-code')
                if expire_code:
                    return reply({'code': 'request_new_code'}, 401)
                if body['code'] != '748291':
                    return reply({'code': 'incorrect_code'}, 401)
                signed_in = True
                return reply({'customerId': 'surf-account-7'})
            if url.path == '/api/auth/refresh':
                if not signed_in:
                    return reply({}, 401)
                if fail_restore:
                    fail_restore = False
                    return reply({}, 503)
                rotations += 1
                return reply({'jwt': f'fixture-token-{rotations}'})
            if url.path == '/api/auth/logout':
                if fail_logout:
                    fail_logout = False
                    return reply({}, 503)
                assert request.headers['authorization'] == f'Bearer fixture-token-{rotations}'
                signed_in = False
                return reply({'ok': True})
            if url.path == '/api/users/me' and signed_in:
                return reply({'id': 7, 'email': email})
            return reply({}, 404)
        if url.hostname not in ('surf.cards', 'pr-test.surfcard.pages.dev'):
            return route.abort()
        if url.path.startswith('/dashboard/account-api/'):
            action = url.path.split('/')[-1]
            assert signed_in and request.headers['authorization'] == f'Bearer fixture-token-{rotations}'
            data = request.post_data_json
            calls.append(action)
            if action == 'view' and received and data.get('reference') == live_ref:
                return reply(dict(invoice, reference=live_ref, mode='tron_mainnet', totalCents=100, state='simulated_active' if simulation_active else 'payment_received', address=None))
            if action == 'activate' and received:
                assert data == {'reference':live_ref}
                simulation_active = True
                return reply(dict(invoice,reference=live_ref,mode='tron_mainnet',totalCents=100,state='simulated_active',address=None))
            if action == 'test-card-details' and simulation_active:
                assert data == {'reference':live_ref}
                return reply(dict(pan='0000000000000042',cvv='000',expMonth=12,expYear=2030))
            if action == 'card-code' and issued_card:
                assert data == {'reference': live_ref}
                return reply(dict(challenge=challenge))
            if action == 'card-details' and issued_card:
                assert data == dict(reference=live_ref, challenge=challenge, code='123456')
                return reply(dict(pan='4000000000000042', cvv='000', expMonth=10, expYear=2030))
            if action == 'view' and data.get('reference') == live_ref and issued_card:
                return reply(dict(invoice, reference=live_ref, mode='tron_mainnet', state='issued', address=None))
            if action == 'portfolio':
                if data.get('view') == 'history':
                    calls.append('history')
                    assert data['saleReference'] == reference
                    if data['cardNumber'] == 2:
                        return reply(dict(items=[dict(reference='second-top-up', createdAt='2026-12-06',
                                                      creditedCents=1234)], nextBefore=None))
                    assert data['cardNumber'] == 1
                    return reply(dict(items=[], nextBefore=None))
                if data.get('view') == 'fund-status':
                    calls.append('fund-status')
                    return reply(dict(receipt={'reference':'funding-1'} if funded else None))
                if expire_account:
                    expire_account = False
                    return reply({}, 401)
                return reply(dict(catalog=[product, dict(name='Apple & Google Pay', slug='apple-google-pay', priceUsd=1)], balanceCents=96500 if funded else 0,
                                  cards=([dict(card, balanceCents=96500 if funded else 0)] if paid else []) +
                                        ([dict(card, cardNumber=2, productName='Apple & Google Pay')] if extra_card else []),
                                  liveCards=([dict(reference=live_ref,productName='Virtual Card',last4='0042',network='Demo',status='active',providerMode='simulation',origin='purchase')] if simulation_active else [dict(reference=live_ref,productName='Virtual Card',last4='0042',network='visa',status='active')] if issued_card else []),
                                  fundingHistory=[], lastFundingReference='funding-1' if funded else None))
            if action == 'create':
                assert data['slug'] == 'virtual-card' and data['quantity'] == 1 and data['nonce']
                return reply(dict(reference=reference))
            if action in ('view','simulate'):
                assert data['reference'] == reference
                if action == 'simulate':
                    paid = True
                return reply(dict(invoice, state='paid' if paid else 'awaiting'))
            if action == 'fund':
                assert paid and data['saleReference'] == reference and data['grossCents'] == 100000 and data['retailBps'] == 350
                funded = True
                # Server recorded the top-up but the response was lost.
                return route.abort()
            return reply({}, 404)
        path = dist / url.path.lstrip('/')
        if not path.is_file() and request.is_navigation_request():
            path = dist / 'index.html'
        if not path.is_file():
            errors.append('Missing asset: ' + url.path)
            return route.fulfill(status=404, body='missing')
        return route.fulfill(path=path)

    context.route('**/*', serve)
    # Test both origins on the local bundle, with all API calls intercepted.
    for entry, destination in (
        ('/login?email=ignored&next=other', '/login'),
        ('/register', '/register'),
        ('/dashboard/email-code?next=cards', '/login?next=cards'),
    ):
        page.goto('https://pr-test.surfcard.pages.dev' + entry)
        expect(page).to_have_url(origin + destination)
        expect(page.get_by_role('dialog').get_by_label('Email', exact=True)).to_be_visible()
    assert calls.count('request-code') == 0
    for preference in ('reduce', 'no-preference'):
        check_card_reveals(page, width, preference)
    if width == 1366:
        page.set_viewport_size({'width': 1920, 'height': 1080})
        check_card_reveals(page, 1920, 'no-preference')
        for screen in (1920, 1366):
            check_stationary_hover(page, screen)
        page.set_viewport_size({'width': width, 'height': 768})
    check_public_waves(page)
    page.goto(origin + '/cards-for-igaming#gaming-guides')
    check_gaming_guides(page)
    tiles = page.locator('#supported-sites button:visible')
    expect(tiles).to_have_count(18)
    logo = tiles.first
    expect(logo).to_have_attribute('aria-label', 'PlayStation')
    logo.click()
    expect(logo).to_have_attribute('aria-pressed', 'true')
    expect(tiles.nth(1)).to_have_attribute('data-shift', 'true')
    logo.press('Escape')
    expect(logo).to_have_attribute('aria-pressed', 'false')
    expect(page.locator('#supported-sites [data-shift]')).to_have_count(0)
    page.goto(origin)
    faq = page.locator('#faq')
    expect(faq.locator('[aria-expanded="true"]')).to_have_count(0)
    question = faq.get_by_role('button').first
    answer = faq.locator('#' + question.get_attribute('aria-controls'))
    expect(answer).to_be_hidden()
    question.press('Enter')
    expect(answer).to_be_visible()
    question.press('Space')
    expect(answer).to_be_hidden()
    check_step_animations(page, 'reduce' if width < 768 else 'no-preference')
    if width == 390:
        check_public_layout(page)
        check_laptop_layout(page)
        check_responsive_storefront(page)
        page.goto(origin)
    expect(page.locator('#markets #exchange-title')).to_have_text('Pay for business across borders')
    expect(page.locator('#markets li')).to_have_text(['USD', 'USDT', 'USDC'])
    expect(page.locator('#pricing a', has_text='Get a new card')).to_have_count(3)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    page.get_by_role('link', name='Sign up', exact=True).click()
    dialog = page.get_by_role('dialog')
    expect(dialog.get_by_role('heading')).to_have_text('Create your Surf Card account')
    page.goto(origin + '/dashboard/cards')
    expect(dialog.get_by_role('heading')).to_have_text('Log in to Surf Card')
    phone = dialog.locator('img[src="/images/hero-phone-frame.png"]')
    assert phone.count() == 1 and phone.is_visible() == (width >= 768)
    dialog.get_by_label('Email', exact=True).fill(email)
    submit = dialog.get_by_role('button', name='Continue')
    if width == 1366:
        submit.hover()
        expect(submit).to_have_css('transform', 'matrix(1, 0, 0, 1, 0, -1)')
        page.emulate_media(reduced_motion='reduce')
        expect(submit).to_have_css('transform', 'none')
        page.emulate_media(reduced_motion='no-preference')
    submit.click()
    expect(dialog.get_by_role('alert')).to_contain_text('Email is temporarily unavailable')
    expect(dialog.get_by_label('Email', exact=True)).to_have_value(email)
    assert page.evaluate("!sessionStorage.getItem('surf.email-code.pending.v1')")
    # Capture focus before the user's submit event finishes, not after a network turn.
    page.evaluate("""() => document.addEventListener('submit', () => {
        window.focusOnSubmit = document.activeElement
    }, {once: true})""")
    submit.click()
    otp = dialog.get_by_label('Verification code')
    expect(dialog.get_by_role('button', name='Log in')).to_be_enabled()
    assert otp.evaluate('el => el === window.focusOnSubmit')
    expect(otp).to_be_focused()
    expect(otp).to_have_attribute('autocomplete', 'one-time-code')
    expect(otp).to_have_attribute('inputmode', 'numeric')
    expect(otp).to_have_css('opacity', '1')
    expect(otp).to_have_value('012345')
    assert calls.count('verify-code') == 0
    expect(dialog.get_by_text(email, exact=True)).to_be_visible()
    assert calls.count('request-code') == 2
    page.reload()
    expect(dialog.get_by_text(email, exact=True)).to_be_visible()
    code = dialog.get_by_label('Verification code')
    code.focus()
    page.keyboard.insert_text('123 4567')
    expect(code).to_have_value('')
    expect(dialog.get_by_role('alert')).to_contain_text('six digits')
    page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
      configurable:true, value:{readText:async () => '012-345'}
    })""")
    dialog.get_by_role('button', name='Paste code').click()
    expect(code).to_have_value('012345')
    assert calls.count('verify-code') == 0
    page.evaluate("delete navigator.clipboard")
    code.fill('12')
    code.press('End')
    page.keyboard.insert_text('074 829')
    expect(code).to_have_value('074829')
    assert calls.count('verify-code') == 0
    code.fill('123')
    expect(dialog.get_by_role('button', name='Log in')).to_be_disabled()
    dialog.get_by_label('Verification code').fill('000000')
    dialog.get_by_role('button', name='Log in').click()
    expect(dialog.get_by_role('alert')).to_contain_text('digits do not match')
    expire_code = True
    code.fill('')
    code.focus()
    page.keyboard.insert_text('748-291')
    expect(code).to_have_value('748291')
    dialog.get_by_role('button', name='Log in').click()
    expect(dialog.get_by_role('alert')).to_contain_text('expired')
    expect(dialog.get_by_role('button', name='Log in')).to_be_disabled()
    expire_code = False
    dialog.get_by_role('button', name='Resend code').click()
    expect(dialog.get_by_label('Verification code')).to_have_value('')
    expect(code).to_be_focused()
    page.keyboard.insert_text('748 291')
    expect(code).to_have_value('748291')
    fail_restore = True
    dialog.get_by_role('button', name='Log in').click()
    expect(dialog.get_by_role('alert')).to_contain_text('Email verified')
    verified = calls.count('verify-code')
    dialog.get_by_role('button', name='Log in').click()
    page.wait_for_url(origin + '/dashboard/cards')
    expect(page.locator('[data-surf-owned]')).to_be_attached()
    assert calls.count('verify-code') == verified
    page.wait_for_function("!sessionStorage.getItem('surf.email-code.pending.v1')")
    assert 'fixture-token-' not in page.evaluate('JSON.stringify([localStorage,sessionStorage])')
    expire_account = True
    page.goto(origin + '/dashboard')
    expect(page.get_by_role('region', name='Total Balance')).to_contain_text('0.00')
    expect(page.get_by_role('link', name='Choose your card')).to_be_visible()
    page.get_by_role('button',name='Active',exact=True).click()
    expect(page.get_by_role('heading',name='Card plans')).to_be_visible()
    expect(page.get_by_role('region',name='My cards')).to_contain_text('Choose a plan')
    if width < 768:
        expect(page.get_by_role('link',name='Chat with Surf support on Telegram')).to_have_attribute('href','https://t.me/surf_card')
    page.goto(origin + '/dashboard/support')
    expect(page.get_by_role('link',name='Open Telegram')).to_have_attribute('href','https://t.me/surf_card')
    expect(page.get_by_role('link',name='@surf_card')).to_have_attribute('href','https://t.me/surf_card')
    expect(page.get_by_role('link',name='support@surf.cards')).to_have_attribute('href','mailto:support@surf.cards')
    if width < 768:
        check_mobile_dock(page)
    page.goto(origin + '/dashboard')
    expect(page.get_by_text('Updated ', exact=False)).to_have_count(0)
    page.get_by_role('link', name='Add money', exact=True).last.click()
    expect(page).to_have_url(origin + '/dashboard/add-money')
    expect(page.get_by_text('Choose a card before adding money.')).to_be_visible()
    assert not expire_account
    for quantity in ['1.5', '0', '101', '', 'cards']:
        page.goto(origin + '/dashboard/cards?buy=virtual-card&quantity=' + quantity)
        expect(page.get_by_role('alert')).to_contain_text('1 to 100')
        expect(page.get_by_role('region', name='Choose payment method')).to_have_count(0)
    page.get_by_role('link', name='Back to card plans').click()
    summary = page.get_by_role('complementary').filter(has_text='Issuance fee')
    for query, label, price in [('', '1 card', '$49.00'), ('&quantity=100', '100 cards', '$4,900.00')]:
        page.goto(origin + '/dashboard/cards?buy=virtual-card' + query)
        expect(summary.get_by_role('heading')).to_have_text('Flex')
        expect(summary).to_contain_text(label)
        expect(summary).to_contain_text(price)
    page.goto(origin + '/dashboard/cards?buy=apple-google-pay')
    expect(summary.get_by_role('heading')).to_have_text('Business')
    expect(summary).to_contain_text('$1.00')
    page.goto(origin + '/dashboard/cards')
    if width < 768:
        expect(page.get_by_role('radio', name='Physical Crypto Card', exact=False)).to_be_disabled()
        expect(page.get_by_role('radio', name='Business', exact=False)).to_be_checked()
        expect(page.get_by_role('radio', name='Business', exact=False)).to_have_accessible_name(re.compile(r'\$1\.00'))
        page.get_by_role('radio', name='Flex', exact=False).check()
        page.get_by_role('button', name='Continue →').click()
    else:
        plans = page.get_by_role('button', name='Get a new card', exact=True)
        expect(plans).to_have_count(3)
        expect(plans.last).to_be_disabled()
        expect(page.locator('article h2')).to_have_text(['Flex', 'Business', 'Physical Crypto Card'])
        plans.first.click()
    methods = page.get_by_role('region', name='Choose payment method')
    expect(methods.get_by_role('button', name='TRON Nile testnet', exact=False)).to_be_enabled()
    methods.get_by_role('button', name='Simulation · No transfer', exact=False).click()
    expect(page.get_by_role('img', name='Invoice QR')).to_be_visible()
    expect(page.get_by_text('SIM-56dccb55')).to_be_visible()
    expect(summary.get_by_role('heading')).to_have_text('Flex')
    expect(page.get_by_role('link', name='Change payment method')).to_have_attribute('href', '/dashboard/cards?buy=virtual-card&quantity=1')
    page.get_by_role('button', name='Simulate USDT payment').click()
    page.wait_for_url(origin + '/dashboard')
    balance = page.get_by_role('region', name='Total Balance')
    expect(balance).to_contain_text('0.00')
    expect(balance).to_contain_text('1 card')
    if width < 768:
        balance.get_by_role('button', name='Hide balances').click()
        expect(balance).to_contain_text('••••••')
        balance.get_by_role('button', name='Show balances').click()
        history = page.get_by_role('region', name='Active', exact=True)
        expect(history.get_by_text('Card activated', exact=True)).to_be_visible()
        page.get_by_role('button', name='Flex · Card 1 · Card details').click()
    else:
        tile = page.locator('#owned-cards').get_by_role('button', name='Flex', exact=False)
        tile.hover()
        expect(page.get_by_role('region', name='Card details')).to_be_visible()
        tile.click()
        page.get_by_role('button',name='Show',exact=True).click()
    expect(page.get_by_text('0000 0000 0000 0000')).to_be_visible()
    expect(page.get_by_text('Add to Wallet', exact=True)).to_have_count(0)
    expect(page.get_by_role('button', name='Add to Apple Wallet')).to_have_count(0)
    if width < 768:
        tile = page.get_by_role('button', name='Flex · Card 1 · Card details')
        expect(tile).to_contain_text('0000 0000 0000 0000')
        tile.click()
        expect(tile).to_have_attribute('aria-pressed', 'false')
        expect(page.get_by_text('0000 0000 0000 0000')).to_have_count(0)
    else:
        page.get_by_role('button',name='Hide',exact=True).click()
    expect(page.locator('#owned-cards')).to_contain_text('Active')
    if width >= 768:
        assert 'history' not in calls
        page.locator('#owned-cards').get_by_role('button',name='Activity',exact=True).click()
    expect(page.get_by_text('Card activated',exact=True)).to_be_visible()
    assert calls.count('history') == 1
    if width < 768:
        extra_card = True
        page.reload()
        first = page.get_by_role('button', name='Flex · Card 1 · Card details')
        second = page.get_by_role('button', name='Business · Card 2 · Card details')
        second.focus()
        second.press('Enter')
        expect(history).to_contain_text('+$12.34')
        expect(second).to_have_attribute('aria-pressed', 'true')
        expect(second).to_contain_text('0000 0000 0000 0000')
        expect(page.get_by_role('button', name='Add to Apple Wallet')).to_be_disabled()
        first.evaluate("tile => tile.parentElement.scrollTo({left:0,behavior:'instant'})")
        expect(history).not_to_contain_text('+$12.34')
        expect(history).to_contain_text('Card activated')
        expect(second).to_have_attribute('aria-pressed', 'false')
        expect(page.get_by_text('0000 0000 0000 0000')).to_have_count(0)
        extra_card = False
    else:
        extra_card = True
        page.reload()
        page.locator('#owned-cards').get_by_role('button', name='Business', exact=True).click()
        expect(page.get_by_text('Add to Wallet', exact=True)).to_be_visible()
        extra_card = False
    page.goto(origin + '/dashboard/cards?step=network')
    expect(page).to_have_url(origin + '/dashboard/add-money')
    expect(page.get_by_role('complementary', name='Selected card')).to_contain_text('Flex')
    amount = page.get_by_label('Amount in USDT')
    confirm = page.get_by_role('button', name='Confirm simulated top up')
    for raw in ['10.123', '1,000.00', '0', '21474836.48']:
        amount.fill(raw)
        expect(amount).to_have_attribute('aria-invalid', 'true')
        expect(page.locator('#funding-amount-error')).to_be_visible()
        expect(confirm).to_be_disabled()
        expect(page.get_by_text('—', exact=True)).to_be_visible()
    for raw in ['10.50', '10,50']:
        amount.fill(raw)
        expect(confirm).to_be_enabled()
        expect(page.get_by_text('3.5% · $0.37')).to_be_visible()
        expect(page.get_by_text('$10.13')).to_be_visible()
    amount.fill('1000,00')
    expect(page.get_by_text('3.5% · $35.00')).to_be_visible()
    expect(page.get_by_text('$965.00')).to_be_visible()
    page.get_by_role('button', name='Confirm simulated top up').click()
    expect(page.get_by_role('status')).to_contain_text('Top up recorded')
    issued_card = True
    page.goto(origin + '/dashboard/cards?invoice=' + live_ref)
    expect(page.get_by_text('Payment received · Card issued')).to_be_visible()
    page.get_by_role('link', name='View issued cards').click()
    live = page.get_by_role('region', name='Issued cards')
    expect(live.get_by_role('heading', name='Flex')).to_be_visible()
    live.get_by_role('button', name='Show card details').click()
    live.get_by_label('Code sent to your email').fill('123456')
    live.get_by_role('button', name='Verify and show details').click()
    expect(live.get_by_text('4000 0000 0000 0042')).to_be_visible()
    live.get_by_role('button', name='Hide details').click()
    expect(page.get_by_text('4000 0000 0000 0042')).to_have_count(0)
    issued_card = False
    received = True
    page.goto(origin + '/dashboard/cards?invoice=' + live_ref)
    expect(page.get_by_text('Payment received · Ready to activate')).to_be_visible()
    page.get_by_role('button', name='Activate', exact=True).click()
    expect(page.get_by_text('Payment received · Test card active')).to_be_visible()
    page.get_by_role('link', name='View issued cards').click()
    live.get_by_role('button', name='Show card details').click()
    expect(live.get_by_text('0000 0000 0000 0042')).to_be_visible()
    expect(live.get_by_text('Test card · Demo details only')).to_be_visible()
    if width < 768:
        page.get_by_role('button', name='Open menu').click()
    fail_logout = True
    page.get_by_role('button', name='Log out').click()
    expect(page.get_by_role('alert')).to_contain_text('Could not confirm sign-out')
    page.get_by_role('button', name='Log out').click()
    expect(dialog.get_by_role('heading')).to_have_text('Log in to Surf Card')
    page.goto(origin + '/dashboard')
    expect(dialog.get_by_label('Email', exact=True)).to_be_visible()
    assert not signed_in
    assert calls.count('fund') == 1 and calls.count('fund-status') == 1
    assert not errors, errors
    assert {'portfolio','create','view','simulate','fund'}.issubset(calls)
    context.close()
    print(f'{width}×{height}: OTP, retry after expiry or interruption, account refresh, logout, cards and simulated funding passed')

if __name__ == '__main__':
    from portfolio_cache import check_cache
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN') or '/usr/bin/chromium')
        for viewport in [(1366, 768), (390, 844)]:
            check(browser, *viewport)
            check_cache(browser, dist, origin, viewport[0])
        browser.close()
))
            expect(page.locator('#mobile-navigation :is(a, [aria-disabled="true"]) svg[viewBox="0 0 20 20"] path')).to_have_count(7)
            page.get_by_role('button', name='Close menu', exact=True).click()
        else:
            page.get_by_role('button', name='Product', exact=True).hover()
            expect(page.locator('#product-menu a[href="/virtual-card"]')).to_contain_text('Virtual card')
            page.keyboard.press('Escape')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.get_by_role('link', name='About Us', exact=True).click()
        expect(page).to_have_url(origin + '/about-us')
        expect(page.get_by_role('heading', level=1)).to_contain_text('cryptocurrency payments')
        check_card_plans(page)
        page.get_by_role('link', name='See plans', exact=True).click()
        expect(page.get_by_role('heading', level=1)).to_have_text('Choose Your Card')
        check_card_plans(page)
    page.set_viewport_size(original)


def check_step_animations(page, reduced_motion):
    page.emulate_media(reduced_motion=reduced_motion)
    section = page.locator('#how-it-works')
    expect(section.locator('button, [role="button"], video[controls]')).to_have_count(0)
    for slug in ('create-account', 'top-up-crypto', 'pay-anytime'):
        image = section.locator(f'img[src="/images/how-it-works/{slug}.gif"]')
        image.scroll_into_view_if_needed()
        image.evaluate('image => image.decode()')
        first = image.screenshot()
        for _ in range(8):
            page.wait_for_timeout(250)
            if image.screenshot() != first:
                break
        else:
            raise AssertionError(f'{slug} stayed on one frame ({reduced_motion})')
    page.emulate_media(reduced_motion='no-preference')


def check_motion_alignment(card, section):
    errors = card.evaluate("""(tile, plans) => {
        const layer = tile.querySelector(':scope > [inert]')
        const originals = plans ? [...tile.children].filter(n => n !== layer)
            : [...tile.querySelectorAll('h2, h3, p')].filter(n => !layer.contains(n))
        const copies = plans ? [...layer.children]
            : [...layer.querySelectorAll('h2, h3, p')]
        if (!originals.length || originals.length !== copies.length) return ['missing cells']
        return originals.flatMap((node,i) => {
            const a = node.getBoundingClientRect(), b = copies[i].getBoundingClientRect()
            return ['left','top','width','height'].filter(k => Math.abs(a[k]-b[k]) > 2)
                .map(k => [i,k,a[k],b[k]])
        })
    }""", section == '#pricing')
    assert not errors, (section, errors)


def check_card_reveals(page, width, preference):
    page.emulate_media(reduced_motion=preference)
    page.mouse.move(1, 1)
    page.goto(origin)
    page.evaluate('document.fonts.ready')
    expect(page.get_by_role('button', name=re.compile(r'^(Enable animations|Включить анимацию)$'))).to_have_count(0)
    print('Card motion preference', preference, width, flush=True)
    for section, index, shape in [('#built-for-business', 0, 'circle'), ('#pricing', int(width >= 768), 'polygon')]:
        tile = page.locator(section + ' article').nth(index)
        tile.evaluate("node => node.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(200)
        assert not tile.locator(':scope > [inert]').evaluate("el => el.getAnimations().some(a=>a.effect.getKeyframes()[0].clipPath)")
        tile.focus()
        tile.press('Escape')
        tile.locator(':scope > [data-closing]').wait_for(state='detached')
        tile.press('Enter')
        page.wait_for_function("""([selector, index, shape]) => {
          const layer = document.querySelectorAll(selector+' article')[index].querySelector(':scope > [inert]')
          return layer && layer.getAnimations().some(a => a.playState==='running' &&
            a.effect.getKeyframes().some(k => k.clipPath?.startsWith(shape)))
        }""", arg=[section, index, shape], timeout=5000)
        layer = tile.locator(':scope > [inert]')
        clips = layer.evaluate("""async el => {
            const a = el.getAnimations().find(a=>a.effect.getKeyframes()[0].clipPath)
            await a.ready
            a.pause()
            await a.ready
            const samples = [.15,.55,.95].map(t=>{
              a.currentTime = t*a.effect.getTiming().duration
              return getComputedStyle(el).clipPath
            })
            a.play()
            return samples
        }""")
        assert len(set(clips)) == 3 and all(x.startswith(shape) for x in clips), clips
        print('Verified reveal', width, section, shape, flush=True)
        tile.press('Escape')
        if width >= 1025:
            for i in [index] + [n for n in range(page.locator(section+' article').count()) if n != index]:
                card = page.locator(section+' article').nth(i)
                card.evaluate("el => el.scrollIntoView({block:'center',behavior:'instant'})")
                page.wait_for_timeout(200)
                pos = card.bounding_box()
                x, y = pos['x']+pos['width']/2, pos['y']+pos['height']/2
                surface = card.locator(':scope > [inert]')
                for attempt in range(2):
                    page.mouse.move(x, y)
                    sample = surface.evaluate("""async el => {
                      const a = el.getAnimations().find(a=>a.effect.getKeyframes()[0].clipPath)
                      if (!a) return null
                      await a.ready
                      const start = a.currentTime / a.effect.getTiming().duration
                      const first = getComputedStyle(el).clipPath
                      await new Promise(resolve=>setTimeout(resolve, 180))
                      return [start, first, getComputedStyle(el).clipPath, a.playbackRate]
                    }""")
                    assert sample and sample[0] < .35 and sample[3] > 0, (section,i,attempt,sample)
                    assert sample[1] != sample[2] and sample[2].startswith(shape), (section,i,attempt,sample)
                    check_motion_alignment(card, section)
                    page.mouse.move(1, 1)
                    assert surface.evaluate("""el => el.hasAttribute('data-closing') &&
                      el.getAnimations().some(a => a.effect.getKeyframes()[0].clipPath)""")
                    page.wait_for_timeout(100)
                    check_motion_alignment(card, section)
                print('Pointer entry and re-entry OK', width, section, i, flush=True)



def check_stationary_hover(page, width):
    page.set_viewport_size({'width': width, 'height': 768 if width == 1366 else 1080})
    page.goto(origin)
    page.evaluate('document.fonts.ready')
    for section in ('#built-for-business', '#pricing'):
        page.mouse.move(2, 2)
        card = page.locator(section + ' article').first
        card.evaluate("el => window.scrollBy({top:el.getBoundingClientRect().top-innerHeight*.78, behavior:'instant'})")
        page.wait_for_timeout(160)
        box = card.bounding_box()
        page.mouse.move(box['x'] + box['width']/2, page.viewport_size['height']*.38)
        # Keep the physical mouse still, scroll the card under it in 24 frames.
        stats = card.evaluate("""async el => {
            const layer = el.querySelector(':scope > [inert]')
            const start = scrollY, delta = el.getBoundingClientRect().top - innerHeight*.24
            const frames = []
            let early = 0, last = 0, stopped = 0
            const record = () => { stopped = performance.now() }
            window.addEventListener('scroll', record)
            for (let i=1;i<=24;i++) {
                const now = await new Promise(requestAnimationFrame)
                if (last) frames.push(now-last)
                last = now
                if (el.className.includes('isLit')) early++
                scrollTo({top:start + delta*i/24, behavior:'instant'})
            }
            await new Promise(requestAnimationFrame)
            window.removeEventListener('scroll', record)
            const deadline = performance.now()+1500
            while (!el.className.includes('isLit') && performance.now()<deadline)
                await new Promise(requestAnimationFrame)
            const delay = performance.now()-stopped
            const active = el.className.includes('isLit')
            const clip = () => getComputedStyle(layer).clipPath
            const before = clip()
            await new Promise(resolve=>setTimeout(resolve,200))
            return {early,active,delay:Math.round(delay),moving:before!==clip(),
                    fps:Math.round(1000*frames.length/frames.reduce((a,b)=>a+b)),
                    longFrames:frames.filter(t=>t>50).length}
        }""")
        print('Stationary hover', width, section, stats, flush=True)
        assert not stats['early'] and stats['active'] and stats['moving'] and stats['delay'] >= 105, stats
        check_motion_alignment(card, section)
        page.mouse.wheel(0, 40)
        # Sample each frame before the 120 ms idle timer can reverse the exit.
        page.wait_for_function("""selector => {
            const layer = document.querySelector(selector + ' article > [inert]')
            return layer.dataset.closing === 'true' && layer.getAnimations().some(a =>
                a.effect.getKeyframes()[0].clipPath)
        }""", arg=section, polling='raf', timeout=1500)
        page.mouse.move(2, 2)
        page.wait_for_timeout(220)
        assert not card.evaluate("el => el.className.includes('isLit')")


def check_public_waves(page):
    paths = ('/', '/virtual-card', '/cards-for-igaming', '/cards-for-ai-tools',
             '/cards-for-ads', '/cards-for-saas', '/cards-for-subscriptions')
    for path in paths:
        page.goto(origin + path)
        check_card_plans(page)
        for heading in ('#flow-title', '#steps-title'):
            intro = page.locator(heading).locator('..')
            intro.wait_for(state='visible')
            page.evaluate('document.fonts.ready')
            intro.evaluate("el => el.scrollIntoView({block: 'center', behavior: 'instant'})")
            first = intro.screenshot()
            for _ in range(4):
                page.wait_for_timeout(250)
                if first != intro.screenshot():
                    break
            else:
                raise AssertionError(f'Wave stayed still at {path} {heading}')


def check_gaming_guides(page):
    guides = page.get_by_role('region', name='Guides & News')
    expect(guides.get_by_role('heading', name='Guides & News')).to_be_in_viewport()
    links = guides.get_by_role('link')
    paths = ('/blog/how-to-top-up-your-account/', '/blog/how-to-add-a-card-to-google-wallet/',
             '/blog/crypto-security-the-weak-link-is-not-always-the-chain/',
             '/blog/how-to-add-a-card-to-apple-wallet/')
    expect(links).to_have_count(len(paths))
    expect(links.first).to_have_accessible_name('How to top up your account')
    expect(links.nth(2)).to_have_accessible_name('The crypto security race is changing')
    for index, path in enumerate(paths):
        link = links.nth(index)
        expect(link).to_have_attribute('href', path if index == 0 else origin + path)
        title = link.inner_text()
        link.click()
        expect(page).to_have_url(origin + path)
        heading = page.get_by_role('heading', level=1)
        if index == 2:
            expect(heading).to_contain_text(title)
        else:
            expect(heading).to_have_text(title)
        if index == 0:
            expect(page.locator('.journal-story tbody td:first-child')).to_have_text([
                'TRON', 'BNB Smart Chain', 'Ethereum', 'Polygon', 'Solana',
            ])
            expect(page.locator('.journal-story aside')).to_contain_text('simulated')
            expect(page.locator('.journal-story')).to_contain_text('100 USDT with a 3.5% fee, you pay $3.50')
            expect(page.locator('.journal-story')).to_contain_text('$96.50')
            page.locator('.journal-back').click()
            feature = page.locator('.journal-feature')
            expect(feature.get_by_role('heading')).to_have_text(title)
            expect(feature).to_have_attribute('href', path.rstrip('/'))
            page.go_back()
            expect(heading).to_have_text(title)
        page.go_back()
        expect(guides).to_be_visible()


def check_mobile_dock(page):
    dock = page.get_by_role('navigation', name='Mobile dashboard')
    menu = dock.get_by_role('button', name='Open menu')
    panel = page.get_by_role('complementary', name='Account menu')
    original = page.viewport_size
    for width, height in ((320, 568), (390, 844), (844, 390), (1024, 768)):
        page.set_viewport_size({'width': width, 'height': height})
        expect(dock.locator('a, button')).to_have_text(['Home', 'Cards', 'Add money', 'Menu'])
        bounds = dock.bounding_box()
        assert 0 <= bounds['y'] and bounds['y'] + bounds['height'] <= height
        for item in dock.locator('button, a').all():
            box = item.bounding_box()
            assert box['width'] >= 44 and box['height'] >= 44
        menu.click()
        expect(panel.get_by_role('link', name='Support')).to_be_focused()
        assert panel.bounding_box()['y'] + panel.bounding_box()['height'] <= bounds['y']
        page.keyboard.press('Escape')
        expect(menu).to_be_focused()
        expect(panel).to_be_hidden()
    menu.click()
    page.set_viewport_size({'width': 1366, 'height': 768})
    expect(dock).to_be_hidden()
    expect(page.locator('nav[aria-label="Mobile dashboard"]')).to_have_attribute('data-open', 'false')
    expect(panel).to_be_visible()
    page.set_viewport_size(original)
    expect(panel).to_be_hidden()
    menu.click()
    dock.get_by_role('link', name='Home').click()
    expect(dock.get_by_role('link', name='Home')).to_have_attribute('aria-current', 'page')
    expect(panel).to_be_hidden()

    balance = page.get_by_role('region', name='Total Balance')
    style = 'e => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]'
    get_card = balance.get_by_role('link', name='Get a card', exact=True)
    assert get_card.evaluate(style) == balance.get_by_role('link', name='Add money').evaluate(style)
    assert get_card.evaluate(style) == balance.get_by_role('button', name='Activity').evaluate(style)
    dismiss = page.get_by_role('button', name='Dismiss new card offer')
    dismiss.click()
    expect(dismiss).to_have_count(0)
    menu.click()
    panel.get_by_role('link', name='Settings').click()
    offer = page.get_by_role('checkbox', name='Show the new card offer on mobile Home')
    expect(offer).not_to_be_checked()
    offer.check()
    dock.get_by_role('link', name='Home').click()
    expect(dismiss).to_be_visible()
    menu.click()
    panel.get_by_role('link', name='Support').click()
    expect(page.get_by_role('heading', name='Support', exact=True).first).to_be_visible()
    expect(menu).to_have_attribute('aria-expanded', 'false')


def check(browser, width, height):
    context = browser.new_context(viewport=dict(width=width, height=height), device_scale_factor=1)
    page = context.new_page()
    errors = []
    calls = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    signed_in = paid = funded = False
    extra_card = False
    expire_code = fail_restore = expire_account = fail_logout = False
    rotations = 0

    live_ref = 'live-' + 'a' * 32
    received = False
    simulation_active = False
    issued_card = False
    def serve(route):
        nonlocal signed_in, paid, funded, rotations, fail_restore, expire_account, fail_logout
        request = route.request
        nonlocal simulation_active
        url = urlparse(request.url)
        def reply(data, status=200):
            route.fulfill(status=status, json=data)
        if url.hostname == 'api.surf.cards':
            body = request.post_data_json or {}
            if url.path == '/api/auth/email-code/request':
                calls.append('request-code')
                assert body == {'email': email}
                field = page.get_by_role('dialog').get_by_label('Verification code')
                expect(field).to_be_focused()
                expect(field).to_be_editable()
                login = page.get_by_role('dialog').get_by_role('button', name='Log in')
                expect(login).to_be_disabled()
                if calls.count('request-code') == 1:
                    return reply({'code': 'mail_unavailable'}, 503)
                if calls.count('request-code') == 2:
                    # Simulate an AutoFill suggestion arriving before the API returns.
                    field.evaluate("""el => {
                        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
                        setValue.call(el, '012345')
                        el.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertReplacementText'}))
                    }""")
                    expect(field).to_have_value('012345')
                    expect(login).to_be_disabled()
                    field.evaluate('el => el.form.requestSubmit()')
                return reply({'challenge': challenge})
            if url.path == '/api/auth/email-code/verify':
                assert body['challenge'] == challenge and body['email'] == email
                calls.append('verify-code')
                if expire_code:
                    return reply({'code': 'request_new_code'}, 401)
                if body['code'] != '748291':
                    return reply({'code': 'incorrect_code'}, 401)
                signed_in = True
                return reply({'customerId': 'surf-account-7'})
            if url.path == '/api/auth/refresh':
                if not signed_in:
                    return reply({}, 401)
                if fail_restore:
                    fail_restore = False
                    return reply({}, 503)
                rotations += 1
                return reply({'jwt': f'fixture-token-{rotations}'})
            if url.path == '/api/auth/logout':
                if fail_logout:
                    fail_logout = False
                    return reply({}, 503)
                assert request.headers['authorization'] == f'Bearer fixture-token-{rotations}'
                signed_in = False
                return reply({'ok': True})
            if url.path == '/api/users/me' and signed_in:
                return reply({'id': 7, 'email': email})
            return reply({}, 404)
        if url.hostname not in ('surf.cards', 'pr-test.surfcard.pages.dev'):
            return route.abort()
        if url.path.startswith('/dashboard/account-api/'):
            action = url.path.split('/')[-1]
            assert signed_in and request.headers['authorization'] == f'Bearer fixture-token-{rotations}'
            data = request.post_data_json
            calls.append(action)
            if action == 'view' and received and data.get('reference') == live_ref:
                return reply(dict(invoice, reference=live_ref, mode='tron_mainnet', totalCents=100, state='simulated_active' if simulation_active else 'payment_received', address=None))
            if action == 'activate' and received:
                assert data == {'reference':live_ref}
                simulation_active = True
                return reply(dict(invoice,reference=live_ref,mode='tron_mainnet',totalCents=100,state='simulated_active',address=None))
            if action == 'test-card-details' and simulation_active:
                assert data == {'reference':live_ref}
                return reply(dict(pan='0000000000000042',cvv='000',expMonth=12,expYear=2030))
            if action == 'card-code' and issued_card:
                assert data == {'reference': live_ref}
                return reply(dict(challenge=challenge))
            if action == 'card-details' and issued_card:
                assert data == dict(reference=live_ref, challenge=challenge, code='123456')
                return reply(dict(pan='4000000000000042', cvv='000', expMonth=10, expYear=2030))
            if action == 'view' and data.get('reference') == live_ref and issued_card:
                return reply(dict(invoice, reference=live_ref, mode='tron_mainnet', state='issued', address=None))
            if action == 'portfolio':
                if data.get('view') == 'history':
                    calls.append('history')
                    assert data['saleReference'] == reference
                    if data['cardNumber'] == 2:
                        return reply(dict(items=[dict(reference='second-top-up', createdAt='2026-12-06',
                                                      creditedCents=1234)], nextBefore=None))
                    assert data['cardNumber'] == 1
                    return reply(dict(items=[], nextBefore=None))
                if data.get('view') == 'fund-status':
                    calls.append('fund-status')
                    return reply(dict(receipt={'reference':'funding-1'} if funded else None))
                if expire_account:
                    expire_account = False
                    return reply({}, 401)
                return reply(dict(catalog=[product, dict(name='Apple & Google Pay', slug='apple-google-pay', priceUsd=1)], balanceCents=96500 if funded else 0,
                                  cards=([dict(card, balanceCents=96500 if funded else 0)] if paid else []) +
                                        ([dict(card, cardNumber=2, productName='Apple & Google Pay')] if extra_card else []),
                                  liveCards=([dict(reference=live_ref,productName='Virtual Card',last4='0042',network='Demo',status='active',providerMode='simulation',origin='purchase')] if simulation_active else [dict(reference=live_ref,productName='Virtual Card',last4='0042',network='visa',status='active')] if issued_card else []),
                                  fundingHistory=[], lastFundingReference='funding-1' if funded else None))
            if action == 'create':
                assert data['slug'] == 'virtual-card' and data['quantity'] == 1 and data['nonce']
                return reply(dict(reference=reference))
            if action in ('view','simulate'):
                assert data['reference'] == reference
                if action == 'simulate':
                    paid = True
                return reply(dict(invoice, state='paid' if paid else 'awaiting'))
            if action == 'fund':
                assert paid and data['saleReference'] == reference and data['grossCents'] == 100000 and data['retailBps'] == 350
                funded = True
                # Server recorded the top-up but the response was lost.
                return route.abort()
            return reply({}, 404)
        path = dist / url.path.lstrip('/')
        if not path.is_file() and request.is_navigation_request():
            path = dist / 'index.html'
        if not path.is_file():
            errors.append('Missing asset: ' + url.path)
            return route.fulfill(status=404, body='missing')
        return route.fulfill(path=path)

    context.route('**/*', serve)
    # Test both origins on the local bundle, with all API calls intercepted.
    for entry, destination in (
        ('/login?email=ignored&next=other', '/login'),
        ('/register', '/register'),
        ('/dashboard/email-code?next=cards', '/login?next=cards'),
    ):
        page.goto('https://pr-test.surfcard.pages.dev' + entry)
        expect(page).to_have_url(origin + destination)
        expect(page.get_by_role('dialog').get_by_label('Email', exact=True)).to_be_visible()
    assert calls.count('request-code') == 0
    for preference in ('reduce', 'no-preference'):
        check_card_reveals(page, width, preference)
    if width == 1366:
        page.set_viewport_size({'width': 1920, 'height': 1080})
        check_card_reveals(page, 1920, 'no-preference')
        for screen in (1920, 1366):
            check_stationary_hover(page, screen)
        page.set_viewport_size({'width': width, 'height': 768})
    check_public_waves(page)
    page.goto(origin + '/cards-for-igaming#gaming-guides')
    check_gaming_guides(page)
    tiles = page.locator('#supported-sites button:visible')
    expect(tiles).to_have_count(18)
    logo = tiles.first
    expect(logo).to_have_attribute('aria-label', 'PlayStation')
    logo.click()
    expect(logo).to_have_attribute('aria-pressed', 'true')
    expect(tiles.nth(1)).to_have_attribute('data-shift', 'true')
    logo.press('Escape')
    expect(logo).to_have_attribute('aria-pressed', 'false')
    expect(page.locator('#supported-sites [data-shift]')).to_have_count(0)
    page.goto(origin)
    faq = page.locator('#faq')
    expect(faq.locator('[aria-expanded="true"]')).to_have_count(0)
    question = faq.get_by_role('button').first
    answer = faq.locator('#' + question.get_attribute('aria-controls'))
    expect(answer).to_be_hidden()
    question.press('Enter')
    expect(answer).to_be_visible()
    question.press('Space')
    expect(answer).to_be_hidden()
    check_step_animations(page, 'reduce' if width < 768 else 'no-preference')
    if width == 390:
        check_public_layout(page)
        check_laptop_layout(page)
        check_responsive_storefront(page)
        page.goto(origin)
    expect(page.locator('#markets #exchange-title')).to_have_text('Pay for business across borders')
    expect(page.locator('#markets li')).to_have_text(['USD', 'USDT', 'USDC'])
    expect(page.locator('#pricing a', has_text='Get a new card')).to_have_count(3)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    page.get_by_role('link', name='Sign up', exact=True).click()
    dialog = page.get_by_role('dialog')
    expect(dialog.get_by_role('heading')).to_have_text('Create your Surf Card account')
    page.goto(origin + '/dashboard/cards')
    expect(dialog.get_by_role('heading')).to_have_text('Log in to Surf Card')
    phone = dialog.locator('img[src="/images/hero-phone-frame.png"]')
    assert phone.count() == 1 and phone.is_visible() == (width >= 768)
    dialog.get_by_label('Email', exact=True).fill(email)
    submit = dialog.get_by_role('button', name='Continue')
    if width == 1366:
        submit.hover()
        expect(submit).to_have_css('transform', 'matrix(1, 0, 0, 1, 0, -1)')
        page.emulate_media(reduced_motion='reduce')
        expect(submit).to_have_css('transform', 'none')
        page.emulate_media(reduced_motion='no-preference')
    submit.click()
    expect(dialog.get_by_role('alert')).to_contain_text('Email is temporarily unavailable')
    expect(dialog.get_by_label('Email', exact=True)).to_have_value(email)
    assert page.evaluate("!sessionStorage.getItem('surf.email-code.pending.v1')")
    # Capture focus before the user's submit event finishes, not after a network turn.
    page.evaluate("""() => document.addEventListener('submit', () => {
        window.focusOnSubmit = document.activeElement
    }, {once: true})""")
    submit.click()
    otp = dialog.get_by_label('Verification code')
    expect(dialog.get_by_role('button', name='Log in')).to_be_enabled()
    assert otp.evaluate('el => el === window.focusOnSubmit')
    expect(otp).to_be_focused()
    expect(otp).to_have_attribute('autocomplete', 'one-time-code')
    expect(otp).to_have_attribute('inputmode', 'numeric')
    expect(otp).to_have_css('opacity', '1')
    expect(otp).to_have_value('012345')
    assert calls.count('verify-code') == 0
    expect(dialog.get_by_text(email, exact=True)).to_be_visible()
    assert calls.count('request-code') == 2
    page.reload()
    expect(dialog.get_by_text(email, exact=True)).to_be_visible()
    code = dialog.get_by_label('Verification code')
    code.focus()
    page.keyboard.insert_text('123 4567')
    expect(code).to_have_value('')
    expect(dialog.get_by_role('alert')).to_contain_text('six digits')
    page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
      configurable:true, value:{readText:async () => '012-345'}
    })""")
    dialog.get_by_role('button', name='Paste code').click()
    expect(code).to_have_value('012345')
    assert calls.count('verify-code') == 0
    page.evaluate("delete navigator.clipboard")
    code.fill('12')
    code.press('End')
    page.keyboard.insert_text('074 829')
    expect(code).to_have_value('074829')
    assert calls.count('verify-code') == 0
    code.fill('123')
    expect(dialog.get_by_role('button', name='Log in')).to_be_disabled()
    dialog.get_by_label('Verification code').fill('000000')
    dialog.get_by_role('button', name='Log in').click()
    expect(dialog.get_by_role('alert')).to_contain_text('digits do not match')
    expire_code = True
    code.fill('')
    code.focus()
    page.keyboard.insert_text('748-291')
    expect(code).to_have_value('748291')
    dialog.get_by_role('button', name='Log in').click()
    expect(dialog.get_by_role('alert')).to_contain_text('expired')
    expect(dialog.get_by_role('button', name='Log in')).to_be_disabled()
    expire_code = False
    dialog.get_by_role('button', name='Resend code').click()
    expect(dialog.get_by_label('Verification code')).to_have_value('')
    expect(code).to_be_focused()
    page.keyboard.insert_text('748 291')
    expect(code).to_have_value('748291')
    fail_restore = True
    dialog.get_by_role('button', name='Log in').click()
    expect(dialog.get_by_role('alert')).to_contain_text('Email verified')
    verified = calls.count('verify-code')
    dialog.get_by_role('button', name='Log in').click()
    page.wait_for_url(origin + '/dashboard/cards')
    expect(page.locator('[data-surf-owned]')).to_be_attached()
    assert calls.count('verify-code') == verified
    page.wait_for_function("!sessionStorage.getItem('surf.email-code.pending.v1')")
    assert 'fixture-token-' not in page.evaluate('JSON.stringify([localStorage,sessionStorage])')
    expire_account = True
    page.goto(origin + '/dashboard')
    expect(page.get_by_role('region', name='Total Balance')).to_contain_text('0.00')
    expect(page.get_by_role('link', name='Choose your card')).to_be_visible()
    page.get_by_role('button',name='Active',exact=True).click()
    expect(page.get_by_role('heading',name='Card plans')).to_be_visible()
    expect(page.get_by_role('region',name='My cards')).to_contain_text('Choose a plan')
    if width < 768:
        expect(page.get_by_role('link',name='Chat with Surf support on Telegram')).to_have_attribute('href','https://t.me/surf_card')
    page.goto(origin + '/dashboard/support')
    expect(page.get_by_role('link',name='Open Telegram')).to_have_attribute('href','https://t.me/surf_card')
    expect(page.get_by_role('link',name='@surf_card')).to_have_attribute('href','https://t.me/surf_card')
    expect(page.get_by_role('link',name='support@surf.cards')).to_have_attribute('href','mailto:support@surf.cards')
    if width < 768:
        check_mobile_dock(page)
    page.goto(origin + '/dashboard')
    expect(page.get_by_text('Updated ', exact=False)).to_have_count(0)
    page.get_by_role('link', name='Add money', exact=True).last.click()
    expect(page).to_have_url(origin + '/dashboard/add-money')
    expect(page.get_by_text('Choose a card before adding money.')).to_be_visible()
    assert not expire_account
    for quantity in ['1.5', '0', '101', '', 'cards']:
        page.goto(origin + '/dashboard/cards?buy=virtual-card&quantity=' + quantity)
        expect(page.get_by_role('alert')).to_contain_text('1 to 100')
        expect(page.get_by_role('region', name='Choose payment method')).to_have_count(0)
    page.get_by_role('link', name='Back to card plans').click()
    summary = page.get_by_role('complementary').filter(has_text='Issuance fee')
    for query, label, price in [('', '1 card', '$49.00'), ('&quantity=100', '100 cards', '$4,900.00')]:
        page.goto(origin + '/dashboard/cards?buy=virtual-card' + query)
        expect(summary.get_by_role('heading')).to_have_text('Flex')
        expect(summary).to_contain_text(label)
        expect(summary).to_contain_text(price)
    page.goto(origin + '/dashboard/cards?buy=apple-google-pay')
    expect(summary.get_by_role('heading')).to_have_text('Business')
    expect(summary).to_contain_text('$1.00')
    page.goto(origin + '/dashboard/cards')
    if width < 768:
        expect(page.get_by_role('radio', name='Physical Crypto Card', exact=False)).to_be_disabled()
        expect(page.get_by_role('radio', name='Business', exact=False)).to_be_checked()
        expect(page.get_by_role('radio', name='Business', exact=False)).to_have_accessible_name(re.compile(r'\$1\.00'))
        page.get_by_role('radio', name='Flex', exact=False).check()
        page.get_by_role('button', name='Continue →').click()
    else:
        plans = page.get_by_role('button', name='Get a new card', exact=True)
        expect(plans).to_have_count(3)
        expect(plans.last).to_be_disabled()
        expect(page.locator('article h2')).to_have_text(['Flex', 'Business', 'Physical Crypto Card'])
        plans.first.click()
    methods = page.get_by_role('region', name='Choose payment method')
    expect(methods.get_by_role('button', name='TRON Nile testnet', exact=False)).to_be_enabled()
    methods.get_by_role('button', name='Simulation · No transfer', exact=False).click()
    expect(page.get_by_role('img', name='Invoice QR')).to_be_visible()
    expect(page.get_by_text('SIM-56dccb55')).to_be_visible()
    expect(summary.get_by_role('heading')).to_have_text('Flex')
    expect(page.get_by_role('link', name='Change payment method')).to_have_attribute('href', '/dashboard/cards?buy=virtual-card&quantity=1')
    page.get_by_role('button', name='Simulate USDT payment').click()
    page.wait_for_url(origin + '/dashboard')
    balance = page.get_by_role('region', name='Total Balance')
    expect(balance).to_contain_text('0.00')
    expect(balance).to_contain_text('1 card')
    if width < 768:
        balance.get_by_role('button', name='Hide balances').click()
        expect(balance).to_contain_text('••••••')
        balance.get_by_role('button', name='Show balances').click()
        history = page.get_by_role('region', name='Active', exact=True)
        expect(history.get_by_text('Card activated', exact=True)).to_be_visible()
        page.get_by_role('button', name='Flex · Card 1 · Card details').click()
    else:
        tile = page.locator('#owned-cards').get_by_role('button', name='Flex', exact=False)
        tile.hover()
        expect(page.get_by_role('region', name='Card details')).to_be_visible()
        tile.click()
        page.get_by_role('button',name='Show',exact=True).click()
    expect(page.get_by_text('0000 0000 0000 0000')).to_be_visible()
    expect(page.get_by_text('Add to Wallet', exact=True)).to_have_count(0)
    expect(page.get_by_role('button', name='Add to Apple Wallet')).to_have_count(0)
    if width < 768:
        tile = page.get_by_role('button', name='Flex · Card 1 · Card details')
        expect(tile).to_contain_text('0000 0000 0000 0000')
        tile.click()
        expect(tile).to_have_attribute('aria-pressed', 'false')
        expect(page.get_by_text('0000 0000 0000 0000')).to_have_count(0)
    else:
        page.get_by_role('button',name='Hide',exact=True).click()
    expect(page.locator('#owned-cards')).to_contain_text('Active')
    if width >= 768:
        assert 'history' not in calls
        page.locator('#owned-cards').get_by_role('button',name='Activity',exact=True).click()
    expect(page.get_by_text('Card activated',exact=True)).to_be_visible()
    assert calls.count('history') == 1
    if width < 768:
        extra_card = True
        page.reload()
        first = page.get_by_role('button', name='Flex · Card 1 · Card details')
        second = page.get_by_role('button', name='Business · Card 2 · Card details')
        second.focus()
        second.press('Enter')
        expect(history).to_contain_text('+$12.34')
        expect(second).to_have_attribute('aria-pressed', 'true')
        expect(second).to_contain_text('0000 0000 0000 0000')
        expect(page.get_by_role('button', name='Add to Apple Wallet')).to_be_disabled()
        first.evaluate("tile => tile.parentElement.scrollTo({left:0,behavior:'instant'})")
        expect(history).not_to_contain_text('+$12.34')
        expect(history).to_contain_text('Card activated')
        expect(second).to_have_attribute('aria-pressed', 'false')
        expect(page.get_by_text('0000 0000 0000 0000')).to_have_count(0)
        extra_card = False
    else:
        extra_card = True
        page.reload()
        page.locator('#owned-cards').get_by_role('button', name='Business', exact=True).click()
        expect(page.get_by_text('Add to Wallet', exact=True)).to_be_visible()
        extra_card = False
    page.goto(origin + '/dashboard/cards?step=network')
    expect(page).to_have_url(origin + '/dashboard/add-money')
    expect(page.get_by_role('complementary', name='Selected card')).to_contain_text('Flex')
    amount = page.get_by_label('Amount in USDT')
    confirm = page.get_by_role('button', name='Confirm simulated top up')
    for raw in ['10.123', '1,000.00', '0', '21474836.48']:
        amount.fill(raw)
        expect(amount).to_have_attribute('aria-invalid', 'true')
        expect(page.locator('#funding-amount-error')).to_be_visible()
        expect(confirm).to_be_disabled()
        expect(page.get_by_text('—', exact=True)).to_be_visible()
    for raw in ['10.50', '10,50']:
        amount.fill(raw)
        expect(confirm).to_be_enabled()
        expect(page.get_by_text('3.5% · $0.37')).to_be_visible()
        expect(page.get_by_text('$10.13')).to_be_visible()
    amount.fill('1000,00')
    expect(page.get_by_text('3.5% · $35.00')).to_be_visible()
    expect(page.get_by_text('$965.00')).to_be_visible()
    page.get_by_role('button', name='Confirm simulated top up').click()
    expect(page.get_by_role('status')).to_contain_text('Top up recorded')
    issued_card = True
    page.goto(origin + '/dashboard/cards?invoice=' + live_ref)
    expect(page.get_by_text('Payment received · Card issued')).to_be_visible()
    page.get_by_role('link', name='View issued cards').click()
    live = page.get_by_role('region', name='Issued cards')
    expect(live.get_by_role('heading', name='Flex')).to_be_visible()
    live.get_by_role('button', name='Show card details').click()
    live.get_by_label('Code sent to your email').fill('123456')
    live.get_by_role('button', name='Verify and show details').click()
    expect(live.get_by_text('4000 0000 0000 0042')).to_be_visible()
    live.get_by_role('button', name='Hide details').click()
    expect(page.get_by_text('4000 0000 0000 0042')).to_have_count(0)
    issued_card = False
    received = True
    page.goto(origin + '/dashboard/cards?invoice=' + live_ref)
    expect(page.get_by_text('Payment received · Ready to activate')).to_be_visible()
    page.get_by_role('button', name='Activate', exact=True).click()
    expect(page.get_by_text('Payment received · Test card active')).to_be_visible()
    page.get_by_role('link', name='View issued cards').click()
    live.get_by_role('button', name='Show card details').click()
    expect(live.get_by_text('0000 0000 0000 0042')).to_be_visible()
    expect(live.get_by_text('Test card · Demo details only')).to_be_visible()
    if width < 768:
        page.get_by_role('button', name='Open menu').click()
    fail_logout = True
    page.get_by_role('button', name='Log out').click()
    expect(page.get_by_role('alert')).to_contain_text('Could not confirm sign-out')
    page.get_by_role('button', name='Log out').click()
    expect(dialog.get_by_role('heading')).to_have_text('Log in to Surf Card')
    page.goto(origin + '/dashboard')
    expect(dialog.get_by_label('Email', exact=True)).to_be_visible()
    assert not signed_in
    assert calls.count('fund') == 1 and calls.count('fund-status') == 1
    assert not errors, errors
    assert {'portfolio','create','view','simulate','fund'}.issubset(calls)
    context.close()
    print(f'{width}×{height}: OTP, retry after expiry or interruption, account refresh, logout, cards and simulated funding passed')

if __name__ == '__main__':
    from portfolio_cache import check_cache
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN') or '/usr/bin/chromium')
        for viewport in [(1366, 768), (390, 844)]:
            check(browser, *viewport)
            check_cache(browser, dist, origin, viewport[0])
        browser.close()
