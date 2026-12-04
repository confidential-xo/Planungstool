// Wiedergabe-Engine auf Basis der Web Audio API.
// Spielt jeweils eine Quelle (Songversion oder finalen Song) ab und liefert sample-genaue Positionen.

export type SourceKey = { kind: 'version'; id: string } | { kind: 'final' };

type Listener = () => void;

class Engine {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private node: AudioBufferSourceNode | null = null;
  private nodeGain: GainNode | null = null;
  private buffer: AudioBuffer | null = null;
  private startedAt = 0; // ctx-Zeit, zu der Position 0 der Quelle lag
  private pausedAt = 0;
  private stopAt: number | null = null; // optionales Ende (Vorhören)
  source: SourceKey | null = null;
  playing = false;
  private listeners = new Set<Listener>();
  private endTimer: number | null = null;
  onEnded: ((pos: number) => void) | null = null;

  context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  async resume() {
    const c = this.context();
    if (c.state !== 'running') await c.resume();
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  /** aktuelle Position (Sekunden) in der aktuellen Quelle */
  position(): number {
    if (!this.playing || !this.ctx) return this.pausedAt;
    const p = this.ctx.currentTime - this.startedAt;
    return Math.min(p, this.buffer?.duration ?? p);
  }

  duration() {
    return this.buffer?.duration ?? 0;
  }

  /** Setzt Quelle (ohne Wiedergabe zu starten, wenn pausiert) */
  load(source: SourceKey, buffer: AudioBuffer, pos = 0) {
    const wasPlaying = this.playing;
    this.stopNode(0.01);
    this.source = source;
    this.buffer = buffer;
    this.pausedAt = Math.max(0, Math.min(pos, buffer.duration));
    this.playing = false;
    if (wasPlaying) this.play();
    else this.emit();
  }

  play(from?: number, until?: number): void {
    if (!this.buffer) return;
    const ctx = this.context();
    void this.resume();
    this.stopNode(0.01);
    const pos = Math.max(0, Math.min(from ?? this.pausedAt, this.buffer.duration));
    if (pos >= this.buffer.duration - 0.01) {
      this.pausedAt = 0;
      return this.play(0, until);
    }
    const g = ctx.createGain();
    g.connect(this.master!);
    const n = ctx.createBufferSource();
    n.buffer = this.buffer;
    n.connect(g);
    const t = ctx.currentTime + 0.005;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + 0.008);
    n.start(t, pos);
    this.node = n;
    this.nodeGain = g;
    this.startedAt = t - pos;
    this.playing = true;
    this.stopAt = until ?? null;
    this.scheduleEnd();
    this.emit();
  }

  private scheduleEnd() {
    if (this.endTimer != null) window.clearInterval(this.endTimer);
    this.endTimer = window.setInterval(() => {
      if (!this.playing || !this.buffer) return;
      const p = this.position();
      const end = this.stopAt ?? this.buffer.duration;
      if (p >= end - 0.002) {
        this.pausedAt = Math.min(end, this.buffer.duration);
        this.stopNode(0.01);
        this.playing = false;
        this.onEnded?.(this.pausedAt);
        this.emit();
      }
    }, 20);
  }

  pause() {
    if (!this.playing) return;
    this.pausedAt = this.position();
    this.stopNode(0.015);
    this.playing = false;
    this.emit();
  }

  seek(pos: number) {
    if (!this.buffer) { this.pausedAt = pos; return; }
    pos = Math.max(0, Math.min(pos, this.buffer.duration));
    if (this.playing) this.play(pos, this.stopAt ?? undefined);
    else { this.pausedAt = pos; this.emit(); }
  }

  /** Nahtloser Wechsel zu einer anderen Quelle an Position pos (A/B-Vergleich) mit kurzem Crossfade */
  switchTo(source: SourceKey, buffer: AudioBuffer, pos: number) {
    if (!this.playing) { this.load(source, buffer, pos); return; }
    const ctx = this.context();
    const oldNode = this.node, oldGain = this.nodeGain;
    this.node = null;
    this.nodeGain = null;
    const t = ctx.currentTime + 0.005;
    if (oldNode && oldGain) {
      oldGain.gain.setValueAtTime(oldGain.gain.value, t);
      oldGain.gain.linearRampToValueAtTime(0, t + 0.04);
      oldNode.stop(t + 0.05);
    }
    this.source = source;
    this.buffer = buffer;
    pos = Math.max(0, Math.min(pos, buffer.duration - 0.01));
    const g = ctx.createGain();
    g.connect(this.master!);
    const n = ctx.createBufferSource();
    n.buffer = buffer;
    n.connect(g);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + 0.04);
    n.start(t, pos);
    this.node = n;
    this.nodeGain = g;
    this.startedAt = t - pos;
    this.stopAt = null;
    this.emit();
  }

  private stopNode(fade: number) {
    if (!this.node || !this.ctx) return;
    const t = this.ctx.currentTime;
    try {
      this.nodeGain!.gain.cancelScheduledValues(t);
      this.nodeGain!.gain.setValueAtTime(this.nodeGain!.gain.value, t);
      this.nodeGain!.gain.linearRampToValueAtTime(0, t + fade);
      this.node.stop(t + fade + 0.005);
    } catch { /* bereits gestoppt */ }
    this.node = null;
    this.nodeGain = null;
  }

  stop() {
    this.pause();
    this.pausedAt = 0;
    this.emit();
  }

  clear() {
    this.stopNode(0.01);
    this.playing = false;
    this.buffer = null;
    this.source = null;
    this.pausedAt = 0;
    this.emit();
  }

  isSource(s: SourceKey | null) {
    if (!s || !this.source) return false;
    if (s.kind !== this.source.kind) return false;
    return s.kind === 'final' || (this.source.kind === 'version' && s.id === this.source.id);
  }
}

export const engine = new Engine();
