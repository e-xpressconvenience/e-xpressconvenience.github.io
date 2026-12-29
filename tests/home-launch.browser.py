"""Offline local browser regression; no writes to live services."""
from pathlib import Path
import os
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT)))
Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('XPRESS_CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox'])
    for width,height in [(1365,900),(390,844),(320,700)]:
        ctx=browser.new_context(viewport={'width':width,'height':height},reduced_motion='reduce',service_workers='block')
        ctx.route('**/*',lambda route: route.continue_() if route.request.url.startswith(base) else route.fulfill(content_type='image/svg+xml',body='<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>') if route.request.resource_type=='image' else route.abort())
        page=ctx.new_page()
        errors=[]
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.goto(base+'/index.html')
        page.locator('.xp-feed-card').first.wait_for()
        assert page.locator('.department-tile').count()==4
        assert page.locator('.xp-local').is_visible()
        assert page.locator('.xp-feed-card').count()>=30
        assert page.locator('.xp-feed-price').first.inner_text().startswith('M ')
        assert page.locator('.xp-feed-cta').count()==page.locator('.xp-feed-card').count()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'), f'overflow at {width}'
        page.locator('#xp-area').select_option('Naleli')
        assert 'Naleli' in page.locator('#xp-area-message').inner_text()
        page.reload()
        assert page.locator('#xp-area').input_value()=='Naleli'
        page.locator('[data-ad-next]').click()
        assert page.locator('.ad-slide:not([hidden]) .ad-title').inner_text()=='Stock your pantry.'
        page.locator('.xp-left-toggle').click()
        assert page.locator('#xp-left-drawer').is_visible()
        page.locator('#xp-left-drawer button').click()
        assert not page.locator('#xp-left-drawer').is_visible()
        page.locator('.xp-feed-card').first.click()
        page.wait_for_url('**/product.html?*')
        print(width,'homepage and product navigation verified')
        page.goto(base+'/checkout.html')
        page.wait_for_function("document.querySelector('#delivery-address').value==='Naleli'")
        page.locator('#clear-details').click()
        assert page.evaluate("sessionStorage.getItem('xpress-shopping-area-v1')") is None
        assert page.locator('#delivery-address').input_value()==''
        assert not errors, errors
        ctx.close()
    browser.close()
server.shutdown()
