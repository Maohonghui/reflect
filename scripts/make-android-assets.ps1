# Generates Android launcher icons and splash screens from build/icon.png.
# Run from the repository root:  pwsh -File scripts/make-android-assets.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$sourcePath = Join-Path $root 'build/icon.png'
$res = Join-Path $root 'android/app/src/main/res'
if (-not (Test-Path -LiteralPath $sourcePath)) { throw "Missing icon source: $sourcePath" }
if (-not (Test-Path -LiteralPath $res)) { throw "Android project not found. Run 'npx cap add android' first." }

$source = [System.Drawing.Bitmap]::new($sourcePath)
$cream = [System.Drawing.ColorTranslator]::FromHtml('#F4F1E9')

function New-Canvas([int]$width, [int]$height, [System.Drawing.Color]$color) {
    $bitmap = [System.Drawing.Bitmap]::new($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $graphics.Clear($color)
    return @{ Bitmap = $bitmap; Graphics = $graphics }
}

function Draw-Icon($graphics, $srcRect, $destRect) {
    $attributes = [System.Drawing.Imaging.ImageAttributes]::new()
    $attributes.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
    $graphics.DrawImage($source, $destRect, $srcRect.X, $srcRect.Y, $srcRect.Width, $srcRect.Height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)
    $attributes.Dispose()
}

$densities = @(
    @{ Name = 'mdpi'; Legacy = 48; Foreground = 108 },
    @{ Name = 'hdpi'; Legacy = 72; Foreground = 162 },
    @{ Name = 'xhdpi'; Legacy = 96; Foreground = 216 },
    @{ Name = 'xxhdpi'; Legacy = 144; Foreground = 324 },
    @{ Name = 'xxxhdpi'; Legacy = 192; Foreground = 432 }
)
$full = [System.Drawing.Rectangle]::new(0, 0, $source.Width, $source.Height)
$crop = [System.Drawing.Rectangle]::new(30, 30, 196, 196)

foreach ($density in $densities) {
    $folder = Join-Path $res ("mipmap-" + $density.Name)
    New-Item -ItemType Directory -Force -Path $folder | Out-Null

    foreach ($name in @('ic_launcher.png', 'ic_launcher_round.png')) {
        $size = $density.Legacy
        $canvas = New-Canvas $size $size ([System.Drawing.Color]::Transparent)
        Draw-Icon $canvas.Graphics $full ([System.Drawing.Rectangle]::new(0, 0, $size, $size))
        $canvas.Graphics.Dispose()
        $canvas.Bitmap.Save((Join-Path $folder $name), [System.Drawing.Imaging.ImageFormat]::Png)
        $canvas.Bitmap.Dispose()
    }

    # Adaptive foreground: 108dp canvas with the eye emblem inside the safe zone.
    $fgSize = $density.Foreground
    $fg = New-Canvas $fgSize $fgSize ([System.Drawing.Color]::Transparent)
    $emblem = [int]($fgSize * 0.76)
    $offset = [int](($fgSize - $emblem) / 2)
    Draw-Icon $fg.Graphics $crop ([System.Drawing.Rectangle]::new($offset, $offset, $emblem, $emblem))
    $fg.Graphics.Dispose()
    $fg.Bitmap.Save((Join-Path $folder 'ic_launcher_foreground.png'), [System.Drawing.Imaging.ImageFormat]::Png)
    $fg.Bitmap.Dispose()
}

$splashFiles = Get-ChildItem -Path $res -Recurse -Filter 'splash.png' -File
foreach ($file in $splashFiles) {
    $probe = [System.Drawing.Bitmap]::new($file.FullName)
    $width = $probe.Width
    $height = $probe.Height
    $probe.Dispose()
    $canvas = New-Canvas $width $height $cream
    $iconSize = [int]([Math]::Min($width, $height) * 0.24)
    $x = [int](($width - $iconSize) / 2)
    $y = [int](($height - $iconSize) / 2)
    Draw-Icon $canvas.Graphics $full ([System.Drawing.Rectangle]::new($x, $y, $iconSize, $iconSize))
    $canvas.Graphics.Dispose()
    $canvas.Bitmap.Save($file.FullName, [System.Drawing.Imaging.ImageFormat]::Png)
    $canvas.Bitmap.Dispose()
}

$source.Dispose()
Write-Output "Android launcher icons, adaptive foregrounds and $(@($splashFiles).Count) splash screens generated."
