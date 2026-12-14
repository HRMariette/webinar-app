import { chromium } from 'playwright-core';
const URL='http://localhost:3000';
const b = await chromium.launch({ executablePath:'/usr/bin/google-chrome', args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--no-sandbox']});
const ctx = () => b.newContext({permissions:['camera','microphone']});
const H=await (await ctx()).newPage(), A=await (await ctx()).newPage(), B=await (await ctx()).newPage(), C=await (await ctx()).newPage();
for (const [n,p] of [['H',H],['A',A],['B',B],['C',C]]) p.on('console', m => { if (m.type()==='error') console.log(n, 'ERR', m.text().slice(0,160)); });
const ok = s => console.log('✓', s);
await H.goto(URL+'/host'); await H.fill('input[placeholder="Jouw naam"]','Mariëtte'); await H.fill('input[type=password]','welkom'); await H.click('text=Start webinar');
await H.waitForSelector('text=aanwezig');
await H.click('.tabs button:has-text("Wachtkamer")'); await H.click('text=Wachtkamer aan');
for (const [p,n] of [[A,'Anna'],[B,'Bert'],[C,'Cor']]) { await p.goto(URL); await p.fill('input[placeholder="Jouw naam"]',n); await p.click('text=Deelnemen'); await p.waitForSelector('text=aanwezig'); }
await A.waitForTimeout(2000); ok('3 deelnemers binnen');

// co-host
H.on('dialog', d => d.accept());
await H.click('.tabs button:has-text("Deelnemers")');
await H.click('.person:has-text("Anna") >> text=maak co-host');
await A.waitForSelector('.badge:has-text("Co-host")', { timeout: 20000 }); ok('Anna is co-host');
await A.waitForTimeout(2500);
// privé-stand + bericht van Bert: Anna (co-host) moet het zien, Cor niet
await H.click('.tabs button:has-text("Chat")'); await H.click('text=Alleen naar mij');
await B.waitForSelector('text=alleen zichtbaar voor de host');
await B.fill('.composer input','Geheim van Bert'); await B.press('.composer input','Enter');
await A.click('.tabs button:has-text("Chat")');
await A.waitForSelector('.msg:has-text("Geheim van Bert")', { timeout: 10000 }); ok('co-host ziet privébericht');
await C.waitForTimeout(1000);
console.log((await C.locator('.msg:has-text("Geheim van Bert")').count())===0 ? '✓ Cor ziet privébericht niet' : '✗ LEK');
await A.fill('.composer input','Hallo van de co-host'); await A.press('.composer input','Enter');
await C.waitForSelector('.msg:has-text("Hallo van de co-host")'); ok('co-host bericht bij iedereen');
// co-host kan wachtkamer zien
await A.click('.tabs button:has-text("Wachtkamer")'); await A.waitForSelector('text=Wachtkamer aan'); ok('co-host ziet wachtkamer');

// peiling (door co-host gemaakt)
await A.click('.tabs button:has-text("Peilingen")');
await A.click('text=+ Nieuwe peiling');
await A.fill('input[placeholder^="Vraag"]','Welke dag past het best?');
await A.fill('input[placeholder="Antwoord 1"]','Dinsdag'); await A.fill('input[placeholder="Antwoord 2"]','Donderdag');
await A.click('text=Opslaan');
await H.click('.tabs button:has-text("Peilingen")');
await H.waitForSelector('.poll:has-text("Welke dag")'); ok('host ziet peiling van co-host');
await H.click('.poll:has-text("Welke dag") >> text=Start peiling');
await B.waitForSelector('.poll:has-text("Welke dag") label:has-text("Donderdag")', { timeout: 10000 }); ok('peiling springt open bij Bert');
await B.click('label:has-text("Donderdag")'); await C.click('label:has-text("Donderdag")');
await H.waitForSelector('.poll:has-text("Welke dag") .bar:has-text("100% (2)")', { timeout: 10000 }); ok('host ziet 2 stemmen');
console.log((await B.locator('.bar').count())===0 ? '✓ Bert ziet nog geen uitslag' : '✗ uitslag te vroeg');
await H.click('.poll:has-text("Welke dag") >> text=resultaten delen');
await B.waitForSelector('.bar:has-text("100%")'); ok('uitslag gedeeld');

// breakout
await H.click('.tabs button:has-text("Groepen")');
await H.selectOption('.person:has-text("Bert") select', '0');
await H.selectOption('.person:has-text("Cor") select', '0');
await H.click('text=Start groepen');
await B.waitForSelector('text=Je zit in Groep 1', { timeout: 15000 });
await C.waitForSelector('text=Je zit in Groep 1', { timeout: 15000 }); ok('Bert en Cor in groep 1');
await B.waitForTimeout(2500);
await B.click('.controls button:has-text("Microfoon")');
await B.fill('.composer input','Hoi Cor'); await B.press('.composer input','Enter');
await C.waitForSelector('.msg:has-text("Hoi Cor")'); ok('groepschat werkt');
await H.fill('.breakout input[placeholder^="Bericht"]','Nog 2 minuten!'); await H.press('.breakout input[placeholder^="Bericht"]','Enter');
await C.waitForSelector('text=Nog 2 minuten!', { timeout: 10000 }); ok('bericht aan groepen komt aan');
await H.click('text=Ga langs');
await H.waitForSelector('text=Terug naar hoofdzaal', { timeout: 15000 });
await H.waitForTimeout(3000);
console.log('host in groep ziet tegels:', await H.locator('.lk-participant-tile').count());
await H.click('text=Terug naar hoofdzaal');
await H.waitForSelector('.tabs button:has-text("Groepen")', { timeout: 15000 }); ok('host terug in hoofdzaal');
await H.waitForTimeout(2000);
await H.click('.tabs button:has-text("Peilingen")');
console.log((await H.locator('.poll:has-text("Welke dag")').count()) ? '✓ peiling bewaard na bezoek' : '✗ stand kwijt');
await H.click('.tabs button:has-text("Groepen")');
await H.click('text=Iedereen terughalen');
await B.waitForSelector('text=Hand opsteken', { timeout: 15000 }); ok('Bert terug in hoofdzaal');
await B.waitForTimeout(2500);
await B.click('.tabs button:has-text("Chat")');
console.log((await B.locator('.msg:has-text("Hallo van de co-host")').count()) ? '✓ chatgeschiedenis terug' : '✗ geschiedenis kwijt');

// opname-melding
console.log('opnameknop bij host:', await H.locator('text=Opnemen').count(), '| bij co-host:', await A.locator('text=Opnemen').count());
await H.screenshot({path:'/tmp/s2-host.png'}); await B.screenshot({path:'/tmp/s2-bert.png'});
await b.close();
