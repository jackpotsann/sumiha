// ステージ一覧(SPEC 6.5)。クリアで次へ進み、最終ステージの後はエンディングへ
// (SPEC 10)。ステージ追加はここにJSONを足すだけ。
import stage1Json from './stage1_bamboo.json';
import stage2Json from './stage2_gorge.json';
import stage3Json from './stage3_temple.json';
import stage4Json from './stage4_hondo.json';

/** 進行順のステージJSON(parseStageは使う側で通す) */
export const STAGE_JSONS: readonly unknown[] = [stage1Json, stage2Json, stage3Json, stage4Json];

/** デバッグパネルのステージ選択に出す名前(進行順) */
export const STAGE_NAMES: readonly string[] = ['1 竹林', '2 渓谷', '3 荒寺', '4 本堂'];

/** 章の表示情報(SPEC 6.5 v1.5)。kanjiはゴール「一画斬り」で書き上げる文字、
 * goalArt はその画像名(public/art/ui/goal-<goalArt>-{0,1}.png) */
export interface StageInfo {
  chapter: string;
  name: string;
  kanji: string;
  goalArt: string;
  /** 'bell'=鐘楼の鐘を斬るゴール(SPEC 6.5 v1.5.3)。'boss'=ボス撃破でクリア(v1.5.5)。
   * 省略時は章文字の一画斬り */
  goalKind?: 'bell' | 'boss';
}
// 全ステージ鐘ゴールに統一(達也さん指定 2026-07-12「S1/S2の文字も消して鐘に」)。
// goalArtの章文字アセットは不使用だが、演出で再利用する可能性があるため残す
export const STAGE_INFO: readonly StageInfo[] = [
  { chapter: '其の一', name: '竹林', kanji: '竹', goalArt: 'take', goalKind: 'bell' },
  { chapter: '其の二', name: '渓谷', kanji: '水', goalArt: 'mizu', goalKind: 'bell' },
  { chapter: '其の三', name: '荒寺', kanji: '終', goalArt: 'shu', goalKind: 'bell' },
  { chapter: '其の四', name: '本堂', kanji: '終', goalArt: 'shu', goalKind: 'boss' },
];

/** デバッグパネルからのステージ切替リクエスト(playSceneが消費してnullへ戻す)。
 * current は現在プレイ中のステージ(PlayScene起動時に更新。パネルのハイライト用) */
export const stageRequest = { index: null as number | null, current: 0 };
