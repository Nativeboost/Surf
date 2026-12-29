"""Exercise customer settings using isolated sessions and fake credentials."""
import re
from urllib.parse import urlparse
from playwright.sync_api import expect


def check_security(browser, dist, origin, width):
    context = browser.new_context(viewport={'width': width, 'height': 844})
    page = context.new_page()
    page.set_default_timeout(7000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    signed_in, enabled, known = True, False, True
    email = 'security@example.test'
    challenge = None
    secret = 'DEMOONLY'
    def serve(route):
        nonlocal signed_in, enabled, challenge
        req = route.request
        url = urlparse(req.url)
        if url.hostname == 'api.surf.cards':
            data = req.post_data_json or {}
            if url.path == '/api/auth/refresh' and signed_in:
                return route.fulfill(json={'jwt':'session'})
            if url.path == '/api/users/me' and signed_in:
                assert req.method == 'GET' and req.headers.get('authorization') == 'Bearer session'
                profile = {'id':8,'email':email}
                if known:
                    profile['twoFactorEnabled'] = enabled
                return route.fulfill(json=profile)
            if url.path.startswith('/api/auth/two-factor/'):
                assert req.headers.get('authorization') == 'Bearer session' and signed_in
                if url.path.endswith('/request'):
                    challenge = 'e' * 48 if enabled else 'a' * 48 if not challenge else 'c' * 48
                    return route.fulfill(json={'challenge':challenge})
                if url.path.endswith('/setup'):
                    assert data['challenge']==challenge and data['emailCode']=='123456'
                    return route.fulfill(json={'version':'fixture','uri':'otpauth://totp/Surf?secret='+secret,
                        'secret':secret,'backups':[f'{i:016x}' for i in range(8)]})
                if url.path.endswith('/enable'):
                    assert data['version']=='fixture' and data['code']=='654321'
                    enabled, signed_in = True, False
                    return route.fulfill(json={'enabled':True})
                if url.path.endswith('/disable'):
                    assert enabled and data['challenge']==challenge and data['emailCode']=='123456'
                    assert data['code']=='654321'
                    enabled, signed_in = False, False
                    return route.fulfill(json={'enabled':False})
            if url.path == '/api/auth/email-code/request':
                return route.fulfill(json={'challenge':'d'*48})
            if url.path == '/api/auth/email-code/verify':
                return route.fulfill(json={'secondFactor':True,'challenge':'b'*48,'expiresAt':4102444800000})
            if url.path == '/api/auth/email-code/second':
                assert data['challenge']=='b'*48
                if data['code']!='0000000000000001':
                    return route.fulfill(status=401,json={'code':'invalid_factor'})
                signed_in = True
                return route.fulfill(json={'customerId':'surf-account-8'})
            return route.fulfill(status=401,json={})
        if url.hostname!='surf.cards':
            return route.abort()
        return route.fulfill(path=dist/('index.html' if req.is_navigation_request() else url.path[1:]))
    context.route('**/*',serve)
    page.clock.install()
    page.goto(origin+'/dashboard/support')
    def click(name):
        page.get_by_role('button',name=name,exact=True).click()
    if width<1025:
        click('Open menu')
    click('Enable 2FA')
    page.wait_for_url(origin+'/dashboard/settings#security')
    main = page.get_by_role('main')
    security = page.locator('section#security')
    expect(security.get_by_text('Off',exact=True)).to_be_visible()
    page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
        value: {writeText: async text => {window.copied = text}}
    })""")
    for label, value in [('Copy email',email), ('Copy account ID','surf-account-8')]:
        expect(main.get_by_text(value,exact=True)).to_be_visible()
        click(label)
        assert page.evaluate('window.copied') == value
    for label, href in [('Replay tour','/dashboard?tour=1'), ('Contact support','/dashboard/support')]:
        expect(main.get_by_role('link',name=label)).to_have_attribute('href',href)
    privacy = main.get_by_role('checkbox',name='Hide balances by default')
    offer = main.get_by_role('checkbox',name='Show the new card offer on mobile Home')
    expect(privacy).not_to_be_checked()
    expect(offer).to_be_checked()
    privacy.check()
    offer.uncheck()
    known = False
    page.reload()
    expect(privacy).to_be_checked()
    expect(offer).not_to_be_checked()
    expect(security.get_by_text('Unknown',exact=True)).to_be_visible()
    expect(security.get_by_text('Off',exact=True)).to_have_count(0)
    expect(security.get_by_role('button',name='Enable 2FA')).to_have_count(0)
    known = True
    click('Check status')
    expect(security.get_by_text('Off',exact=True)).to_be_visible()
    assert challenge is None
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    click('Enable 2FA')
    resend = security.get_by_role('button',name=re.compile('^Resend code'))
    expect(resend).to_be_disabled()
    page.clock.fast_forward(61000)
    expect(resend).to_be_enabled()
    previous = challenge
    resend.click()
    expect(resend).to_be_disabled()
    expect(security.locator('form')).to_have_attribute('aria-busy','false')
    assert challenge != previous
    page.get_by_label('Email code').fill('123456')
    click('Verify email')
    expect(security.locator('form svg')).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert secret not in page.evaluate('JSON.stringify([localStorage, sessionStorage])')
    page.get_by_label('I saved my recovery codes').check()
    page.get_by_label('Authenticator code').fill('654321')
    click('Confirm and enable')
    click('Sign in again')
    page.wait_for_url(origin+'/login')
    page.get_by_label('Email',exact=True).fill(email)
    click('Continue')
    page.get_by_label('Verification code').fill('123456')
    click('Log in')
    page.get_by_label('Authenticator code').fill('111111')
    click('Log in')
    expect(page.get_by_role('alert')).to_contain_text('Check the code')
    assert not signed_in
    click('Use a recovery code')
    page.get_by_label('Recovery code',exact=True).fill('0000000000000001')
    click('Log in')
    page.wait_for_url(origin+'/dashboard/settings#security')
    expect(security.get_by_text('On',exact=True)).to_be_visible()
    click('Turn off 2FA')
    page.get_by_label('Email code').fill('123456')
    page.get_by_label('Authenticator or recovery code').fill('654321')
    click('Confirm deactivation')
    expect(security.get_by_text('Off',exact=True)).to_be_visible()
    assert not enabled and not signed_in
    click('Sign in again')
    page.wait_for_url(origin+'/login')
    assert not errors, errors
    context.close()
    print(f'{width}px: settings, preferences, 2FA setup, challenge, recovery and deactivation passed')
