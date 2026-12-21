# Regenerates build/icon.png and build/icon.ico (Windows, uses System.Drawing).
param(
  [string]$OutDir = (Join-Path $PSScriptRoot '..\build')
)

Add-Type -AssemblyName System.Drawing
$OutDir = [System.IO.Path]::GetFullPath($OutDir)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

function New-RoundedRectPath([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $d = $r * 2
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function New-IconBitmap([int]$size) {
  $bmp = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.ScaleTransform($size / 512.0, $size / 512.0)

  # Deep evergreen rounded tile
  $tile = New-RoundedRectPath 18 18 476 476 116
  $rect = [System.Drawing.RectangleF]::new(18, 18, 476, 476)
  $bg = [System.Drawing.Drawing2D.LinearGradientBrush]::new($rect, [System.Drawing.Color]::FromArgb(255, 39, 89, 77), [System.Drawing.Color]::FromArgb(255, 11, 40, 35), 48.0)
  $g.FillPath($bg, $tile)
  $bg.Dispose()

  # Soft inner rim
  $rim = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(64, 217, 179, 108), 4.0)
  $g.DrawPath($rim, $tile)
  $rim.Dispose()

  # Amber halo ring
  $halo = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 201, 163, 92), 11.0)
  $g.DrawEllipse($halo, 98, 98, 316, 316)
  $halo.Dispose()
  $haloThin = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(70, 232, 203, 148), 3.0)
  $g.DrawEllipse($haloThin, 78, 78, 356, 356)
  $haloThin.Dispose()

  # Cream almond-shaped eye
  $eye = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $eye.StartFigure()
  $eye.AddBezier(118, 262, 168, 168, 344, 168, 394, 262)
  $eye.AddBezier(394, 262, 344, 344, 168, 344, 118, 262)
  $eye.CloseFigure()
  $cream = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 247, 241, 227))
  $g.FillPath($cream, $eye)
  $cream.Dispose()
  $eye.Dispose()

  # Teal iris + deep pupil + catchlights
  $irisRect = [System.Drawing.RectangleF]::new(208, 210, 96, 96)
  $iris = [System.Drawing.Drawing2D.LinearGradientBrush]::new($irisRect, [System.Drawing.Color]::FromArgb(255, 72, 150, 137), [System.Drawing.Color]::FromArgb(255, 24, 92, 83), 60.0)
  $g.FillEllipse($iris, 208, 210, 96, 96)
  $iris.Dispose()
  $pupil = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 14, 46, 40))
  $g.FillEllipse($pupil, 234, 236, 44, 44)
  $pupil.Dispose()
  $glint = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(235, 255, 251, 240))
  $g.FillEllipse($glint, 246, 225, 16, 16)
  $g.FillEllipse($glint, 267, 257, 7, 7)
  $glint.Dispose()

  $g.Dispose()
  return $bmp
}

$master = New-IconBitmap 512
$png = [System.Drawing.Bitmap]::new(256, 256, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$gp = [System.Drawing.Graphics]::FromImage($png)
$gp.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$gp.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$gp.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$gp.DrawImage($master, 0, 0, 256, 256)
$gp.Dispose()
$png.Save((Join-Path $OutDir 'icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)

# Small tray icon (Resource path expects build/tray.png in development and
# resources/tray.png in the packaged application).
$tray = [System.Drawing.Bitmap]::new(32, 32, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$gt = [System.Drawing.Graphics]::FromImage($tray)
$gt.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$gt.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$gt.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$gt.DrawImage($master, 0, 0, 32, 32)
$gt.Dispose()
$tray.Save((Join-Path $OutDir 'tray.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$tray.Dispose()

$sizes = @(256, 128, 64, 48, 32, 16)
$frames = @()
foreach ($s in $sizes) {
  $b = [System.Drawing.Bitmap]::new($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $gg = [System.Drawing.Graphics]::FromImage($b)
  $gg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $gg.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $gg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $gg.DrawImage($master, 0, 0, $s, $s)
  $gg.Dispose()
  $ms = [System.IO.MemoryStream]::new()
  $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $frames += ,@($s, $ms.ToArray())
  $ms.Dispose()
  $b.Dispose()
}

$icoPath = Join-Path $OutDir 'icon.ico'
$fs = [System.IO.File]::Create($icoPath)
$bw = [System.IO.BinaryWriter]::new($fs)
$bw.Write([uint16]0)           # reserved
$bw.Write([uint16]1)           # icon type
$bw.Write([uint16]$frames.Count)
$offset = 6 + 16 * $frames.Count
foreach ($frame in $frames) {
  $s = [int]$frame[0]
  $data = [byte[]]$frame[1]
  $dim = if ($s -ge 256) { 0 } else { $s }
  $bw.Write([byte]$dim)
  $bw.Write([byte]$dim)
  $bw.Write([byte]0)
  $bw.Write([byte]0)
  $bw.Write([uint16]1)
  $bw.Write([uint16]32)
  $bw.Write([uint32]$data.Length)
  $bw.Write([uint32]$offset)
  $offset += $data.Length
}
foreach ($frame in $frames) { $bw.Write([byte[]]$frame[1]) }
$bw.Dispose()
$fs.Dispose()

$png.Dispose()
$master.Dispose()
Write-Host "Generated $icoPath and $(Join-Path $OutDir 'icon.png')"
