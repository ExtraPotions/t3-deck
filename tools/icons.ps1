param([string]$Out)
Add-Type -AssemblyName System.Drawing
function RoundRect($g, $brush, $x, $y, $w, $h, $r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p.AddArc($x, $y, $r, $r, 180, 90); $p.AddArc($x + $w - $r, $y, $r, $r, 270, 90)
  $p.AddArc($x + $w - $r, $y + $h - $r, $r, $r, 0, 90); $p.AddArc($x, $y + $h - $r, $r, $r, 90, 90); $p.CloseFigure()
  $g.FillPath($brush, $p)
}
function Glyph($g, $kind, $s, $color) {
  $pen = New-Object System.Drawing.Pen ([System.Drawing.ColorTranslator]::FromHtml($color)), ([Math]::Max(1.5, $s * 0.11))
  $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
  switch ($kind) {
    'thread' { foreach ($i in 0..2) { $y = $s * (0.3 + $i * 0.2); $g.DrawLine($pen, $s * 0.22, $y, $s * (0.78 - $i * 0.12), $y) } }
    'approve' { $g.DrawLines($pen, [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF ($s*0.22), ($s*0.52)), (New-Object System.Drawing.PointF ($s*0.42), ($s*0.72)), (New-Object System.Drawing.PointF ($s*0.78), ($s*0.3)))) }
    'deny' { $g.DrawLine($pen, $s*0.28, $s*0.28, $s*0.72, $s*0.72); $g.DrawLine($pen, $s*0.72, $s*0.28, $s*0.28, $s*0.72) }
    'project' { $g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($color))), $s*0.18, $s*0.32, $s*0.64, $s*0.44); $g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($color))), $s*0.18, $s*0.24, $s*0.26, $s*0.12) }
    'progress' { $g.DrawRectangle($pen, $s*0.16, $s*0.4, $s*0.68, $s*0.2); $g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($color))), $s*0.16, $s*0.4, $s*0.4, $s*0.2) }
    'usage' { $g.DrawArc($pen, $s*0.2, $s*0.2, $s*0.6, $s*0.6, 135, 270); $g.DrawLine($pen, $s*0.5, $s*0.5, $s*0.66, $s*0.36) }
    'ask' { $g.DrawEllipse($pen, $s*0.18, $s*0.18, $s*0.64, $s*0.64); $f2 = New-Object System.Drawing.Font 'Segoe UI', ($s * 0.42), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel); $sf2 = New-Object System.Drawing.StringFormat; $sf2.Alignment = 'Center'; $sf2.LineAlignment = 'Center'; $g.DrawString('?', $f2, (New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($color))), (New-Object System.Drawing.RectangleF 0, ($s*0.02), $s, $s), $sf2) }
    'update' { $g.DrawLine($pen, $s*0.5, $s*0.18, $s*0.5, $s*0.62); $g.DrawLines($pen, [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF ($s*0.32), ($s*0.46)), (New-Object System.Drawing.PointF ($s*0.5), ($s*0.64)), (New-Object System.Drawing.PointF ($s*0.68), ($s*0.46)))); $g.DrawLine($pen, $s*0.2, $s*0.8, $s*0.8, $s*0.8) }
    'plan' { $g.DrawRectangle($pen, $s*0.14, $s*0.26, $s*0.72, $s*0.48); $g.DrawLine($pen, $s*0.14, $s*0.4, $s*0.86, $s*0.4) }
    'logo' { $f = New-Object System.Drawing.Font 'Segoe UI', ($s * 0.36), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
             $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
             $g.DrawString('T3', $f, (New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($color))), (New-Object System.Drawing.RectangleF 0, 0, $s, $s), $sf) }
  }
}
function Make($name, $size, $kind, $bg, $fg) {
  $b = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($b); $g.SmoothingMode = 'AntiAlias'; $g.TextRenderingHint = 'AntiAliasGridFit'
  if ($bg) { RoundRect $g (New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml($bg))) 0 0 ($size - 1) ($size - 1) ([int]($size * 0.25)) }
  Glyph $g $kind $size $fg
  $g.Dispose(); $b.Save((Join-Path $Out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png); $b.Dispose()
}
foreach ($k in 'project','progress','approve','deny','usage','ask','update','plan') { Make $k 20 $k $null '#FFFFFF'; Make "$k@2x" 40 $k $null '#FFFFFF'; Make "$k-key" 72 $k '#1A1E24' '#C8102E'; Make "$k-key@2x" 144 $k '#1A1E24' '#C8102E' }
Make 'category' 28 'logo' $null '#FFFFFF'; Make 'category@2x' 56 'logo' $null '#FFFFFF'
Make 'plugin' 288 'logo' '#1A1E24' '#C8102E'; Make 'plugin@2x' 576 'logo' '#1A1E24' '#C8102E'
'icons written'
