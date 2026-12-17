import type { WeaponId } from "../../shared/types";

export class AudioManager {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public unlock(): void {
    this.ensureContext();
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  public playUiClick(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.045);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playCountdown(isFight: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isFight ? "sawtooth" : "square";
    osc.frequency.setValueAtTime(isFight ? 880 : 440, now);
    if (isFight) {
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.25);
    }
    gain.gain.setValueAtTime(isFight ? 0.18 : 0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isFight ? 0.35 : 0.14));
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (isFight ? 0.36 : 0.15));
  }

  public playWhoosh(weaponId: WeaponId, isCounter: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Noise burst filtered for punch wind sweep
    const duration = weaponId === "hammer" ? 0.24 : 0.15;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(
      weaponId === "sword" ? 1800 : weaponId === "hammer" ? 420 : 900,
      now,
    );
    filter.frequency.exponentialRampToValueAtTime(
      weaponId === "sword" ? 520 : 190,
      now + duration,
    );
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(isCounter ? 0.24 : 0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter).connect(gain).connect(ctx.destination);
    noise.start(now);

    if (weaponId === "spring") {
      // Fun boing harmonic for spring punch
      const osc = ctx.createOscillator();
      const og = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.12);
      og.gain.setValueAtTime(0.12, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(og).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    }
  }

  public playHit(damage: number, blocked: boolean, isCounter: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Heavy sub-bass punch body
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = blocked ? "triangle" : "sine";
    const startFreq = blocked ? 340 : isCounter ? 210 : 165;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(blocked ? 120 : 38, now + 0.17);

    const vol = Math.min(0.36, 0.16 + (damage / 45) * 0.16);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.21);

    // Crunchy block impact noise snap
    const snapDur = 0.09;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * snapDur), ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, 2);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = blocked ? "highpass" : "lowpass";
    filter.frequency.value = blocked ? 1400 : 1800;

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(isCounter ? 0.3 : 0.2, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + snapDur);
    noise.connect(filter).connect(ng).connect(ctx.destination);
    noise.start(now);
  }

  public playJustDodge(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Shimmering high crystalline ping
    const high = ctx.createOscillator();
    const hg = ctx.createGain();
    high.type = "sine";
    high.frequency.setValueAtTime(1320, now);
    high.frequency.exponentialRampToValueAtTime(2100, now + 0.14);
    hg.gain.setValueAtTime(0.18, now);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    high.connect(hg).connect(ctx.destination);
    high.start(now);
    high.stop(now + 0.44);

    // Dramatic time-dilation bass drop
    const bass = ctx.createOscillator();
    const bg = ctx.createGain();
    bass.type = "sawtooth";
    bass.frequency.setValueAtTime(220, now);
    bass.frequency.exponentialRampToValueAtTime(48, now + 0.45);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(900, now);
    lp.frequency.exponentialRampToValueAtTime(140, now + 0.45);
    bg.gain.setValueAtTime(0.22, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    bass.connect(lp).connect(bg).connect(ctx.destination);
    bass.start(now);
    bass.stop(now + 0.5);
  }

  public playArmBreak(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Block shatter explosion + crunch
    const dur = 0.34;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ch.length, 1.5);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1200, now);
    filter.frequency.exponentialRampToValueAtTime(260, now + dur);

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.32, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + dur);
    noise.connect(filter).connect(ng).connect(ctx.destination);
    noise.start(now);

    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = "sawtooth";
    sub.frequency.setValueAtTime(150, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.32);
    sg.gain.setValueAtTime(0.25, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    sub.connect(sg).connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.36);
  }

  public playKo(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Dramatic boxing bell + deep KO boom
    const freqs = [587.3, 880, 1174.6];
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, now);
      g.gain.setValueAtTime(0.14, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 1.25);
    }

    const boom = ctx.createOscillator();
    const bg = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(140, now);
    boom.frequency.exponentialRampToValueAtTime(26, now + 0.75);
    bg.gain.setValueAtTime(0.38, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
    boom.connect(bg).connect(ctx.destination);
    boom.start(now);
    boom.stop(now + 0.82);
  }
}
