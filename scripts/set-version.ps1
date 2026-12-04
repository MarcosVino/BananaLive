param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$Version
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$Parts = $Version.Split(".")
$CommaVer = "$($Parts[0]),$($Parts[1]),$($Parts[2]),0"
$Dot4Ver = "$Version.0"

function Replace-InFile {
    param([string]$RelPath, [string]$Pattern, [string]$Replacement)
    $Full = Join-Path $RepoRoot $RelPath
    $Raw = [System.IO.File]::ReadAllText($Full, [System.Text.Encoding]::UTF8)
    $Next = [regex]::Replace($Raw, $Pattern, $Replacement)
    if ($Raw -eq $Next) {
        Write-Warning "No match updated in $RelPath for pattern: $Pattern"
    } else {
        $Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($Full, $Next, $Utf8NoBom)
        Write-Host "[OK] Updated $RelPath" -ForegroundColor Green
    }
}

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $RepoRoot "VERSION"), "$Version`n", $Utf8NoBom)
Write-Host "[OK] Updated VERSION -> $Version" -ForegroundColor Green

Replace-InFile "ui\src\App.tsx" "const APP_VERSION = '[^']+';" "const APP_VERSION = '$Version';"
Replace-InFile "ui\src\macacodesk\deskEngine.ts" "export const DESK_APP_VERSION = '[^']+';" "export const DESK_APP_VERSION = '$Version';"
Replace-InFile "src\native\updater.h" 'inline constexpr const wchar_t\* kAppVersion = L"[^"]+";' "inline constexpr const wchar_t* kAppVersion = L`"$Version`";"
Replace-InFile "src\native\app.rc" "FILEVERSION \d+,\d+,\d+,\d+" "FILEVERSION $CommaVer"
Replace-InFile "src\native\app.rc" "PRODUCTVERSION \d+,\d+,\d+,\d+" "PRODUCTVERSION $CommaVer"
Replace-InFile "src\native\app.rc" 'VALUE "FileVersion", "[^"]+"' "VALUE `"FileVersion`", `"$Dot4Ver`""
Replace-InFile "src\native\app.rc" 'VALUE "ProductVersion", "[^"]+"' "VALUE `"ProductVersion`", `"$Dot4Ver`""
Replace-InFile "src\native\app.manifest" 'assemblyIdentity version="[^"]+"' "assemblyIdentity version=`"$Dot4Ver`""
Replace-InFile "site\index.html" "Windows 10 e 11 · v\d+\.\d+\.\d+" "Windows 10 e 11 · v$Version"
Replace-InFile "site\index.html" "Baixar BananaLive v\d+\.\d+\.\d+" "Baixar BananaLive v$Version"
Replace-InFile "site\index.html" "const ver = data\.tag_name \|\| 'v[^']+';" "const ver = data.tag_name || 'v$Version';"
Replace-InFile "site\version.json" '"version":\s*"[^"]+"' "`"version`": `"$Version`""
Replace-InFile "site\version.json" 'releases/download/v[^/]+/BananaLive\.exe' "releases/download/v$Version/BananaLive.exe"

Write-Host "`nAll version files synchronized to $Version." -ForegroundColor Cyan
