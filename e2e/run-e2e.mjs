// End-to-End-Test: echte MP3s hochladen, bewerten, Song erstellen, exportieren, neu laden.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright')); }
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const fx = root + 'e2e/fixtures/';
const out = root + 'e2e/out/';
mkdirSync(out, { recursive: true });
if (!existsSync(fx + 'Song Version 1.mp3')) execFileSync('npx', ['vite-node', 'e2e/make-fixtures.ts'], { cwd: root, stdio: 'inherit' });
if (!process.env.SKIP_BUILD) execFileSync('npx', ['vite', 'build'], { cwd: root, stdio: 'inherit' });

const server = spawn('npx', ['vite', 'preview', '--port', '4319', '--strictPort'], { cwd: root, stdio: 'pipe', detached: true });
await new Promise((r) => { server.stdout.on('data', (d) => { if (String(d).includes('4319')) r(); }); setTimeout(r, 6000); });

let failures = 0;
const check = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) failures++; };
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 950 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

try {
  await page.goto('http://localhost:4319/');
  await page.waitForSelector('[data-testid="upload-btn"]');
  console.log('1) Upload');
  await page.setInputFiles('[data-testid="file-input"]', ['Song Version 1', 'Song Version 2', 'Song Version 3'].map((n) => fx + n + '.mp3'));
  await page.waitForFunction(() => window.__sf.get().project.versions.length === 3, null, { timeout: 60000 });
  // auf Analyse + Sync warten
  await page.waitForFunction(() => {
    const s = window.__sf.get();
    return s.project.versions.every((v) => v.analysis) && s.project.versions.slice(1).every((v) => v.alignment.map) && Object.values(s.tasks).every((t) => t === 'ready');
  }, null, { timeout: 120000 });
  const info = await page.evaluate(() => {
    const p = window.__sf.get().project;
    return { sections: p.sections.map((s) => `${s.label}@${s.start.toFixed(1)}`), versions: p.versions.map((v) => ({ n: v.name, tempo: v.analysis.tempo, key: v.analysis.key, off: v.alignment.offset, conf: v.alignment.confidence, rate: v.alignment.rate })) };
  });
  console.log(JSON.stringify(info, null, 1));
  check(info.sections.length >= 5, 'Songstruktur erkannt: ' + info.sections.join(' | '));
  check(Math.abs(info.versions[0].tempo - 120) < 3 && Math.abs(info.versions[2].tempo - 124) < 3, 'Tempo erkannt (120 / 124 BPM)');
  // Version 2 hat 2 Takte (4 s) längeres Intro -> Anzeige-Offset ≈ -4 s
  check(Math.abs(info.versions[1].off + 4) < 0.3, `Version 2 synchronisiert (Offset ${info.versions[1].off.toFixed(2)} s, erwartet -4)`);
  // Version 3 (124 BPM) – erster Hook bei 24*120/124 = 23.23 s lokal; Referenz-Hook bei 24 s
  const v3Hook = await page.evaluate(() => {
    const p = window.__sf.get().project; const v = p.versions[2];
    const m = v.alignment.map; const t = 26; // ref
    let i = 0; while (i < m.length - 2 && m[i + 1][0] < t) i++;
    const [r0, l0] = m[i], [r1, l1] = m[i + 1];
    return l0 + (t - r0) * (l1 - l0) / (r1 - r0);
  });
  check(Math.abs(v3Hook - 26 * 120 / 124) < 0.4, `Version 3 (anderes Tempo) zeitlich zugeordnet: ref 26 s -> lokal ${v3Hook.toFixed(2)} s (erwartet ${(26 * 120 / 124).toFixed(2)})`);
  await page.screenshot({ path: out + '01-upload.png' });
  // Anzeige-Synchronität bei anderem Tempo: Hook-Beginn (ref 87.4 s, dritter Hook) liegt bei V3 an derselben x-Position
  const disp = await page.evaluate(() => {
    const p = window.__sf.get().project; const v3 = p.versions[2]; const m = v3.alignment.map;
    const toRef = (l) => { let i = 0; while (i < m.length - 2 && m[i + 1][1] < l) i++; const [r0, l0] = m[i], [r1, l1] = m[i + 1]; return r0 + (l - l0) * (r1 - r0) / (l1 - l0); };
    return toRef(88 * 120 / 124);
  });
  check(Math.abs(disp - 88) < 0.5, `Spur mit anderem Tempo wird über die ganze Länge synchron angezeigt (lokal 85.2 s -> Anzeige ${disp.toFixed(2)} s, erwartet 88)`);
  // Undo direkt nach dem Upload darf Analyse/Struktur/Sync nicht zerstören
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  const afterUndo = await page.evaluate(() => { const p = window.__sf.get().project; return { n: p.versions.length, an: p.versions.every((v) => v.analysis), sec: p.sections.length, map: p.versions.slice(1).every((v) => v.alignment.map) }; });
  check(afterUndo.n === 2 && afterUndo.an && afterUndo.sec > 0 && afterUndo.map, `Undo nach Upload entfernt nur die letzte Version, Analyse/Struktur/Sync bleiben (${JSON.stringify(afterUndo)})`);
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(200);
  check(await page.evaluate(() => window.__sf.get().project.versions.length === 3), 'Redo stellt die Version wieder her');

  console.log('2) Live-Bewertung während der Wiedergabe');
  await page.click('[data-testid="version-card"]:nth-child(1)');
  await page.keyboard.press('Space');
  await page.waitForTimeout(1200);
  const pressAt = async (key) => page.evaluate((k) => {
    const e = window.__sf.engine; const before = e.position();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    const after = e.position();
    return { before, after, live: window.__sf.get().live };
  }, key);
  const a = await pressAt('1');
  check(a.live && a.live.grade === 1 && a.live.start >= a.before - 1e-6 && a.live.start <= a.after + 1e-6, `Note 1 beginnt exakt bei ${a.live?.start.toFixed(3)} s`);
  await page.waitForTimeout(1500);
  const liveW = await page.$eval('[data-testid="live-rating"]', (el) => el.getBoundingClientRect().width);
  check(liveW > 20, `laufende Bewertung wächst live mit (${liveW.toFixed(0)} px)`);
  const b = await pressAt('5');
  await page.waitForTimeout(1500);
  const c = await pressAt('2');
  await page.waitForTimeout(800);
  await page.keyboard.press('Space'); // Pause beendet die laufende Bewertung
  await page.waitForTimeout(200);
  const r1 = await page.evaluate(() => window.__sf.get().project.versions[0].ratings.map((r) => [r.start, r.end, r.grade]));
  console.log('   Bewertungen V1:', JSON.stringify(r1.map((x) => x.map((y) => +y.toFixed(3)))));
  check(r1.length === 3, '3 Passagen bewertet');
  check(Math.abs(r1[0][0] - a.live.start) < 1e-6 && Math.abs(r1[0][1] - b.live.start) < 1e-6 && r1[0][2] === 1, 'Passage 1: Note 1 von Taste 1 bis Taste 5');
  check(Math.abs(r1[1][0] - b.live.start) < 1e-6 && Math.abs(r1[1][1] - c.live.start) < 1e-6 && r1[1][2] === 5, 'Passage 2: Note 5 von Taste 5 bis Taste 2');
  check(r1[2][2] === 2 && r1[2][1] > r1[2][0], 'Passage 3: Note 2 bis zur Pause');
  const colors = await page.$$eval('[data-testid="track-Song Version 1"] [data-testid="rating"]', (els) => els.map((e) => getComputedStyle(e).backgroundColor));
  console.log('   Farben:', colors.join(' | '));
  check(colors[0].includes('15, 138, 60') && colors[1].includes('229, 57, 53') && colors[2].includes('111, 209, 90'), 'Farben: dunkelgrün / rot / hellgrün, transparent');
  check(colors.every((c) => c.startsWith('rgba')), 'Bewertungsflächen sind transparent (Wellenform sichtbar)');

  console.log('3) Bereichsbewertung und Bewertung aller Abschnitte (Tabelle aus Spezifikation)');
  // Bereichsauswahl per Shift-Ziehen + Taste testen
  const track = await page.$('[data-testid="track-Song Version 2"]');
  const box = await track.boundingBox();
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + 400, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + 600, box.y + 50, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await page.keyboard.press('3');
  const r2 = await page.evaluate(() => window.__sf.get().project.versions[1].ratings.map((r) => [r.start, r.end, r.grade]));
  check(r2.length === 1 && r2[0][2] === 3, 'Bereichsauswahl (Shift+Ziehen) + Taste 3 bewertet Bereich');

  // Bewertung über die UI-Logik: für jede Version Bereichsauswahl setzen und rate() via Tastendruck
  const sections = await page.evaluate(() => window.__sf.get().project.sections.map((s) => ({ label: s.label, start: s.start, end: s.end })));
  const versions = await page.evaluate(() => window.__sf.get().project.versions.map((v) => ({ id: v.id, name: v.name })));
  const table = { Intro: [1, 3, 2], Hook: [5, 1, 2], Bridge: [6, 2, 1], Outro: [2, 3, 1] };
  for (let vi = 0; vi < 3; vi++) {
    for (const s of sections) {
      const key = Object.keys(table).find((k) => s.label.startsWith(k));
      const g = key ? table[key][vi] : [2, 1, 4][vi];
      await page.evaluate(({ vid, s, g }) => {
        const st = window.__sf.get(); const v = st.project.versions.find((x) => x.id === vid);
        // Referenz -> lokal (gleiche Formel wie App)
        const map = v.alignment.mode === 'auto' && v.alignment.map;
        const toLocal = (t) => {
          if (!map) return t - v.alignment.offset;
          let i = 0; while (i < map.length - 2 && map[i + 1][0] < t) i++;
          const [r0, l0] = map[i], [r1, l1] = map[i + 1];
          return l0 + (t - r0) * (l1 - l0) / (r1 - r0);
        };
        window.__sfStore.setState({ rangeSel: { versionId: vid, start: Math.max(0, toLocal(s.start)), end: Math.min(v.duration, toLocal(s.end)) } });
        window.dispatchEvent(new KeyboardEvent('keydown', { key: String(g), bubbles: true }));
      }, { vid: versions[vi].id, s, g });
    }
  }
  await page.screenshot({ path: out + '02-rated.png' });
  // Alt-Ziehen auf einer bewerteten Fläche einer Spur mit anderem Tempo: verschiebt die Spur, nicht die Bewertung; Tempozuordnung bleibt
  const before3 = await page.evaluate(() => { const v = window.__sf.get().project.versions[2]; return { r: JSON.stringify(v.ratings), map: v.alignment.map.length, m0: v.alignment.map[5], mEnd: v.alignment.map[v.alignment.map.length - 5] }; });
  const tb = await (await page.$('[data-testid="track-Song Version 3"] [data-testid="rating"] >> nth=1')).boundingBox();
  await page.keyboard.down('Alt');
  await page.mouse.move(tb.x + tb.width / 2, tb.y + 60);
  await page.mouse.down();
  await page.mouse.move(tb.x + tb.width / 2 + 20, tb.y + 60, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  const after3 = await page.evaluate(() => { const v = window.__sf.get().project.versions[2]; return { r: JSON.stringify(v.ratings), mode: v.alignment.mode, map: v.alignment.map?.length, m0: v.alignment.map?.[5], mEnd: v.alignment.map?.[v.alignment.map.length - 5], pps: window.__sf.get().project.settings.pxPerSec }; });
  const dt = 20 / after3.pps;
  check(after3.r === before3.r, 'Alt-Ziehen auf Bewertungsfläche verändert die Bewertung nicht');
  check(after3.mode === 'auto' && after3.map === before3.map && Math.abs(after3.m0[0] - before3.m0[0] - dt) < 0.02 && Math.abs(after3.mEnd[0] - before3.mEnd[0] - dt) < 0.02 && after3.m0[1] === before3.m0[1],
    `Alt-Ziehen verschiebt die Tempozuordnung gleichmäßig um ${dt.toFixed(2)} s (Anfang und Ende), ohne sie zu verwerfen`);
  await page.keyboard.press('Control+z');
  check(await page.evaluate((m) => window.__sf.get().project.versions[2].alignment.map[5][0] === m, before3.m0[0]), 'Undo stellt die Ausrichtung wieder her');

  console.log('4) Besten Song erstellen');
  await page.click('[data-testid="generate"]');
  await page.waitForSelector('[data-testid="result-dialog"]', { timeout: 60000 });
  await page.screenshot({ path: out + '03-result.png' });
  const fin = await page.evaluate(() => {
    const p = window.__sf.get().project;
    return p.final.clips.map((c) => ({ v: p.versions.find((x) => x.id === c.versionId).name, ref: [c.refStart, c.refEnd], src: [c.srcStart, c.srcEnd], score: c.score, flags: c.flags }));
  });
  console.log(fin.map((c) => `   ${c.v.padEnd(15)} ref ${c.ref.map((x) => x.toFixed(1)).join('-')} src ${c.src.map((x) => x.toFixed(1)).join('-')} Note ${c.score?.toFixed(2)}`).join('\n'));
  const hooks = sections.filter((s) => s.label.startsWith('Hook'));
  const clipAt = (t) => fin.find((c) => t >= c.ref[0] && t < c.ref[1]);
  check(hooks.every((h) => clipAt((h.start + h.end) / 2)?.v === 'Song Version 2'), 'Hooks stammen aus Version 2 (Note 1)');
  const intro = sections.find((s) => s.label === 'Intro');
  if (intro) check(clipAt((intro.start + intro.end) / 2)?.v === 'Song Version 1', 'Intro stammt aus Version 1 (Note 1)');
  const outro = sections.find((s) => s.label === 'Outro');
  if (outro) check(clipAt((outro.start + outro.end) / 2)?.v === 'Song Version 3', 'Outro stammt aus Version 3 (Note 1)');
  const v2clip = fin.find((c) => c.v === 'Song Version 2');
  check(v2clip && Math.abs(v2clip.src[0] - (v2clip.ref[0] + 4)) < 0.4, 'Quellbereiche von Version 2 berücksichtigen den Versatz (+4 s)');
  await page.keyboard.press('Escape');

  console.log('5) Finalen Song abspielen & bearbeiten');
  await page.click('[data-testid="play-final"]');
  await page.waitForTimeout(800);
  const fpos = await page.evaluate(() => ({ src: window.__sf.engine.source?.kind, pos: window.__sf.engine.position() }));
  check(fpos.src === 'final' && fpos.pos > 0.3, 'finaler Song spielt');
  await page.keyboard.press('Space');
  await page.click('[data-testid="final-clip"] >> nth=1');
  await page.waitForSelector('[data-testid="clip-inspector"]');
  const before = await page.evaluate(() => window.__sf.get().project.final.clips[1].versionId);
  await page.click('[data-testid="clip-alternatives"] button:has-text("Verwenden") >> nth=0');
  const after = await page.evaluate(() => window.__sf.get().project.final.clips[1].versionId);
  check(before !== after, 'Passage durch andere Version ersetzt');
  await page.keyboard.press('Control+z');
  const undone = await page.evaluate(() => window.__sf.get().project.final.clips[1].versionId);
  check(undone === before, 'Rückgängig stellt vorherige Version wieder her');
  await page.screenshot({ path: out + '04-final.png' });

  console.log('6) Export');
  await page.evaluate(() => window.__sf.ensureFinalBuffer());
  const finalInfo = await page.evaluate(() => {
    const b = window.__sf.get().finalBuffer;
    const p = window.__sf.get().project;
    // Stichproben: Sample im 2. Clip vs. Quelle
    const clips = p.final.clips;
    let t = 0; for (const c of clips.slice(0, 1)) t += c.srcEnd - c.srcStart;
    const c1 = clips[1]; const mid = t + (c1.srcEnd - c1.srcStart) / 2;
    const src = window.__sf.buffers.get(c1.versionId).getChannelData(0);
    const sr = b.sampleRate; const g = Math.pow(10, c1.gainDb / 20);
    const srcStart = Math.round((c1.srcStart + (mid - t)) * sr);
    const outStart = Math.round(mid * sr);
    let err = 0, ref = 0;
    const o = b.getChannelData(0);
    for (let i = 0; i < 2000; i++) { err += (o[outStart + i] - g * src[srcStart + i]) ** 2; ref += (g * src[srcStart + i]) ** 2; }
    return { dur: b.duration, sr, relErr: Math.sqrt(err / (ref || 1)) };
  });
  check(finalInfo.relErr < 0.01, `gerenderter Song entspricht Sample-genau der Quelle (rel. Fehler ${finalInfo.relErr.toExponential(2)})`);
  await page.click('[data-testid="export-btn"]');
  const [dlWav] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-testid="export-wav-16"]')]);
  const wavPath = out + 'final.wav';
  await dlWav.saveAs(wavPath);
  const wav = readFileSync(wavPath);
  const wavDur = wav.readUInt32LE(40) / (wav.readUInt32LE(28));
  check(Math.abs(wavDur - finalInfo.dur) < 0.01, `WAV-Export: ${wavDur.toFixed(2)} s (final ${finalInfo.dur.toFixed(2)} s)`);
  // Inhalt prüfen: Sample-Vergleich WAV vs. Renderpuffer
  const cmp = await page.evaluate((samples) => {
    const o = window.__sf.get().finalBuffer.getChannelData(0); const sr = window.__sf.get().finalBuffer.sampleRate;
    let maxd = 0; for (const [i, v] of samples) maxd = Math.max(maxd, Math.abs(o[i] - v));
    return maxd;
  }, Array.from({ length: 200 }, (_, k) => { const i = Math.floor((k + 0.5) * (wav.readUInt32LE(40) / 4) / 200); return [i, wav.readInt16LE(44 + i * 4) / 32768]; }));
  check(cmp < 0.001, `WAV-Inhalt entspricht dem finalen Song (max. Abweichung ${cmp.toFixed(5)})`);
  await page.click('[data-testid="export-btn"]');
  const [dlMp3] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('[data-testid="export-mp3-192"]')]);
  const mp3Path = out + 'final.mp3';
  await dlMp3.saveAs(mp3Path);
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,sample_rate,channels', '-of', 'json', mp3Path]).toString();
  const pj = JSON.parse(probe);
  check(pj.streams[0].codec_name === 'mp3' && Math.abs(Number(pj.format.duration) - finalInfo.dur) < 0.15, `MP3-Export gültig: ${pj.streams[0].codec_name}, ${Number(pj.format.duration).toFixed(2)} s, ${pj.streams[0].channels} Kanäle`);

  console.log('7) Kommentar & Persistenz');
  await page.click('[data-testid="version-card"]:nth-child(2)');
  await page.keyboard.press('k');
  await page.fill('[data-testid="comment-input"]', 'Hook klingt hier deutlich besser.');
  await page.click('[data-testid="comment-save"]');
  // Abschnitt umbenennen
  await page.click('[data-testid="section"] >> nth=0');
  await page.fill('[data-testid="section-name"]', 'Mein Intro');
  await page.keyboard.press('Tab');
  await page.click('[data-testid="save"]');
  await page.waitForTimeout(500);
  const snapshot = await page.evaluate(() => {
    const p = window.__sf.get().project;
    return JSON.stringify({ r: p.versions.map((v) => v.ratings), s: p.sections.map((s) => [s.label, s.start]), c: p.comments.map((c) => c.text), f: p.final.clips.map((c) => [c.versionId, c.srcStart]), a: p.versions.map((v) => v.alignment.offset) });
  });
  await page.reload();
  await page.waitForFunction(() => window.__sf?.get().project?.versions.length === 3 && window.__sf.buffers.size === 3, null, { timeout: 60000 });
  const snapshot2 = await page.evaluate(() => {
    const p = window.__sf.get().project;
    return JSON.stringify({ r: p.versions.map((v) => v.ratings), s: p.sections.map((s) => [s.label, s.start]), c: p.comments.map((c) => c.text), f: p.final.clips.map((c) => [c.versionId, c.srcStart]), a: p.versions.map((v) => v.alignment.offset) });
  });
  check(snapshot === snapshot2, 'Bewertungen, Struktur, Kommentare, Ausrichtung und finaler Song bleiben nach Neuladen erhalten');
  check(snapshot2.includes('Mein Intro') && snapshot2.includes('Hook klingt'), 'Umbenennung und Kommentar gespeichert');
  await page.waitForTimeout(500);
  const timeTxt = await page.textContent('[data-testid="time"]');
  check(!/\/ 0:00\.00/.test(timeTxt), `Zeitanzeige nach Neuladen zeigt Dauer (${timeTxt.trim()})`);
  await page.screenshot({ path: out + '05-reloaded.png' });
  // laufende Bewertung überlebt Neuladen
  await page.click('[data-testid="version-card"]:nth-child(3)');
  await page.evaluate(() => window.__sf.engine.seek(60));
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  await page.keyboard.press('4');
  await page.waitForTimeout(1500);
  await page.reload();
  await page.waitForFunction(() => window.__sf?.get().project?.versions.length === 3 && window.__sf.buffers.size === 3, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const kept = await page.evaluate(() => window.__sf.get().project.versions[2].ratings.filter((r) => r.grade === 4 && r.start > 59 && r.start < 62).map((r) => [r.start, r.end]));
  check(kept.length === 1 && kept[0][1] - kept[0][0] > 1, `laufende Bewertung bleibt beim Neuladen erhalten (${JSON.stringify(kept)})`);
  // Referenzwechsel: alte Referenz behält eine (neu berechnete) Tempozuordnung
  await page.evaluate(async () => { const st = window.__sf.get(); await window.__sfSetRef(st.project.versions[2].id); });
  await page.waitForFunction(() => { const v = window.__sf.get().project.versions[0]; return v.alignment.mode === 'auto' && v.alignment.map; }, null, { timeout: 60000 });
  const v1map = await page.evaluate(() => {
    const v = window.__sf.get().project.versions[0]; const m = v.alignment.map;
    let i = 0; while (i < m.length - 2 && m[i + 1][1] < 88) i++; const [r0, l0] = m[i], [r1, l1] = m[i + 1];
    return r0 + (88 - l0) * (r1 - r0) / (l1 - l0);
  });
  check(Math.abs(v1map - 88 * 120 / 124) < 0.5, `Referenzwechsel: alte Referenz neu synchronisiert (lokal 88 s -> Ref ${v1map.toFixed(2)} s, erwartet ${(88 * 120 / 124).toFixed(2)})`);
  await page.click('[data-testid="tab-summary"]');
  const heads = await page.$$eval('[data-testid="comparison"] thead th', (els) => els.map((e) => e.textContent.trim()));
  const vh = heads.slice(1, -1);
  check(new Set(vh).size === vh.length, `Spaltenköpfe der Vergleichstabelle unterscheidbar (${vh.join(', ')})`);
  await page.screenshot({ path: out + '06-summary.png' });
} catch (e) {
  console.error(e);
  failures++;
  await page.screenshot({ path: out + 'error.png' }).catch(() => {});
} finally {
  const relevant = errors.filter((e) => !/favicon/.test(e));
  check(relevant.length === 0, 'keine JS-Fehler in der Konsole' + (relevant.length ? ': ' + relevant.slice(0, 5).join(' / ') : ''));
  await browser.close();
  try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill(); }
  console.log(failures ? `\n${failures} Prüfung(en) fehlgeschlagen` : '\nAlle E2E-Prüfungen bestanden');
  process.exit(failures ? 1 : 0);
}
