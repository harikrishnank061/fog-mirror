"""Repeatable browser UAT for HK MIST. Run while serving the project on localhost:8766."""
from pathlib import Path
from tempfile import gettempdir
from playwright.sync_api import sync_playwright

BASE = 'http://localhost:8766/'
CHROME = r'C:\Program Files\Google\Chrome\Application\chrome.exe'


def main():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=CHROME,
            headless=True,
            args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
        )
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, permissions=['camera', 'microphone'], accept_downloads=True)
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(BASE, wait_until='domcontentloaded')
        assert page.title() == 'HK MIST — Interactive Fog Mirror'
        assert page.get_by_role('heading', name='A mirror you can breathe on.').is_visible()
        assert page.evaluate('''() => {
            const pane = document.querySelector('.glass-pane').getBoundingClientRect();
            const top = document.querySelector('.visual-top').getBoundingClientRect();
            const bottom = document.querySelector('.visual-bottom').getBoundingClientRect();
            const card = document.querySelector('.hero-visual').getBoundingClientRect();
            return top.bottom + 8 < pane.top && pane.bottom + 8 < bottom.top
                && card.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth + 1;
        }'''), 'preview must not overlap its labels or overflow desktop'
        page.screenshot(path=str(Path(gettempdir()) / 'hk-mist-desktop.png'))
        page.set_viewport_size({'width': 1024, 'height': 768})
        assert page.evaluate('''() => {
            const pane = document.querySelector('.glass-pane').getBoundingClientRect();
            const bottom = document.querySelector('.visual-bottom').getBoundingClientRect();
            return pane.bottom + 8 < bottom.top && document.documentElement.scrollWidth <= innerWidth + 1;
        }'''), 'preview must remain aligned at tablet width'
        page.screenshot(path=str(Path(gettempdir()) / 'hk-mist-tablet.png'))
        page.set_viewport_size({'width': 1440, 'height': 900})
        page.get_by_role('button', name='Enter the mirror').click()
        page.locator('#stage').wait_for(state='visible', timeout=20000)
        assert page.locator('#cam').evaluate('(v) => v.videoWidth > 0')
        page.locator('#fog-btn').click()
        assert int(page.locator('#stage').get_attribute('data-puffs')) >= 1, 'tap must create a puff'
        page.locator('#clear-btn').click()
        assert page.locator('#stage').get_attribute('data-puffs') == '0', 'reset must clear puff state'
        page.locator('#help-btn').click()
        assert page.locator('#help-panel').is_visible()
        page.locator('#help-btn').click()
        assert not page.locator('#help-panel').is_visible()
        page.locator('#evap-btn').click()
        assert page.locator('#evap-btn').get_attribute('aria-pressed') == 'false'
        page.locator('#evap-btn').click()
        page.locator('#drip-btn').click()
        page.keyboard.press('d')
        page.wait_for_function("Number(document.querySelector('#hud').textContent.match(/drips\\s+(\\d+) active/)?.[1] || 0) >= 1", timeout=10000)
        page.locator('#clear-btn').click()
        points = [{'x': 0.5, 'y': 0.5} for _ in range(468)]
        points[61] = {'x': 0.4, 'y': 0.5}
        points[291] = {'x': 0.6, 'y': 0.5}
        points[33] = {'x': 0.42, 'y': 0.4}
        points[263] = {'x': 0.58, 'y': 0.4}
        points[13] = {'x': 0.5, 'y': 0.49}
        points[14] = {'x': 0.5, 'y': 0.58}
        page.evaluate('(points) => { for (let i = 0; i < 5; i++) window.onFace({multiFaceLandmarks:[points]}); }', points)
        assert int(page.locator('#stage').get_attribute('data-puffs')) >= 1, 'mouth opening must create a puff'
        page.get_by_role('button', name='Coral marker').click()
        hand = page.evaluate('''() => {
            const makeHand = x => {
                const p = Array.from({length: 21}, () => ({x, y: 0.55, z: 0}));
                p[0] = {x, y: 0.75, z: 0};
                p[6] = {x, y: 0.51, z: 0};
                p[8] = {x, y: 0.42, z: 0};
                p[4] = {x: x + 0.008, y: 0.42, z: 0};
                return p;
            };
            const start = performance.now();
            for (const [step, x] of [0.35, 0.45, 0.55].entries()) {
                onHands({multiHandLandmarks: [makeHand(x)]});
                updateHands(start + step * 16);
            }
            const expected = mapPt(cover(), {x: 0.554, y: 0.42});
            const mid = {...pens[0].last};
            const frames = [mid.x];
            for (let frame = 3; frame <= 13; frame++) {
                updateHands(start + frame * 16);
                frames.push(pens[0].last.x);
            }
            const actual = pens[0].last;
            const cursor = stars[0];
            const pixel = inkC.getContext('2d').getImageData(Math.round(expected.x), Math.round(expected.y), 1, 1).data;
            onHands({multiHandLandmarks: []});
            updateHands(start + 14 * 16);
            return {expected, mid, actual, cursor, frames, inkAlpha: pixel[3], drawing: pens[0].down,
                dropoutHeld: !!handsData[0].pts && pens[0].down};
        }''')
        assert hand['drawing'] and hand['inkAlpha'] > 0, f'pinch must draw at the contact point: {hand}'
        assert hand['dropoutHeld'], f'one missed hand frame must not interrupt drawing: {hand}'
        assert abs(hand['mid']['x'] - hand['expected']['x']) > 20, f'brush should animate between hand samples: {hand}'
        steps = [abs(a - b) for a, b in zip(hand['frames'], hand['frames'][1:])]
        assert sum(step > 1 for step in steps) >= 4 and max(steps) < 100, f'brush must move in smooth frame steps: {hand}'
        assert abs(hand['actual']['x'] - hand['expected']['x']) < 2 and abs(hand['actual']['y'] - hand['expected']['y']) < 2, hand
        assert abs(hand['cursor']['x'] - hand['actual']['x']) < 1 and abs(hand['cursor']['y'] - hand['actual']['y']) < 1, hand
        page.screenshot(path=str(Path(gettempdir()) / 'hk-mist-stage.png'))
        page.set_viewport_size({'width': 390, 'height': 844})
        assert page.locator('#fog-btn').is_visible()
        assert page.locator('#back-btn').is_visible()
        assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'no horizontal overflow on mobile stage'
        page.locator('#fog-btn').click()
        assert int(page.locator('#stage').get_attribute('data-puffs')) >= 1
        page.screenshot(path=str(Path(gettempdir()) / 'hk-mist-mobile-stage.png'))
        page.locator('#back-btn').click()
        assert page.locator('#start').is_visible()
        assert page.locator('#cam').evaluate('(v) => v.srcObject === null'), 'camera must stop on exit'
        assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'no horizontal overflow on mobile landing'
        assert page.evaluate('''() => {
            const pane = document.querySelector('.glass-pane').getBoundingClientRect();
            const bottom = document.querySelector('.visual-bottom').getBoundingClientRect();
            return pane.bottom + 8 < bottom.top;
        }'''), 'preview must not overlap its footer on mobile'
        page.screenshot(path=str(Path(gettempdir()) / 'hk-mist-mobile.png'), full_page=True)
        assert not errors, errors
        context.close()
        browser.close()
        browser = playwright.chromium.launch(executable_path=CHROME, headless=True,
            args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
        offline = browser.new_context(viewport={'width': 800, 'height': 600}, permissions=['camera', 'microphone'])
        offline.route('https://cdn.jsdelivr.net/**', lambda route: route.abort())
        page = offline.new_page()
        page.goto(BASE, wait_until='domcontentloaded')
        page.get_by_role('button', name='Enter the mirror').click()
        page.locator('#stage').wait_for(state='visible', timeout=20000)
        page.locator('#fog-btn').click()
        assert int(page.locator('#stage').get_attribute('data-puffs')) >= 1, 'manual fog must work without models'
        offline.close()
        browser.close()
    print('UAT passed: desktop, fog, controls, mouth opening, hand pinch alignment, exit, mobile, and CDN-offline fallback')


if __name__ == '__main__':
    main()
