import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 }); const p = await ctx.newPage();
const errs = []; p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
await p.goto('http://localhost:4173/'); await p.waitForSelector('.song-card'); await p.screenshot({ path: 'tests/out/01-library.png' });
await p.click('[data-song="fur-elise"]'); await p.waitForSelector('[data-start]'); await p.screenshot({ path: 'tests/out/02-song.png', fullPage: false });
await p.click('[data-mode="demo"]'); await p.click('[data-hands="both"]'); await p.click('[data-start]');
await p.waitForSelector('.player canvas'); await p.waitForSelector('[data-loading]', { state: 'detached', timeout: 30000 }); await p.waitForTimeout(5000); await p.screenshot({ path: 'tests/out/03-demo.png' });
console.log('errors:', errs); await b.close();
