$ErrorActionPreference = "Stop"

function Assert-LastExitCode {
  param([string]$Action)
  if ($LASTEXITCODE -ne 0) {
    throw "$Action failed with exit code $LASTEXITCODE."
  }
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $repoRoot

$dirtyFiles = @(git status --porcelain --untracked-files=all | Where-Object { $_ -notmatch '^\?\? app\.json$' })
Assert-LastExitCode "Checking the Git worktree"
if ($dirtyFiles.Count -gt 0) {
  throw "Commit or stash your existing changes before publishing an APK release."
}

$repo = (gh repo view --json nameWithOwner --template '{{.nameWithOwner}}').Trim()
Assert-LastExitCode "Finding the GitHub repository"
if (-not $repo) { throw "Could not determine the GitHub repository from this checkout." }
gh auth status
Assert-LastExitCode "Checking GitHub authentication"

$mobileRoot = Join-Path $repoRoot "mobile"
$appConfigPath = Join-Path $mobileRoot "app.json"
$appConfig = Get-Content $appConfigPath -Raw | ConvertFrom-Json

Push-Location $mobileRoot
try {
  $resolvedConfigText = (& npx.cmd expo config --json) -join "`n"
  Assert-LastExitCode "Resolving the Expo configuration"
  $resolvedConfig = $resolvedConfigText | ConvertFrom-Json
  if (-not $resolvedConfig.extra.eas.projectId) {
    throw "Link this app to EAS once first: cd mobile; npx.cmd --yes eas-cli@latest login; npx.cmd --yes eas-cli@latest init. Commit the generated projectId, then rerun this script."
  }
  npx.cmd --yes eas-cli@latest whoami
  Assert-LastExitCode "Checking EAS authentication"
} finally {
  Pop-Location
}

$branch = (git branch --show-current).Trim()
if (-not $branch) { throw "A named Git branch is required to publish an Android release." }
git fetch origin
Assert-LastExitCode "Fetching origin"
$syncCounts = (git rev-list --left-right --count "HEAD...origin/$branch").Trim() -split '\s+'
Assert-LastExitCode "Checking branch sync status"
if ($syncCounts.Count -ne 2 -or [int]$syncCounts[1] -gt 0) {
  throw "Your branch is behind origin/$branch. Sync it before publishing."
}

$version = [string]$appConfig.expo.version
$appJson = Get-Content $appConfigPath -Raw
$versionMatch = [regex]::Match($appJson, '(?m)^(\s*"versionCode"\s*:\s*)(\d+)(\s*,?)')
if (-not $versionMatch.Success) { throw "Set expo.android.versionCode in mobile/app.json before publishing." }
$nextVersionCode = [int]$versionMatch.Groups[2].Value + 1
$replacement = $versionMatch.Groups[1].Value + $nextVersionCode + $versionMatch.Groups[3].Value
$updatedAppJson = $appJson.Substring(0, $versionMatch.Index) + $replacement + $appJson.Substring($versionMatch.Index + $versionMatch.Length)
[System.IO.File]::WriteAllText($appConfigPath, $updatedAppJson, [System.Text.UTF8Encoding]::new($false))

git add -- mobile/app.json
Assert-LastExitCode "Staging the Android version code"
git commit -m "Bump Android version code for release" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
Assert-LastExitCode "Committing the Android version code"
git push origin $branch
Assert-LastExitCode "Pushing the Android version code"

$tag = "android-v$version-$nextVersionCode"
$outputDirectory = Join-Path $repoRoot "release"
$apkPath = Join-Path $outputDirectory "gwiza-app-$version-$nextVersionCode.apk"
$releaseAssetDirectory = Join-Path $outputDirectory $tag
$assetPath = Join-Path $releaseAssetDirectory "gwiza-app.apk"
if (Test-Path $assetPath) {
  throw "Release asset already exists and will not be overwritten: $assetPath"
}
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
New-Item -ItemType Directory -Force -Path $releaseAssetDirectory | Out-Null

Push-Location $mobileRoot
try {
  npx.cmd --yes eas-cli@latest build --platform android --profile preview --non-interactive --wait
  Assert-LastExitCode "Building the Android APK with EAS"
  $releaseCommit = (git rev-parse HEAD).Trim()
  $buildListJson = (& npx.cmd --yes eas-cli@latest build:list --platform android --status finished --git-commit-hash $releaseCommit --limit 10 --json) -join "`n"
  Assert-LastExitCode "Finding the completed EAS build"
  $releaseBuilds = @(ConvertFrom-Json -InputObject $buildListJson)
  $releaseBuild = $releaseBuilds | Where-Object { $_.buildProfile -eq "preview" -and $_.appBuildVersion -eq [string]$nextVersionCode } | Select-Object -First 1
  if (-not $releaseBuild.artifacts.applicationArchiveUrl) {
    throw "Could not find the APK artifact for version code $nextVersionCode built from commit $releaseCommit."
  }
  curl.exe --fail --location --silent --show-error --retry 3 --connect-timeout 30 --max-time 600 --output $apkPath $releaseBuild.artifacts.applicationArchiveUrl
  Assert-LastExitCode "Downloading the Android APK"
} finally {
  Pop-Location
}

if (-not (Test-Path $apkPath) -or (Get-Item $apkPath).Length -lt 1000000) {
  throw "The downloaded APK is missing or unexpectedly small: $apkPath"
}

Copy-Item -LiteralPath $apkPath -Destination $assetPath
$notes = "Android APK for GWIZA APP $version (version code $nextVersionCode). Built from commit $(git rev-parse --short HEAD)."
gh release create $tag $assetPath --repo $repo --title "GWIZA APP Android $version ($nextVersionCode)" --notes $notes
Assert-LastExitCode "Publishing the APK release"
Write-Output "Release published: https://github.com/$repo/releases/tag/$tag"
Write-Output "APK URL: https://github.com/$repo/releases/latest/download/gwiza-app.apk"
