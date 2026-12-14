$ErrorActionPreference = 'Stop'
$url = 'http://127.0.0.1:3000/'
$projectDir = 'C:\Users\Utilisateur\Documents\Codex\2026-10-25\referenced-chatgpt-conversation-this-is-an-4\work\Entreprises'
$serverPath = Join-Path $projectDir 'server.js'
$dataDir = Join-Path $projectDir 'data'
$companiesPath = Join-Path $dataDir 'companies.json'
$mutex = New-Object System.Threading.Mutex($false, 'Local\VotrIAProspectionLauncher')
$acquired = $false

function Test-VotrIAServer {
    try {
        $config = Invoke-RestMethod -Uri ($url + 'api/config') -TimeoutSec 2 -ErrorAction Stop
        $page = Invoke-WebRequest -Uri $url -TimeoutSec 2 -UseBasicParsing -ErrorAction Stop
        return ($null -ne $config.apifyReady -and
                $null -ne $config.maxRunUsd -and
                $null -ne $config.tokenSource -and
                $page.StatusCode -eq 200 -and
                $page.Content.Contains('enrichment-ui.js') -and
                $page.Content.Contains('nixSummary'))
    } catch {
        return $false
    }
}

function Test-PortOccupied {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $pending = $client.BeginConnect('127.0.0.1', 3000, $null, $null)
        if (-not $pending.AsyncWaitHandle.WaitOne(1000)) { return $false }
        $client.EndConnect($pending)
        return $true
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

try {
    $acquired = $mutex.WaitOne(30000)
    if (-not $acquired) { throw 'Le démarrage est déjà en cours. Réessayez dans quelques secondes.' }
    if (-not (Test-Path -LiteralPath $serverPath -PathType Leaf)) {
        throw "Serveur introuvable : $serverPath"
    }
    if (-not (Test-Path -LiteralPath $companiesPath -PathType Leaf)) {
        throw "Liste des entreprises introuvable : $companiesPath"
    }

    if (Test-VotrIAServer) {
        # The existing application is ready; open it without starting another Node process.
    } elseif (Test-PortOccupied) {
        throw 'Le port 3000 est occupe par une autre application. Aucun nouveau serveur ne sera lance.'
    } else {
        $node = Get-Command node.exe -ErrorAction Stop
        $startInfo = New-Object System.Diagnostics.ProcessStartInfo
        $startInfo.FileName = $node.Source
        $startInfo.Arguments = '"' + $serverPath + '"'
        $startInfo.WorkingDirectory = $projectDir
        $startInfo.UseShellExecute = $false
        $startInfo.CreateNoWindow = $true
        $startInfo.EnvironmentVariables['PORT'] = '3000'
        $startInfo.EnvironmentVariables['NIX_DATA_DIR'] = $dataDir
        $server = [System.Diagnostics.Process]::Start($startInfo)
        $ready = $false
        for ($attempt = 0; $attempt -lt 80; $attempt++) {
            Start-Sleep -Milliseconds 250
            if (Test-VotrIAServer) { $ready = $true; break }
            if ($server.HasExited) { break }
        }
        if (-not $ready) {
            throw 'Le serveur VotrIA ne repond pas sur le port 3000. Verifiez le projet et Node.js.'
        }
    }

    Start-Process -FilePath $url
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show(
        $_.Exception.Message,
        'VotrIA Prospection',
        [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Error
    )
} finally {
    if ($acquired) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
