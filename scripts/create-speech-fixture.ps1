param([string]$OutputFile = (Join-Path $PSScriptRoot '..\.cache\fixtures\mandarin.wav'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$output = [System.IO.Path]::GetFullPath($OutputFile)
if (Test-Path -LiteralPath $output) { throw 'The output file already exists. Choose a new -OutputFile.' }
$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  $voice = $synth.GetInstalledVoices() |
    Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN' } |
    Select-Object -First 1
  if (!$voice) { throw 'Install a Mandarin (zh-CN) SAPI voice to generate this optional fixture.' }
  $synth.SelectVoice($voice.VoiceInfo.Name)
  $synth.Rate = -1
  $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(
    16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
    [System.Speech.AudioFormat.AudioChannel]::Mono
  )
  [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($output)) | Out-Null
  $synth.SetOutputToWaveFile($output, $format)
  # Use code points so Windows PowerShell 5.1 can read this UTF-8 file on any system locale.
  $sentence = -join ([char[]]@(0x660e,0x5929,0x4e0b,0x5348,0x4e09,0x70b9,0x5f00,0x4f1a,0xff0c,0x8bf7,0x51c6,0x65f6,0x53c2,0x52a0,0x3002))
  $synth.Speak($sentence)
  Write-Output $output
} finally {
  $synth.Dispose()
}
