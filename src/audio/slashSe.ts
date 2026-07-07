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
const STAGE_PARAMS = {
  1: { duration: 0.12, freqScale: 1.2, sweep: 0.5, gain: 0.8, q: 1.2 },
  2: { duration: 0.14, freqScale: 1.0, sweep: 0.55, gain: 0.9, q: 1.1 },
  3: { duration: 0.24, freqScale: 0.7, sweep: 0.35, gain: 1.2, q: 0.9 },
} as const;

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
}
