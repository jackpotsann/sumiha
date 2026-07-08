# アートパイプライン(SPEC 5.8): シートからポーズを切り出し、和紙背景を透明化する。
# 原理: 墨は黒なので「紙の明るさからの暗さ」をそのままアルファ値に変換する
# (色=純黒、アルファ=墨の濃さ)。和紙の微細なノイズはアルファ数%に落ちて見えなくなる。
# 使い方: pwsh tools/art-inkcut.ps1  (assets/art/raw/ → public/art/player/)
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
  // src の横方向 fx0..fx1(割合)を切り出し、墨の濃さ→アルファに変換して dst へ保存する
  public static string Process(string src, string dst, double fx0, double fx1) {
    using (var bmp = new Bitmap(src)) {
      int x0 = (int)(bmp.Width * fx0), x1 = (int)(bmp.Width * fx1);
      int w = x1 - x0, h = bmp.Height;

      // 紙の明るさを上端の帯からサンプリング(シートごとの露出差を吸収)
      double paper = 0; int n = 0;
      for (int y = 0; y < Math.Min(40, h); y++)
        for (int x = x0; x < x1; x += 8) {
          var c = bmp.GetPixel(x, y);
          paper += (c.R + c.G + c.B) / 3.0; n++;
        }
      paper = Math.Max(180, paper / n);

      var alpha = new byte[w * h];
      int minX = w, minY = h, maxX = -1, maxY = -1;
      for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
          var c = bmp.GetPixel(x0 + x, y);
          double lum = (c.R + c.G + c.B) / 3.0;
          double a = 1.0 - lum / paper;
          if (a < 0) a = 0; if (a > 1) a = 1;
          byte ab = (byte)(a * 255);
          alpha[y * w + x] = ab;
          if (ab > 20) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) return "EMPTY: " + dst;

      // 墨のある範囲+余白10pxでトリミング
      int pad = 10;
      minX = Math.Max(0, minX - pad); minY = Math.Max(0, minY - pad);
      maxX = Math.Min(w - 1, maxX + pad); maxY = Math.Min(h - 1, maxY + pad);
      int ow = maxX - minX + 1, oh = maxY - minY + 1;

      using (var outBmp = new Bitmap(ow, oh, PixelFormat.Format32bppArgb)) {
        for (int y = 0; y < oh; y++)
          for (int x = 0; x < ow; x++)
            outBmp.SetPixel(x, y, Color.FromArgb(alpha[(y + minY) * w + (x + minX)], 0, 0, 0));
        outBmp.Save(dst, ImageFormat.Png);
      }
      return System.IO.Path.GetFileName(dst) + "  " + ow + "x" + oh + "  paper=" + (int)paper;
    }
  }
}
'@
Add-Type -TypeDefinition $cs -ReferencedAssemblies $refs

$raw = Join-Path $root 'assets\art\raw'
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
