param([string]$ImagePath, [string]$Language)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 } |
    Select-Object -First 1
function Wait-Result($operation, $resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    $task.GetAwaiter().GetResult()
}
$storageFile = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$streamType = [Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$decoderType = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$resultType = [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
$engineType = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$langType = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]

$installed = @($engineType::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag })

function Resolve-OcrLanguage([string]$Req, [string[]]$Avail) {
    if (-not $Req) { return $null }
    $k = $Req.Trim().ToLowerInvariant() -replace '_', '-'
    $exact = $Avail | Where-Object { $_.ToLowerInvariant() -eq $k } | Select-Object -First 1
    if ($exact) { return $exact }
    if ($k -in @('eng', 'en')) {
        $m = $Avail | Where-Object { $_.ToLowerInvariant() -like 'en*' } | Select-Object -First 1
        if ($m) { return $m }
    }
    if ($k -in @('chi-sim', 'chs', 'zho', 'zh', 'zh-cn', 'zh-hans')) {
        $m = $Avail | Where-Object { $_.ToLowerInvariant() -like 'zh-hans*' -or $_.ToLowerInvariant() -eq 'zh-cn' } | Select-Object -First 1
        if ($m) { return $m }
    }
    if ($k -in @('chi-tra', 'cht', 'zh-tw', 'zh-hant')) {
        $m = $Avail | Where-Object { $_.ToLowerInvariant() -like 'zh-hant*' -or $_.ToLowerInvariant() -eq 'zh-tw' } | Select-Object -First 1
        if ($m) { return $m }
    }
    $pref = $Avail | Where-Object { $_.ToLowerInvariant().StartsWith($k + '-') } | Select-Object -First 1
    return $pref
}

$resolvedTag = Resolve-OcrLanguage $Language $installed
if ($Language -and -not $resolvedTag) {
    @{
        status = 'failed'
        reason = "No matching Windows OCR language is installed for '$Language'. Installed languages: $($installed -join ', ')."
        requested_language = $Language
        installed_languages = @($installed)
        items = @()
    } | ConvertTo-Json -Compress -Depth 4
    exit 0
}

$file = Wait-Result ($storageFile::GetFileFromPathAsync($ImagePath)) $storageFile
$stream = Wait-Result ($file.OpenAsync([Windows.Storage.FileAccessMode,Windows.Storage,ContentType=WindowsRuntime]::Read)) $streamType
$bitmap = $null
try {
    $decoder = Wait-Result ($decoderType::CreateAsync($stream)) $decoderType
    $bitmap = Wait-Result ($decoder.GetSoftwareBitmapAsync()) $bitmapType
    $engine = if ($resolvedTag) {
        $engineType::TryCreateFromLanguage($langType::new($resolvedTag))
    } else {
        $engineType::TryCreateFromUserProfileLanguages()
    }
    if ($null -eq $engine) {
        @{
            status = 'failed'
            reason = "Windows OCR recognizer failed to initialize for '$Language' (resolved='$resolvedTag'). Installed: $($installed -join ', ')."
            requested_language = $Language
            resolved_language = $resolvedTag
            installed_languages = @($installed)
            items = @()
        } | ConvertTo-Json -Compress -Depth 4
        exit 0
    }
    $usedTag = $engine.RecognizerLanguage.LanguageTag
    $result = Wait-Result ($engine.RecognizeAsync($bitmap)) $resultType
    $output = foreach ($line in $result.Lines) {
        foreach ($word in $line.Words) {
            $r = $word.BoundingRect
            @{text=$word.Text; native_xywh=@($r.X,$r.Y,$r.Width,$r.Height)}
        }
    }
    @{
        status = 'completed'
        requested_language = $Language
        resolved_language = $usedTag
        installed_languages = @($installed)
        items = @($output | Where-Object { $null -ne $_ })
    } | ConvertTo-Json -Compress -Depth 5
} finally {
    if ($null -ne $bitmap) { $bitmap.Dispose() }
    $stream.Dispose()
}
