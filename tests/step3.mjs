import { chromium } from 'playwright-core';
const URL='http://localhost:3000';
const b = await chromium.launch({ executablePath:'/usr/bin/google-chrome', args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--no-sandbox']});
const ctx = () => b.newContext({permissions:['camera','microphone']});
const ok = s => console.log('✓', s);
const A = await (await ctx()).newPage(); // beheer
for (const p of [A]) p.on('console', m => { if (m.type()==='error') console.log('ERR', m.text().slice(0,160)); });
A.on('dialog', d => d.accept());
await A.goto(URL+'/beheer'); await A.fill('input[type=password]','welkom'); await A.click('text=Inloggen');
await A.waitForSelector('text=+ Nieuw webinar'); ok('beheer open');
await A.click('text=+ Nieuw webinar');
await A.fill('.card-form label:has-text("Titel") input','Inspiratie-avond');
await A.fill('.card-form textarea','Een avond vol inspiratie.\nMet vragenronde.');
const d = new Date(Date.now()+10*60000); const pad=n=>String(n).padStart(2,'0');
await A.fill('input[type=datetime-local]', `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
await A.click('.card-form >> text=Opslaan');
await A.waitForSelector('.admin-event:has-text("Inspiratie-avond")'); ok('webinar aangemaakt');
await A.screenshot({path:'/tmp/s3-beheer.png', fullPage:true});

const G = await (await ctx()).newPage();
G.on('console', m => { if (m.type()==='error') console.log('G ERR', m.text().slice(0,160)); });
await G.goto(URL+'/agenda'); await G.waitForSelector('text=Inspiratie-avond'); ok('agenda toont webinar');
await G.screenshot({path:'/tmp/s3-agenda.png'});
await G.click('text=Aanmelden');
await G.fill('input[placeholder="Je naam"]','Anna'); await G.fill('input[type=email]','anna@example.com');
await G.click('button:has-text("Aanmelden")');
await G.waitForSelector('text=Je bent aangemeld'); ok('aangemeld');
await G.click('text=Naar mijn aanmelding');
await G.waitForSelector('text=Deelnemen aan het webinar'); ok('persoonlijke pagina met deelnameknop');
await G.screenshot({path:'/tmp/s3-mijn.png'});

const H = await (await ctx()).newPage();
H.on('console', m => { if (m.type()==='error') console.log('H ERR', m.text().slice(0,160)); });
await H.goto(URL+'/host'); await H.fill('input[placeholder="Jouw naam"]','Mariëtte'); await H.fill('input[type=password]','welkom'); await H.click('text=Start webinar');
await H.waitForSelector('text=aanwezig');
await G.click('text=Deelnemen aan het webinar');
const nameVal = await G.inputValue('input[placeholder="Jouw naam"]'); console.log(nameVal==='Anna' ? '✓ naam vooringevuld' : '✗ naam: '+nameVal);
await G.click('text=Deelnemen');
await H.click('.tabs button:has-text("Wachtkamer")');
await H.waitForSelector('.person:has-text("Anna") .badge:has-text("aangemeld")'); ok('wachtkamer toont "aangemeld"');
await H.click('button:has-text("Toelaten")');
await G.waitForSelector('text=aanwezig'); await G.waitForTimeout(2500);

// whiteboard
await H.click('text=✏️ Whiteboard');
await G.waitForSelector('.wb canvas', { timeout: 10000 }); ok('whiteboard bij deelnemer');
const c = await H.locator('.wb canvas').boundingBox();
await H.mouse.move(c.x+50, c.y+50); await H.mouse.down(); await H.mouse.move(c.x+200, c.y+120, {steps:10}); await H.mouse.up();
await G.waitForTimeout(1500);
const dark = async p => p.evaluate(() => { const cv=document.querySelector('.wb canvas'); const d=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data; let n=0; for(let i=0;i<d.length;i+=4) if(d[i]<100) n++; return n; });
console.log((await dark(G))>50 ? '✓ deelnemer ziet de lijn' : '✗ lijn niet zichtbaar');
console.log((await G.locator('.wb-tools .swatch').count())===0 ? '✓ deelnemer zonder woord kan niet tekenen' : '✗ deelnemer kan tekenen');
// late joiner
const L = await (await ctx()).newPage();
await H.click('.tabs button:has-text("Wachtkamer")'); await H.click('text=Wachtkamer aan');
await L.goto(URL); await L.fill('input[placeholder="Jouw naam"]','Laatkomer'); await L.click('text=Deelnemen');
await L.waitForSelector('.wb canvas', { timeout: 15000 }); await L.waitForTimeout(2500);
console.log((await dark(L))>50 ? '✓ laatkomer ziet bestaande tekening' : '✗ laatkomer ziet niets');
// woord geven -> deelnemer tekent
await H.click('.tabs button:has-text("Deelnemers")'); await H.click('.person:has-text("Anna") >> text=Geef het woord');
await G.waitForSelector('.wb-tools .swatch', { timeout: 10000 });
const before = await dark(H);
const c2 = await G.locator('.wb canvas').boundingBox();
await G.mouse.move(c2.x+300, c2.y+200); await G.mouse.down(); await G.mouse.move(c2.x+450, c2.y+300, {steps:10}); await G.mouse.up();
await H.waitForTimeout(1500);
console.log((await dark(H))>before ? '✓ host ziet lijn van spreker' : '✗ lijn van spreker komt niet aan');
await H.screenshot({path:'/tmp/s3-wb.png'});
await G.waitForTimeout(31000); // aanwezigheid bijwerken

await A.reload(); await A.click('text=Aanmeldingen & aanwezigheid');
await A.waitForSelector('.details td:has-text("Anna")'); 
console.log((await A.locator('.details tr:has-text("✅ Anna")').count()) ? '✓ Anna staat als aanwezig' : '✗ aanwezigheid ontbreekt');
console.log((await A.locator('.details tr:has-text("Laatkomer")').count()) ? '✓ niet-aangemelde ook zichtbaar' : '✗ laatkomer ontbreekt');
await A.click('text=Verstuur bedankmail'); await A.waitForSelector('text=Mails staan nog uit, er is niets verstuurd'); ok('bedankmail zegt netjes dat mail uit staat');
await A.screenshot({path:'/tmp/s3-details.png', fullPage:true});
await b.close();
