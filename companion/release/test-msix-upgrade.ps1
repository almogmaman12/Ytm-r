# Real Windows MSIX install -> in-place upgrade -> launch, using only disposable test packages.
# Never run on a production PC. No production signing material or network credentials are used.
$ErrorActionPreference = 'Stop'
$work = Join-Path $env:GITHUB_WORKSPACE ('ytmr-msix-upgrade-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$publisher = 'CN=YTM Remote Companion CI Test'
$cert = $null
$packageName = 'YtmRemote.Companion'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IActivation {
    [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appUserModelId,
      [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint processId);
    [PreserveSig] int ActivateForFile(IntPtr appUserModelId, IntPtr itemArray, IntPtr verb, out uint processId);
    [PreserveSig] int ActivateForProtocol(IntPtr appUserModelId, IntPtr itemArray, out uint processId);
}
public static class YtmTestActivation {
    public static uint Launch(string aumid,string args) {
        var instance=Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")));
        try {
            uint pid;
            int hr=((IActivation)instance).ActivateApplication(aumid,args,0,out pid);
            Marshal.ThrowExceptionForHR(hr);
            return pid;
        } finally { Marshal.ReleaseComObject(instance); }
    }
}
'@
function Get-TestPackage {
  Get-AppxPackage -Name $packageName | Where-Object { $_.Publisher -eq $publisher }
}
function Run-Probe($phase, $expectedVersion) {
  $pkg = Get-TestPackage
  if ($null -eq $pkg -or @($pkg).Count -ne 1 -or [version]$pkg.Version -ne [version]$expectedVersion) { throw "Expected package $expectedVersion" }
  $result = Join-Path $work "$phase-result.txt"
  $aumid = $pkg.PackageFamilyName + '!Companion'
  $arguments = '--settings-upgrade-probe ' + $phase + ' "' + $result + '"'
  $probePid = [YtmTestActivation]::Launch($aumid,$arguments)
  $deadline = (Get-Date).AddSeconds(100)
  if ($phase -in @('crash','double-crash','freeze','background-update')) {
    $ready = "$result.ready"
    while (!(Test-Path -LiteralPath $ready) -and !(Test-Path -LiteralPath $result) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 250 }
    if (Test-Path -LiteralPath $result) { throw (Get-Content -LiteralPath $result -Raw) }
    if (!(Test-Path -LiteralPath $ready)) {
      $log = Join-Path $env:LOCALAPPDATA ("Packages\" + $pkg.PackageFamilyName + "\LocalState\CrashRecovery\crash-recovery.log")
      if (Test-Path -LiteralPath $log) { Write-Host (Get-Content -LiteralPath $log -Raw) }
      throw 'Packaged crash probe did not arm'
    }
    $pids = (Get-Content -LiteralPath $ready -Raw).Trim().Split(" ")
    $actualPid = [int]$pids[0]
    $target = Get-Process -Id $actualPid -ErrorAction Stop
    if ($target.Path -ne (Join-Path $pkg.InstallLocation 'YtmCompanion.exe')) { throw 'Crash test target is not the disposable package' }
    Write-Host "PASS: watcher armed against disposable process $actualPid"
    if ($phase -eq 'double-crash') {
      $helperPid = [int]$pids[1]
      $helper = Get-Process -Id $helperPid -ErrorAction Stop
      $root = Join-Path $env:LOCALAPPDATA ("Packages\" + $pkg.PackageFamilyName + "\LocalState\CrashRecovery")
      if (!$helper.Path.StartsWith($root + '\',[StringComparison]::OrdinalIgnoreCase) -or $helper.ProcessName -ne 'YtmRestartHelper') { throw 'Unexpected watcher process' }
      Stop-Process -Id $helperPid -Force -ErrorAction Stop
      if (!$helper.WaitForExit(10000)) { throw 'Watcher did not terminate' }
      Write-Host 'PASS: terminated watcher before companion; only scheduled fallback can recover'
    }
    if ($phase -eq 'background-update') {
      # No companion-requested restart task: Windows replaces the running package.
      Add-AppxPackage -Path (Join-Path $work 'YtmCompanion-0.1.0.3.msix') -ForceApplicationShutdown
      $replacement = Get-TestPackage
      if ($null -eq $replacement -or [version]$replacement.Version -ne [version]'0.1.0.3') { throw 'External package upgrade failed' }
      $expectedVersion = '0.1.0.3'
    } elseif ($phase -ne 'freeze') {
      Stop-Process -Id $actualPid -Force -ErrorAction Stop
    } else { Write-Host 'Leaving the disposable process alive with a stalled heartbeat; only the watchdog may terminate it' }
    $deadline = (Get-Date).AddSeconds(240)
  }
  while (!(Test-Path -LiteralPath $result) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 250 }
  if (!(Test-Path -LiteralPath $result)) {
    $log = Join-Path $env:LOCALAPPDATA ("Packages\" + $pkg.PackageFamilyName + "\LocalState\CrashRecovery\crash-recovery.log")
    if (Test-Path -LiteralPath $log) { Write-Host (Get-Content -LiteralPath $log -Raw) }
    Get-ScheduledTask -TaskName 'YtmRemoteCompanion-Watch-*' -ErrorAction SilentlyContinue | ForEach-Object { Write-Host ($_.TaskName + ' ' + $_.State); Get-ScheduledTaskInfo -InputObject $_ | Format-List LastRunTime,LastTaskResult | Out-String | Write-Host }
    throw "Packaged $phase probe did not report a result"
  }
  $message = Get-Content -LiteralPath $result -Raw
  Write-Host $message
    $expectedPhase = if ($phase -in @("crash","double-crash","freeze","background-update")) { "crash-recovered" } else { $phase }
  if ($message -ne "PASS $expectedPhase $expectedVersion") { throw "Packaged settings $phase failed" }
  $process = Get-Process -Id $probePid -ErrorAction SilentlyContinue
  if ($process -and !$process.WaitForExit(15000)) { throw "Packaged probe failed to exit" }
}
try {
  if (Get-AppxPackage -Name $packageName) { throw 'Refusing to test over an existing companion installation' }
  $key = Join-Path $work 'extension-public.pem'
  node -e "const k=require('node:crypto').generateKeyPairSync('ec',{namedCurve:'prime256v1'});require('node:fs').writeFileSync(process.argv[1],k.publicKey.export({type:'spki',format:'pem'}))" "$key"
  if ($LASTEXITCODE -ne 0) { throw 'Test key generation failed' }
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $publisher -CertStoreLocation Cert:\CurrentUser\My -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddDays(2)
  $cer = Join-Path $work 'test.cer'
  Export-Certificate -Cert $cert -FilePath $cer | Out-Null
  Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
  foreach ($version in @('0.1.0.1','0.1.0.2','0.1.0.3')) {
    & "$PSScriptRoot/package-msix.ps1" -Publisher $publisher -CertificateThumbprint $cert.Thumbprint -Version $version -OutputDirectory $work -ExtensionPublicKeyPath $key -SettingsUpgradeTest
  }
  Add-AppxPackage -Path (Join-Path $work 'YtmCompanion-0.1.0.1.msix')
  $first = Get-TestPackage
  Run-Probe 'seed' '0.1.0.1'
  # Real in-place package upgrade. Do NOT uninstall or reset app data between versions.
  Add-AppxPackage -Path (Join-Path $work 'YtmCompanion-0.1.0.2.msix')
  $second = Get-TestPackage
  if ($first.PackageFamilyName -ne $second.PackageFamilyName -or $first.PackageFullName -eq $second.PackageFullName) { throw 'Package identity/version did not upgrade' }
  # Do not activate the second package from the test harness: only the independent restart task may do so.
  $result = Join-Path $work 'verify-result.txt'
  $deadline = (Get-Date).AddSeconds(120)
  while (!(Test-Path -LiteralPath $result) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 250 }
  if (!(Test-Path -LiteralPath $result)) { throw 'Independent restart task did not activate upgraded package' }
  $message = Get-Content -LiteralPath $result -Raw
  Write-Host $message
  if ($message -ne 'PASS verify 0.1.0.2') { throw 'Automatic restart or settings verification failed' }
  Write-Host 'PASS: independent task activated the upgraded signed MSIX; settings, credentials and recovery succeeded'
  # Launch the disposable installed process and let it exit unexpectedly. Only its watcher can relaunch it.
  # Wait for the previous verification process to exit before activating another probe.
  $deadline = (Get-Date).AddSeconds(20)
  while (@(Get-Process -Name YtmCompanion -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq (Join-Path $second.InstallLocation 'YtmCompanion.exe')}).Count -gt 0) {
    if ((Get-Date) -gt $deadline) { throw 'Previous packaged verification process did not exit' }
    Start-Sleep -Milliseconds 250
  }
  Run-Probe 'crash' '0.1.0.2'
  Start-Sleep -Seconds 3
  Run-Probe 'double-crash' '0.1.0.2'
  Start-Sleep -Seconds 3
  Run-Probe 'normal-exit' '0.1.0.2'
  Start-Sleep -Seconds 3
  if (Get-ScheduledTask -TaskName 'YtmRemoteCompanion-Watch-*' -ErrorAction SilentlyContinue) { throw 'Recovery task remained registered after normal exit' }
  Run-Probe 'repair' '0.1.0.2'
  # New independent scenarios use a fresh retry budget in this disposable package only.
  $budget = Join-Path $env:LOCALAPPDATA ("Packages\" + $second.PackageFamilyName + "\LocalState\CrashRecovery\attempts.txt")
  Remove-Item -LiteralPath $budget -ErrorAction SilentlyContinue
  Run-Probe 'freeze' '0.1.0.2'
  Start-Sleep -Seconds 3
  Run-Probe 'background-update' '0.1.0.2'
  Write-Host 'PASS: watchdog freeze recovery and external package replacement with settings intact'
} finally {
  Get-ScheduledTask -TaskName "YtmRemoteCompanion-Watch-*" -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false -ErrorAction SilentlyContinue
  Get-TestPackage | ForEach-Object { Remove-AppxPackage -Package $_.PackageFullName -ErrorAction SilentlyContinue }
  if ($cert) {
    Remove-Item -LiteralPath "Cert:\LocalMachine\TrustedPeople\$($cert.Thumbprint)" -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($cert.Thumbprint)" -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
