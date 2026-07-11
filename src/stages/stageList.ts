// ステージ一覧(SPEC 6.5)。クリアで次へ進み、最終ステージの後はエンディングへ
// (SPEC 10)。ステージ追加はここにJSONを足すだけ。
import stage1Json from './stage1_bamboo.json';
import stage2Json from './stage2_gorge.json';

/** 進行順のステージJSON(parseStageは使う側で通す) */
export const STAGE_JSONS: readonly unknown[] = [stage1Json, stage2Json];

/** デバッグパネルのステージ選択に出す名前(進行順) */
export const STAGE_NAMES: readonly string[] = ['1 竹林', '2 渓谷'];

/** 章の表示情報(SPEC 6.5 v1.5)。kanjiはゴール「一画斬り」で書き上げる文字 */
export interface StageInfo {
  chapter: string;
  name: string;
  kanji: string;
}
export const STAGE_INFO: readonly StageInfo[] = [
  { chapter: '其の一', name: '竹林', kanji: '竹' },
  { chapter: '其の二', name: '渓谷', kanji: '水' },
];

/** デバッグパネルからのステージ切替リクエスト(playSceneが消費してnullへ戻す)。
 * current は現在プレイ中のステージ(PlayScene起動時に更新。パネルのハイライト用) */
export const stageRequest = { index: null as number | null, current: 0 };
