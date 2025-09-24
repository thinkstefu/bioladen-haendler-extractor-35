import { Actor } from 'apify';
import { PlaywrightCrawler, Dataset, log, sleep } from 'crawlee';

// Konfiguration per INPUT
// {
//   "startZip": 1000,
//   "endZip": 99999,
//   "radiusKm": 50,
//   "zipStep": 1,
//   "zipList": [],
//   "maxEmptyRunsInRow": 200,
//   "delayMsBetweenZips": 800
// }
function padZip(n) { return n.toString().padStart(5, '0'); }

function plausibleDealersFromHtml(htmlText) {
  // Heuristik: Rückgabe true, wenn 5-stellige PLZ und Worte wie "Telefon", "Öffnungszeit" o.ä. vorkommen.
  const hasPlz = /\b\d{5}\b/.test(htmlText);
  const hasHints = /(Tel\.?|Telefon|Öffnungszeit|Mo\.|Di\.|Mi\.|Do\.|Fr\.|Sa\.|So\.)/i.test(htmlText);
  return hasPlz && hasHints;
}

async function extractDealersFromPage(page, sourceUrl) {
  // Extrahiere alle sichtbaren Karten/Boxen – Selektoren defensiv.
  const cards = await page.locator('article, div.card, li, div[class*="dealer"], div[class*="store"]').all();
  const results = [];
  for (const c of cards) {
    const text = (await c.textContent())?.replace(/\s+/g, ' ').trim() ?? '';
    if (!text) continue;
    if (!/\b\d{5}\b/.test(text)) continue;

    const name = await c.locator('h1,h2,h3,h4,strong').first().textContent().catch(()=>null);
    const link = await c.locator('a[href^="http"]').first().getAttribute('href').catch(()=>null);
    const emailHref = await c.locator('a[href^="mailto:"]').first().getAttribute('href').catch(()=>null);
    const email = emailHref ? emailHref.replace(/^mailto:/,'').trim() : null;
    // Simple Straße/PLZ/Ort Heuristik
    const strasseMatch = text.match(/\b([A-Za-zÄÖÜäöüß\.\-\' ]+\s+\d+[a-zA-Z]?)\b/);
    const plzOrtMatch = text.match(/[ ,;](\d{5})\s+([A-Za-zÄÖÜäöüß\.\-\' ]+)/);
    const telMatch = text.match(/(?:Tel\.?|Telefon)\s*[:\-]?\s*([\+\d][\d \/\-\(\)]+)/i) || text.match(/(\+?\d[\d \/\-\(\)]{6,})/);
    const types = ["Bioladen","Hofladen","Marktstand","Lieferdienst","Supermarkt"];
    const typ = types.find(t => new RegExp(`\\b${t}\\b`, 'i').test(text)) || null;

    results.push({
      name: name ? name.trim() : null,
      typ,
      strasse: strasseMatch ? strasseMatch[1].trim() : null,
      plz: plzOrtMatch ? plzOrtMatch[1] : null,
      ort: plzOrtMatch ? plzOrtMatch[2].trim() : null,
      bundesland: null,
      telefon: telMatch ? telMatch[1].trim() : null,
      email,
      webseite: link || null,
      oeffnungszeiten_raw: plausibleDealersFromHtml(text) ? text : null,
      latitude: null,
      longitude: null,
      quelle_url: sourceUrl,
      geparst_am: new Date().toISOString(),
    });
  }
  return results;
}

function dedupe(records) {
  const seen = new Set();
  const out = [];
  for (const r of records) {
    const key = [
      (r.name || '').toLowerCase().trim(),
      (r.strasse || '').toLowerCase().trim(),
      (r.plz || '').trim(),
    ].join('||');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

async function runZipSearch(page, zip, radiusKm) {
  // Navigiere zur Suchseite
  const url = 'https://www.bioladen.de/bio-haendler-suche';
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  // Selektoren defensiv: PLZ-Feld
  const zipInput = page.locator('input[name*="plz"], input[placeholder*="PLZ"], input[type="search"], input[type="text"]').first();
  await zipInput.fill(padZip(zip));
  // Radius – falls vorhanden als select oder range
  const radiusSel = page.locator('select, input[type="range"], input[name*="radius"]').first();
  try {
    const tag = await radiusSel.evaluate(el => el?.tagName?.toLowerCase());
    if (tag === 'select') {
      await radiusSel.selectOption({ label: '50' }).catch(async () => {
        await radiusSel.selectOption({ value: '50' }).catch(()=>{});
      });
    } else {
      await radiusSel.fill(String(radiusKm)).catch(()=>{});
    }
  } catch {}
  // Submit – Button mit "Suchen" o.ä.
  const submitBtn = page.getByRole('button', { name: /suchen|finden|search/i }).first();
  if (await submitBtn.count() > 0) {
    await submitBtn.click();
  } else {
    await page.keyboard.press('Enter');
  }
  await page.waitForLoadState('domcontentloaded');
  await sleep(1000);

  // Ergebnisse extrahieren
  const results = await extractDealersFromPage(page, url);
  return results;
}

await Actor.main(async () => {
  const input = await Actor.getInput() || {};
  const startZip = Number(input.startZip ?? 1000);
  const endZip = Number(input.endZip ?? 99999);
  const radiusKm = Number(input.radiusKm ?? 50);
  const zipStep = Number(input.zipStep ?? 1);
  const delayMsBetweenZips = Number(input.delayMsBetweenZips ?? 800);
  const zipList = Array.isArray(input.zipList) && input.zipList.length ? input.zipList : null;
  const maxEmptyRunsInRow = Number(input.maxEmptyRunsInRow ?? 200);

  const crawler = new PlaywrightCrawler({
    headless: true,
    maxRequestsPerCrawl: 1, // wir steuern die Iteration manuell
    requestHandlerTimeoutSecs: 120,
    async requestHandler({ page }) {
      // Wird nicht benutzt – wir arbeiten außerhalb in der Schleife.
    },
  });

  await crawler.run([ { url: 'about:blank' } ]);

  const page = await crawler.browserPool?.getPage();
  if (!page) throw new Error('Konnte keine Browser-Seite öffnen.');

  let all = [];
  let emptyInRow = 0;
  const zips = zipList ?? Array.from({length: Math.floor((endZip - startZip)/zipStep) + 1}, (_,i) => startZip + i*zipStep);

  for (const z of zips) {
    const zip = Number(z);
    if (zip < 1000 || zip > 99999) continue;
    log.info(`PLZ ${padZip(zip)} …`);
    let res = [];
    try {
      res = await runZipSearch(page, zip, radiusKm);
    } catch (e) {
      log.warning(`Fehler bei ${padZip(zip)}: ${e.message}`);
    }
    if (!res.length) {
      emptyInRow += 1;
      if (emptyInRow >= maxEmptyRunsInRow) {
        log.warning(`Zu viele leere Durchläufe (${emptyInRow}) – Abbruchschutz greift.`);
        break;
      }
    } else {
      emptyInRow = 0;
      all.push(...res);
    }
    await sleep(delayMsBetweenZips);
  }

  all = dedupe(all);
  log.info(`Datensätze gesamt (dedupe): ${all.length}`);
  for (const rec of all) {
    await Dataset.pushData(rec);
  }

  // Optional: zusätzlich eine konsolidierte Liste als einzelnes Item
  await Dataset.pushData({ __summary__: true, count: all.length });
});