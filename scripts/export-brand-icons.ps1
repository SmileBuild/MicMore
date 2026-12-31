param([string]$AssetsDirectory = (Join-Path $PSScriptRoot '..\assets'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

# Format/size exports from the approved ImageGen master; the artwork is unchanged.
$assets = [System.IO.Path]::GetFullPath($AssetsDirectory)
$source = [System.Drawing.Image]::FromFile((Join-Path $assets 'brand\icon-source.png'))
function Render-Png([int]$size) {
  $bitmap = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $stream = [System.IO.MemoryStream]::new()
  try {
    $graphics.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
    $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.DrawImage($source, 0, 0, $size, $size)
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    return ,$stream.ToArray()
  } finally { $stream.Dispose(); $graphics.Dispose(); $bitmap.Dispose() }
}
try {
  [System.IO.File]::WriteAllBytes((Join-Path $assets 'icon.png'), (Render-Png 512))
  $sizes = @(16, 20, 24, 32, 40, 48, 64, 128, 256)
  $frames = @($sizes | ForEach-Object { ,(Render-Png $_) })
  $stream = [System.IO.File]::Create((Join-Path $assets 'icon.ico'))
  $writer = [System.IO.BinaryWriter]::new($stream)
  try {
    $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    for ($i = 0; $i -lt $sizes.Count; $i++) {
      $dimension = if ($sizes[$i] -eq 256) { 0 } else { $sizes[$i] }
      $writer.Write([byte]$dimension); $writer.Write([byte]$dimension)
      $writer.Write([byte]0); $writer.Write([byte]0)
      $writer.Write([uint16]1); $writer.Write([uint16]32)
      $writer.Write([uint32]$frames[$i].Length); $writer.Write([uint32]$offset)
      $offset += $frames[$i].Length
    }
    foreach ($frame in $frames) { $writer.Write([byte[]]$frame) }
  } finally { $writer.Dispose(); $stream.Dispose() }
  Write-Output 'Exported icon.png (512px) and icon.ico (16-256px, 9 sizes)'
} finally { $source.Dispose() }
