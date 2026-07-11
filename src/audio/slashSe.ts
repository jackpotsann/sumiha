// 斬撃SEプロトタイプ(SPEC 8 / Phase 1)。Web Audioによる手続き生成のみ —
// 音声ファイルは使わない。「筆が紙を走る音」= フィルタ付きノイズのバースト。
// AudioContextはブラウザの自動再生制限のため、最初の再生要求時に遅延生成する。
import type { Tuning } from '../core/tuning';

let ctx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;

function ensureContext(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null; // テスト環境などでは無音
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** ホワイトノイズ1秒分を使い回す */
function ensureNoise(ac: AudioContext): AudioBuffer {
  if (noiseBuffer) return noiseBuffer;
  const buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buf;
  return buf;
}

// 段ごとの音色(長さ・フィルタ帯域の掃引・音量)。3段目は太く長く。
// body系は低域レイヤー(重厚さ)の配分: 段が進むほど「ドンッ」が強くなる。
const STAGE_PARAMS = {
  1: { duration: 0.12, freqScale: 1.2, sweep: 0.5, gain: 0.8, q: 1.2, body: 0.35, bodyFreq: 170 },
  2: { duration: 0.14, freqScale: 1.0, sweep: 0.55, gain: 0.9, q: 1.1, body: 0.55, bodyFreq: 135 },
  3: { duration: 0.3, freqScale: 0.7, sweep: 0.3, gain: 1.2, q: 0.9, body: 1.0, bodyFreq: 95 },
} as const;

type StageParams = (typeof STAGE_PARAMS)[1 | 2 | 3];

/**
 * 低域の重厚レイヤー(SPEC 8: 「一閃感」の芯)。
 * ①サイン波のピッチ落下(刀の衝撃の「ドンッ」)+ ②ローパスノイズの短い胴鳴り。
 * 量は tuning.seWeight(デバッグパネル)で0=従来の筆音のみ〜1=最大。
 */
function playBodyLayer(ac: AudioContext, now: number, p: StageParams, t: Tuning): void {
  const amount = t.seWeight * p.body;
  if (amount <= 0) return;

  // ① ピッチが沈む低音(bodyFreq→45Hz)。減衰は筆音よりやや長く残す
  const osc = ac.createOscillator();
  osc.type = 'sine';
  const bodyDur = p.duration * 1.7;
  osc.frequency.setValueAtTime(p.bodyFreq, now);
  osc.frequency.exponentialRampToValueAtTime(45, now + bodyDur);
  const oscGain = ac.createGain();
  const oscPeak = Math.max(0.0001, t.seVolume * amount * 0.85);
  oscGain.gain.setValueAtTime(0.0001, now);
  oscGain.gain.exponentialRampToValueAtTime(oscPeak, now + 0.008); // 筆音より速いアタック
  oscGain.gain.exponentialRampToValueAtTime(0.0001, now + bodyDur);
  osc.connect(oscGain).connect(ac.destination);
  osc.start(now);
  osc.stop(now + bodyDur + 0.02);

  // ② ローパスノイズの胴鳴り(太鼓の胴のような「ぼわっ」とした残り)
  const rumble = ac.createBufferSource();
  rumble.buffer = ensureNoise(ac);
  const lowpass = ac.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.setValueAtTime(320, now);
  lowpass.frequency.exponentialRampToValueAtTime(90, now + bodyDur);
  const rumbleGain = ac.createGain();
  const rumblePeak = Math.max(0.0001, t.seVolume * amount * 0.5);
  rumbleGain.gain.setValueAtTime(0.0001, now);
  rumbleGain.gain.exponentialRampToValueAtTime(rumblePeak, now + 0.015);
  rumbleGain.gain.exponentialRampToValueAtTime(0.0001, now + bodyDur);
  rumble.connect(lowpass).connect(rumbleGain).connect(ac.destination);
  rumble.start(now, Math.random() * 0.5, bodyDur + 0.05);
  rumble.stop(now + bodyDur + 0.06);
}

/**
 * 斬撃SEを再生する。stage=1..3(コンボ段)。
 * 音量・明るさはデバッグパネル(tuning.seVolume / seBrightness)で調整できる。
 */
export function playSlashSe(stage: 1 | 2 | 3, t: Tuning): void {
  const ac = ensureContext();
  if (!ac || t.seVolume <= 0) return;
  const p = STAGE_PARAMS[stage];
  const now = ac.currentTime;

  const src = ac.createBufferSource();
  src.buffer = ensureNoise(ac);
  // 再生開始位置をずらして毎回違う揺らぎにする(バッファは1秒、最大0.5s使用)
  const offset = Math.random() * 0.5;

  // バンドパスで「シュッ」の芯を作り、周波数を下方に掃引して振り抜きを出す
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  const startFreq = t.seBrightness * p.freqScale;
  filter.frequency.setValueAtTime(startFreq, now);
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(80, startFreq * p.sweep),
    now + p.duration,
  );
  filter.Q.value = p.q;

  // 速いアタック→減衰のエンベロープ
  const gain = ac.createGain();
  const peak = Math.max(0.0001, t.seVolume * p.gain);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + p.duration);

  src.connect(filter).connect(gain).connect(ac.destination);
  src.start(now, offset, p.duration + 0.05);
  src.stop(now + p.duration + 0.06);

  playBodyLayer(ac, now, p, t);
}

/**
 * パリィの弾き音(SPEC 8: 短いアタックの弾き音)。
 * 高音の芯2音(「キン」)+高域ノイズの弾け。斬撃より短く鋭く。
 */
export function playParrySe(t: Tuning): void {
  const ac = ensureContext();
  if (!ac || t.seVolume <= 0) return;
  const now = ac.currentTime;
  const dur = 0.16;

  // ① 高音の芯(基音+上の倍音でわずかに金属感)
  for (const [freq, amp] of [
    [1980, 1.0],
    [3120, 0.45],
  ] as const) {
    const osc = ac.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.92, now + dur); // わずかに沈む余韻
    const g = ac.createGain();
    const peak = Math.max(0.0001, t.seVolume * 0.7 * amp);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(peak, now + 0.004); // 斬撃より速いアタック
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g).connect(ac.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  // ② 高域ノイズの弾け(ごく短く)
  const src = ac.createBufferSource();
  src.buffer = ensureNoise(ac);
  const filter = ac.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 2400;
  const g2 = ac.createGain();
  g2.gain.setValueAtTime(Math.max(0.0001, t.seVolume * 0.5), now);
  g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
  src.connect(filter).connect(g2).connect(ac.destination);
  src.start(now, Math.random() * 0.5, 0.08);
  src.stop(now + 0.09);
}
