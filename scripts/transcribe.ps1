param(
  [Parameter(Mandatory = $true)]
  [string]$WavPath
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
if (-not (Test-Path -LiteralPath $WavPath)) { exit 2 }
try {
  Add-Type -AssemblyName System.Speech
  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine
  try {
    $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    $engine.SetInputToWaveFile((Resolve-Path -LiteralPath $WavPath).Path)
    $result = $engine.Recognize()
    if ($null -eq $result) { "" } else { $result.Text }
  } finally {
    $engine.Dispose()
  }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 3
}
