"""Authenticated navigation with isolated HTTP responses and two browser tabs."""
import math
from time import time
from urllib.parse import urlparse
from playwright.sync_api import expect


def check_cache(browser, dist, origin, width):
    context = browser.new_context(viewport={'width': width, 'height': 768 if width == 1366 else 844})
    if width < 768:
        context.add_init_script("Object.defineProperty(window, 'BroadcastChannel', {value: undefined})")
    active = 1
    counts = dict(html=0, refresh=0, me=0, portfolio=0, history=0)
    held = []
    hold_next_read = False
    def serve(route):
        nonlocal active, hold_next_read
        req, url = route.request, urlparse(route.request.url)
        if url.hostname == 'api.surf.cards':
            if url.path.endswith('/auth/logout'):
                active = None
                return route.fulfill(json={})
            if url.path.endswith('/auth/email-code/request'):
                return route.fulfill(json={'challenge':'d'*48})
            if url.path.endswith('/auth/email-code/verify'):
                active = 2
                return route.fulfill(json={'customerId':'surf-account-2'})
            if url.path.endswith('/auth/refresh'):
                counts['refresh'] += 1
                return route.fulfill(json={'jwt':f'fixture-token-{active}'} if active else {}, status=200 if active else 401)
            if url.path.endswith('/users/me'):
                counts['me'] += 1
                return route.fulfill(json={'id':active,'email':'fixture@example.invalid'})
            return route.abort()
        if url.hostname != 'surf.cards': return route.abort()
        if url.path.endswith('/account-api/portfolio'):
            assert active and req.headers['authorization'] == f'Bearer fixture-token-{active}'
            if req.post_data_json.get('view') == 'claim-dashboard-tour':
                return route.fulfill(json={'show':False})
            if req.post_data_json.get('view') == 'history':
                counts['history'] += 1
                return route.fulfill(json={'items':[], 'nextBefore':None})
            counts['portfolio'] += 1
            if counts['portfolio'] == 1:
                return route.fulfill(status=503, json={'status':503})
            if hold_next_read:
                held.append(route)
                hold_next_read = False
                return
            return route.fulfill(json={'balanceCents': 12345 if active==1 else 600,
                'cards':[], 'catalog':[], 'lastFundingReference':None})
        if req.is_navigation_request():
            counts['html'] += 1
            return route.fulfill(path=dist/'index.html')
        asset = dist / url.path.lstrip('/')
        return route.fulfill(path=asset) if asset.is_file() else route.abort()
    context.route('**/*',serve)
    page = context.new_page()
    page.goto(origin+'/dashboard')
    expect(page.get_by_role('region',name='Total Balance')).to_contain_text('123.45')
    assert counts['portfolio'] == 2, counts
    baseline = counts.copy()
    # Time from the actual click to the frame containing the destination content.
    # DOM .click() also exercises the mobile sidebar route without timing its menu animation.
    timings = []
    for _ in range(10):
        for selector, text in [("section[aria-label='Total Balance'] a[href='/dashboard/add-money']", 'Choose a card before adding money'),
                               ("nav a[href='/dashboard']", 'Total Balance')]:
            elapsed = page.evaluate("""async ([selector, text]) => {
              const start = performance.now()
              document.querySelector(selector).click()
              return new Promise((resolve,reject) => {
                const frame = () => {
                  if (document.querySelector('[data-surf-account]')?.innerText.includes(text))
                    requestAnimationFrame(() => resolve(performance.now()-start))
                  else if (performance.now()-start > 3000) reject(new Error('Navigation timed out'))
                  else requestAnimationFrame(frame)
                }
                requestAnimationFrame(frame)
              })
            }""",[selector,text])
            timings.append(elapsed)
    assert counts == baseline, (counts, baseline)
    p95 = sorted(timings)[math.ceil(.95*len(timings))-1]
    print(f'{width}px: 20 warm navigations, no HTTP reads, local frame p95 {p95:.0f} ms', flush=True)

    peer = context.new_page()
    peer.goto(origin+'/dashboard')
    expect(peer.get_by_role('region',name='Total Balance')).to_contain_text('123.45')
    hold_next_read = True
    # Expire the first tab's clock, then request normal foreground revalidation.
    page.clock.set_fixed_time(int(time()*1000)+60000)
    with page.expect_request(lambda r:r.url.endswith('/account-api/portfolio')):
        page.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(page.get_by_role('region',name='Total Balance')).to_contain_text('123.45')
    if width < 768: peer.get_by_role('button',name='Open menu').click()
    peer.get_by_role('button',name='Log out').click()
    expect(page.get_by_role('dialog')).to_be_visible()
    expect(peer.get_by_role('dialog')).to_be_visible()
    page.get_by_label('Email',exact=True).fill('second@example.invalid')
    page.get_by_role('button',name='Continue').click()
    page.get_by_label('Verification code').fill('123456')
    page.get_by_role('dialog').get_by_role('button',name='Log in').click()
    expect(page.get_by_role('region',name='Total Balance')).to_contain_text('6.00')
    assert len(held) == 1
    held.pop().fulfill(json={'balanceCents':12345,'cards':[],'catalog':[],'lastFundingReference':None})
    page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
    expect(page.get_by_role('region',name='Total Balance')).not_to_contain_text('123.45')
    stored = page.evaluate('JSON.stringify([localStorage,sessionStorage])')
    assert 'fixture-token' not in stored and 'balanceCents' not in stored
    print(f'{width}px: cross-tab logout and delayed response from the previous account passed', flush=True)
    context.close()
