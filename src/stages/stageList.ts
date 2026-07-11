// ステージ一覧(SPEC 6.5)。クリアで次へ進み、最終ステージの後はステージ1へ戻る
// (v1.3.7)。ステージ追加はここにJSONを足すだけ。
import stage1Json from './stage1_bamboo.json';
import stage2Json from './stage2_gorge.json';

/** 進行順のステージJSON(parseStageは使う側で通す) */
export const STAGE_JSONS: readonly unknown[] = [stage1Json, stage2Json];

/** デバッグパネルのステージ選択に出す名前(進行順) */
export const STAGE_NAMES: readonly string[] = ['1 竹林', '2 渓谷'];

/** クリア後に進む次のステージ(最終ステージの後は最初へ) */
export function nextStageIndex(current: number): number {
  return (current + 1) % STAGE_JSONS.length;
}

/** デバッグパネルからのステージ切替リクエスト(playSceneが消費してnullへ戻す)。
 * current は現在プレイ中のステージ(PlayScene起動時に更新。パネルのハイライト用) */
export const stageRequest = { index: null as number | null, current: 0 };
