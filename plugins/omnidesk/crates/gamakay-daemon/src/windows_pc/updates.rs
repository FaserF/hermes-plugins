//! Windows Update inspection, OmniDesk self-update, and host hardware identity probes.

use super::*;

/// Individual pending Windows Update details.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowsUpdateItem {
    pub title: String,
    pub kb: String,
    pub url: String,
    pub description: String,
    pub categories: String,
    pub size_mb: f64,
}

/// Windows Update status report.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowsUpdateStatus {
    pub current_build: String,
    pub pending_updates_count: usize,
    pub pending_kb_titles: Vec<String>,
    pub latest_title: String,
    pub primary_url: String,
    pub markdown_changelog: String,
    pub update_available: bool,
    pub updates: Vec<WindowsUpdateItem>,
}

// ---------------------------------------------------------------------------
// Windows Update Inspection
// ---------------------------------------------------------------------------

/// Check pending Windows updates via PowerShell `Microsoft.Update.Session`.
pub fn check_windows_updates() -> WindowsUpdateStatus {
    let current_build = get_windows_version_string();
    let script = r#"
        try {
            $session = New-Object -ComObject Microsoft.Update.Session
            $searcher = $session.CreateUpdateSearcher()
            $result = $searcher.Search("IsInstalled=0 and Type='Software' and IsHidden=0")
            $list = @()
            foreach ($u in $result.Updates) {
                $kb = if ($u.KBArticleIDs.Count -gt 0) { "KB" + $u.KBArticleIDs[0] } else { "" }
                $url = if ($u.MoreInfoUrls.Count -gt 0) { $u.MoreInfoUrls[0] } else {
                    if ($kb) { "https://support.microsoft.com/help/" + $u.KBArticleIDs[0] } else { "https://support.microsoft.com/en-us/windows" }
                }
                $cats = ($u.Categories | ForEach-Object { $_.Name }) -join ", "
                $list += [PSCustomObject]@{
                    title = $u.Title
                    kb = $kb
                    url = $url
                    description = $u.Description
                    categories = $cats
                    size_mb = [math]::Round($u.MaxDownloadSize / 1MB, 1)
                }
            }
            if ($list.Count -eq 0) {
                Write-Output "[]"
            } else {
                $json = $list | ConvertTo-Json -Compress
                if ($list.Count -eq 1) {
                    Write-Output "[$json]"
                } else {
                    Write-Output $json
                }
            }
        } catch {
            Write-Output "[]"
        }
    "#;

    let output = hidden_command("powershell")
        .args(["-NoProfile", "-Command", script])
        .output();

    let mut updates: Vec<WindowsUpdateItem> = Vec::new();
    if let Ok(out) = output {
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !text.is_empty()
            && let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&text)
        {
            if let Some(arr) = parsed.as_array() {
                for v in arr {
                    if let Ok(item) = serde_json::from_value::<WindowsUpdateItem>(v.clone()) {
                        updates.push(item);
                    }
                }
            } else if let Ok(item) = serde_json::from_value::<WindowsUpdateItem>(parsed) {
                updates.push(item);
            }
        }
    }

    let count = updates.len();
    let pending_kb_titles: Vec<String> = updates.iter().map(|u| u.title.clone()).collect();

    let (latest_title, primary_url, markdown_changelog) = if count == 0 {
        (
            current_build.clone(),
            "https://support.microsoft.com/en-us/windows".to_string(),
            format!(
                "### ✅ System auf dem neuesten Stand\n\nKeine ausstehenden Windows 11 Updates.\n\n*Windows Build:* `{}`",
                current_build
            ),
        )
    } else {
        let first = &updates[0];
        let title_ver = if !first.kb.is_empty() {
            if count == 1 {
                format!("{} ({})", first.kb, first.title)
            } else {
                format!("{} Updates (u. a. {})", count, first.kb)
            }
        } else {
            first.title.clone()
        };

        let dyn_url = if !first.url.is_empty() {
            first.url.clone()
        } else {
            "https://support.microsoft.com/en-us/windows".to_string()
        };

        let mut changelog = format!("### 🚀 Windows 11 Updates verfügbar ({})\n\n", count);
        for item in &updates {
            let link = if !item.kb.is_empty() {
                format!("[**{}**]({}) — ", item.kb, item.url)
            } else if !item.url.is_empty()
                && item.url != "https://support.microsoft.com/en-us/windows"
            {
                format!("[**Link**]({}) — ", item.url)
            } else {
                String::new()
            };
            changelog.push_str(&format!("- {}{}\n", link, item.title));
            let mut meta = Vec::new();
            if !item.categories.is_empty() {
                meta.push(format!("*Kategorie:* {}", item.categories));
            }
            if item.size_mb > 0.0 {
                meta.push(format!("*Größe:* {:.1} MB", item.size_mb));
            }
            if !meta.is_empty() {
                changelog.push_str(&format!("  {}\n", meta.join(" | ")));
            }
            if !item.description.is_empty() {
                let desc = item
                    .description
                    .lines()
                    .next()
                    .unwrap_or(&item.description)
                    .trim();
                changelog.push_str(&format!("  > {}\n", desc));
            }
            changelog.push('\n');
        }
        changelog.push_str(&format!(
            "---\n*Installiertes Windows Build:* `{}`",
            current_build
        ));

        (title_ver, dyn_url, changelog)
    };

    WindowsUpdateStatus {
        current_build,
        pending_updates_count: count,
        pending_kb_titles,
        latest_title,
        primary_url,
        markdown_changelog,
        update_available: count > 0,
        updates,
    }
}

/// Trigger installation of pending Windows updates in the background.
pub fn trigger_windows_update_install() -> bool {
    info!("Triggering Windows Update installation via background PowerShell and USO process");
    let script = r#"
        $ErrorActionPreference = 'SilentlyContinue'
        # 1. Update Defender signatures if pending
        Update-MpSignature
        # 2. Trigger Windows Update Orchestrator download and install
        Start-Process -FilePath "usoclient.exe" -ArgumentList "StartInteractiveScan" -NoNewWindow
        Start-Process -FilePath "usoclient.exe" -ArgumentList "StartDownload" -NoNewWindow
        Start-Process -FilePath "usoclient.exe" -ArgumentList "StartInstall" -NoNewWindow
        # 3. Attempt COM download and install if elevated
        try {
            $session = New-Object -ComObject Microsoft.Update.Session
            $searcher = $session.CreateUpdateSearcher()
            $result = $searcher.Search("IsInstalled=0 and Type='Software' and IsHidden=0")
            if ($result.Updates.Count -gt 0) {
                foreach ($u in $result.Updates) {
                    if (-not $u.EulaAccepted) { $u.AcceptEula() }
                }
                $downloader = $session.CreateUpdateDownloader()
                $downloader.Updates = $result.Updates
                $downloader.Download()
                $installer = $session.CreateUpdateInstaller()
                $installer.Updates = $result.Updates
                $installer.Install()
            }
        } catch {}
    "#;
    hidden_command("powershell")
        .args(["-NoProfile", "-Command", script])
        .spawn()
        .is_ok()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OmniDeskUpdateStatus {
    pub installed_version: String,
    pub latest_version: String,
    pub channel: String,
    pub update_available: bool,
    pub release_url: String,
    pub release_summary: String,
    pub setup_download_url: Option<String>,
}

/// Query GitHub releases API for latest OmniDesk version according to selected release channel.
pub fn check_omnidesk_updates(channel: &str) -> OmniDeskUpdateStatus {
    let installed_version = env!("CARGO_PKG_VERSION").to_string();
    let ps_script = format!(
        r#"
        $ErrorActionPreference = 'SilentlyContinue'
        $releases = $null
        if (Get-Command gh -ErrorAction SilentlyContinue) {{
            try {{
                $ghRaw = & gh release list --repo FaserF/OmniDesk --json tagName,name,isPrerelease,isLatest 2>$null
                if ($ghRaw) {{ $releases = $ghRaw | ConvertFrom-Json }}
            }} catch {{}}
        }}
        if (-not $releases) {{
            try {{
                [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
                $headers = @{{ 'User-Agent' = 'OmniDesk-Suite' }}
                if ($env:GITHUB_TOKEN) {{ $headers['Authorization'] = 'Bearer ' + $env:GITHUB_TOKEN }}
                elseif ($env:GH_TOKEN) {{ $headers['Authorization'] = 'Bearer ' + $env:GH_TOKEN }}
                $releases = Invoke-RestMethod -Uri 'https://api.github.com/repos/FaserF/OmniDesk/releases' -Headers $headers -TimeoutSec 4
            }} catch {{}}
        }}
        if (-not $releases) {{ exit 0 }}
        $chan = '{channel}'
        $matched = $null
        foreach ($r in $releases) {{
            $isPre = if ($null -ne $r.isPrerelease) {{ $r.isPrerelease }} else {{ $r.prerelease }}
            if ($chan -eq 'stable' -and $isPre) {{ continue }}
            $matched = $r
            break
        }}
        if (-not $matched) {{ $matched = $releases[0] }}
        $tag = if ($matched.tagName) {{ $matched.tagName }} else {{ $matched.tag_name }}
        $name = $matched.name
        $url = 'https://github.com/FaserF/OmniDesk/releases/tag/' + $tag
        $setup = 'https://github.com/FaserF/OmniDesk/releases/download/' + $tag + '/OmniDesk-v0.1.0-Setup.exe'
        $obj = @{{
            tag = $tag
            name = $name
            download_url = $setup
            url = $url
        }}
        $obj | ConvertTo-Json -Compress
        "#
    );

    let output = hidden_command("powershell")
        .args(["-NoProfile", "-Command", &ps_script])
        .output();

    if let Ok(out) = output {
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
            let tag = v.get("tag").and_then(|s| s.as_str()).unwrap_or("v0.1.0-b0");
            let clean_ver = tag.trim_start_matches('v').to_string();
            let setup_url = v
                .get("download_url")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string());
            let html_url = v
                .get("url")
                .and_then(|s| s.as_str())
                .unwrap_or("https://github.com/FaserF/OmniDesk/releases")
                .to_string();
            let summary = v
                .get("name")
                .and_then(|s| s.as_str())
                .unwrap_or("OmniDesk Release")
                .to_string();

            let update_available = clean_ver != installed_version && clean_ver != "0.1.0";

            return OmniDeskUpdateStatus {
                installed_version,
                latest_version: clean_ver,
                channel: channel.to_string(),
                update_available,
                release_url: html_url,
                release_summary: summary,
                setup_download_url: setup_url,
            };
        }
    }

    OmniDeskUpdateStatus {
        installed_version: installed_version.clone(),
        latest_version: installed_version,
        channel: channel.to_string(),
        update_available: false,
        release_url: "https://github.com/FaserF/OmniDesk/releases".to_string(),
        release_summary: "OmniDesk Suite is up to date".to_string(),
        setup_download_url: None,
    }
}

/// Download latest OmniDesk installer from GitHub and execute silent upgrade in background.
pub fn trigger_omnidesk_self_update(download_url: &str) -> bool {
    let url = download_url.to_string();
    let script = format!(
        r#"
        $installer = Join-Path $env:TEMP 'OmniDesk-Latest-Setup.exe'
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri '{url}' -OutFile $installer -UseBasicParsing
        if (Test-Path $installer) {{
            Start-Process -FilePath $installer -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART'
        }}
        "#
    );
    hidden_command("powershell")
        .args(["-NoProfile", "-Command", &script])
        .spawn()
        .is_ok()
}

/// Query the Windows Registry for the BIOS/motherboard system manufacturer.
pub fn detect_system_manufacturer() -> String {
    if let Ok(output) = hidden_command("powershell")
        .args(["-NoProfile", "-Command", "(Get-ItemProperty 'HKLM:\\HARDWARE\\DESCRIPTION\\System\\BIOS' -ErrorAction SilentlyContinue).SystemManufacturer"])
        .output()
    {
        let s = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !s.is_empty() {
            return s;
        }
    }
    String::from("Microsoft / Windows PC")
}

/// Query the Windows Registry for the system model and CPU description.
pub fn detect_system_model() -> String {
    let mut model = String::new();
    if let Ok(output) = hidden_command("powershell")
        .args(["-NoProfile", "-Command", "(Get-ItemProperty 'HKLM:\\HARDWARE\\DESCRIPTION\\System\\BIOS' -ErrorAction SilentlyContinue).SystemProductName"])
        .output()
    {
        let s = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !s.is_empty() {
            model = s;
        }
    }
    if let Ok(output) = hidden_command("powershell")
        .args(["-NoProfile", "-Command", "(Get-ItemProperty 'HKLM:\\HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0' -ErrorAction SilentlyContinue).ProcessorNameString"])
        .output()
    {
        let cpu = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !cpu.is_empty() {
            if model.is_empty() {
                model = cpu;
            } else {
                model = format!("{} ({})", model, cpu);
            }
        }
    }
    if model.is_empty() {
        String::from("Windows 11 Workstation")
    } else {
        model
    }
}

/// Query active physical network interfaces to auto-detect the primary MAC address.
pub fn detect_primary_mac_address() -> Option<String> {
    if let Ok(output) = hidden_command("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -and -not $_.Virtual } | Select-Object -ExpandProperty MacAddress -First 1",
        ])
        .output()
    {
        let s = String::from_utf8_lossy(&output.stdout)
            .trim()
            .to_lowercase()
            .replace('-', ":");
        if s.len() == 17 {
            return Some(s);
        }
    }
    None
}
