# Generates the Windows installer artwork (BMP files) from the app icon.
# Run from the project root:  powershell -File scripts/installer-images.ps1
# Re-run it whenever the logo or the app name changes.

Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$out  = Join-Path $root 'src-tauri\installer'
New-Item -ItemType Directory -Force $out | Out-Null
$logo = [System.Drawing.Image]::FromFile((Join-Path $root 'src-tauri\icons\icon.png'))

$name    = 'Playshelf'
$tagline = 'A video library for VLC'
$orange  = [System.Drawing.Color]::FromArgb(255, 136, 0)

# Images are drawn at 2x the installer's base size. The installers are
# DPI-aware and fit the bitmap to the panel, so at 125%/150% display scaling
# Windows shrinks a sharp image instead of blowing up a small, blocky one.
$scale = 2

# $w/$h are the base (100%) size; everything is drawn in base coordinates.
function New-Canvas([int]$w, [int]$h) {
    $bmp = New-Object System.Drawing.Bitmap ($w * $scale), ($h * $scale), ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.ScaleTransform($scale, $scale)
    $g.SmoothingMode     = 'AntiAlias'
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    return $bmp, $g
}

# Dark VLC-style panel with the logo, name and tagline, centred in a column.
function Draw-BrandPanel($g, [int]$w, [int]$h) {
    $rect = New-Object System.Drawing.Rectangle 0, 0, $w, $h
    $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect,
        ([System.Drawing.Color]::FromArgb(43, 43, 43)), ([System.Drawing.Color]::FromArgb(20, 20, 20)), 90
    $g.FillRectangle($bg, $rect)

    # soft orange glow behind the logo
    $glow = New-Object System.Drawing.Drawing2D.GraphicsPath
    $glow.AddEllipse([int]($w / 2 - 70), 40, 140, 140)
    $pgb = New-Object System.Drawing.Drawing2D.PathGradientBrush $glow
    $pgb.CenterColor    = [System.Drawing.Color]::FromArgb(90, 255, 136, 0)
    $pgb.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 255, 136, 0))
    $g.FillPath($pgb, $glow)

    $s = 96
    $g.DrawImage($logo, [int](($w - $s) / 2), 62, $s, $s)

    $fmt = New-Object System.Drawing.StringFormat
    $fmt.Alignment = 'Center'
    $title = New-Object System.Drawing.Font 'Segoe UI Semibold', 22, ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel)
    $small = New-Object System.Drawing.Font 'Segoe UI', 12, ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel)
    $g.DrawString($name, $title, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF 0, 172, $w, 32), $fmt)
    $grey = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(170, 170, 170))
    $g.DrawString($tagline, $small, $grey, (New-Object System.Drawing.RectangleF 0, 204, $w, 20), $fmt)

    # orange accent line at the bottom
    $g.FillRectangle((New-Object System.Drawing.SolidBrush $orange), 0, $h - 4, $w, 4)
}

function Save-Bmp($bmp, $g, [string]$file) {
    $g.Dispose()
    $bmp.Save((Join-Path $out $file), [System.Drawing.Imaging.ImageFormat]::Bmp)
    $bmp.Dispose()
    Write-Host "wrote src-tauri/installer/$file"
}

# NSIS welcome/finish sidebar: 164 x 314
$bmp, $g = New-Canvas 164 314
Draw-BrandPanel $g 164 314
Save-Bmp $bmp $g 'nsis-sidebar.bmp'

# NSIS header on inner pages: 150 x 57, white like the page header
$bmp, $g = New-Canvas 150 57
$g.Clear([System.Drawing.Color]::White)
$g.DrawImage($logo, 55, 8, 41, 41)
Save-Bmp $bmp $g 'nsis-header.bmp'

# MSI welcome/finish background: 493 x 312, art on the left 164 px, white text area on the right
$bmp, $g = New-Canvas 493 312
$g.Clear([System.Drawing.Color]::White)
$g.SetClip((New-Object System.Drawing.Rectangle 0, 0, 164, 312))
Draw-BrandPanel $g 164 312
$g.ResetClip()
Save-Bmp $bmp $g 'wix-dialog.bmp'

# MSI top banner on inner pages: 493 x 58, logo on the right
$bmp, $g = New-Canvas 493 58
$g.Clear([System.Drawing.Color]::White)
$g.DrawImage($logo, 440, 8, 42, 42)
Save-Bmp $bmp $g 'wix-banner.bmp'

$logo.Dispose()
