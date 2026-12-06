"""Exercise the production bundle at the public origin with an isolated account API."""
import os
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

dist = Path(__file__).resolve().parents[1] / 'dist'
origin = 'https://surf.cards'
reference = '56dccb55-93c0-4013-b944-38c259866270'
challenge = 'c' * 48
email = 'release@example.invalid'
product = dict(name='Virtual Card', slug='virtual-card', priceUsd=49)
card = dict(productName='Virtual Card', saleReference=reference, cardNumber=1,
            balanceCents=0, retailBps=300, activeSince='2026-12-01T10:00:00Z')
invoice = dict(reference=reference, productName='Virtual Card', quantity=1, totalCents=4900,
               mode='simulation', address='SIM-56dccb55', qr='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
               expiresAt='2099-12-01T10:00:00Z')

def check(browser, width, height):
    context = browser.new_context(viewport=dict(width=width, height=height), device_scale_factor=1)
    page = context.new_page()
    errors = []
    calls = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    signed_in = paid = funded = False

    def serve(route):
        nonlocal signed_in, paid, funded
        request = route.request
        url = urlparse(request.url)
        def reply(data, status=200):
            route.fulfill(status=status, json=data)
        if url.hostname == 'api.surf.cards':
            body = request.post_data_json or {}
            if url.path == '/api/auth/email-code/request':
                assert body == {'email': email}
                return reply({'challenge': challenge})
            if url.path == '/api/auth/email-code/verify':
                assert body['challenge'] == challenge and body['email'] == email
                if body['code'] != '748291':
                    return reply({'code': 'incorrect_code'}, 401)
                signed_in = True
                return reply({'customerId': 'surf-account-7'})
            if url.path == '/api/auth/refresh':
                return reply({'jwt': 'fixture-token'} if signed_in else {}, 200 if signed_in else 401)
            if url.path == '/api/users/me' and signed_in:
                return reply({'id': 7, 'email': email})
            return reply({}, 404)
        if url.hostname != 'surf.cards':
            return route.abort()
        if url.path.startswith('/dashboard/account-api/'):
            action = url.path.split('/')[-1]
            assert signed_in and request.headers['authorization'] == 'Bearer fixture-token'
            data = request.post_data_json
            calls.append(action)
            if action == 'portfolio':
                return reply(dict(catalog=[product], balanceCents=97000 if funded else 0,
                                  cards=[dict(card, balanceCents=97000 if funded else 0)] if paid else [],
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
                assert paid and data['saleReference'] == reference and data['grossCents'] == 100000 and data['retailBps'] == 300
                funded = True
                return reply(dict(reference='funding-1'))
            return reply({}, 404)
        path = dist / url.path.lstrip('/')
        if not path.is_file() and request.is_navigation_request():
            path = dist / 'index.html'
        if not path.is_file():
            errors.append('Missing asset: ' + url.path)
            return route.fulfill(status=404, body='missing')
        return route.fulfill(path=path)

    context.route('**/*', serve)
    page.goto(origin)
    expect(page.locator('#markets #exchange-title')).to_have_text('Pay for business across borders')
    expect(page.locator('#markets li')).to_have_count(4)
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
    dialog.get_by_role('button', name='Continue').click()
    expect(dialog.get_by_label('Verification code')).to_be_visible()
    page.reload()
    dialog.get_by_label('Verification code').fill('000000')
    dialog.get_by_role('button', name='Log in').click()
    expect(dialog.get_by_role('alert')).to_contain_text('digits do not match')
    dialog.get_by_label('Verification code').fill('748291')
    dialog.get_by_role('button', name='Log in').click()
    page.wait_for_url(origin + '/dashboard/cards')
    page.goto(origin + '/dashboard')
    expect(page.get_by_role('region', name='Total Balance')).to_contain_text('0.00 USD')
    page.goto(origin + '/dashboard/cards')
    plans = page.get_by_role('button', name='Get a new card', exact=True)
    expect(plans).to_have_count(3)
    expect(plans.last).to_be_disabled()
    plans.first.click()
    methods = page.get_by_role('region', name='Choose payment method')
    expect(methods.get_by_role('button', name='TRON Nile testnet', exact=False)).to_be_enabled()
    methods.get_by_role('button', name='Simulation · No transfer', exact=False).click()
    expect(page.get_by_role('img', name='Invoice QR')).to_be_visible()
    expect(page.get_by_text('SIM-56dccb55')).to_be_visible()
    page.get_by_role('button', name='Simulate USDT payment').click()
    expect(page.get_by_text('Payment confirmed · Active · Sandbox')).to_be_visible()
    page.get_by_role('link', name='Open my cards').click()
    expect(page.locator('#owned-cards')).to_contain_text('Active')
    page.goto(origin + '/dashboard/cards?step=network')
    page.get_by_placeholder('0.00').fill('1000')
    expect(page.get_by_text('3% · $30.00')).to_be_visible()
    expect(page.get_by_text('$970.00')).to_be_visible()
    page.get_by_role('button', name='Confirm simulated top up').click()
    expect(page.get_by_role('status')).to_contain_text('Top up recorded')
    assert not errors, errors
    assert {'portfolio','create','view','simulate','fund'}.issubset(calls)
    context.close()
    print(f'{width}×{height}: signup, OTP retry/reload, cards, invoice, activation and top up passed')

if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN') or '/usr/bin/chromium')
        for viewport in [(1366, 768), (390, 844)]:
            check(browser, *viewport)
        browser.close()
