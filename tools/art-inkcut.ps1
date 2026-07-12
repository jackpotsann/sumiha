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
  // paperOverride: 紙の明るさの明示指定(0=窓上端からの自動推定)。窓の上端が
  // 墨で埋まる絵(本堂の天井など)は自動推定が暗すぎて薄墨が消えるため実測値を渡す
  public static string Process(string src, string dst, double fx0, double fx1, double fy0 = 0, double fy1 = 1, bool trim = true, bool keepColor = false, double gain = 1.0, int fadeX = 0, int fadeY = 0, int wrapX = 0, double paperOverride = 0) {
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
      if (paperOverride > 0) paper = paperOverride;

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

  // 2つのアルファ面を相対シフト(rx,ry)で重ねたときの重なり量(位置合わせの評価値)
  static long OverlapShift(byte[] a, byte[] b, int w, int h, int rx, int ry, int step) {
    long s = 0;
    for (int y = 0; y < h; y += step) {
      int by = y + ry; if (by < 0 || by >= h) continue;
      for (int x = 0; x < w; x += step) {
        int bx = x + rx; if (bx < 0 || bx >= w) continue;
        s += Math.Min(a[y * w + x], b[by * w + bx]);
      }
    }
    return s;
  }

  // 文字を矩形の優先順で複数ストロークに分割する(ゴール「一画斬り」用、SPEC 6.5 v1.5)。
  // entries = [画番号, fx0, fx1, fy0, fy1] の繰り返し(先に並んだ矩形が画素を先取り)。
  // 一画斬りでは [1=最後の一画の矩形] を先に、[0=全体の受け皿] を後に並べる。
  public static string SplitStrokes(string src, string dstDir, double[] entries, int strokeCount, string prefix) {
    using (var bmp = new Bitmap(src)) {
      int w = bmp.Width, h = bmp.Height;
      double paper = 0; int n = 0;
      for (int y = 0; y < 25; y++)
        for (int x = 0; x < w; x += 8) {
          var c = bmp.GetPixel(x, y);
          paper += (c.R + c.G + c.B) / 3.0; n++;
        }
      paper = Math.Max(180, paper / n);
      var outs = new Bitmap[strokeCount];
      for (int i = 0; i < outs.Length; i++) outs[i] = new Bitmap(w, h, PixelFormat.Format32bppArgb);
      var cnt = new long[strokeCount];
      int rectCount = entries.Length / 5;
      for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
          var c = bmp.GetPixel(x, y);
          double a = (1.0 - (c.R + c.G + c.B) / 3.0 / paper - 0.10) / 0.90;
          if (a <= 0) continue; if (a > 1) a = 1;
          double fx = (double)x / w, fy = (double)y / h;
          int idx = -1;
          for (int r = 0; r < rectCount; r++) {
            int b = r * 5;
            if (fx >= entries[b + 1] && fx <= entries[b + 2] && fy >= entries[b + 3] && fy <= entries[b + 4]) {
              idx = (int)entries[b]; break;
            }
          }
          if (idx < 0) continue;
          outs[idx].SetPixel(x, y, Color.FromArgb((byte)(a * 255), 0, 0, 0));
          cnt[idx]++;
        }
      string info = "";
      for (int i = 0; i < strokeCount; i++) {
        outs[i].Save(System.IO.Path.Combine(dstDir, prefix + i + ".png"), ImageFormat.Png);
        outs[i].Dispose();
        info += " s" + i + "=" + cnt[i];
      }
      return prefix + "*  " + w + "x" + h + info;
    }
  }

  // HP「正」HUD(SPEC 7): Gemini製の書き順グリッド(1画→全画の累積をコマ割り)から
  // 状態画像(sei-state-1..count)と、被弾演出用の差分朱色版(sei-red-0..count-1)を作る。
  // コマごとに字の位置が数px揺れるため、隣のコマとの重なりが最大になる平行移動で
  // 全コマを最終コマに整列してから切り出す(HP変化で字がずれず、差分のゴーストも消える)。
  // 戻り値に整列オフセットと各差分の重心(パネル内割合)を含める。
  // nudge = [コマ番号, dx, dy] の繰り返し。自動整列が筆形の違いに引っ張られて
  // 残ったズレを目視・実測で微調整する(dx負=左へ動かす)
  public static string SplitSeiStates(string src, string dstDir, int cols, int rows, int count, int shuRgb, double[] nudge = null) {
    using (var bmp = new Bitmap(src)) {
      int pw = bmp.Width / cols, ph = bmp.Height / rows;
      var states = new byte[count + 1][]; // [0]=空(0画)
      states[0] = new byte[pw * ph];
      for (int i = 1; i <= count; i++) {
        int px = ((i - 1) % cols) * pw, py = ((i - 1) / cols) * ph;
        double paper = 0; int n = 0;
        for (int y = py; y < py + 25; y++)
          for (int x = px; x < px + pw; x += 8) {
            var c = bmp.GetPixel(x, y);
            paper += (c.R + c.G + c.B) / 3.0; n++;
          }
        paper = Math.Max(180, paper / n);
        var a = new byte[pw * ph];
        for (int y = 0; y < ph; y++)
          for (int x = 0; x < pw; x++) {
            var c = bmp.GetPixel(px + x, py + y);
            double v = (1.0 - (c.R + c.G + c.B) / 3.0 / paper - 0.10) / 0.90;
            if (v < 0) v = 0; if (v > 1) v = 1;
            a[y * pw + x] = (byte)(v * 255);
          }
        states[i] = a;
      }

      // 整列: 最終コマ(全画)を基準に、i を i+1 へ合わせる相対シフトを連鎖で積む。
      // 粗探索(±40px・4px刻み・4px間引き)→精密(±4px・1px刻み)
      var offX = new int[count + 1]; var offY = new int[count + 1];
      string info = "";
      for (int i = count - 1; i >= 1; i--) {
        int bestX = 0, bestY = 0; long best = -1;
        for (int dy = -40; dy <= 40; dy += 4)
          for (int dx = -40; dx <= 40; dx += 4) {
            long s = OverlapShift(states[i], states[i + 1], pw, ph, dx, dy, 4);
            if (s > best) { best = s; bestX = dx; bestY = dy; }
          }
        int cx = bestX, cy = bestY;
        for (int dy = cy - 4; dy <= cy + 4; dy++)
          for (int dx = cx - 4; dx <= cx + 4; dx++) {
            long s = OverlapShift(states[i], states[i + 1], pw, ph, dx, dy, 2);
            if (s > best) { best = s; bestX = dx; bestY = dy; }
          }
        // states[i]の特徴が states[i+1] では +r の位置にある → iを基準系に置くには -r 読み
        offX[i] = offX[i + 1] + bestX; offY[i] = offY[i + 1] + bestY;
      }
      if (nudge != null)
        for (int k = 0; k + 2 < nudge.Length; k += 3) {
          int idx = (int)nudge[k];
          // aligned(x)=src(x-off) なのでコンテンツは +off 方向へ動く。「dx正=右へ」
          offX[idx] += (int)nudge[k + 1]; offY[idx] += (int)nudge[k + 2];
        }
      for (int i = 1; i <= count; i++) info += " off" + i + "=(" + offX[i] + "," + offY[i] + ")";

      // 整列済みアルファ(基準系): iの特徴は i+1 で +r の位置にある(=基準系での位置)。
      // よって基準系の x にはソースの x - T を置く: aligned_i(x,y) = states[i](x - offX[i], y - offY[i])
      var aligned = new byte[count + 1][];
      aligned[0] = states[0];
      for (int i = 1; i <= count; i++) {
        var a = new byte[pw * ph];
        for (int y = 0; y < ph; y++) {
          int syRow = y - offY[i]; if (syRow < 0 || syRow >= ph) continue;
          for (int x = 0; x < pw; x++) {
            int sxCol = x - offX[i]; if (sxCol < 0 || sxCol >= pw) continue;
            a[y * pw + x] = states[i][syRow * pw + sxCol];
          }
        }
        aligned[i] = a;
        using (var o = new Bitmap(pw, ph, PixelFormat.Format32bppArgb)) {
          for (int y = 0; y < ph; y++)
            for (int x = 0; x < pw; x++) {
              byte ab = a[y * pw + x];
              if (ab > 0) o.SetPixel(x, y, Color.FromArgb(ab, 0, 0, 0));
            }
          o.Save(System.IO.Path.Combine(dstDir, "sei-state-" + i + ".png"), ImageFormat.Png);
        }
      }

      int rr = (shuRgb >> 16) & 255, rg = (shuRgb >> 8) & 255, rb = shuRgb & 255;
      for (int i = 0; i < count; i++) {
        using (var o = new Bitmap(pw, ph, PixelFormat.Format32bppArgb)) {
          long cnt = 0, sx = 0, sy = 0;
          for (int y = 0; y < ph; y++)
            for (int x = 0; x < pw; x++) {
              int d = aligned[i + 1][y * pw + x] - aligned[i][y * pw + x];
              // 差分閾値25: 整列後に残るわずかな縁のゴーストを捨てる
              if (d > 25) {
                o.SetPixel(x, y, Color.FromArgb((byte)d, rr, rg, rb));
                cnt++; sx += x; sy += y;
              }
            }
          o.Save(System.IO.Path.Combine(dstDir, "sei-red-" + i + ".png"), ImageFormat.Png);
          info += " red" + i + ": px=" + cnt +
            (cnt > 0 ? " c=(" + ((double)sx / cnt / pw).ToString("0.000") + "," + ((double)sy / cnt / ph).ToString("0.000") + ")" : "");
        }
      }
      return "sei states x" + count + "  " + pw + "x" + ph + info;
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
# ステージ2「渓谷」の遠景(D-11)。bg-farと同じ縁ぼかし+シームレス化。
# -02(岩肌の描線が細かい版)をお試し採用(達也さん 2026-07-11)。-01は予備
[InkCut]::Process("$raw\stage2-bg-far-02.png", "$stage\bg-far2.png", 0.0, 1.0, 0.0, 1.0, $false, $false, 1.0, 0, 150, 400)
# ステージ3「荒寺」の遠景(D-16)。3案を並べ置きミックス(達也さん指摘 2026-07-11「同じ奴が
# 何度も来て不自然」)。自タイルではなく異種を隣接させるため wrapX ではなく fadeX(縁ぼかし)で繋ぐ。
# -01は額縁風の枠があるため内側を切り出す。-02(暗いシルエット)/-05は予備
[InkCut]::Process("$raw\stage3-bg-far-04.png", "$stage\bg-far3-0.png", 0.0, 1.0, 0.0, 1.0, $false, $false, 1.0, 150, 180, 0)
[InkCut]::Process("$raw\stage3-bg-far-03.png", "$stage\bg-far3-1.png", 0.0, 1.0, 0.0, 1.0, $false, $false, 1.0, 150, 180, 0)
[InkCut]::Process("$raw\stage3-bg-far-01.png", "$stage\bg-far3-2.png", 0.04, 0.96, 0.05, 0.95, $false, $false, 1.0, 150, 180, 0)
# 本堂の内観(D-26、S4ボス戦の遠景)。生成が届いたら自動処理(未着はスキップ)。
# 屋内は並べ置き表示(タイルではない)のため wrapX ではなく fadeX で縁を紙に溶かす。
# 薄い版(-02-alt)を採用(達也さん指定 2026-07-12「薄いほうを」。-01=濃い版は予備)。
# 縦は墨の下端(実測 fy=0.705)で切る。表示側(parallaxView)が下端=地面に合わせる
if (Test-Path "$raw\stage4-bg-far-02-alt.png") {
  # paperOverride=241: 窓上端が天井の墨のため自動推定(180)では薄墨が消える(余白の実測値)
  [InkCut]::Process("$raw\stage4-bg-far-02-alt.png", "$stage\bg-far4.png", 0.0, 1.0, 0.0, 0.71, $false, $false, 1.0, 150, 0, 0, 241)
}
# ゴールの寺(D-21)と橋の足場(D-22)。生成が届いたら自動処理(未着はスキップ)
if (Test-Path "$raw\stage3-goal-01.png") {
  [InkCut]::Process("$raw\stage3-goal-01.png", "$stage\goal-temple.png", 0.0, 1.0)
}
if (Test-Path "$raw\stage-platform-bridge-01.png") {
  # 上35%(奥の欄干)を切り、橋板の上面が画像上端付近=判定上面に合うようにする
  [InkCut]::Process("$raw\stage-platform-bridge-01.png", "$stage\platform-bridge-0.png", 0.0, 1.0, 0.35, 1.0)
}
if (Test-Path "$raw\stage-platform-bridge-02.png") {
  [InkCut]::Process("$raw\stage-platform-bridge-02.png", "$stage\platform-bridge-1.png", 0.0, 1.0, 0.35, 1.0)
}
# 道中の小鐘(D-23)と嵐の雨雲(D-24、S3の空)。生成が届いたら自動処理(未着はスキップ)
if (Test-Path "$raw\stage3-bell-01.png") {
  [InkCut]::Process("$raw\stage3-bell-01.png", "$stage\bell.png", 0.0, 1.0)
}
foreach ($i in 1..4) {
  if (Test-Path "$raw\stage3-cloud-storm-0$i.png") {
    [InkCut]::Process("$raw\stage3-cloud-storm-0$i.png", "$stage\cloud-storm-$($i - 1).png", 0.0, 1.0)
  }
}
# S3の空全体を埋め尽くす曇天(達也さん指定 2026-07-12「雷雨の時のような」)。
# 専用の全面曇天(D-24改 stage3-sky-storm-01)があればそれを、無ければ黒雲+雨脚(-01)をつなぎで使う
if (Test-Path "$raw\stage3-sky-storm-01.png") {
  [InkCut]::Process("$raw\stage3-sky-storm-01.png", "$stage\cloud-cover.png", 0.0, 1.0, 0.0, 1.0, $false, $false, 1.0, 0, 0, 400)
} elseif (Test-Path "$raw\stage3-cloud-storm-01.png") {
  [InkCut]::Process("$raw\stage3-cloud-storm-01.png", "$stage\cloud-cover.png", 0.0, 1.0, 0.0, 1.0, $false, $false, 1.0, 0, 100, 400)
}
# 墨の稲妻(D-25)。生成が届いたら自動処理(未着はコード描画でフォールバック)
foreach ($i in 1..2) {
  if (Test-Path "$raw\stage3-lightning-0$i.png") {
    [InkCut]::Process("$raw\stage3-lightning-0$i.png", "$stage\lightning-$($i - 1).png", 0.0, 1.0)
  }
}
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

# HP「正」HUD(D-8改、SPEC 7)。書き順グリッド(3×2、1画→5画の累積。6コマ目は予備)から
# 状態画像5枚+被弾差分の朱色版5枚を作る。単画像の5画分割(旧SplitSei)は
# ui-sei-02-grid.png の採用に伴い置き換え(git履歴 7cd61a5 参照)
$ui = Join-Path $root 'public\art\ui'
New-Item -ItemType Directory -Force $ui | Out-Null
# nudge: 3コマ目(2回目被弾の表示)が自動整列後も右に約20px残った(上横画の重心実測489 vs 469)
[InkCut]::SplitSeiStates("$raw\ui-sei-02-grid.png", $ui, 3, 2, 5, 0xb0342b, [double[]]@(3, -20, 0))

# クリア演出の書「制圧」(D-9、2026-07-11。文言は後で差し替わる可能性あり)
[InkCut]::Process("$raw\ui-clear-seiatsu-01.png", "$ui\clear-word.png", 0.0, 1.0)
# ゴール「一画斬り」の章文字(D-17、SPEC 6.5 v1.5)。0=最後の一画以外、1=最後の一画。
# 「最後の一画」の矩形は各画像の実測(交差部は一画側が先取り。欠けはガイドの薄墨が覆う)
[InkCut]::SplitStrokes("$raw\ui-goal-take-01.png", $ui, [double[]]@(1, 0.555, 0.66, 0.44, 0.89, 0, 0.0, 1.0, 0.0, 1.0), 2, "goal-take-")
[InkCut]::SplitStrokes("$raw\ui-goal-mizu-01.png", $ui, [double[]]@(1, 0.535, 0.73, 0.25, 0.82, 0, 0.0, 1.0, 0.0, 1.0), 2, "goal-mizu-")
[InkCut]::SplitStrokes("$raw\ui-goal-shu-01.png", $ui, [double[]]@(1, 0.53, 0.65, 0.75, 0.88, 0, 0.0, 1.0, 0.0, 1.0), 2, "goal-shu-")

# ステージ名の書(D-18)・エンディングの書「完」(D-19)。届いたら自動処理(未着はスキップ)
if (Test-Path "$raw\ui-stage-name-01.png") {
  [InkCut]::Process("$raw\ui-stage-name-01.png", "$ui\stage-name-0.png", 0.0, 1.0)
}
if (Test-Path "$raw\ui-stage-name-02.png") {
  [InkCut]::Process("$raw\ui-stage-name-02.png", "$ui\stage-name-1.png", 0.0, 1.0)
}
if (Test-Path "$raw\ui-stage-name-03.png") {
  [InkCut]::Process("$raw\ui-stage-name-03.png", "$ui\stage-name-2.png", 0.0, 1.0)
}
# S4「本堂」のステージ名の書(D-18追補、2026-07-12)。届いたら自動処理(未着はフォント表示)
if (Test-Path "$raw\ui-stage-name-04.png") {
  [InkCut]::Process("$raw\ui-stage-name-04.png", "$ui\stage-name-3.png", 0.0, 1.0)
}
if (Test-Path "$raw\ui-ending-word-01.png") {
  [InkCut]::Process("$raw\ui-ending-word-01.png", "$ui\ending-word.png", 0.0, 1.0)
}

# タイトル題字(D-13)・落款(D-14)。生成が届いたら自動処理(未着はスキップ)。
# 落款は keepColor で朱を残す(墨の濃さ→アルファ変換により印影らしい抜けが出る)
if (Test-Path "$raw\ui-title-word-01.png") {
  [InkCut]::Process("$raw\ui-title-word-01.png", "$ui\title-word.png", 0.0, 1.0)
}
if (Test-Path "$raw\ui-rakkan-01.png") {
  [InkCut]::Process("$raw\ui-rakkan-01.png", "$ui\rakkan.png", 0.0, 1.0, 0.0, 1.0, $true, $true)
}
# タイトルのキービジュアル(達也さん生成 2026-07-11、題字「墨刃」入りの一枚絵)。
# 全画面背景としてそのまま使うため透過加工はしない(コピーのみ)
if (Test-Path "$raw\ui-title-scene-01.png") {
  Copy-Item "$raw\ui-title-scene-01.png" "$ui\title-scene.png" -Force
}

# クリア演出の下線の一筆(D-9b、採用4種をランダム表示)。
# 不採用(原本のみ保存): -05-wave(うねりが大きく下線枠に収まらない)/ -06-splash(同)
[InkCut]::Process("$raw\ui-clear-stroke-01.png", "$ui\clear-stroke-0.png", 0.0, 1.0)
[InkCut]::Process("$raw\ui-clear-stroke-02.png", "$ui\clear-stroke-1.png", 0.0, 1.0)
[InkCut]::Process("$raw\ui-clear-stroke-03.png", "$ui\clear-stroke-2.png", 0.0, 1.0)
[InkCut]::Process("$raw\ui-clear-stroke-04.png", "$ui\clear-stroke-3.png", 0.0, 1.0)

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
# 竹槍兵4ポーズ(2026-07-11、D-10)。境界は墨量の谷の実測(槍が隣の列に少し食い込むのは許容)
[InkCut]::Process("$raw\enemy-yari-01.png", "$enemy\yari-idle.png",   0.00, 0.30)
[InkCut]::Process("$raw\enemy-yari-01.png", "$enemy\yari-walk.png",   0.30, 0.46)
[InkCut]::Process("$raw\enemy-yari-01.png", "$enemy\yari-windup.png", 0.46, 0.66)
[InkCut]::Process("$raw\enemy-yari-01.png", "$enemy\yari-thrust.png", 0.66, 1.00)
# 濃墨鬼4ポーズ(2026-07-11、D-12)。②番号版を採用(①鉢巻版は頭シルエット規約と衝突し予備)。
# 下端の番号は fy 0.88 で除去(0.92では②が足元に残った。達也さん指摘 2026-07-12)。
# ③④境界0.691は薙ぎの帯が僅かに切れるが許容(動きの残像)
[InkCut]::Process("$raw\enemy-oni-01.png", "$enemy\oni-idle.png",  0.00, 0.28, 0.0, 0.88)
[InkCut]::Process("$raw\enemy-oni-01.png", "$enemy\oni-walk.png",  0.28, 0.485, 0.0, 0.88)
[InkCut]::Process("$raw\enemy-oni-01.png", "$enemy\oni-raise.png", 0.485, 0.691, 0.0, 0.88)
[InkCut]::Process("$raw\enemy-oni-01.png", "$enemy\oni-sweep.png", 0.691, 1.00, 0.0, 0.88)

# ボス狂筆4ポーズ(D-15、v1.5.5)。①構え ②振りかぶり ③書き殴り(横に広い) ④怯み。
# 窓を内側に詰めて隣ポーズの写り込みを除去(達也さん指摘 2026-07-12「四方に無駄なもの」)
if (Test-Path "$raw\enemy-boss-01.png") {
  [InkCut]::Process("$raw\enemy-boss-01.png", "$enemy\boss-hover.png",   0.01, 0.222, 0.03, 0.895)
  [InkCut]::Process("$raw\enemy-boss-01.png", "$enemy\boss-windup.png",  0.248, 0.438, 0.03, 0.895)
  [InkCut]::Process("$raw\enemy-boss-01.png", "$enemy\boss-write.png",   0.468, 0.772, 0.03, 0.895)
  [InkCut]::Process("$raw\enemy-boss-01.png", "$enemy\boss-stagger.png", 0.802, 0.99, 0.03, 0.895)
}
# ボスの攻撃線3種(D-27)。生成が届いたら自動処理(未着は墨帯でフォールバック)
if (Test-Path "$raw\boss-stroke-01.png") {
  [InkCut]::Process("$raw\boss-stroke-01.png", "$enemy\boss-stroke-h.png", 0.0, 1.0)
}
if (Test-Path "$raw\boss-stroke-02.png") {
  [InkCut]::Process("$raw\boss-stroke-02.png", "$enemy\boss-stroke-v.png", 0.0, 1.0)
}
if (Test-Path "$raw\boss-stroke-03.png") {
  [InkCut]::Process("$raw\boss-stroke-03.png", "$enemy\boss-stroke-wave.png", 0.0, 1.0)
}
# 即死技「獄墨」の墨の壁(D-28)。右端が薄れて途切れる縦長の壁を想定
# (描画側で左右反転して薄い縁を安全地帯へ向ける)。未着は墨帯フォールバック
if (Test-Path "$raw\boss-doom-01.png") {
  [InkCut]::Process("$raw\boss-doom-01.png", "$enemy\boss-stroke-doom.png", 0.0, 1.0)
}

# 飛沫の粒シート: 4列×3行の格子を1粒ずつ切り出す
for ($r = 0; $r -lt 3; $r++) {
  for ($c = 0; $c -lt 4; $c++) {
    $i = $r * 4 + $c
    [InkCut]::Process("$raw\fx-droplets-01.png", "$fx\drop-$i.png",
      $c * 0.25, ($c + 1) * 0.25, [double]$r / 3, ([double]$r + 1) / 3)
  }
}
