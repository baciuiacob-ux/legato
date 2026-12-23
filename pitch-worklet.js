/* LEGATO — motor de recunoaștere polifonică a pianului (rulează în AudioWorklet și în testele Node).
 * Metodă: FFT 4096 cu fereastră Hann → vârfuri spectrale interpolate parabolic → saliență pe pieptene armonic
 * (cu inarmonicitatea corzilor) pentru cele 88 de clape → selecție iterativă cu scădere spectrală netezită
 * (separă armonicele de notele reale) → detectarea atacului pe energia fiecărei clape (vârf/vale), astfel încât
 * notele care doar rezonează (pedală) nu generează atacuri, iar notele repetate sunt prinse.
 * Notele așteptate relaxează pragurile, dar o notă este raportată numai dacă propriile armonice apar efectiv. */
class LegatoDetector {
  constructor(sr) {
    this.sr = sr; this.N = sr > 30000 ? 4096 : 2048; this.hop = this.N >> 3;
    this.ring = new Float32Array(this.N); this.w = 0; this.fill = 0; this.count = 0; this.frame = 0; this.samples = 0;
    this.win = new Float32Array(this.N); let ws = 0;
    for (let i = 0; i < this.N; i++) { this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.N); ws += this.win[i]; }
    this.norm = 2 / ws; this.re = new Float32Array(this.N); this.im = new Float32Array(this.N);
    const half = this.N >> 1; this.mag = new Float32Array(half); this.prevLog = new Float32Array(half);
    this.cos = new Float32Array(half); this.sin = new Float32Array(half);
    for (let i = 0; i < half; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / this.N); this.sin[i] = Math.sin((2 * Math.PI * i) / this.N); }
    this.rev = new Uint32Array(this.N); const bits = Math.log2(this.N);
    for (let i = 0; i < this.N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.noise = new Float32Array(half).fill(1e-5); this.floor = new Float32Array(half); this.gate = 4.6; this.sens = 1; this.absMin = 4e-5;
    this.a4 = 440; this.maxH = 10; this.hw = new Float32Array(10); for (let h = 0; h < 10; h++) this.hw[h] = 1 / Math.pow(h + 1, 0.3); this.pend = new Int32Array(88).fill(-1); this.fmax = Math.min(6500, sr / 2 - 500);
    this.pf = new Float32Array(88 * this.maxH); this.pn = new Uint8Array(88); this.setA4(440);
    this.expected = new Uint8Array(128);
    this.peak = new Float32Array(88); this.valley = new Float32Array(88); this.lastOn = new Int32Array(88).fill(-1000);
    this.selRun = new Uint8Array(88); this.miss = new Uint8Array(88).fill(99); this.act = new Uint8Array(88);
    this.fluxHist = new Float32Array(32); this.fluxI = 0; this.pk = { f: new Float32Array(256), a: new Float32Array(256), n: 0 };
    this.rem = new Float32Array(256); this.map = new Int16Array(88 * this.maxH); this.energy = new Float32Array(88);
  }
  setA4(a4) {
    this.a4 = a4;
    for (let k = 0; k < 88; k++) {
      const m = k + 21, f0 = a4 * Math.pow(2, (m - 69) / 12);
      const B = 2.6e-4 * Math.exp(-0.09 * k) + 4.5e-5 * Math.exp(0.083 * (k - 15)); let n = 0;
      for (let h = 1; h <= this.maxH; h++) { const f = h * f0 * Math.sqrt(1 + B * h * h); if (f > this.fmax) break; this.pf[k * this.maxH + h - 1] = f; n++; }
      this.pn[k] = n;
    }
  }
  setExpected(list) { this.expected.fill(0); for (const m of list) if (m >= 0 && m < 128) this.expected[m] = 1; }
  /** Profil de zgomot măsurat la calibrare (prag minim pe fiecare bandă). */
  setNoise(arr) { for (let i = 0; i < this.floor.length && i < arr.length; i++) this.floor[i] = Math.max(0, arr[i]); }
  /** Primește un bloc de eșantioane; întoarce lista rezultatelor (câte unul la fiecare pas de analiză). */
  push(block) {
    let out = null; const N = this.N;
    for (let i = 0; i < block.length; i++) {
      this.ring[this.w] = block[i]; this.w = (this.w + 1) & (N - 1); this.samples++;
      if (++this.count >= this.hop) { this.count = 0; (out || (out = [])).push(this.analyze()); }
    }
    return out;
  }
  fft() {
    const N = this.N, re = this.re, im = this.im, rev = this.rev;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
    im.fill(0);
    for (let size = 2; size <= N; size <<= 1) {
      const h = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) for (let j = 0, t = 0; j < h; j++, t += step) {
        const c = this.cos[t], sn = -this.sin[t], a = s + j, b = a + h;
        const xr = re[b] * c - im[b] * sn, xi = re[b] * sn + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
  analyze() {
    const N = this.N, half = N >> 1, sr = this.sr, mag = this.mag, maxH = this.maxH; this.frame++;
    let sq = 0;
    for (let i = 0; i < N; i++) { const x = this.ring[(this.w + i) & (N - 1)]; this.re[i] = x * this.win[i]; if (i >= N - this.hop * 2) sq += x * x; }
    const rms = Math.sqrt(sq / (this.hop * 2));
    this.fft();
    const binHz = sr / N, lo = Math.max(2, Math.floor(26 / binHz)), hi = Math.min(half - 2, Math.ceil(this.fmax / binHz));
    let mx = 0, flux = 0; const fl = Math.floor(180 / binHz);
    for (let i = lo - 1; i <= hi + 1; i++) {
      const m = Math.hypot(this.re[i], this.im[i]) * this.norm; mag[i] = m; if (m > mx) mx = m;
      const nz = this.noise[i]; // zgomot de fond urmărit adaptiv (urcă lent, coboară repede)
      if (this.frame <= 40) this.noise[i] = this.frame < 3 ? m : nz + (m - nz) * 0.1;
      else this.noise[i] = m < nz ? nz + (m - nz) * 0.05 : m < nz * 4 ? nz + (m - nz) * 0.01 : nz * 1.0004;
      const lg = Math.log(1 + 3000 * m); if (i >= fl) { const d = lg - this.prevLog[i]; if (d > 0) flux += d; } this.prevLog[i] = lg;
    }
    this.lastMag = mag;
    const fmed = this.fluxAvg || 0; this.fluxAvg = fmed + (Math.min(flux, fmed * 3 + 1) - fmed) * 0.06;
    const fluxOn = flux > fmed * 1.35 + 0.6; if (fluxOn) this.lastFlux = this.frame;
    // vârfuri spectrale
    const pk = this.pk; pk.n = 0; const rel = mx * 0.008, amin = this.absMin / this.sens;
    for (let i = lo; i <= hi && pk.n < 256; i++) {
      const m = mag[i];
      if (m > mag[i - 1] && m >= mag[i + 1] && m > rel && m > amin && m > Math.max(this.noise[i], this.floor[i]) * this.gate) {
        const a = Math.log(mag[i - 1] + 1e-12), b = Math.log(m), c = Math.log(mag[i + 1] + 1e-12);
        const den = a - 2 * b + c, p = den < 0 ? (0.5 * (a - c)) / den : 0;
        // lobii laterali ai unui atac brusc: ignoră vârfurile mici lipite de unul mult mai puternic
        let nb = 0; for (let d = 2; d <= 7; d++) { const x = Math.max(mag[i - d] || 0, mag[i + d] || 0); if (x > nb) nb = x; }
        if (m < nb * 0.16) continue;
        pk.f[pk.n] = (i + p) * binHz; pk.a[pk.n] = Math.exp(b - 0.25 * (a - c) * p); pk.n++;
      }
    }
    const res = { t: this.samples / sr, rms, flux, onsets: [], active: [], peaks: pk.n };
    const np = pk.n, map = this.map, rem = this.rem;
    for (let i = 0; i < np; i++) rem[i] = pk.a[i];
    // asociere parțiale → vârfuri
    for (let k = 0; k < 88; k++) {
      const n = this.pn[k]; let j = 0;
      for (let h = 0; h < n; h++) {
        const f = this.pf[k * maxH + h]; while (j < np && pk.f[j] < f) j++;
        let best = -1, bd = 1e9;
        if (j < np) { bd = pk.f[j] - f; best = j; } if (j > 0 && f - pk.f[j - 1] < bd) { bd = f - pk.f[j - 1]; best = j - 1; }
        const tol = f * (0.011 + 0.0009 * h) + binHz * 0.22; // ~19–33 cenți + rezoluția FFT
        map[k * maxH + h] = best >= 0 && bd <= tol ? best : -1;
      }
    }
    const sel = []; let first = 0; const exp = this.expected; let pmax = 0; for (let i = 0; i < np; i++) if (pk.a[i] > pmax) pmax = pk.a[i];
    this.lastSel = sel;
    const sMin = 0.02 / Math.sqrt(this.sens);
    for (let it = 0; it < 8; it++) {
      let bk = -1, bs = 0, bAlive = 0;
      for (let k = 0; k < 88; k++) {
        const n = this.pn[k]; if (!n) continue; const base = k * maxH; let s = 0, alive = 0, odd = 0, even = 0, a1 = 0, a2 = 0, amax = 0, cnt6 = 0, low3 = 0;
        for (let h = 0; h < n; h++) {
          const p = map[base + h]; if (p < 0) continue; const r = rem[p]; if (r <= 0) continue;
          const live = r > 0.3 * pk.a[p]; const q = Math.sqrt(r);
          if (live) { alive++; if (h < 6) cnt6++; if (h < 3) low3++; s += q * this.hw[h]; if (h === 0) a1 = r; if (h === 1) a2 = r; if (r > amax) amax = r;
            if (h < 7) { if (h & 1) even += q; else odd += q; } }
        }
        if (!alive) continue;
        const m = k + 21, isExp = exp[m] === 1; if (exp[m] === 2) continue;
        if (this.act[k] && this.miss[k] < 3) { if (a1 <= 0 && a2 <= 0) continue; } // notă deja confirmată: rămâne stabilă
        else if (m >= 76) { if (a1 <= 0 || a1 < 0.3 * amax || a1 < 0.1 * pmax) continue; } // acut: fundamentala domină
        else if (m >= 62) { if (a1 <= 0 || a1 < 0.08 * amax || alive < 2 || a1 < 0.04 * pmax) continue; }
        else if (n >= 6) {
          if (m >= 45) { if (a1 < 0.05 * amax || low3 < 2 || cnt6 < (isExp ? 2 : 3)) continue; } // nota așteptată: ajung fundamentala + o parțială joasă proprie
          else if (cnt6 < 4 || alive < 5 || low3 < 2) continue; // registrul grav: parțiale dese, cerem un pieptene clar
          if (odd < 0.3 * even) continue;
        }
        else if (n >= 3) { if (alive < 2 || a1 <= 0) continue; if (a1 < 0.12 * amax) continue; }
        else if (a1 <= 0) continue;
        if (isExp) s *= 1.15; if (this.act[k]) s *= 1.15; // histerezis: notele care sună deja rămân stabile
        if (s > bs) { bs = s; bk = k; bAlive = alive; }
      }
      if (bk < 0) break; if (it === 0) first = bs;
      const m = bk + 21, isExp = exp[m] === 1;
      if (bs < sMin * (isExp ? 0.6 : 1)) break; if (bs < first * (isExp ? 0.12 : 0.26)) { if (isExp) break; let any = false; for (let m2 = 21; m2 < 109; m2++) if (exp[m2]) { any = true; break; } if (!any) break; exp[m] = 2; it--; continue; }
      // scădere spectrală netezită: păstrează ce depășește anvelopa (posibile note la octavă/duodecimă)
      const n = this.pn[bk], base = bk * maxH; let e = 0, fsum = 0, fw = 0;
      // rapoarte armonice (2..8) la care se află o notă așteptată mai sus: parțialele comune nu se scad integral
      const ups = []; { const offs = [12, 19, 24, 28, 31, 34, 36]; for (let i = 0; i < offs.length; i++) if (m + offs[i] < 109 && exp[m + offs[i]] === 1) ups.push(i + 2); }
      for (let h = 0; h < n; h++) {
        const p = map[base + h]; if (p < 0 || rem[p] <= 0) continue; let est = rem[p];
        let shared = false; for (let i = 0; i < ups.length; i++) if ((h + 1) % ups[i] === 0) { shared = true; break; }
        if (h > 0 && shared) { // se așteaptă și o notă la octavă/duodecimă: păstrează surplusul față de anvelopa netedă
          const pa = map[base + h - 1], pb = h + 1 < n ? map[base + h + 1] : -1;
          const na = pa >= 0 ? pk.a[pa] : 0, nb = pb >= 0 ? pk.a[pb] : na; const sm = 0.35 * (na + nb);
          if (sm > 0 && est > sm) est = Math.max(sm, est * 0.3);
        }
        rem[p] -= est; e += est * est;
        if (h < 4) { const B1 = this.pf[base + h] / ((h + 1) * this.pf[base] / 1); fsum += (pk.f[p] / (h + 1) / B1) * est; fw += est; }
      }
      sel.push({ k: bk, s: bs, e, alive: bAlive, f0: fw > 0 ? fsum / fw : 0 });
    }
    for (let m2 = 21; m2 < 109; m2++) if (exp[m2] === 2) exp[m2] = 0;
    if (this.frame <= 40) sel.length = 0; // încălzire: se învață zgomotul de fond
    // urmărirea atacurilor pe clape
    const fr = this.frame; const seen = this.energy; seen.fill(0);
    for (const c of sel) seen[c.k] = c.e;
    for (const c of sel) {
      const k = c.k, e = c.e, m = k + 21; this.selRun[k] = Math.min(250, this.selRun[k] + 1); this.miss[k] = 0;
      const isExp = exp[m] === 1; const was = this.act[k];
      let on = false;
      const rise = e > this.valley[k] * 2.4 + 1e-10;
      const fluxOk = fr - (this.lastFlux || -99) <= 6;
      if (!was) on = this.selRun[k] >= (isExp ? 2 : 3) && rise && (fluxOk || this.pend[k] >= 0);
      else on = rise && e > this.peak[k] * 0.06 && fluxOk && this.valley[k] < this.peak[k] * 0.75;
      // notele neașteptate se confirmă după încă 3 cadre (zgomotul ciocănelului și fantomele de atac dispar între timp)
      if (on && !isExp && !was) { if (this.pend[k] < 0) this.pend[k] = fr; on = fr - this.pend[k] >= 3 && c.s >= first * 0.4; }
      if (on && fr - this.lastOn[k] > (was ? 7 : 5)) { this.pend[k] = -1;
        const n6 = Math.min(6, this.pn[k]); const frac = Math.min(1, c.alive / Math.max(1, n6));
        const relS = first > 0 ? Math.min(1, c.s / (0.5 * first)) : 1;
        const conf = Math.max(0, Math.min(1, 0.2 + 0.45 * frac + 0.35 * relS));
        const f0 = c.f0 || this.pf[k * maxH];
        res.onsets.push({ midi: m, conf, freq: f0, cents: 1200 * Math.log2(f0 / this.pf[k * maxH]), amp: Math.sqrt(e), re: was ? 1 : 0, exp: isExp ? 1 : 0 });
        this.lastOn[k] = fr; this.peak[k] = e; this.valley[k] = e; this.act[k] = 1;
      } else if (this.act[k]) { if (e > this.peak[k]) { this.peak[k] = e; this.valley[k] = e; } else if (e < this.valley[k]) this.valley[k] = e; }
      
    }
    for (let k = 0; k < 88; k++) {
      if (seen[k] > 0) { if (this.act[k]) res.active.push(k + 21); continue; }
      this.selRun[k] = 0; this.pend[k] = -1; if (this.miss[k] < 200) this.miss[k]++;
      this.valley[k] *= 0.95; // memoria energiei scade lent: o notă care doar rezonează nu redevine „atac”
      if (this.act[k]) { if (this.miss[k] > 8) { this.act[k] = 0; this.peak[k] = 0; } else res.active.push(k + 21); }
    }
    if (sel.length) { const c = sel[0]; res.top = { midi: c.k + 21, freq: c.f0 || this.pf[c.k * maxH], s: c.s }; }
    return res;
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor('legato-detector', class extends AudioWorkletProcessor {
    constructor() {
      super(); this.det = new LegatoDetector(sampleRate); this.spec = 0; this.wantSpec = false; this.t0 = 0;
      this.port.onmessage = e => {
        const d = e.data;
        if (d.expected) this.det.setExpected(d.expected);
        if (d.a4) this.det.setA4(d.a4);
        if (d.sens) this.det.sens = d.sens;
        if (d.noise) this.det.setNoise(d.noise);
        if (d.gate) this.det.gate = d.gate;
        if ('spectrum' in d) this.wantSpec = d.spectrum;
      };
    }
    process(inputs) {
      const ch = inputs[0] && inputs[0][0]; if (!ch) return true;
      const out = this.det.push(ch);
      if (out) for (const r of out) {
        r.ct = currentTime; // ceasul audio la sfârșitul blocului analizat
        if (this.wantSpec && ++this.spec % 4 === 0) r.spectrum = this.det.mag.slice(0, 600);
        this.port.postMessage(r);
      }
      return true;
    }
  });
} else if (typeof globalThis !== 'undefined') { globalThis.LegatoDetector = LegatoDetector; }
