"""Exercise the two-factor UI using isolated sessions and fake credentials."""
from urllib.parse import urlparse
from playwright.sync_api import expect


def check_security(browser, dist, origin, width):
    context = browser.new_context(viewport={'width': width, 'height': 844})
    page = context.new_page()
    page.set_default_timeout(7000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    signed_in, enabled = True, False
    email = 'security@example.test'
    challenge = 'a' * 48
    secret = 'DEMOONLY'
    def serve(route):
        nonlocal signed_in, enabled
        req = route.request
        url = urlparse(req.url)
        if url.hostname == 'api.surf.cards':
            data = req.post_data_json or {}
            if url.path == '/api/auth/refresh' and signed_in:
                return route.fulfill(json={'jwt':'session'})
            if url.path == '/api/users/me' and signed_in:
                return route.fulfill(json={'id':8,'email':email,'twoFactorEnabled':enabled})
            if url.path.startswith('/api/auth/two-factor/'):
                assert req.headers.get('authorization') == 'Bearer session' and signed_in
                if url.path.endswith('/request'):
                    return route.fulfill(json={'challenge':challenge})
                if url.path.endswith('/setup'):
                    assert data['challenge']==challenge and data['emailCode']=='123456'
                    return route.fulfill(json={'version':'fixture','uri':'otpauth://totp/Surf?secret='+secret,
                        'secret':secret,'backups':[f'{i:016x}' for i in range(8)]})
                if url.path.endswith('/enable'):
                    assert data['version']=='fixture' and data['code']=='654321'
                    enabled, signed_in = True, False
                    return route.fulfill(json={'enabled':True})
            if url.path == '/api/auth/email-code/request':
                return route.fulfill(json={'challenge':challenge})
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
    page.goto(origin+'/dashboard/support')
    def click(name):
        page.get_by_role('button',name=name,exact=True).click()
    if width<1025:
        click('Open menu')
    click('Enable 2FA')
    page.wait_for_url(origin+'/dashboard/settings#security')
    click('Enable 2FA')
    page.get_by_label('Email code').fill('123456')
    click('Verify email')
    expect(page.locator('section#security form svg')).to_be_visible()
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
    expect(page.get_by_role('button',name='Turn off 2FA')).to_be_visible()
    assert not errors, errors
    context.close()
    print(f'{width}px: 2FA setup, MFA challenge and recovery passed')
