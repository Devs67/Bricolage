# Makes smaller copies of the project photos, which the site shows instead of the originals:
#   assets/photos/card/...  up to 960 px, for the project cards and the pop-up's little thumbnails
#   assets/photos/full/...  up to 1600 px, for the big photo in the pop-up
# Each copy keeps the photo's path under assets/projects/, saved as JPEG: photo-1.jpg stays photo-1.jpg, and
# any other kind gets .jpg added (photo-1.png becomes photo-1.png.jpg) so two photos never share a name. The originals and the
# paths in the projects sheet stay as they are, and the site falls back to the original if a copy is missing.
# Run it after adding photos (only new or changed photos are redone), then commit assets/photos:
#   powershell -ExecutionPolicy Bypass -File tools/shrink-photos.ps1

Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot -Parent
$src = Join-Path $root "assets\projects"
$jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }

function Save-Smaller($file, $size, $max, $quality) {
  $rel = $file.FullName.Substring($src.Length + 1)
  $rel = if ($file.Extension -ieq ".jpg") { $rel.Substring(0, $rel.Length - 4) + ".jpg" } else { $rel + ".jpg" }
  $out = Join-Path $root "assets\photos\$size\$rel"
  if ((Test-Path $out) -and (Get-Item $out).LastWriteTime -ge $file.LastWriteTime) { return }
  New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null

  $img = [System.Drawing.Image]::FromFile($file.FullName)
  try {
    # Phone photos can be stored sideways with a note saying which way up they go: turn them now,
    # because the copy won't keep that note
    if ($img.PropertyIdList -contains 0x0112) {
      $turn = @{ 2 = "RotateNoneFlipX"; 3 = "Rotate180FlipNone"; 4 = "Rotate180FlipX"; 5 = "Rotate90FlipX";
                 6 = "Rotate90FlipNone"; 7 = "Rotate270FlipX"; 8 = "Rotate270FlipNone" }[[int]$img.GetPropertyItem(0x0112).Value[0]]
      if ($turn) { $img.RotateFlip($turn) }
    }
    $scale = [Math]::Min(1.0, $max / [Math]::Max($img.Width, $img.Height))
    $w = [int][Math]::Round($img.Width * $scale); $h = [int][Math]::Round($img.Height * $scale)
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::White) # see-through parts of a PNG become white
    $g.InterpolationMode = "HighQualityBicubic"; $g.SmoothingMode = "HighQuality"; $g.PixelOffsetMode = "HighQuality"
    $g.DrawImage($img, 0, 0, $w, $h)
    $params = New-Object System.Drawing.Imaging.EncoderParameters 1
    $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$quality)
    $bmp.Save($out, $jpeg, $params)
    $g.Dispose(); $bmp.Dispose()
  } finally { $img.Dispose() }

  # A JPEG that was already small enough stays as it was
  if ($file.Extension -match '^\.jpe?g$' -and $scale -eq 1.0 -and $file.Length -lt (Get-Item $out).Length) { Copy-Item $file.FullName $out -Force }
  "{0,6} KB -> {1,5} KB  {2}\{3}" -f [int]($file.Length / 1KB), [int]((Get-Item $out).Length / 1KB), $size, $rel
}

Get-ChildItem $src -Recurse -File -Include *.jpg, *.jpeg, *.png | ForEach-Object {
  Save-Smaller $_ "card" 960 78
  Save-Smaller $_ "full" 1600 82
}
