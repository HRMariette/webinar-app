import { chromium } from 'playwright-core';
const URL = 'http://localhost:3000';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox', '--auto-select-desktop-capture-source=Entire screen'] });
const ctxH = await browser.newContext({ permissions: ['camera', 'microphone'] });
const ctxG = await browser.newContext();
const H = await ctxH.newPage(); const G = await ctxG.newPage();
for (const [n,p] of [['HOST',H],['GAST',G]]) p.on('console', m => { if (m.type()==='error'||m.type()==='warning'||m.text().startsWith('[wb]')) console.log(n, 'console:', m.text().slice(0,200)); });
const step = (s) => console.log('✓', s);

await H.goto(URL + '/host');
await H.fill('input[placeholder="Jouw naam"]', 'Mariëtte');
await H.fill('input[type=password]', 'welkom');
await H.click('text=Start webinar');
await H.waitForSelector('text=aanwezig'); step('host in de ruimte');

await G.goto(URL);
await G.fill('input[placeholder="Jouw naam"]', 'Vriendin');
await G.click('text=Deelnemen');
await G.waitForSelector('text=Je bent in de wachtkamer'); step('gast in wachtkamer');

await H.click('.tabs button:has-text("Wachtkamer")');
await H.click('button:has-text("Toelaten")');
await G.waitForSelector('text=aanwezig', { timeout: 15000 }); step('gast toegelaten');
await G.waitForTimeout(1500);

// camera host
await H.click('.controls button:has-text("Camera")');
await G.waitForSelector('.lk-participant-tile video', { timeout: 15000 }); step('gast ziet camera host');

// chat gedeeld
await H.click('.tabs button:has-text("Chat")');
await G.fill('.composer input', 'Hallo allemaal'); await G.press('.composer input', 'Enter');
await H.waitForSelector('.msg:has-text("Hallo allemaal")'); step('host ontvangt chat');
await H.fill('.composer input', 'Welkom!'); await H.press('.composer input', 'Enter');
await G.waitForSelector('.msg:has-text("Welkom!")'); step('gast ontvangt host-bericht');

// chat privé + derde deelnemer
await H.click('text=Alleen naar mij');
await G.waitForSelector('text=alleen zichtbaar voor de host'); step('gast ziet privé-stand');
const ctxG2 = await browser.newContext(); const G2 = await ctxG2.newPage();
await H.click('.tabs button:has-text("Wachtkamer")');
await H.click('text=Wachtkamer aan'); // uitzetten
await G2.goto(URL); await G2.fill('input[placeholder="Jouw naam"]', 'Buurman'); await G2.click('text=Deelnemen');
await G2.waitForSelector('text=aanwezig', { timeout: 15000 }); step('wachtkamer uit: direct binnen');
await G2.waitForTimeout(1500);
await G.fill('.composer input', 'Geheim antwoord'); await G.press('.composer input', 'Enter');
await H.click('.tabs button:has-text("Chat")');
await H.waitForSelector('.msg:has-text("Geheim antwoord")'); step('host ontvangt privébericht');
await G2.waitForTimeout(1500);
const leaked = await G2.locator('.msg:has-text("Geheim antwoord")').count();
const g2sees = await G2.locator('.msg:has-text("Hallo allemaal")').count();
console.log(leaked === 0 ? '✓ buurman ziet privébericht NIET' : '✗ LEK: buurman ziet privébericht', '| geschiedenis gedeelde chat zichtbaar:', g2sees);
await H.click('.msg:has-text("Geheim antwoord") >> text=privé antwoorden');
await H.fill('.composer input', 'Dank je, alleen voor jou'); await H.press('.composer input', 'Enter');
await G.waitForSelector('.msg:has-text("alleen voor jou")'); step('gast krijgt privé-antwoord');
await G2.waitForTimeout(1000);
console.log((await G2.locator('.msg:has-text("alleen voor jou")').count()) === 0 ? '✓ buurman ziet privé-antwoord niet' : '✗ LEK privé-antwoord');

// Q&A
await G.click('.tabs button:has-text("Vragen")');
await G.fill('.qa .composer input', 'Komt er een opname?'); await G.press('.qa .composer input', 'Enter');
await G2.click('.tabs button:has-text("Vragen")');
await G2.waitForSelector('.question:has-text("Komt er een opname?")'); step('vraag zichtbaar bij anderen');
await G2.click('.question:has-text("opname") .vote');
await H.click('.tabs button:has-text("Vragen")');
await H.waitForSelector('.question:has-text("opname") .vote:has-text("1")'); step('stem geteld');

// hand + woord
await G.click('text=Hand opsteken');
await H.click('.tabs button:has-text("Deelnemers")');
await H.waitForSelector('.person:has-text("✋")'); step('host ziet opgestoken hand');
await H.click('.person:has-text("Vriendin") >> text=Geef het woord');
await G.waitForSelector('text=Je hebt het woord', { timeout: 10000 }); step('gast heeft het woord');
await G.click('.controls button:has-text("Microfoon")');
await G.waitForTimeout(2000);
await H.click('.person:has-text("Vriendin") >> text=Woord terugnemen');
await G.waitForSelector('text=Hand opsteken', { timeout: 10000 }); step('woord teruggenomen');

// screenshare host
await H.click('.controls button:has-text("Scherm delen")');
await G.waitForTimeout(3000);
await G.screenshot({ path: '/tmp/gast.png' });
await H.screenshot({ path: '/tmp/host.png' });
step('screenshots gemaakt');
await browser.close();
