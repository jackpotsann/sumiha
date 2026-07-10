# アートパイプライン(SPEC 5.8): シートからポーズを切り出し、和紙背景を透明化する。
# 原理: 墨は黒なので「紙の明るさからの暗さ」をそのままアルファ値に変換する
# (色=純黒、アルファ=墨の濃さ)。和紙の微細なノイズはアルファ数%に落ちて見えなくなる。
# 使い方: pwsh tools/art-inkcut.ps1  (assets/art/raw/ → public/art/player/)
#         pwsh tools/art-inkcut.ps1 -StageOnly  (ステージ画像だけ再処理)
param([switch]$StageOnly)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

Add-Type -AssemblyName System.Drawing
# Bitmapを一度生成してGdiPlus関連アセンブリをロードさせ、その場所を参照に加える(.NET 10対応)
(New-Object System.Drawing.Bitmap 1, 1).Dispose()
$refs = [System.AppDomain]::CurrentDomain.GetAssemblies() |
  Where-Object { $_.Location } |
  ForEach-Object Location

$cs = @'
using System;
using System.Drawing;
using System.Drawing.Imaging;

public static class InkCut {
  // src の横 fx0..fx1・縦 fy0..fy1(割合)を切り出し、墨の濃さ→アルファに変換して dst へ保存する
  // trim=false: 切り出し窓をそのまま保つ(横タイルの端の連続性や、消灯/点灯の位置合わせ用)
  // keepColor=true: 元の色を残す(点灯灯籠の琥珀。通常は純黒+アルファ)
  // gain: アルファ増幅(ごく薄い霧の帯が透明化で消えるのを防ぐ。1.0=そのまま)
  // fadeX/fadeY: 出力の左右/上下端をぼかす幅(px)。画像の縁で墨がスパッと切れて
  // 見えるのを防ぎ、紙に溶けるようにする(遠景の山の帯の上下・霧の帯の左右)
  // wrapX: 横タイルのシームレス化。右端wrapX pxを左端にクロスフェードで重ね、
  // そのぶん幅を詰める(継ぎ目の両側が元画像の隣接ピクセルになり境界が消える)
  public static string Process(string src, string dst, double fx0, double fx1, double fy0 = 0, double fy1 = 1, bool trim = true, bool keepColor = false, double gain = 1.0, int fadeX = 0, int fadeY = 0, int wrapX = 0) {
    using (var bmp = new Bitmap(src)) {
      int x0 = (int)(bmp.Width * fx0), x1 = (int)(bmp.Width * fx1);
      int y0 = (int)(bmp.Height * fy0), y1 = (int)(bmp.Height * fy1);
      int w = x1 - x0, h = y1 - y0;

      // 紙の明るさを領域上端の帯からサンプリング(シートごとの露出差を吸収)
      double paper = 0; int n = 0;
      for (int y = y0; y < Math.Min(y0 + 40, y1); y++)
        for (int x = x0; x < x1; x += 8) {
          var c = bmp.GetPixel(x, y);
          paper += (c.R + c.G + c.B) / 3.0; n++;
        }
      paper = Math.Max(180, paper / n);

      var alpha = new byte[w * h];
      int minX = w, minY = h, maxX = -1, maxY = -1;
      for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
          var c = bmp.GetPixel(x0 + x, y0 + y);
          double lum = (c.R + c.G + c.B) / 3.0;
          double a = 1.0 - lum / paper;
          // ノイズゲート: 紙の繊維ノイズ(薄いアルファ)を切り捨てる。
          // 10%未満は透明、それ以上は元の階調に滑らかに戻す
          a = (a - 0.10) / 0.90;
          if (a < 0) a = 0; if (a > 1) a = 1;
          byte ab = (byte)(a * 255);
          alpha[y * w + x] = ab;
          // トリミング範囲は「確かな墨」だけで決める(紙繊維の微ノイズで枠が広がり、
          // アンカー基準の配置がずれるのを防ぐ。アルファ値自体はそのまま残る)
          if (ab > 45) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) return "EMPTY: " + dst;

      // 墨のある範囲+余白10pxでトリミング
      if (trim) {
        int pad = 10;
        minX = Math.Max(0, minX - pad); minY = Math.Max(0, minY - pad);
        maxX = Math.Min(w - 1, maxX + pad); maxY = Math.Min(h - 1, maxY + pad);
      } else {
        minX = 0; minY = 0; maxX = w - 1; maxY = h - 1;
      }
      int ow = maxX - minX + 1, oh = maxY - minY + 1;
      // シームレス化: 出力幅を wrapX ぶん詰め、先頭 wrapX px は末尾の重なりと混ぜる
      int ow2 = (wrapX > 0 && wrapX < ow / 2) ? ow - wrapX : ow;

      using (var outBmp = new Bitmap(ow2, oh, PixelFormat.Format32bppArgb)) {
        for (int y = 0; y < oh; y++)
          for (int x = 0; x < ow2; x++) {
            double a = alpha[(y + minY) * w + (x + minX)];
            if (ow2 < ow && x < wrapX) {
              double t = (double)x / wrapX;
              a = t * a + (1 - t) * alpha[(y + minY) * w + (x + ow2 + minX)];
            }
            a *= gain;
            if (fadeX > 0) {
              if (x < fadeX) a *= (double)x / fadeX;
              if (ow2 - 1 - x < fadeX) a *= (double)(ow2 - 1 - x) / fadeX;
            }
            if (fadeY > 0) {
              if (y < fadeY) a *= (double)y / fadeY;
              if (oh - 1 - y < fadeY) a *= (double)(oh - 1 - y) / fadeY;
            }
            byte ab2 = (byte)Math.Min(255.0, a);
            var c = keepColor ? bmp.GetPixel(x0 + minX + x, y0 + minY + y) : Color.Black;
            outBmp.SetPixel(x, y, Color.FromArgb(ab2, c.R, c.G, c.B));
          }
        outBmp.Save(dst, ImageFormat.Png);
      }
      return System.IO.Path.GetFileName(dst) + "  " + ow2 + "x" + oh + "  paper=" + (int)paper;
    }
  }

  // HP「正」HUD(SPEC 7): 完成した「正」1枚を書き順5画+朱色版に分割する。
  // 全状態が同一ピクセル由来になるため、被弾で画が消えても残る字は1pxも動かない
  // (書き順グリッドの状態スワップはコマ間の筆形差でずれたため、この方式に戻した)。
  // entries = [画番号, fx0, fx1, fy0, fy1](元画像に対する割合)。先に並んだ矩形が
  // 画素を先取りするので、書き順の早い画を先に並べれば交差部は残る側の画に付く。
  // 戻り値に各画の重心(窓内割合)を含める(ゲーム側の飛沫位置の実測値)。
  public static string SplitSei(string src, string dstDir, double wx0, double wx1, double wy0, double wy1, double[] entries, int strokeCount, int shuRgb) {
    using (var bmp = new Bitmap(src)) {
      int x0 = (int)(bmp.Width * wx0), x1 = (int)(bmp.Width * wx1);
      int y0 = (int)(bmp.Height * wy0), y1 = (int)(bmp.Height * wy1);
      int w = x1 - x0, h = y1 - y0;
      double paper = 0; int n = 0;
      for (int y = y0; y < Math.Min(y0 + 25, y1); y++)
        for (int x = x0; x < x1; x += 8) {
          var c = bmp.GetPixel(x, y);
          paper += (c.R + c.G + c.B) / 3.0; n++;
        }
      paper = Math.Max(180, paper / n);
      int rr = (shuRgb >> 16) & 255, rg = (shuRgb >> 8) & 255, rb = shuRgb & 255;
      var outs = new Bitmap[strokeCount * 2];
      for (int i = 0; i < outs.Length; i++) outs[i] = new Bitmap(w, h, PixelFormat.Format32bppArgb);
      var cnt = new long[strokeCount]; var sx = new long[strokeCount]; var sy = new long[strokeCount];
      int rectCount = entries.Length / 5;
      for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
          var c = bmp.GetPixel(x0 + x, y0 + y);
          double a = (1.0 - (c.R + c.G + c.B) / 3.0 / paper - 0.10) / 0.90; // Processと同じノイズゲート
          if (a <= 0) continue; if (a > 1) a = 1;
          double fx = (double)(x0 + x) / bmp.Width, fy = (double)(y0 + y) / bmp.Height;
          int idx = -1;
          for (int r = 0; r < rectCount; r++) {
            int b = r * 5;
            if (fx >= entries[b + 1] && fx <= entries[b + 2] && fy >= entries[b + 3] && fy <= entries[b + 4]) {
              idx = (int)entries[b]; break;
            }
          }
          if (idx < 0) continue; // どの画にも属さない(紙のノイズなど)は捨てる
          byte ab = (byte)(a * 255);
          outs[idx].SetPixel(x, y, Color.FromArgb(ab, 0, 0, 0));
          outs[strokeCount + idx].SetPixel(x, y, Color.FromArgb(ab, rr, rg, rb));
          cnt[idx]++; sx[idx] += x; sy[idx] += y;
        }
      string info = "";
      for (int i = 0; i < strokeCount; i++) {
        outs[i].Save(System.IO.Path.Combine(dstDir, "sei-" + i + ".png"), ImageFormat.Png);
        outs[strokeCount + i].Save(System.IO.Path.Combine(dstDir, "sei-red-" + i + ".png"), ImageFormat.Png);
        outs[i].Dispose(); outs[strokeCount + i].Dispose();
        info += " s" + i + ": px=" + cnt[i] +
          (cnt[i] > 0 ? " c=(" + ((double)sx[i] / cnt[i] / w).ToString("0.000") + "," + ((double)sy[i] / cnt[i] / h).ToString("0.000") + ")" : "");
      }
      return "sei strokes x" + strokeCount + "  " + w + "x" + h + info;
    }
  }
}
'@
Add-Type -TypeDefinition $cs -ReferencedAssemblies $refs

$raw = Join-Path $root 'assets\art\raw'

# ステージ背景・地形・灯籠(Phase 2 Step D、docs/art_prompts.md D-1〜D-5)
# 横タイル(bg-far)は端の連続性を守るため trim=false。灯籠は消灯/点灯を同じ窓で
# 切り出して位置を揃える(クロスフェード用)。点灯のみ keepColor で琥珀を残す。
$stage = Join-Path $root 'public\art\stage'
New-Item -ItemType Directory -Force $stage | Out-Null
# 上下180pxをぼかして帯の縁が「スパッと切れて」見えるのを防ぐ(達也さん指摘 2026-07-10)
# wrapX=400: 横タイルの継ぎ目が不自然だったためシームレス化(達也さん指摘 2026-07-10)
[InkCut]::Process("$raw\stage-bg-far-01.png", "$stage\bg-far.png", 0.0, 1.0, 0.0, 1.0, $false, $false, 1.0, 0, 180, 400)
[InkCut]::Process("$raw\stage-bamboo-mid-01.png", "$stage\bamboo-mid-0.png", 0.00, 0.50)
[InkCut]::Process("$raw\stage-bamboo-mid-01.png", "$stage\bamboo-mid-1.png", 0.50, 1.00)
[InkCut]::Process("$raw\stage-lantern-off-01.png", "$stage\lantern.png", 0.30, 0.70, 0.10, 0.90, $false)
[InkCut]::Process("$raw\stage-lantern-lit-01.png", "$stage\lantern-lit.png", 0.30, 0.70, 0.10, 0.90, $false, $true)
# 地面帯(D-3 根なし案を採用 2026-07-10)。横タイルなので trim=false で端の連続性を保ち、
# 帯の範囲(草の際〜にじみの裾)だけ縦を切り出す
[InkCut]::Process("$raw\stage-ground-01.png", "$stage\ground-strip.png", 0.0, 1.0, 0.44, 0.80, $false)

# 浮遊足場(D-4 採用8種 2026-07-10)。ステージ1で使うのは bamboo/rock の4種
# (terrainView の PLATFORM_CANDIDATES 参照。雲・瓦塀はステージ2以降用)
# 竹の幹は上に伸びる葉の枝を切って幹上面=画像上端に揃える(乗り場と絵のずれ防止)
[InkCut]::Process("$raw\stage-platform-bamboo-01.png", "$stage\platform-bamboo-0.png", 0.0, 1.0, 0.45, 0.78)
[InkCut]::Process("$raw\stage-platform-rock-01.png", "$stage\platform-rock-0.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-platform-rock-02.png", "$stage\platform-rock-1.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-platform-rock-03.png", "$stage\platform-rock-2.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-platform-cloud-01.png", "$stage\platform-cloud-0.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-platform-cloud-02.png", "$stage\platform-cloud-1.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-platform-wall-02.png", "$stage\platform-wall-0.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-platform-wall-03.png", "$stage\platform-wall-1.png", 0.0, 1.0)
# 不採用: stage-platform-leaf-01(笹の葉)/ stage-platform-wall-01(くっきり瓦)

# D-6 背景の賑やかし(中景プールに入れてランダム配置。parallaxView の DECO_CANDIDATES と対応)
[InkCut]::Process("$raw\stage-deco-thicket-01.png", "$stage\deco-thicket-0.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-deco-thicket-02.png", "$stage\deco-thicket-1.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-deco-rock-01.png", "$stage\deco-rock-0.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-deco-pagoda-01.png", "$stage\deco-pagoda-0.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-deco-pagoda-02.png", "$stage\deco-pagoda-1.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-deco-fall-01.png", "$stage\deco-fall-0.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-deco-fall-02.png", "$stage\deco-fall-1.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-deco-fall-03.png", "$stage\deco-fall-2.png", 0.0, 1.0)
# stage-scene-fall-01〜03(情景合成)は単体プロップでないため未使用(原本のみ保存)

# D-6a改 竹(2026-07-10)。生成AIの癖で先端が画像上端で切れるため、「画面上端より上まで
# 伸びる竹林の壁」として使う(配置側で高さ>画面高にして切れ目を画面外へ追いやる)
[InkCut]::Process("$raw\stage-bamboo-tall-01.png", "$stage\bamboo-tall-0.png", 0.0, 1.0)

# D-6d改 霧の帯(2026-07-10)。遠景と中景の間の霧レイヤー用。左右150pxをぼかして
# 帯の端を紙に溶かす。薄い帯(03〜06)は透明化で消えないようアルファを2.2倍に増幅
[InkCut]::Process("$raw\stage-mist-01.png", "$stage\mist-0.png", 0.0, 1.0, 0.0, 1.0, $true, $false, 1.0, 150, 0)
[InkCut]::Process("$raw\stage-mist-02.png", "$stage\mist-1.png", 0.0, 1.0, 0.0, 1.0, $true, $false, 1.0, 150, 0)
[InkCut]::Process("$raw\stage-mist-03.png", "$stage\mist-2.png", 0.0, 1.0, 0.0, 1.0, $true, $false, 2.2, 150, 0)
[InkCut]::Process("$raw\stage-mist-04.png", "$stage\mist-3.png", 0.0, 1.0, 0.0, 1.0, $true, $false, 2.2, 150, 0)
[InkCut]::Process("$raw\stage-mist-05.png", "$stage\mist-4.png", 0.0, 1.0, 0.0, 1.0, $true, $false, 2.2, 150, 0)
[InkCut]::Process("$raw\stage-mist-06.png", "$stage\mist-5.png", 0.0, 1.0, 0.0, 1.0, $true, $false, 2.2, 150, 0)

# D-7 空の雲(2026-07-10)。空領域にゆっくりパララックスで流す
[InkCut]::Process("$raw\stage-cloud-sky-01.png", "$stage\cloud-sky-0.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-cloud-sky-02.png", "$stage\cloud-sky-1.png", 0.0, 1.0)
[InkCut]::Process("$raw\stage-cloud-sky-03.png", "$stage\cloud-sky-2.png", 0.0, 1.0)
# stage-bg-far-02(山水の全景)は遠景差し替え候補として原本のみ保存(採否は達也さん判定)

# HP「正」HUD(D-8改、SPEC 7)。書き順グリッドの完成コマ(5コマ目=下段中央)だけを
# 書き順5画+朱色版に分割する。矩形はコマ内の実測(書き順=優先順。⑤は下部の受け皿)。
# 状態スワップ(コマごと表示)はコマ間の筆形差で字がずれたため廃止(git履歴 9fecafa 参照)
$ui = Join-Path $root 'public\art\ui'
New-Item -ItemType Directory -Force $ui | Out-Null
$seiRects = [double[]]@(
  0, 0.3767, 0.6400, 0.5250, 0.6550, # ①上の横画
  1, 0.4667, 0.5433, 0.6550, 0.8350, # ②中央の縦画
  2, 0.5167, 0.6433, 0.6800, 0.8000, # ③中の短い横画(②との交差部は②が先取り)
  3, 0.3767, 0.4667, 0.6900, 0.8350, # ④左の短い縦画
  4, 0.3433, 0.6567, 0.8000, 0.9850  # ⑤下の横画(残り全部の受け皿)
)
[InkCut]::SplitSei("$raw\ui-sei-02-grid.png", $ui, 0.3333, 0.6667, 0.5, 1.0, $seiRects, 5, 0xb0342b)

if ($StageOnly) { exit 0 }

$out = Join-Path $root 'public\art\player'
New-Item -ItemType Directory -Force $out | Out-Null

# シートごとのポーズ切り出し範囲(横方向の割合)。境界はシートを目視して決めた値
[InkCut]::Process("$raw\player-02.png", "$out\pose-idle.png",  0.00, 0.30)
[InkCut]::Process("$raw\player-02.png", "$out\pose-run.png",   0.30, 0.63)
[InkCut]::Process("$raw\player-02.png", "$out\pose-raise.png", 0.63, 1.00)
[InkCut]::Process("$raw\player-03.png", "$out\pose-jump.png",  0.00, 0.32)
[InkCut]::Process("$raw\player-03.png", "$out\pose-sweep.png", 0.32, 0.66)
[InkCut]::Process("$raw\player-03.png", "$out\pose-spin.png",  0.66, 1.00)
[InkCut]::Process("$raw\player-04.png", "$out\pose-hurt.png",  0.00, 1.00)
# 追加ポーズ(2026-07-09): 払いの決め(突き)と空中斬り(シート右半分)
[InkCut]::Process("$raw\player-07-finish.png", "$out\pose-finish.png", 0.00, 1.00)
[InkCut]::Process("$raw\player-05-sheet-airslash.png", "$out\pose-airslash.png", 0.50, 1.00)

# 斬撃軌跡と飛沫の粒(public/art/fx/)
$fx = Join-Path $root 'public\art\fx'
New-Item -ItemType Directory -Force $fx | Out-Null
[InkCut]::Process("$raw\trail-v-01.png",   "$fx\trail-v.png",   0.00, 1.00)
[InkCut]::Process("$raw\trail-h-01.png",   "$fx\trail-h.png",   0.00, 1.00)
[InkCut]::Process("$raw\trail-arc-01.png", "$fx\trail-arc.png", 0.00, 1.00)
# 軌跡バリエーション第2弾(2026-07-09): ランダム表示用
[InkCut]::Process("$raw\trail-v-02.png",   "$fx\trail-v2.png",   0.00, 1.00)
[InkCut]::Process("$raw\trail-arc-02.png", "$fx\trail-arc2.png", 0.00, 1.00)
[InkCut]::Process("$raw\trail-h-02.png",   "$fx\trail-h2.png",   0.00, 1.00)
# 敵(2026-07-09): 墨足軽4ポーズ・飛墨3ポーズ
$enemy = Join-Path $root 'public\art\enemy'
New-Item -ItemType Directory -Force $enemy | Out-Null
[InkCut]::Process("$raw\enemy-ashigaru-01.png", "$enemy\ashigaru-idle.png",  0.00, 0.24)
[InkCut]::Process("$raw\enemy-ashigaru-01.png", "$enemy\ashigaru-walk.png",  0.24, 0.45)
[InkCut]::Process("$raw\enemy-ashigaru-01.png", "$enemy\ashigaru-raise.png", 0.45, 0.68)
[InkCut]::Process("$raw\enemy-ashigaru-01.png", "$enemy\ashigaru-slash.png", 0.68, 1.00)
[InkCut]::Process("$raw\enemy-crow-01.png", "$enemy\crow-up.png",   0.00, 0.36)
[InkCut]::Process("$raw\enemy-crow-01.png", "$enemy\crow-mid.png",  0.36, 0.68)
[InkCut]::Process("$raw\enemy-crow-01.png", "$enemy\crow-dive.png", 0.68, 1.00)

# 飛沫の粒シート: 4列×3行の格子を1粒ずつ切り出す
for ($r = 0; $r -lt 3; $r++) {
  for ($c = 0; $c -lt 4; $c++) {
    $i = $r * 4 + $c
    [InkCut]::Process("$raw\fx-droplets-01.png", "$fx\drop-$i.png",
      $c * 0.25, ($c + 1) * 0.25, [double]$r / 3, ([double]$r + 1) / 3)
  }
}
