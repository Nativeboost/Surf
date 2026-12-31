from datetime import datetime, timedelta, timezone
"""Exercise the production bundle at the public origin with an isolated account API."""
import base64
import hashlib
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
product = dict(name='Virtual Card', slug='virtual-card', priceUsd=49.90)
card = dict(productName='Virtual Card', saleReference=reference, cardNumber=1, status='active',
            balanceCents=0, retailBps=300, activeSince='2026-12-01T10:00:00Z')
invoice = dict(reference=reference, productName='Virtual Card', quantity=1, totalCents=4990,
               mode='simulation', address='SIM-56dccb55', qr='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
               expiresAt='2099-12-01T10:00:00Z')

# The approved SVG has 19 smooth curves meeting at (160, 100). Older clients
# may still have the parallel-line illustration cached at the unversioned URL.
CARD_WAVES_SHA256 = '0f0083ef0d14d85743fb15d43d6399b2670a8485f13a15a41f11497397324648'


def check_card_waves(art):
    url = art.evaluate(r'''async el => {
        const layer = getComputedStyle(el, '::before')
        const match = /^url\("([^"]+)"\)$/.exec(layer.backgroundImage)
        if (!match || layer.content === 'none' || layer.display === 'none' ||
            Number(layer.opacity) === 0 || layer.backgroundSize !== '100% 100%' ||
            layer.backgroundPosition !== '50% 50%') return null
        const image = new Image()
        image.src = match[1]
        await image.decode()
        return image.src
    }''')
    assert url, 'Missing or misaligned card waves'
    path = urlparse(url).path
    assert re.fullmatch(r'/assets/card-wave-lines-[\w-]+\.svg', path), path
    digest = hashlib.sha256((dist / path.lstrip('/')).read_bytes()).hexdigest()
    assert digest == CARD_WAVES_SHA256, 'Card artwork differs from the approved SVG'


def check_card_symbols(art, *, mastercard=True):
    expect(art.locator('img')).to_be_visible()
    check_card_waves(art)
    expect(art.locator('[data-network="mastercard"]')).to_have_count(int(mastercard))
    assert art.evaluate('''async el => {
        await document.fonts.ready
        const face = el.getBoundingClientRect()
        const brand = el.firstElementChild, label = el.lastElementChild
        const words = brand.querySelector('span'), mark = brand.querySelector('img')
        const wordStyle = getComputedStyle(words)
        const center = node => (node.getBoundingClientRect().top + node.getBoundingClientRect().bottom) / 2
        if (!wordStyle.fontFamily.startsWith('Montserrat') || wordStyle.fontWeight !== '500' ||
            getComputedStyle(words.querySelector('b')).fontWeight !== '700' ||
            Math.abs(center(mark) - center(words)) > 1) return false
        const typeSize = parseFloat(getComputedStyle(label).fontSize)
        const [chip, tap] = [...el.querySelectorAll('svg:not([data-network])')].map(e => e.getBoundingClientRect())
        const logo = el.querySelector('[data-network]')?.getBoundingClientRect()
        return words.getBoundingClientRect().width > 0 &&
            brand.getBoundingClientRect().right < label.getBoundingClientRect().left &&
            label.getBoundingClientRect().right <= face.right &&
            typeSize >= Math.min(14, face.width * .043) && typeSize <= face.width * .08 &&
            chip && tap && chip.width > 0 && tap.width > 0 &&
            chip.left >= face.left && chip.right < face.left + face.width / 2 &&
            tap.left > face.left + face.width / 2 && tap.right <= face.right &&
            Math.abs(chip.top - tap.top) < 1 &&
            (!logo || (logo.left > face.left + face.width * .7 && logo.top > tap.bottom &&
                logo.right <= face.right && logo.bottom <= face.bottom))
    }'''), 'Card artwork is incomplete, misaligned or out of scale'


def check_mobile_card_row(tile):
    expect(tile).to_be_visible()
    assert tile.evaluate('''async el => {
        await document.fonts.ready
        const face = el.querySelector('[data-artwork]').getBoundingClientRect()
        const row = el.closest('#owned-cards').getBoundingClientRect()
        const chip = el.querySelector('[data-artwork] svg').getBoundingClientRect()
        const balance = el.querySelector('strong').getBoundingClientRect()
        const center = r => r.y + r.height / 2
        return Math.abs(face.left - row.left) < 1 && Math.abs(face.right - row.right) < 1 &&
            chip.right < balance.left && Math.abs(center(chip) - center(face)) < 1 &&
            Math.abs(center(balance) - center(chip)) < 1
    }'''), 'Card should span the row with the balance aligned to the chip'


def check_card_plans(page):
    plans = page.locator('#pricing article')
    expect(page.locator('#pricing article > [inert][aria-hidden="true"]')).to_have_count(3)
    expect(plans.locator('h3')).to_have_text(['Flex+', 'Business', 'Physical Crypto Card'])
    badges = plans.nth(1).get_by_text('Most popular', exact=True)
    expect(badges).to_have_count(2)  # Base and inert wave layer
    for badge in badges.all():
        expect(badge.locator('svg[aria-hidden="true"] path')).to_have_count(2)
    expect(plans.first).not_to_contain_text('Apple Pay')
    expect(plans.nth(1).locator('p').first).to_have_text('Apple Pay & Google Pay')
    for plan, fee in [('virtual', '3%'), ('wallet', '3.5%')]:
        expect(page.locator(f'#pricing article[data-plan="{plan}"]')).to_contain_text(f'{fee} crypto top-up fee')
    expect(plans.last).to_contain_text('3.5% crypto top-up fee')
    expect(plans.last).to_contain_text('Premium support')
    expect(page.locator('#fees tbody tr').filter(has_text='Crypto top-up fee').locator('td')).to_have_text(['3%', '3.5%', '3.5%'])
    expect(page.locator('footer a[href="/virtual-card"]')).to_have_text('Virtual card')
    expect(plans.nth(1)).to_contain_text('Apple Pay & Google Pay')
    expect(plans.last.locator('strong')).to_have_text('$450.00')
    expect(plans.last.get_by_text('/ Coming soon', exact=True)).to_be_visible()
    heading = 'PHYSICAL CARD' if page.viewport_size['width'] < 768 else 'PHYSICAL CRYPTO CARD'
    expect(page.locator('#fees thead th')).to_have_text(['FEATURES', 'FLEX+', 'BUSINESS', heading], use_inner_text=True)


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
            if path == '/virtual-card':
                hero = page.locator('section[aria-labelledby="hero-title"]')
                expect(hero.locator('h1')).to_have_text('Virtual card for online payments')
                expect(hero).to_contain_text('Get your virtual card in minutes.')
                expect(hero).not_to_contain_text('Flex+')
                expect(hero.get_by_text('Crypto cards', exact=True)).to_be_visible()
                expect(hero.get_by_text('No monthly fees', exact=True)).to_be_visible()
                expect(hero.get_by_role('link', name='Get a Card', exact=True)).to_have_attribute('href', '/register')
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
        artwork = page.locator('#markets svg[data-exchange-artwork]')
        expect(artwork).to_be_visible()
        expect(artwork.locator(':scope > svg')).to_have_count(5)
        if mobile:
            assert abs(artwork.bounding_box()['x'] - 12) < 1
            assert abs(artwork.bounding_box()['width'] - width + 24) < 1
        plans = page.locator('#pricing article')
        expect(plans).to_have_count(3)
        page.evaluate('document.fonts.ready')
        comparison = page.locator('section[aria-labelledby="comparison-title"]')
        expect(comparison.locator('tbody th')).to_have_text([
            'Verification' if mobile else 'Identity verification',
            'Monthly maintenance',
            'Daily limit' if mobile else 'Daily spending limit',
            'Digital wallets' if mobile else 'Digital wallets supported',
            'Card issuance',
        ], use_inner_text=True)
        expect(plans.last.locator('p').first).to_have_text(
            'Premium metal card' if mobile else 'Premium metal card for everyday spend', use_inner_text=True)
        expect(comparison.locator('tbody th svg:visible')).to_have_count(5 if mobile else 0)
        expect(comparison.locator('tbody td svg:visible')).to_have_count(0 if mobile else 5)
        if mobile:
            expect(comparison.locator('thead th').nth(1)).to_have_css('justify-content', 'center')
            proof = comparison.locator('tbody tr').first.locator('td').last
            expect(proof).to_have_text('Passport & utility bill', use_inner_text=True)
            assert proof.evaluate('''cell => cell.scrollWidth <= cell.clientWidth &&
                cell.querySelector('span:last-child').getClientRects().length === 1'''), width
            expect(page.locator('#fees thead th').last).to_have_text('PHYSICAL CARD', use_inner_text=True)
            expect(page.locator('#fees tbody th').first).to_have_css('font-weight', '500')
            expect(page.locator('#fees tbody td').first).to_have_css('font-weight', '600')
            assert page.locator('#fees tbody tr').first.evaluate('''row =>
                getComputedStyle(row.cells[0]).color !== getComputedStyle(row.cells[1]).color''')
        assert comparison.locator('table').evaluate('e => e.scrollWidth <= e.clientWidth')
        expect(page.locator('#fees tbody th')).to_have_text([
            'Issuance fee' if mobile else 'One-time issuance fee',
            'Monthly fee' if mobile else 'Monthly maintenance fee',
            'Crypto top-up fee', 'Online purchases', 'Card validity',
            'Apple & Google Pay' if mobile else 'Apple Pay & Google Pay',
            'ATM withdrawals' if mobile else 'Global ATM withdrawals',
            'Tap-to-Pay' if mobile else 'In-store Tap-to-Pay',
        ], use_inner_text=True)
        expect(page.locator('#fees del:visible')).to_have_count(0 if mobile else 1)
        if mobile:
            expect(page.locator('#fees tbody tr').first.locator('td')).to_have_text(
                ['$49.90', '$59.00', '$450.00'], use_inner_text=True)
        benefits = page.locator('section[aria-labelledby="flow-title"] ul')
        expect(benefits.locator('li').first).to_have_text('No paperwork')
        assert benefits.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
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
                re.compile(r'^Virtual card\s*Instant card for online payments$'))
            expect(page.locator('#mobile-navigation :is(a, [aria-disabled="true"]) svg path')).to_have_count(7)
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
            expect(page.locator('.journal-story')).to_contain_text('Flex+ charges 3% ($3.00) and credits $97.00')
            expect(page.locator('.journal-story')).to_contain_text('Business charges 3.5% ($3.50) and credits $96.50')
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
    secondary = balance.get_by_role('link', name='Add money').evaluate(style)
    assert secondary == balance.get_by_role('button', name='Activity').evaluate(style)
    assert get_card.evaluate(style) == secondary
    expect(get_card).to_have_css('background-image', 'none')
    dismiss = page.get_by_role('button', name='Dismiss new card offer')
    dismiss.click()
    expect(dismiss).to_have_count(0)
    menu.click()
    panel.get_by_role('link', name='Settings', exact=True).click()
    offer = page.get_by_role('checkbox', name='Show the new card offer on mobile Home')
    expect(offer).not_to_be_checked()
    offer.check()
    privacy = page.get_by_role('checkbox', name='Hide balances by default')
    privacy.check()
    dock.get_by_role('link', name='Home').click()
    expect(dismiss).to_be_visible()
    expect(balance).to_contain_text('••••••')
    balance.get_by_role('button', name='Show balances').click()
    expect(balance).to_contain_text('0.00')
    menu.click()
    panel.get_by_role('link', name='Settings', exact=True).click()
    expect(privacy).to_be_checked()
    privacy.uncheck()
    menu.click()
    panel.get_by_role('link', name='Support').click()
    expect(page.get_by_role('heading', name='Support', exact=True).first).to_be_visible()
    expect(menu).to_have_attribute('aria-expanded', 'false')


def check_cookie_notice(browser, viewport, serve):
    context = browser.new_context(viewport=viewport)
    context.route('**/*', serve)
    page = context.new_page()
    page.clock.set_fixed_time('2026-01-01T12:00:00Z')
    page.goto(origin)
    notice = page.get_by_role('region', name='This site uses cookies')
    expect(notice.get_by_role('link', name='Read more')).to_have_attribute('href', '/cookie-policy')
    notice.get_by_role('button', name='Accept all').click()
    expect(notice).to_be_hidden()
    page.clock.set_fixed_time('2026-01-08T11:59:00Z')
    page.goto(origin + '/pricing')
    expect(page.locator('#pricing article').first).to_be_visible()
    expect(notice).to_be_hidden()
    page.clock.set_fixed_time('2026-01-08T12:00:00Z')
    page.reload()
    notice.get_by_role('button', name='Reject all').click(timeout=5000)
    page.reload()
    expect(page.locator('#pricing article').first).to_be_visible()
    expect(notice).to_be_hidden()
    context.close()


def check(browser, width, height):
    context = browser.new_context(viewport=dict(width=width, height=height), device_scale_factor=1)
    page = context.new_page()
    errors = []
    calls = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    signed_in = paid = funded = False
    extra_card = False
    nicknames = {}
    saved_name = 'Virtual Card'
    expire_code = fail_restore = expire_account = fail_logout = False
    rotations = 0

    live_ref = 'live-' + 'a' * 32
    paid_order_state = None
    paid_checkout = False
    business_offer = None
    business_ref = 'live-' + 'd' * 32
    expired_ref = 'live-' + 'e' * 32
    expired_orders = []
    business_expiry = (datetime.now(timezone.utc)+timedelta(minutes=30)).isoformat()
    # Isolated layout fixture with an invalid checksum and no usable destination.
    business_address = 'T123456789ABCDEFGHJKLMNPQRSTUVWXYZ'
    business_qr = 'data:image/svg+xml;base64,' + base64.b64encode(
        b'<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192"><text x="24" y="96">UI test</text></svg>').decode()
    business_asset = 'USDT'
    business_state = 'awaiting'
    issuer_block = None
    business_result = []
    address_attempts = []
    review_requests = []
    wallet_prepared = wallet_acknowledged = False
    issued_card = False
    live_funding_ref = 'live-' + 'b' * 32
    live_funding_state = 'awaiting'
    card_balance = 1045
    def serve(route):
        nonlocal signed_in, paid, funded, rotations, fail_restore, expire_account, fail_logout, wallet_prepared, wallet_acknowledged
        nonlocal business_offer
        request = route.request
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
            if action == 'business-review':
                assert business_offer == 'review' and not review_requests
                assert data == dict(slug='apple-google-pay', quantity=1, quotedCents=500)
                review_requests.append(dict(state='requested', reference='SC-123456ABCD'))
                return reply(review_requests[0])
            if action == 'live-tron' and business_offer in ('paused','ready','resume'):
                assert data['slug'] == 'apple-google-pay' and data['quantity'] == 1 and data['quotedCents'] == 500
                assert re.fullmatch(r'[a-f0-9]{32}',data['nonce'])
                address_attempts.append(data['nonce'])
                # A retry can be rejected even when another tab already
                # reserved an invoice. Only 'resume' has an open order.
                if business_offer in ('paused', 'resume'):
                    return reply(dict(status=422),422)
                if width < 768:
                    # The order was recorded, but the phone lost the response.
                    business_offer = 'resume'
                    return route.abort()
                return reply(dict(reference=business_ref))
            if action == 'view' and data.get('reference') == expired_ref:
                return reply(dict(expired_orders[0],mode='tron_mainnet',productName='Business',quantity=1,
                                  expiresAt='2000-01-01T00:00:00Z',network='TRON',asset='USDT'))
            if action == 'view' and data.get('reference') == business_ref:
                return reply(dict(invoice,reference=business_ref,mode='tron_mainnet',productName='Business',
                                  productSlug='apple-google-pay',totalCents=500,state=business_state,issuerBlock=issuer_block,
                                  expiresAt=business_expiry,address=business_address,qr=business_qr,
                                  network='TRON',asset=business_asset))
            if business_offer == 'issued':
                if action == 'card-code':
                    assert data == dict(reference=live_ref, prepareWallet=True)
                    return reply(dict(challenge=challenge))
                if action == 'card-details':
                    assert data == dict(reference=live_ref, prepareWallet=True, challenge=challenge, code='123456')
                    wallet_prepared = True
                    return reply(dict(walletUntil=int(datetime.now().timestamp()*1000)+600000,
                                      pan='5240000000001234',expMonth=12,expYear=2030,cvv='000'))
                if action == 'wallet-acknowledge':
                    assert wallet_prepared and data == dict(reference=live_ref)
                    wallet_acknowledged = True
                    return reply(dict(acknowledged=True))
                if action == 'live-fund-quote':
                    assert data['cardReference'] == live_ref
                    gross = data['grossCents']
                    fee = (gross * 350 + 5000) // 10000
                    return reply(dict(cardReference=live_ref, customerCents=gross, feeCents=fee, creditCents=gross-fee))
            if action == 'live-tron' and paid_checkout:
                assert data['slug'] == 'virtual-card' and data['quantity'] == 1 and data['quotedCents'] == 4900
                assert re.fullmatch(r'[a-f0-9]{32}',data['nonce'])
                return reply(dict(reference=live_ref))
            if action == 'view' and paid_order_state and data.get('reference') == live_ref:
                awaiting = paid_order_state == 'awaiting'
                return reply(dict(invoice, reference=live_ref, mode='tron_mainnet', totalCents=4900,
                                  productSlug='virtual-card', network='TRON', asset='USDT', state=paid_order_state,
                                  expiresAt=business_expiry, address=business_address if awaiting else None,
                                  qr=business_qr if awaiting else None))
            if action == 'card-balance' and issued_card:
                assert data in ({'reference': live_ref}, {'reference': live_ref, 'refresh': True})
                return reply(dict(state='current', balanceCents=card_balance, pendingCents=0, status='active',
                                  asOf=datetime.now(timezone.utc).isoformat()))
            if action == 'live-fund-quote' and issued_card:
                assert data == {'cardReference': live_ref, 'grossCents': 2000}
                return reply(dict(cardReference=live_ref, customerCents=2000, feeCents=60, creditCents=1940))
            if action == 'live-fund' and issued_card:
                assert data['cardReference'] == live_ref and data['grossCents'] == 2000 and data['creditCents'] == 1940
                return reply(dict(reference=live_funding_ref))
            if action == 'view' and data.get('reference') == live_funding_ref:
                return reply(dict(invoice, reference=live_funding_ref, mode='tron_mainnet', purpose='topup', totalCents=2000,
                                  creditCents=1940, state=live_funding_state, address='TRON-address' if live_funding_state == 'awaiting' else None))
            if action == 'card-code' and issued_card:
                assert data == {'reference': live_ref}
                return reply(dict(challenge=challenge))
            if action == 'card-details' and issued_card:
                assert data == dict(reference=live_ref, challenge=challenge, code='123456')
                return reply(dict(pan='4000000000000042', cvv='000', expMonth=10, expYear=2030))
            if action == 'view' and data.get('reference') == live_ref and issued_card:
                return reply(dict(invoice, reference=live_ref, mode='tron_mainnet', state='issued', address=None))
            if action == 'card-name':
                assert paid and data['saleReference'] == reference
                assert data['cardNumber'] in (1, 2) and len(data['nickname']) <= 40
                nicknames[data['cardNumber']] = data['nickname']
                return reply(dict(nickname=data['nickname']))
            if action == 'portfolio':
                if data.get('view') == 'claim-dashboard-tour':
                    return reply(dict(show=True))
                if data.get('view') == 'history':
                    if 'saleReference' not in data:
                        calls.append('transactions')
                        assert 'cardNumber' not in data
                        older = data.get('before') == 20
                        return reply(dict(items=[dict(reference='receipt-2' if older else 'receipt-1',
                                 saleReference=reference,cardNumber=1 if older else 2,
                                 createdAt='2026-12-05' if older else '2026-12-06',
                                 creditedCents=2500 if older else 1234)], nextBefore=None if older else 20))
                    calls.append('history')
                    assert data['saleReference'] == reference
                    if data['cardNumber'] == 2:
                        return reply(dict(items=[dict(reference='second-top-up', saleReference=reference,cardNumber=2,createdAt='2026-12-06',
                                                      creditedCents=1234)], nextBefore=None))
                    assert data['cardNumber'] == 1
                    return reply(dict(items=[], nextBefore=None))
                if data.get('view') == 'fund-status':
                    calls.append('fund-status')
                    return reply(dict(receipt={'reference':'funding-1'} if funded else None))
                if expire_account:
                    expire_account = False
                    return reply({}, 401)
                if business_offer:
                    return reply(dict(
                        cards=[], balanceCents=0, sandboxFlexCheckout=False,
                        liveCards=[dict(reference=live_ref, productName='Apple & Google Pay', last4='1234', network='mastercard',
                                        status='active', canPrepareWallet=True, walletPrepared=wallet_prepared,
                                        walletAcknowledged=wallet_acknowledged, walletRequiredForTopUp=business_offer == 'dedicated',
                                        canTopUp=business_offer == 'issued' or wallet_acknowledged,
                                        maxTopUpCents=20000)] if business_offer in ('issued', 'dedicated') else business_result,
                        liveOnly=business_offer != 'uninvited',
                        businessInvitation=dict(priceUsd=5,accountRef='surf-account-7') if business_offer in ('pending', 'older', 'delisted', 'review', 'paused', 'preparing', 'reserved', 'mismatch', 'resume') else None,
                        businessReview=(dict(state='paused',reference='SC-123456ABCD') if business_offer == 'paused' else
                            dict(state='reserved', reference=business_ref, asset='USDT', network='TRON',
                                 amountCents=500 if business_offer == 'reserved' else 501) if business_offer in ('reserved','mismatch') else
                            dict(state='preparing') if business_offer == 'preparing' else
                            (review_requests[0] if review_requests else dict(state='available')) if business_offer == 'review' else None),
                        livePurchases=([dict(reference=business_ref,productSlug='apple-google-pay',purpose='issue',
                                             totalCents=500,state=business_state,issuerBlock=issuer_block)] if business_offer == 'resume' else []) + expired_orders,
                        pendingFlexPriceUsd=49.90 if business_offer == 'pending' else None,
                        paidFlexPriceUsd=49.90 if business_offer == 'ready' else None,
                        paidBusinessPriceUsd=5 if business_offer == 'ready' else None,
                        catalog=[product] if business_offer == 'delisted' else [product,dict(name='Apple & Google Pay',slug='apple-google-pay',priceUsd=59,retailBps=350)]))
                return reply(dict(catalog=[product, dict(name='Apple & Google Pay', slug='apple-google-pay', priceUsd=1)], balanceCents=97000 if funded else 0,
                                  paidFlexPriceUsd=49 if paid_checkout else None, sandboxFlexCheckout=not paid_checkout,
                                  cards=([dict(card, productName=saved_name, nickname=nicknames.get(1, ''), balanceCents=97000 if funded else 0)] if paid else []) +
                                        ([dict(card, cardNumber=2, productName='Apple & Google Pay', nickname=nicknames.get(2, ''), retailBps=350)] if extra_card else []),
                                  liveCards=([dict(reference=live_ref,productName='Virtual Card',last4='0042',network='visa',status='active',canReadBalance=True,canTopUp=True)] if issued_card else []),
                                  fundingHistory=[], lastFundingReference='funding-1' if funded else None))
            if action == 'create':
                assert data['slug'] == 'virtual-card' and data['quantity'] == 1 and data['nonce']
                return reply(dict(reference=reference))
            if action in ('view','simulate'):
                assert data['reference'] == reference
                if action == 'simulate':
                    paid = True
                return reply(dict(invoice, productName=saved_name, state='paid' if paid else 'awaiting'))
            if action == 'fund':
                assert paid and data['saleReference'] == reference and data['grossCents'] == 100000 and data['retailBps'] == 300
                funded = True
                # Server recorded the top-up but the response was lost.
                return route.abort()
            return reply({}, 404)
        if url.path == '/images/card-wave-lines.svg':
            errors.append('Unversioned card waves requested')
            return route.abort()
        path = dist / url.path.lstrip('/')
        if not path.is_file() and request.is_navigation_request():
            path = dist / 'index.html'
        if not path.is_file():
            errors.append('Missing asset: ' + url.path)
            return route.fulfill(status=404, body='missing')
        return route.fulfill(path=path)

    context.route('**/*', serve)
    check_cookie_notice(browser, page.viewport_size, serve)
    page.goto(origin)
    page.get_by_role('button', name='Accept all').click(timeout=5000)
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
    welcome = page.get_by_role('dialog', name='Welcome to Surf Card')
    expect(welcome).to_be_visible(timeout=10000)
    expect(welcome).to_contain_text('Payment successful')
    expect(welcome).not_to_contain_text('Spotify')
    expect(welcome).not_to_contain_text('$24.90')
    page.wait_for_function('''() => {
        const images = document.querySelectorAll('dialog[open] img')
        return images.length === 7 && [...images].every(img => img.naturalWidth > 0)
    }''', timeout=5000)
    welcome.get_by_role('button', name='Start tour').click()
    tour = page.locator('dialog[open] section')
    for title in ['Welcome to Surf Card', 'Choose a card', 'Add money', 'Track activity', 'Protect your account']:
        expect(tour.get_by_role('heading')).to_have_text(title)
        expect(page.locator('dialog[open] i')).to_be_in_viewport()
        expect(tour).to_be_in_viewport(ratio=0.99)
        tour.get_by_role('button', name='Done' if title == 'Protect your account' else 'Next').click()
    expect(tour).not_to_be_visible()
    if width == 1366:
        # Simulate a suspended tab requesting an asset retired by a deployment.
        recovery = context.new_page()
        recovery.route('**/assets/AccountPage-*.js', lambda route: route.abort())
        recovery.goto(origin + '/dashboard')
        reload_dashboard = recovery.get_by_role('button', name='Reload dashboard')
        expect(reload_dashboard).to_be_visible(timeout=5000)
        recovery.unroute('**/assets/AccountPage-*.js')
        reload_dashboard.click()
        expect(recovery.get_by_role('region', name='Total Balance')).to_be_visible()
        recovery.close()
    expire_account = True
    page.goto(origin + '/dashboard')
    replay = page.get_by_role('button', name='Tour', exact=True)
    expect(replay).to_be_visible()
    expect(welcome).not_to_be_visible()
    replay.click()
    tour.get_by_role('button', name='Next').click()
    tour.get_by_role('button', name='Back').click()
    expect(tour.get_by_role('heading')).to_have_text('Welcome to Surf Card')
    page.keyboard.press('Escape')
    expect(tour).not_to_be_visible()
    page.goto(origin + '/dashboard')
    expect(page.get_by_role('region', name='Total Balance')).to_contain_text('0.00')
    first_card = page.get_by_role('region', name='Get your first card')
    expect(first_card.get_by_role('link', name='Choose your card')).to_be_in_viewport(ratio=0.99)
    for side, variant in [('left', 'physical'), ('front', 'virtual'), ('right', 'wallet')]:
        face = first_card.locator(f'[data-fan="{side}"][data-artwork="{variant}"]')
        expect(face).to_be_visible()
        check_card_waves(face)
    expect(first_card.locator('[data-fan="front"]')).to_contain_text('Flex+')
    expect(first_card.locator('[data-fan="front"] [data-network="mastercard"]')).to_be_visible()
    if width < 768:
        expect(page.get_by_role('link', name='Compare cards and fees')).to_have_attribute('href', '/dashboard/cards')
    overview = page.get_by_role('tab', name='Overview')
    transactions = page.get_by_role('tab', name='Transactions')
    expect(overview).to_have_attribute('aria-selected', 'true')
    overview.press('ArrowRight')
    expect(transactions).to_have_attribute('aria-selected', 'true')
    expect(page.get_by_text('No transactions yet')).to_be_visible()
    assert 'transactions' not in calls
    transactions.press('ArrowLeft')
    expect(overview).to_have_attribute('aria-selected', 'true')
    page.get_by_role('link', name='Choose your card').click()
    expect(page).to_have_url(origin + '/dashboard/cards')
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
    expect(first_card.locator('[data-fan]')).to_have_count(3)
    assert not expire_account
    for quantity in ['1.5', '0', '101', '', 'cards']:
        page.goto(origin + '/dashboard/cards?buy=virtual-card&quantity=' + quantity)
        expect(page.get_by_role('alert')).to_contain_text('1 to 100')
        expect(page.get_by_role('region', name='Choose payment method')).to_have_count(0)
    page.get_by_role('link', name='Back to card plans').click()
    summary = page.get_by_role('complementary').filter(has_text='Issuance fee')
    for query, label, price in [('', '1 card', '$49.90'), ('&quantity=100', '100 cards', '$4,990.00')]:
        page.goto(origin + '/dashboard/cards?buy=virtual-card' + query)
        expect(summary.get_by_role('heading')).to_have_text('Flex+')
        expect(summary).to_contain_text(label)
        expect(summary).to_contain_text(price)
    page.goto(origin + '/dashboard/cards?buy=apple-google-pay')
    expect(summary.get_by_role('heading')).to_have_text('Business')
    expect(summary).to_contain_text('$1.00')
    page.goto(origin + '/dashboard/cards')
    flex_label = page.locator('[data-artwork="virtual"]:visible').get_by_text('Flex+', exact=True)
    if width < 768:
        expect(page.get_by_role('radio', name='Physical Crypto Card', exact=False)).to_be_disabled()
        expect(page.get_by_role('radio', name='Business', exact=False)).to_be_checked()
        expect(page.get_by_role('radio', name='Business', exact=False)).to_have_accessible_name(re.compile(r'\$1\.00'))
        preview = page.locator('[data-artwork="wallet"]:visible')
        expect(preview).to_contain_text('•••• •••• •••• 2027')
        expect(preview.locator('[data-network="mastercard"]')).to_be_visible()
        check_card_waves(preview)
        fees = page.locator('summary').filter(has_text='3.5% top-up fee')
        fees.click()
        expect(page.get_by_text('Tap-to-Pay in stores', exact=True).filter(visible=True)).to_be_visible()
        page.get_by_role('radio', name='Flex+', exact=False).check()
        expect(page.locator('details[open]')).to_have_count(0)
        expect(preview).to_have_count(0)
        expect(page.locator('[data-artwork="virtual"]:visible')).to_contain_text('2027')
        proceed = page.get_by_role('button', name='Get a card', exact=True)
        if width == 390 and height == 844:
            box = proceed.bounding_box()
            assert box['y'] + box['height'] <= page.get_by_role('navigation', name='Mobile dashboard').bounding_box()['y']
    else:
        plans = page.get_by_role('button', name='Get a card', exact=True)
        expect(plans).to_have_count(2)
        physical = page.locator('article[data-plan="physical"]')
        expect(physical.get_by_role('button', name='Get a new card', exact=True)).to_be_disabled()
        expect(page.locator('article h2')).to_have_text(['Flex+', 'Business', 'Physical Crypto Card'])
        business = page.locator('article').filter(has=page.get_by_role('heading', name='Business', exact=True))
        check_card_waves(business.locator('[data-artwork="wallet"]'))
        check_card_waves(page.locator('article [data-artwork="physical"]'))
        assert page.locator('article h2').evaluate_all(
            'titles => titles.every(el => parseFloat(getComputedStyle(el).fontSize) <= 17)')
        badge = business.get_by_text('Most popular', exact=True)
        expect(badge.locator('svg path')).to_have_count(2)
        expect(business.locator('p').first).to_have_text('Apple Pay & Google Pay')
        expect(business.locator('strong')).to_have_text('$1.00')  # Account price overrides public pricing.
        expect(business.locator('del')).to_have_count(0)  # No retail discount claim for a pilot price.
        expect(business).to_contain_text('Tap-to-Pay in stores')
        expect(page.locator('article[data-plan="virtual"]')).to_contain_text('Works online worldwide')
        expect(page.locator('article[data-plan="physical"]')).to_contain_text('Worldwide delivery included')
        page.mouse.move(0, 0)
        for plan in page.locator('article[data-plan]').all():
            preview = plan.locator('[data-artwork]')
            expect(preview).to_contain_text('•••• •••• •••• 2027')
            check_card_symbols(preview)
            label = '/ Coming soon' if plan.get_attribute('data-plan') == 'physical' else '/ one-time'
            expect(plan.get_by_text(label, exact=True)).to_be_visible()
            expect(plan.locator('li')).to_have_count(7)
            expect(plan.locator('li > svg')).to_have_count(7)
            expect(plan).to_have_css('border-top-color', 'rgb(229, 232, 237)')
        for button in plans.all():
            expect(button).to_be_enabled()
            initial = button.evaluate('el => getComputedStyle(el).backgroundColor')
            button.hover()
            expect(button).not_to_have_css('background-color', initial)
            expect(button).not_to_have_css('box-shadow', 'none')
            page.mouse.move(0, 0)
            expect(button).to_have_css('background-color', initial)
        business.hover()
        expect(business).to_have_css('border-top-color', 'rgb(199, 192, 245)')
        page.mouse.move(0, 0)
        expect(business).to_have_css('border-top-color', 'rgb(229, 232, 237)')
        assert badge.evaluate('''el => {
            const title = el.parentElement.querySelector('h2').getBoundingClientRect()
            const badge = el.getBoundingClientRect()
            return badge.height <= 20 && badge.left > title.right && Math.abs(badge.y + badge.height/2 - title.y - title.height/2) < 2
        }''')
        proceed = plans.first
    expect(flex_label).to_be_visible()
    expect(flex_label).to_have_css('background-color', 'rgba(0, 0, 0, 0)')
    expect(flex_label).to_have_css('background-image', 'none')
    expect(flex_label).to_have_css('box-shadow', 'none')
    check_card_symbols(page.locator('[data-artwork="virtual"]:visible'))
    proceed.click()
    methods = page.get_by_role('region', name='Choose payment method')
    expect(methods.get_by_role('button', name='TRON Nile testnet', exact=False)).to_be_enabled()
    methods.get_by_role('button', name='Simulation · No transfer', exact=False).click()
    expect(page.get_by_role('img', name='Invoice QR')).to_be_visible()
    expect(page.get_by_text('SIM-56dccb55')).to_be_visible()
    expect(summary.get_by_role('heading')).to_have_text('Flex+')
    expect(page.get_by_role('link', name='Change payment method')).to_have_attribute('href', '/dashboard/cards?buy=virtual-card&quantity=1')
    # Historical records may have only the display name, even when the
    # current catalog calls this product Virtual Card.
    saved_name = 'Flex'
    page.reload()
    expect(summary.get_by_role('heading')).to_have_text('Flex+')
    change = page.get_by_role('link', name='Change payment method')
    expect(change).to_have_attribute('href', '/dashboard/cards?buy=virtual-card&quantity=1')
    change.click()
    expect(methods).to_be_visible()
    expect(summary.get_by_role('heading')).to_have_text('Flex+')
    page.goto(origin + '/dashboard/cards?invoice=' + reference)
    page.get_by_role('button', name='Simulate USDT payment').click()
    page.wait_for_url(origin + '/dashboard')
    balance = page.get_by_role('region', name='Total Balance')
    expect(balance).to_contain_text('0.00')
    expect(balance).to_contain_text('1 card')
    expect(first_card).to_have_count(0)
    if width < 768:
        balance.get_by_role('button', name='Hide balances').click()
        expect(balance).to_contain_text('••••••')
        balance.get_by_role('button', name='Show balances').click()
        history = page.get_by_role('region', name='Active', exact=True)
        expect(history.get_by_text('Card activated', exact=True)).to_be_visible()
        tile = page.get_by_role('button', name='Flex+ · Card 1 · Card details')
        check_mobile_card_row(tile)
        expect(tile).not_to_contain_text('Card 1')
        tile.click()
    else:
        tile = page.locator('#owned-cards').get_by_role('button', name='Flex+', exact=False)
        tile.hover()
        expect(page.get_by_role('region', name='Card details')).to_be_visible()
        tile.click()
        page.get_by_role('button',name='Show',exact=True).click()
    expect(page.get_by_text('0000 0000 0000 0000')).to_be_visible()
    expect(page.get_by_text('Add to Wallet', exact=True)).to_have_count(0)
    expect(page.get_by_role('button', name='Add to Apple Wallet')).to_have_count(0)
    if width < 768:
        tile = page.get_by_role('button', name='Flex+ · Card 1 · Card details')
        expect(tile).to_contain_text('0000 0000 0000 0000')
        tile.click()
        expect(tile).to_have_attribute('aria-pressed', 'false')
        expect(page.get_by_text('0000 0000 0000 0000')).to_have_count(0)
    else:
        page.get_by_role('button',name='Hide',exact=True).click()
    expect(page.locator('#owned-cards')).to_contain_text('Active')
    if width >= 768:
        assert calls.count('history') == 1  # prefetched as soon as the card opened
        page.locator('#owned-cards').get_by_role('button',name='Activity',exact=True).click()
    expect(page.get_by_text('Card activated',exact=True)).to_be_visible()
    assert calls.count('history') == 1
    saved_name = 'Virtual Card'
    if width < 768:
        extra_card = True
        page.reload()
        first = page.get_by_role('button', name='Flex+ · Card 1 · Card details')
        second = page.get_by_role('button', name='Business · Card 2 · Card details')
        check_mobile_card_row(first)
        peek = width - second.bounding_box()['x']
        assert 0 < peek <= 12, peek
        first.evaluate("tile => tile.parentElement.scrollTo({left:tile.parentElement.scrollWidth,behavior:'instant'})")
        wallet = page.get_by_role('button', name='Add to Apple Wallet')
        expect(wallet).to_be_disabled()
        check_mobile_card_row(second)
        expect(second).not_to_contain_text('Card 2')
        face, badge = second.bounding_box(), wallet.bounding_box()
        assert abs(face['x'] - badge['x']) < 1 and abs(face['width'] - badge['width']) < 1
        assert face['y'] + face['height'] < badge['y']
        second.focus()
        second.press('Enter')
        expect(history).to_contain_text('+$12.34')
        expect(second).to_have_attribute('aria-pressed', 'true')
        expect(second).to_contain_text('0000 0000 0000 0000')
        first.evaluate("tile => tile.parentElement.scrollTo({left:0,behavior:'instant'})")
        expect(wallet).to_have_count(0)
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
    extra_card = True
    balance.get_by_role('button', name='Activity').click()
    expect(page).to_have_url(origin + '/dashboard#transactions')
    expect(transactions).to_have_attribute('aria-selected', 'true')
    expect(balance).to_have_count(0)
    panel = page.get_by_role('tabpanel', name='Transactions')
    expect(panel.get_by_role('listitem')).to_contain_text('Business')
    expect(panel).to_contain_text('+$12.34')
    panel.get_by_role('button', name='Older').click()
    expect(panel.get_by_role('listitem')).to_contain_text('Flex+')
    expect(panel).to_contain_text('+$25.00')
    panel.get_by_role('button', name='Newer').click()
    expect(panel).to_contain_text('+$12.34')
    assert calls.count('transactions') == 2
    panel.get_by_label('Filter by card').select_option(label='Flex+')
    expect(panel).to_contain_text('No transactions yet')
    panel.get_by_label('Filter by card').select_option(label='Business')
    expect(panel).to_contain_text('+$12.34')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    overview.click()
    expect(balance).to_be_visible()
    for variant in ('virtual', 'wallet'):
        check_card_symbols(page.locator(f'#owned-cards [data-artwork="{variant}"]'))
    nicknames[1] = 'Joni'
    page.goto(origin + '/dashboard/cards')
    owned = page.locator('#owned-cards')
    field = owned.get_by_label('Card name', exact=True)
    heading_size = '19px' if width < 768 else '20px'
    for title in ('Active cards', 'Get a new card'):
        expect(page.get_by_role('heading', name=title, exact=True)).to_have_css('font-size', heading_size)
    for variant, title in [('virtual', 'Flex+'), ('wallet', 'Business')]:
        art = owned.locator(f'[data-artwork="{variant}"]')
        expect(art.get_by_text(title, exact=True)).to_be_visible()
        check_card_symbols(art)
        toggle = owned.get_by_role('button', name='Virtual · ' + title, exact=True)
        expect(toggle).to_be_visible()
        pencil = owned.get_by_role('button', name='Rename ' + title, exact=True)
        expect(pencil.locator('svg')).to_be_visible()
        title_box = toggle.bounding_box()
        assert pencil.bounding_box()['x'] >= title_box['x'] + title_box['width'] - 1
        pencil.click()
        expect(toggle).to_have_attribute('aria-expanded', 'false')
        expect(field).to_be_focused()
        expect(field).to_have_value('Joni' if variant == 'virtual' else '')
        field.fill('  Travel  ' if variant == 'virtual' else 'Work')
        owned.get_by_role('button', name='Save', exact=True).click()
        expect(pencil).to_have_attribute('title', 'Travel' if variant == 'virtual' else 'Work')
        expect(toggle).to_be_visible()
    assert nicknames == {1: 'Travel', 2: 'Work'}
    page.reload()
    for title, nickname in [('Flex+', 'Travel'), ('Business', 'Work')]:
        toggle = owned.get_by_role('button', name='Virtual · ' + title, exact=True)
        toggle.click()
        expect(owned.get_by_role('region', name='Card details')).to_contain_text(nickname)
        toggle.click()
        pencil = owned.get_by_role('button', name='Rename ' + title, exact=True)
        pencil.click()
        expect(field).to_have_value(nickname)
        field.fill('Discard')
        field.press('Escape')
        expect(field).not_to_be_visible()
        pencil.click()
        expect(field).to_have_value(nickname)
        field.fill('')
        field.press('Enter')
        expect(pencil).to_have_attribute('title', 'Rename ' + title)
        expect(toggle).to_be_visible()
    assert calls.count('card-name') == 4
    page.goto(origin + '/dashboard/add-money')
    choices = page.get_by_role('list', name='Choose a card to top up')
    expect(choices.get_by_role('listitem')).to_have_count(2)
    expect(choices).to_contain_text('3% top-up fee')
    expect(choices).to_contain_text('3.5% top-up fee')
    assert choices.bounding_box()['height'] < 300, 'Top-up picker must remain compact'
    expect(choices.locator('[data-network="mastercard"]')).to_have_count(2)
    for variant, title in [('virtual', 'Flex+'), ('wallet', 'Business')]:
        art = choices.locator(f'[data-artwork="{variant}"]')
        expect(art.get_by_text(title, exact=True)).to_be_visible()
        choice = choices.get_by_role('listitem').filter(has=page.locator(f'[data-artwork="{variant}"]'))
        expect(choice.locator('[data-status] + span')).to_have_text(title)
        expect(choice.locator('[data-status] + span')).to_be_visible()
        check_card_symbols(art)
        if width >= 768:
            choice.get_by_role('link').hover()
            art.evaluate('el => Promise.all(el.getAnimations().map(animation => animation.finished))')
            check_card_symbols(art)
        expect(choices.get_by_role('link', name='Virtual · ' + title, exact=True)).to_be_visible()
    choices.get_by_role('button', name='Rename Flex+').click()
    expect(choices.get_by_label('Card name')).to_be_focused()
    choices.get_by_label('Card name').press('Escape')
    choices.get_by_role('link', name='Flex+').click()
    amount = page.get_by_label('Amount in USDT')
    presets = page.get_by_role('group', name='Quick amounts in USDT')
    preset = presets.get_by_role('button', name='100', exact=True)
    preset.click()
    expect(preset).to_have_attribute('aria-pressed', 'true')
    expect(amount).to_have_value('100')
    selected = page.get_by_role('complementary', name='Selected card')
    check_card_symbols(selected.locator('[data-artwork="virtual"]'))
    if width < 768:
        dock = page.get_by_role('navigation', name='Mobile dashboard')
        submit = page.get_by_role('button', name='Confirm simulated top up')
        for w, h in ((320, 640), (375, 667), (width, height)):
            page.set_viewport_size({'width': w, 'height': h})
            box = submit.bounding_box()
            assert box['y'] + box['height'] <= dock.bounding_box()['y'], (w, h)
    expect(page.get_by_text('3% · $3.00')).to_be_visible()
    expect(page.get_by_text('$97.00')).to_be_visible()
    page.get_by_role('link', name='Change card').click()
    choices.get_by_role('link', name='Business').click()
    expect(page).to_have_url(origin + '/dashboard/add-money?fund=' + reference + '%2F2')
    expect(amount).to_have_value('')
    expect(page.get_by_role('button', name='Confirm simulated top up')).to_be_disabled()
    preset.click()
    expect(page.get_by_text('3.5% · $3.50')).to_be_visible()
    expect(page.get_by_text('$96.50')).to_be_visible()
    assert 'fund' not in calls
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    expect(selected).to_contain_text('Business')
    art = selected.locator('[data-artwork="wallet"]')
    expect(art).to_be_visible()
    expect(art.locator('img')).to_have_attribute('src', '/images/surf-card-mark.png')
    check_card_symbols(art)
    assert art.evaluate('''el => {
        const brand = el.firstElementChild, label = el.lastElementChild
        return getComputedStyle(brand).fontFamily.includes('Montserrat') &&
          getComputedStyle(label).fontFamily.includes('Inter')
    }''')
    amount.fill('1000')
    expect(preset).to_have_attribute('aria-pressed', 'false')
    expect(page.get_by_text('3.5% · $35.00')).to_be_visible()
    expect(page.get_by_text('$965.00')).to_be_visible()
    extra_card = False
    page.goto(origin + '/dashboard/cards?step=network')
    expect(page).to_have_url(origin + '/dashboard/add-money')
    expect(page.get_by_role('complementary', name='Selected card')).to_contain_text('Flex+')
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
        expect(page.get_by_text('3% · $0.32')).to_be_visible()
        expect(page.get_by_text('$10.18')).to_be_visible()
    amount.fill('1000,00')
    expect(page.get_by_text('3% · $30.00')).to_be_visible()
    expect(page.get_by_text('$970.00')).to_be_visible()
    page.get_by_role('button', name='Confirm simulated top up').click()
    expect(page.get_by_role('status')).to_contain_text('Top up recorded')
    issued_card = True
    page.goto(origin + '/dashboard/cards?invoice=' + live_ref)
    expect(page.get_by_text('Payment settled · Card issued')).to_be_visible()
    page.get_by_role('link', name='View issued cards').click()
    live = page.get_by_role('region', name='My cards')
    expect(page.get_by_role('heading', name='Active sandbox cards')).to_be_visible()
    expect(live.get_by_role('heading', name='Flex+')).to_be_visible()
    expect(live.get_by_text('Available on card · $10.45')).to_be_visible()
    issued_art = live.locator('[data-artwork="virtual"]')
    expect(issued_art).to_contain_text('•••• •••• •••• 0042')
    check_card_symbols(issued_art, mastercard=False)  # VISA fixture
    live.get_by_role('button', name='Show card details').click()
    live.get_by_label('Code sent to your email').fill('123456')
    live.get_by_role('button', name='Verify and show details').click()
    expect(live.get_by_text('4000 0000 0000 0042')).to_be_visible()
    live.get_by_role('button', name='Hide details').click()
    expect(page.get_by_text('4000 0000 0000 0042')).to_have_count(0)
    live.get_by_role('link', name='Add money').click()
    page.get_by_label('Amount in USDT').fill('20')
    page.get_by_role('button', name='Review top-up').click()
    expect(page.get_by_text('$19.40')).to_be_visible()
    page.get_by_role('button', name='Create USDT invoice').click()
    expect(page.get_by_role('heading', name='Top-up invoice')).to_be_visible()
    expect(page.get_by_text('TRON-address')).to_be_visible()
    live_funding_state = 'topup_credited'
    card_balance = 2985
    page.reload()
    expect(page.get_by_text('Top-up credited')).to_be_visible()
    page.get_by_role('link', name='View card balance').click()
    expect(page.get_by_text('Available on card · $29.85')).to_be_visible()
    card_balance = 2485
    page.get_by_role('button', name='Refresh balance').click()
    expect(page.get_by_text('Available on card · $24.85')).to_be_visible()
    page.goto(origin + '/dashboard/cards')
    issued_card = False
    # Production must not fall back to a $59 simulated Business order. Check
    # both the mobile picker and the fee row, then the actual checkout route.
    for business_offer in ['uninvited', 'delisted', 'older', 'pending', 'ready']:
        page.goto(origin + '/dashboard/cards')
        if width < 768:
            plan = page.get_by_role('radio', name=re.compile('Business')).locator('..')
            proceed_business = page.get_by_role('button', name='Get a card', exact=True)
        else:
            plan = page.locator('article[data-plan="wallet"]')
            proceed_business = plan.get_by_role('button', name='Get a card', exact=True)
        if business_offer == 'uninvited':
            expect(page.get_by_text('Account ID · surf-account-7',exact=True)).to_be_visible()
            expect(page.get_by_role('link',name='Contact support',exact=True)).to_have_attribute('href','/dashboard/support')
            if width < 768:
                for label, detail in [('Flex+', 'Online payments'), ('Physical', 'Premium metal card'), ('Business', 'Apple Pay & Google Pay')]:
                    option = page.get_by_role('radio',name=re.compile(re.escape(label)))
                    option.check()
                    expect(option).to_be_checked()
                    expect(page.get_by_text(detail,exact=True).filter(visible=True)).to_be_visible()
                    expect(proceed_business).to_have_count(0)
                    expect(page.get_by_text('One-time fee',exact=False).filter(visible=True)).to_have_count(0)
                expect(page.get_by_role('button',name='Checkout unavailable')).to_have_count(0)
            else:
                expect(plan).to_contain_text(re.compile('unavailable',re.I))
                expect(proceed_business).to_be_disabled()
        else:
            expect(plan).to_contain_text('$5.00')
            if width < 768:
                expect(page.get_by_text('One-time fee',exact=False).filter(visible=True)).to_contain_text('$5.00')
        expect(page.get_by_text('$59.00',exact=False).filter(visible=True)).to_have_count(0)
        if business_offer == 'delisted':
            expect(page.get_by_text('Account ID · surf-account-7',exact=True).filter(visible=True)).to_be_visible()
            expect(proceed_business).to_have_count(0)
        if business_offer in ('pending', 'older', 'ready'):
            expect(plan.locator('del')).to_contain_text('$99')
            flex_plan = (page.get_by_role('radio', name=re.compile('Flex')).locator('..') if width < 768
                         else page.locator('article[data-plan="virtual"]'))
            expect(flex_plan).to_contain_text('$49.90')
            expect(page.get_by_text('Account ID · surf-account-7',exact=True).filter(visible=True)).to_have_count(0)
            if width < 768:
                physical = page.get_by_role('radio',name=re.compile('Physical'))
                physical.check()
                expect(page.get_by_text('Premium metal card',exact=True).filter(visible=True)).to_be_visible()
                expect(page.get_by_role('button',name='Get a card', exact=True).filter(visible=True)).to_have_count(0)
                flex_plan.get_by_role('radio').check()
                expect(page.get_by_text('One-time fee',exact=False).filter(visible=True)).to_contain_text('$49.90')
                expect(proceed_business).to_be_enabled()
                plan.get_by_role('radio').check()
            else:
                expect(flex_plan.get_by_role('button', name='Get a card', exact=True)).to_be_enabled()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        if business_offer in ('pending', 'older'):
            expect(proceed_business).to_be_enabled()
            proceed_business.click()
            expect(page.get_by_role('heading',name='Pay with crypto')).to_be_visible()
            expect(page.get_by_text('02 Payment',exact=True)).to_be_visible()
            expect(page.get_by_text('$5.00',exact=True).filter(visible=True)).to_be_visible()
            expect(methods.get_by_role('button',name='Get payment address')).to_be_enabled()
            expect(page.get_by_text('03 Done',exact=True)).to_be_visible()
            expect(methods.get_by_role('button',name='Pay 5.00 USDT')).to_have_count(0)
            expect(page.get_by_role('button',name='Retry checkout')).to_have_count(0)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
            page.goto(origin + '/dashboard/cards?buy=virtual-card&quantity=1')
            expect(page.get_by_text('$49.90',exact=True).filter(visible=True)).to_be_visible()
            expect(methods.get_by_role('button')).to_be_disabled()
            expect(methods.get_by_role('button')).to_contain_text('49.90 USDT')
        if business_offer == 'ready':
            expect(proceed_business).to_be_enabled()
            # A double click must open one invoice. On mobile the response is
            # lost, so the existing order has to be recovered from the portfolio.
            assert not address_attempts
            proceed_business.evaluate('el => { el.click(); el.click() }')
            invoice_url = origin + '/dashboard/cards?invoice=' + business_ref
            expect(page).to_have_url(invoice_url)
            expect(page.get_by_alt_text('Invoice QR')).to_be_visible()
            expect(page.get_by_text(business_address,exact=True)).to_be_visible()
            expect(methods).to_have_count(0)
            assert len(address_attempts) == 1
            business_offer = 'resume'
            page.goto(origin + '/dashboard/cards')
            proceed_business.click()
            expect(page).to_have_url(invoice_url)
            expect(page.get_by_alt_text('Invoice QR')).to_be_visible()
            assert len(address_attempts) == 1
            # Existing checkout bookmarks remain usable and never auto-submit.
            business_offer = 'ready'
            page.goto(origin + '/dashboard/cards?buy=apple-google-pay&quantity=1')
            expect(methods.get_by_role('button')).to_have_count(1)
            expect(methods.get_by_role('button')).to_have_text('Pay 5.00 USDT')
            expect(methods).to_contain_text('Surf holds your transfer until review is complete. Refunds are not automatic.')
            expect(methods.get_by_role('radio',name=re.compile('USDT.*TRON mainnet'))).to_be_enabled()
            page.goto(origin + '/dashboard/cards?buy=virtual-card&quantity=1')
            expect(methods.get_by_role('button')).to_have_count(1)
            expect(methods.get_by_role('button')).to_contain_text('49.90 USDT')
            assert len(address_attempts) == 1
            address_attempts.clear()
        elif business_offer not in ('pending', 'older'):
            page.goto(origin + '/dashboard/cards?buy=apple-google-pay&quantity=1')
            if business_offer == 'delisted':
                expect(page.get_by_role('link',name='Choose a card',exact=True)).to_be_visible()
            else:
                expect(page.get_by_role('heading',name='Checkout unavailable')).to_be_visible()
            expect(methods).to_have_count(0)
        expect(page.get_by_text(re.compile('Simulation|Testnet|Nile',re.I)).filter(visible=True)).to_have_count(0)
    business_offer = 'review'
    before = calls.count('live-tron')
    page.goto(origin + '/dashboard/cards?buy=apple-google-pay&quantity=1')
    rail = methods.get_by_role('radio',name=re.compile('USDT.*TRON mainnet'))
    pay = methods.get_by_role('button',name='Pay 5.00 USDT')
    expect(rail).to_be_checked()
    expect(pay).to_have_count(0)
    methods.get_by_role('button',name='Request review').click()
    address = methods.get_by_role('button',name='Get payment address')
    check_status = methods.get_by_role('button',name='Check status',exact=True)
    support = methods.get_by_role('link',name='Contact support',exact=True)
    status = methods.get_by_role('status')
    expect(status).to_contain_text('Account verification is in progress. We’ll unlock payment when it’s complete.')
    expect(check_status).to_be_enabled()
    expect(address).to_have_count(0)
    expect(pay).to_have_count(0)
    expect(methods).not_to_contain_text('SC-123456ABCD')
    business_offer = 'paused'
    check_status.click()
    expect(status).to_contain_text('Account verification is paused. Contact support to continue.')
    expect(support).to_have_attribute('href','/dashboard/support')
    expect(address).to_have_count(0)
    expect(methods).not_to_contain_text('SC-123456ABCD')
    expect(page.get_by_text('03 Done',exact=True)).to_be_visible()
    expect(page.locator('[aria-current="step"]')).to_have_text('02 Payment')
    expect(methods.get_by_role('button',name='Request review')).to_have_count(0)
    expect(pay).to_have_count(0)
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    business_offer = 'preparing'
    check_status.click()
    expect(status).to_contain_text('Checking card availability. No payment is due yet.')
    expect(support).to_have_count(0)
    expect(address).to_have_count(0)
    expect(pay).to_have_count(0)
    business_offer = 'reserved'
    check_status.click()
    expect(status).to_contain_text('Invoice reserved. Checking payment availability.')
    expect(status).to_contain_text(business_ref)
    expect(page.locator('[aria-current="step"]')).to_have_text('02 Payment')
    expect(pay).to_have_count(0)
    expect(address).to_have_count(0)
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    business_offer = 'mismatch'
    check_status.click()
    expect(status).not_to_contain_text(business_ref)
    expect(check_status).to_be_enabled()
    expect(address).to_have_count(0)
    expect(pay).to_have_count(0)
    business_offer = 'ready'
    check_status.click()
    expect(pay).to_be_enabled()
    expect(check_status).to_have_count(0)
    assert calls.count('live-tron') == before and len(review_requests) == 1

    # A valid quote can be withdrawn between rendering Pay and submitting.
    # Resume only after refreshing, preserving the nonce across a 422 retry.
    business_offer = 'paused'
    pay.click()
    expect(status).to_contain_text('Account verification is paused.')
    expect(address).to_have_count(0)
    expect(pay).to_have_count(0)
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    assert len(address_attempts) == 1
    business_offer = 'ready'
    check_status.click()
    expect(pay).to_be_enabled()
    assert len(address_attempts) == 1
    business_offer = 'resume'
    pay.click()
    expect(page.get_by_alt_text('Invoice QR')).to_be_visible()
    assert len(address_attempts) == 2 and address_attempts[0] == address_attempts[1]
    business_offer = 'paused'
    page.goto(origin + '/dashboard/cards?buy=apple-google-pay&quantity=1')
    expect(check_status).to_be_enabled()
    business_offer = 'ready'
    check_status.click()
    expect(pay).to_be_enabled()
    assert calls.count('live-tron') == before + 2 and len(review_requests) == 1
    start = len(calls)
    pay.click()
    expect(page.get_by_alt_text('Invoice QR')).to_be_visible()
    expect(page).to_have_url(origin + '/dashboard/cards?invoice=' + business_ref)
    assert calls[start] == 'live-tron' and len(address_attempts) == 3
    assert address_attempts[2] != address_attempts[1]
    assert page.get_by_alt_text('Invoice QR').bounding_box()['width'] >= 176
    expect(page.get_by_text(business_address,exact=True)).to_be_visible()
    expect(page.get_by_role('timer')).to_have_text(re.compile(r'\d\d:\d\d'))
    expect(page.get_by_text('Surf holds your transfer until review is complete. Refunds are not automatic.')).to_be_visible()
    copy_address = page.get_by_role('button',name='Copy',exact=True)
    expect(copy_address).to_be_enabled()
    assert copy_address.bounding_box()['height'] >= 44
    page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
      configurable:true, value:{writeText:async value => {window.copiedAddress = value}}
    })""")
    copy_address.click()
    expect(page.get_by_role('button',name='Copied',exact=True)).to_be_visible()
    assert page.evaluate('window.copiedAddress') == business_address
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    business_offer = 'resume'
    page.goto(origin + '/dashboard/cards?buy=apple-google-pay&quantity=1')
    expect(pay).to_have_count(0)
    methods.get_by_role('link',name='Resume payment').click()
    expect(page.get_by_alt_text('Invoice QR')).to_be_visible()
    page.reload()
    expect(page.get_by_text(business_address,exact=True)).to_be_visible()
    business_asset = 'USDC'
    page.get_by_role('button',name='Check payment',exact=True).click()
    expect(page.get_by_text('Check payment details before sending funds.',exact=True)).to_be_visible()
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    expect(page.get_by_text(business_address,exact=True)).to_have_count(0)
    business_asset = 'USDT'
    business_expiry = '2000-01-01T00:00:00Z'
    page.reload()
    expect(page.get_by_text('Checking final blocks',exact=True)).to_be_visible()
    final_check = page.get_by_role('status').filter(has_text='Checking final blocks')
    expect(final_check).to_contain_text('Payment window closed. Do not send funds.')
    expect(final_check).to_contain_text('at least 15 minutes after expiry')
    expect(final_check).to_contain_text('Last checked at')
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    expect(page.get_by_text(business_address,exact=True)).to_have_count(0)
    new_invoice = page.get_by_role('button',name='New invoice · 5.00 USDT',exact=True)
    expect(new_invoice).to_have_count(0)
    # Even after the minimum wait, only the server can confirm an unpaid expiry.
    business_state = 'checking'
    page.reload()
    expect(final_check).to_contain_text('Do not send funds.')
    expect(new_invoice).to_have_count(0)
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    for business_state in ['aml_pending', 'issuer_pending', 'issued']:
        page.get_by_role('button',name='Check payment',exact=True).click()
        expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
        expect(new_invoice).to_have_count(0)
        if business_state != 'issued':
            expect(page.locator('[aria-current="step"]')).to_have_text('02 Payment')
            expect(page.get_by_role('status')).to_contain_text('Verifying payment' if business_state == 'aml_pending' else 'Waiting for card issuance')
        if business_state == 'aml_pending':
            expect(page.get_by_role('status')).to_contain_text('5.00 USDT received')
            expect(page.get_by_role('status')).to_contain_text('manual review')
            expect(page.get_by_text('Your transfer is on hold for review. Do not send another payment.')).to_be_visible()
    expect(page.locator('[aria-current="step"]')).to_have_text('03 Done')
    ready_card = page.get_by_role('heading',name='Your Business card is ready')
    setup = page.get_by_role('button',name='Set up Apple Pay')
    refresh_card = page.get_by_role('button',name='Refresh card',exact=True)
    expect(refresh_card).to_be_enabled()
    expect(ready_card).to_have_count(0)
    expect(setup).to_have_count(0)
    expect(page.locator('[data-artwork="wallet"]')).to_have_count(0)
    active_card = dict(reference=business_ref, slug='apple-google-pay', productName='Business',
                       last4='1234', network='mastercard', status='active', canPrepareWallet=True)
    for wrong in [dict(reference=live_ref), dict(providerMode='simulation'), dict(slug='virtual-card')]:
        business_result[:] = [dict(active_card, **wrong)]
        with page.expect_response('**/account-api/portfolio'):
            refresh_card.click()
        expect(refresh_card).to_be_enabled()
        expect(ready_card).to_have_count(0)
        expect(setup).to_have_count(0)
    business_result[:] = [dict(active_card, status='frozen', canPrepareWallet=False)]
    refresh_card.click()
    expect(page.get_by_role('heading',name='Your Business card is frozen')).to_be_visible()
    expect(setup).to_have_count(0)
    expect(page.get_by_role('button',name='Show card details')).to_have_count(0)
    business_result[:] = [active_card]
    page.reload()
    expect(ready_card).to_be_visible()
    issued_result = page.locator('article[data-tour="issued"]')
    expect(issued_result.get_by_text('Business · Virtual')).to_be_visible()
    expect(issued_result.locator('[data-artwork="wallet"]')).to_contain_text('1234')
    expect(issued_result).not_to_contain_text('2027')
    expect(setup).to_be_enabled()
    expect(page.get_by_role('link',name='View issued cards')).to_have_attribute('href','/dashboard/cards')
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    business_result.clear()
    expect(page.get_by_role('button',name='Check payment')).to_have_count(0)
    assert calls.count('live-tron') == before + 3 and calls.count('business-review') == 1
    # A returning buyer must not pay a stale address or replay its nonce.
    expired_orders.append(dict(reference=expired_ref,productSlug='apple-google-pay',purpose='issue',
                               totalCents=500,state='expired'))
    old_url = origin + '/dashboard/cards?invoice=' + expired_ref
    business_offer = 'pending'
    page.goto(origin + '/dashboard/cards?buy=apple-google-pay&quantity=1')
    expect(status).to_contain_text('Your previous invoice expired.')
    expect(status).to_contain_text('A new invoice is not available yet. Last checked at')
    expect(status).to_contain_text('We check availability automatically.')
    expect(support).to_have_attribute('href','/dashboard/support')
    expect(check_status).to_be_enabled()
    with page.expect_response(lambda r: r.url == origin + '/dashboard/account-api/portfolio'):
        check_status.click()
    expect(check_status).to_be_enabled()
    expect(status).to_contain_text('Do not send funds to the old address.')
    expect(status).to_contain_text('A new invoice is not available yet.')
    expect(address).to_have_count(0)
    expect(new_invoice).to_have_count(0)
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    assert len(address_attempts) == 3
    if width < 768:
        page.goto(old_url)
        expect(page.get_by_text('A new invoice is not available yet.', exact=False)).to_be_visible()
        expect(page.get_by_role('link',name='Contact support',exact=True)).to_have_attribute('href','/dashboard/support')
        expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
        expect(new_invoice).to_have_count(0)
        page.goto(origin + '/dashboard/cards?buy=apple-google-pay&quantity=1')
        expect(check_status).to_be_enabled()
    business_offer = 'ready'
    check_status.click()
    expect(new_invoice).to_be_enabled()
    expect(support).to_have_count(0)
    expect(status).not_to_contain_text('A new invoice is not available yet.')
    if width < 768:
        page.goto(old_url)
        expect(new_invoice).to_be_enabled()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert len(address_attempts) == 3
    page.evaluate("""sessionStorage.setItem('surf.pending.7.live-tron.' + JSON.stringify({
        slug:'apple-google-pay', quantity:1, quotedCents:500
    }), 'f'.repeat(32))""")
    business_state = 'awaiting'
    business_expiry = (datetime.now(timezone.utc)+timedelta(minutes=30)).isoformat()
    new_invoice.evaluate('el => { el.click(); el.click() }')
    expect(page).to_have_url(origin + '/dashboard/cards?invoice=' + business_ref)
    expect(page.get_by_alt_text('Invoice QR')).to_be_visible()
    assert len(address_attempts) == 4 and address_attempts[-1] != 'f' * 32
    business_offer = 'resume'
    page.goto(old_url)
    expect(page.get_by_role('link',name='Resume payment')).to_have_attribute('href','/dashboard/cards?invoice=' + business_ref)
    expect(new_invoice).to_have_count(0)
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    business_state = 'aml_pending'
    page.reload()
    expect(page.get_by_role('link',name='View order',exact=True)).to_have_attribute('href','/dashboard/cards?invoice=' + business_ref)
    expect(new_invoice).to_have_count(0)
    assert len(address_attempts) == 4
    # One paid order stays actionable while the issuer result is unknown.
    # Old invoices remain accessible without advertising another purchase.
    business_state = 'issuer_review'
    page.goto(origin + '/dashboard/cards')
    order = page.get_by_role('region', name='Business order')
    expect(order.get_by_role('status')).to_contain_text('Card issuance unconfirmed')
    expect(page.get_by_role('heading', name='Get a new card')).to_have_count(0)
    history = page.locator('details').filter(has_text='Expired invoices (1)')
    expect(history.get_by_role('link', include_hidden=True)).to_be_hidden()
    history.locator('summary').click()
    expect(history.get_by_role('link')).to_have_attribute('href','/dashboard/cards?invoice=' + expired_ref)
    order.get_by_role('link', name='View order').click()
    expect(page).to_have_url(origin + '/dashboard/cards?invoice=' + business_ref)
    expect(page.get_by_text(business_ref, exact=True)).to_be_visible()
    expect(page.get_by_role('link',name='Contact support')).to_have_attribute('href','/dashboard/support')
    for issuer_block, reason in [
        ('issuer_forbidden', 'The issuer blocked this card request.'),
        ('card_type_closed', 'The issuer has stopped issuing new Business cards.'),
    ]:
        with page.expect_response('**/account-api/portfolio'):
            page.get_by_role('button',name='Refresh order',exact=True).click()
        expect(page.get_by_role('status')).to_contain_text(reason)
        expect(page.get_by_text('No further payment is due.', exact=False)).to_be_visible()
        page.get_by_role('link',name='Back to cards').click()
        expect(order.get_by_role('status')).to_contain_text(reason)
        expect(order.get_by_role('link', name='Contact support')).to_have_attribute('href','/dashboard/support')
        order.get_by_role('link', name='View order').click()
        expect(page.get_by_role('status')).to_contain_text(reason)
    issuer_block = None
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    expect(new_invoice).to_have_count(0)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    business_state = 'issued'
    page.get_by_role('button',name='Refresh order',exact=True).click()
    expect(page.locator('[aria-current="step"]')).to_have_text('03 Done')
    assert len(address_attempts) == 4
    expired_orders.clear()
    # A confirmed receipt refreshes the cached Cards portfolio, even when
    # the account is still invited but cannot open a second checkout.
    business_state = 'awaiting'
    page.goto(origin + '/dashboard/cards?invoice=' + business_ref)
    expect(page.get_by_alt_text('Invoice QR')).to_be_visible()
    business_state = 'aml_pending'
    with page.expect_response('**/account-api/portfolio'):
        page.get_by_role('button',name='Check payment',exact=True).click()
    expect(page.get_by_role('status')).to_contain_text('5.00 USDT received')
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    page.get_by_role('link',name='Back to cards').click()
    expect(page.get_by_role('status').filter(has_text='5.00 USDT received')).to_be_visible()
    expect(proceed_business).to_have_count(0)
    expect(page.get_by_role('link',name='View order',exact=True)).to_have_attribute('href','/dashboard/cards?invoice=' + business_ref)
    page.goto(origin + '/dashboard/cards?buy=apple-google-pay&quantity=1')
    expect(status).to_contain_text('5.00 USDT received')
    expect(pay).to_have_count(0)
    assert len(address_attempts) == 4
    # Recheck only the portfolio on this page. An invitation alone must
    # not offer a charge, even when the store omits the Business product.
    business_offer = 'uninvited'
    page.goto(origin + '/dashboard/cards')
    recheck = page.get_by_role('button', name='Check price', exact=True)
    expect(recheck).to_be_enabled()
    business_offer = 'delisted'
    recheck.click()
    expect(plan).to_contain_text('$5.00')
    expect(proceed_business).to_have_count(0)
    business_offer = 'ready'
    recheck.click()
    expect(proceed_business).to_be_enabled()
    expect(recheck).to_have_count(0)
    assert page.url == origin + '/dashboard/cards'
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    business_offer = 'dedicated'
    page.goto(origin + '/dashboard/add-money')
    expect(page.get_by_text('Add your card to Apple Wallet and confirm in Cards first.')).to_be_visible()
    page.goto(origin + '/dashboard/cards')
    issued = page.locator('article[data-tour="issued"]')
    expect(issued.get_by_role('link', name='Add money')).to_have_count(0)
    business_offer = 'issued'
    page.goto(origin + '/dashboard/add-money')
    expect(page.get_by_text('Choose a card to top up.')).to_be_visible()
    page.goto(origin + '/dashboard/cards')
    expect(issued.get_by_text('Set up Apple Pay whenever you’re ready.')).to_be_visible()
    expect(issued.get_by_role('button', name='Set up Apple Pay')).to_be_visible()
    issued.get_by_role('link', name='Add money').click()
    page.get_by_label('Amount in USDT', exact=True).fill('12.34')
    page.get_by_role('button', name='Review top-up').click()
    expect(page.get_by_text('$11.91', exact=True)).to_be_visible()
    expect(page.get_by_role('button', name='Create USDT invoice')).to_be_enabled()
    assert not wallet_prepared and not wallet_acknowledged
    page.goto(origin + '/dashboard/cards')
    issued.get_by_role('button', name='Set up Apple Pay').click()
    issued.locator('input[inputmode=numeric]').fill('123456')
    issued.get_by_role('button', name='Verify and start setup').click()
    expect(issued.get_by_text('Open Apple Wallet', exact=False)).to_be_visible()
    expect(issued.get_by_text('Check your cardholder email', exact=False)).to_be_visible()
    page.reload()
    expect(issued.get_by_role('button', name='I’ve added this card to Apple Wallet')).to_be_visible()
    expect(issued.get_by_text('CVV', exact=False)).to_have_count(0)
    expect(page.get_by_role('heading', name='Get a new card')).to_have_count(0)
    issued.get_by_role('button', name='I’ve added this card to Apple Wallet').click()
    issued.get_by_role('link', name='Add money').click()
    field = page.get_by_label('Amount in USDT', exact=True)
    review = page.get_by_role('button', name='Review top-up')
    expect(field).to_have_value('')
    for invalid in ['4.99', '201', '12.345']:
        field.fill(invalid)
        expect(review).to_be_disabled()
    for value, credit in [('12,34', '$11.91'), ('40.01', '$38.61')]:
        field.fill(value)
        review.click()
        expect(page.get_by_text(credit, exact=True)).to_be_visible()
        expect(page.get_by_role('button', name='Create USDT invoice')).to_be_enabled()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    business_offer = None
    paid_checkout = True
    paid_order_state = 'awaiting'
    business_expiry = (datetime.now(timezone.utc)+timedelta(minutes=30)).isoformat()
    before = calls.count('live-tron')
    page.goto(origin + '/dashboard/cards')
    if width < 768:
        page.get_by_role('radio', name=re.compile('Flex\\+')).check()
        expect(page.get_by_text('Quantity · 1', exact=True)).to_be_visible()
        page.get_by_role('button', name='Get a card', exact=True).click()
    else:
        flex = page.locator('article').filter(has=page.get_by_role('heading', name='Flex+', exact=True))
        expect(flex.get_by_role('button', name='Increase quantity')).to_have_count(0)
        flex.get_by_role('button', name='Get a card', exact=True).click()
    expect(page).to_have_url(origin + '/dashboard/cards?invoice=' + live_ref)
    expect(page.get_by_alt_text('Invoice QR')).to_be_visible()
    expect(page.get_by_text(business_address, exact=True)).to_be_visible()
    assert calls.count('live-tron') == before + 1
    paid_order_state = 'aml_pending'
    page.reload()
    expect(page.get_by_alt_text('Invoice QR')).to_have_count(0)
    expect(page.get_by_text('Transfer received · Verifying payment')).to_be_visible()
    for state, message in (
        ('treasury_pending','Payment verified · Waiting for settlement'),
        ('issuer_pending','Payment settled · Waiting for card issuance'),
        ('issuer_failed','Card issuance failed · Refund under review'),
        ('refunded','Refund confirmed'),
    ):
        paid_order_state = state
        page.reload()
        expect(page.get_by_text(message)).to_be_visible()
    expect(page.get_by_role('button',name='Activate',exact=True)).to_have_count(0)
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
    from security import check_security
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN') or '/usr/bin/chromium')
        for viewport in [(1366, 768), (390, 844)]:
            check(browser, *viewport)
            check_cache(browser, dist, origin, viewport[0])
            check_security(browser, dist, origin, viewport[0])
        browser.close()
