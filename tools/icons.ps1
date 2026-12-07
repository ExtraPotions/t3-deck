param([string]$Out)
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
if (-not $Out) { $Out = Join-Path $root 'com.expdare.t3deck.sdPlugin\imgs' }

function RoundRect($g, $brush, $x, $y, $w, $h, $r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p.AddArc($x, $y, $r, $r, 180, 90); $p.AddArc($x + $w - $r, $y, $r, $r, 270, 90)
  $p.AddArc($x + $w - $r, $y + $h - $r, $r, $r, 0, 90); $p.AddArc($x, $y + $h - $r, $r, $r, 90, 90); $p.CloseFigure()
  $g.FillPath($brush, $p)
  $p.Dispose()
}

function Glyph($g, $kind, $s, $color) {
  $c = [System.Drawing.ColorTranslator]::FromHtml($color)
  $brush = New-Object System.Drawing.SolidBrush $c
  $pen = New-Object System.Drawing.Pen $c, ([Math]::Max(1.5, $s * 0.11))
  $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
  try {
    switch ($kind) {
      'thread' { foreach ($i in 0..2) { $y = $s * (0.3 + $i * 0.2); $g.DrawLine($pen, $s * 0.22, $y, $s * (0.78 - $i * 0.12), $y) } }
      'approve' { $g.DrawLines($pen, [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF ($s*0.22), ($s*0.52)), (New-Object System.Drawing.PointF ($s*0.42), ($s*0.72)), (New-Object System.Drawing.PointF ($s*0.78), ($s*0.3)))) }
      'deny' { $g.DrawLine($pen, $s*0.28, $s*0.28, $s*0.72, $s*0.72); $g.DrawLine($pen, $s*0.72, $s*0.28, $s*0.28, $s*0.72) }
      'projectcurrent' { $g.FillRectangle($brush, $s*0.18, $s*0.32, $s*0.64, $s*0.44); $g.FillRectangle($brush, $s*0.18, $s*0.24, $s*0.26, $s*0.12) }
      'project' {
        $g.FillRectangle($brush, $s*0.16, $s*0.30, $s*0.56, $s*0.34); $g.FillRectangle($brush, $s*0.16, $s*0.22, $s*0.24, $s*0.10)
        $g.DrawLine($pen, $s*0.42, $s*0.72, $s*0.80, $s*0.72)
        $g.DrawLines($pen, [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF ($s*0.64), ($s*0.56)), (New-Object System.Drawing.PointF ($s*0.80), ($s*0.72)), (New-Object System.Drawing.PointF ($s*0.64), ($s*0.88))))
      }
      'projectprev' {
        $g.FillRectangle($brush, $s*0.28, $s*0.30, $s*0.56, $s*0.34); $g.FillRectangle($brush, $s*0.28, $s*0.22, $s*0.24, $s*0.10)
        $g.DrawLine($pen, $s*0.20, $s*0.72, $s*0.58, $s*0.72)
        $g.DrawLines($pen, [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF ($s*0.36), ($s*0.56)), (New-Object System.Drawing.PointF ($s*0.20), ($s*0.72)), (New-Object System.Drawing.PointF ($s*0.36), ($s*0.88))))
      }
      'progress' { $g.DrawRectangle($pen, $s*0.16, $s*0.4, $s*0.68, $s*0.2); $g.FillRectangle($brush, $s*0.16, $s*0.4, $s*0.4, $s*0.2) }
      'usage' { $g.DrawArc($pen, $s*0.2, $s*0.2, $s*0.6, $s*0.6, 135, 270); $g.DrawLine($pen, $s*0.5, $s*0.5, $s*0.66, $s*0.36) }
      'ask' { $g.DrawEllipse($pen, $s*0.18, $s*0.18, $s*0.64, $s*0.64); $f2 = New-Object System.Drawing.Font 'Segoe UI', ($s * 0.42), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel); $sf2 = New-Object System.Drawing.StringFormat; $sf2.Alignment = 'Center'; $sf2.LineAlignment = 'Center'; $g.DrawString('?', $f2, $brush, (New-Object System.Drawing.RectangleF 0, ($s*0.02), $s, $s), $sf2); $f2.Dispose(); $sf2.Dispose() }
      'needsyou' {
        $g.DrawEllipse($pen, $s*0.18, $s*0.18, $s*0.64, $s*0.64)
        $g.DrawLine($pen, $s*0.50, $s*0.33, $s*0.50, $s*0.54)
        $d = [Math]::Max(2, $s * 0.12)
        $g.FillEllipse($brush, ($s*0.50 - $d/2), ($s*0.68 - $d/2), $d, $d)
      }
      'stop' {
        $pts = [System.Drawing.PointF[]]@(
          (New-Object System.Drawing.PointF ($s*0.36), ($s*0.18)),
          (New-Object System.Drawing.PointF ($s*0.64), ($s*0.18)),
          (New-Object System.Drawing.PointF ($s*0.82), ($s*0.36)),
          (New-Object System.Drawing.PointF ($s*0.82), ($s*0.64)),
          (New-Object System.Drawing.PointF ($s*0.64), ($s*0.82)),
          (New-Object System.Drawing.PointF ($s*0.36), ($s*0.82)),
          (New-Object System.Drawing.PointF ($s*0.18), ($s*0.64)),
          (New-Object System.Drawing.PointF ($s*0.18), ($s*0.36))
        )
        $g.DrawPolygon($pen, $pts)
        $g.FillRectangle($brush, $s*0.38, $s*0.38, $s*0.24, $s*0.24)
      }
      'infobar' {
        $g.DrawRectangle($pen, $s*0.14, $s*0.35, $s*0.72, $s*0.30)
        $g.DrawLine($pen, $s*0.65, $s*0.37, $s*0.65, $s*0.63)
        $g.FillRectangle($brush, $s*0.22, $s*0.47, $s*0.34, $s*0.07)
      }
      'update' { $g.DrawLine($pen, $s*0.5, $s*0.18, $s*0.5, $s*0.62); $g.DrawLines($pen, [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF ($s*0.32), ($s*0.46)), (New-Object System.Drawing.PointF ($s*0.5), ($s*0.64)), (New-Object System.Drawing.PointF ($s*0.68), ($s*0.46)))); $g.DrawLine($pen, $s*0.2, $s*0.8, $s*0.8, $s*0.8) }
      'plan' { $g.DrawRectangle($pen, $s*0.14, $s*0.26, $s*0.72, $s*0.48); $g.DrawLine($pen, $s*0.14, $s*0.4, $s*0.86, $s*0.4) }
      'interactionmode' {
        $g.DrawRectangle($pen, $s*0.22, $s*0.16, $s*0.56, $s*0.68)
        $g.DrawLine($pen, $s*0.34, $s*0.36, $s*0.66, $s*0.36)
        $g.DrawLine($pen, $s*0.34, $s*0.52, $s*0.66, $s*0.52)
        $g.DrawLine($pen, $s*0.34, $s*0.68, $s*0.54, $s*0.68)
      }
      'runtimemode' {
        $pts = [System.Drawing.PointF[]]@(
          (New-Object System.Drawing.PointF ($s*0.50), ($s*0.16)),
          (New-Object System.Drawing.PointF ($s*0.80), ($s*0.28)),
          (New-Object System.Drawing.PointF ($s*0.76), ($s*0.62)),
          (New-Object System.Drawing.PointF ($s*0.50), ($s*0.84)),
          (New-Object System.Drawing.PointF ($s*0.24), ($s*0.62)),
          (New-Object System.Drawing.PointF ($s*0.20), ($s*0.28))
        )
        $g.DrawPolygon($pen, $pts)
      }
      'triage' {
        $g.DrawRectangle($pen, $s*0.16, $s*0.22, $s*0.68, $s*0.56)
        $g.DrawLine($pen, $s*0.16, $s*0.54, $s*0.36, $s*0.54)
        $g.DrawLine($pen, $s*0.36, $s*0.54, $s*0.44, $s*0.66)
        $g.DrawLine($pen, $s*0.44, $s*0.66, $s*0.56, $s*0.66)
        $g.DrawLine($pen, $s*0.56, $s*0.66, $s*0.64, $s*0.54)
        $g.DrawLine($pen, $s*0.64, $s*0.54, $s*0.84, $s*0.54)
      }
      'dial' {
        $g.DrawEllipse($pen, $s*0.20, $s*0.20, $s*0.60, $s*0.60)
        $g.DrawLine($pen, $s*0.50, $s*0.50, $s*0.68, $s*0.34)
      }
      'logo' { $f = New-Object System.Drawing.Font 'Segoe UI', ($s * 0.36), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
               $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
               $g.DrawString('T3', $f, $brush, (New-Object System.Drawing.RectangleF 0, 0, $s, $s), $sf); $f.Dispose(); $sf.Dispose() }
    }
  } finally {
    $pen.Dispose(); $brush.Dispose()
  }
}

function Make($name, $size, $kind, $bg, $fg) {
  $b = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($b); $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
  if ($bg) {
    $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($bg))
    RoundRect $g $bgBrush 0 0 ($size - 1) ($size - 1) ([int]($size * 0.25))
    $bgBrush.Dispose()
  }
  Glyph $g $kind $size $fg
  $g.Dispose(); $b.Save((Join-Path $Out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png); $b.Dispose()
}

function MakeFocus() {
  $focusTs = Get-Content -Raw (Join-Path $root 'src\focus-icon.ts')
  if ($focusTs -notmatch 'data:image/png;base64,([^"]+)') { throw 'Could not read FOCUS_ICON_PNG from src/focus-icon.ts' }
  $bytes = [Convert]::FromBase64String($Matches[1])
  $ms = New-Object System.IO.MemoryStream (,$bytes)
  $src = [System.Drawing.Image]::FromStream($ms)
  try {
    foreach ($spec in @(
      @{ name = 'focus'; size = 20; bg = $null; pad = 0 },
      @{ name = 'focus@2x'; size = 40; bg = $null; pad = 0 },
      @{ name = 'focus-key'; size = 72; bg = '#1A1E24'; pad = 10 },
      @{ name = 'focus-key@2x'; size = 144; bg = '#1A1E24'; pad = 20 }
    )) {
      $b = New-Object System.Drawing.Bitmap $spec.size, $spec.size
      $g = [System.Drawing.Graphics]::FromImage($b)
      $g.SmoothingMode = 'AntiAlias'
      $g.InterpolationMode = 'HighQualityBicubic'
      $g.PixelOffsetMode = 'HighQuality'
      if ($spec.bg) {
        $bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($spec.bg))
        RoundRect $g $bgBrush 0 0 ($spec.size - 1) ($spec.size - 1) ([int]($spec.size * 0.25))
        $bgBrush.Dispose()
      }
      $inner = $spec.size - 2 * $spec.pad
      $g.DrawImage($src, $spec.pad, $spec.pad, $inner, $inner)
      $g.Dispose()
      $b.Save((Join-Path $Out "$($spec.name).png"), [System.Drawing.Imaging.ImageFormat]::Png)
      $b.Dispose()
    }
  } finally {
    $src.Dispose(); $ms.Dispose()
  }
}

foreach ($k in 'project','projectcurrent','projectprev','progress','needsyou','approve','deny','stop','usage','ask','update','plan','infobar','interactionmode','runtimemode','triage','thread','dial') {
  Make $k 20 $k $null '#FFFFFF'
  Make "$k@2x" 40 $k $null '#FFFFFF'
  Make "$k-key" 72 $k '#1A1E24' '#C8102E'
  Make "$k-key@2x" 144 $k '#1A1E24' '#C8102E'
}
MakeFocus
Make 'category' 28 'logo' $null '#FFFFFF'; Make 'category@2x' 56 'logo' $null '#FFFFFF'
Make 'plugin' 288 'logo' '#1A1E24' '#C8102E'; Make 'plugin@2x' 576 'logo' '#1A1E24' '#C8102E'
'icons written'
