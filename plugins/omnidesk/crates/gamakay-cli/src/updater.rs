//! GitHub release checker and silent self-updater for `gamakay-cli`.

use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use anyhow::{Context, Result, bail};

#[cfg(windows)]
use crate::installer::CREATE_NO_WINDOW;

pub(crate) fn handle_update(channel: &str, check: bool, silent: bool) -> Result<()> {
    let installed_version = env!("CARGO_PKG_VERSION");
    if !silent {
        println!("=== OmniDesk Software Updater ===");
        println!("Installed Version: v{installed_version}");
        println!("Release Channel:   {channel}");
        println!("Querying GitHub release API...");
    }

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
                $headers = @{{ 'User-Agent' = 'OmniDesk-CLI' }}
                if ($env:GITHUB_TOKEN) {{ $headers['Authorization'] = 'Bearer ' + $env:GITHUB_TOKEN }}
                elseif ($env:GH_TOKEN) {{ $headers['Authorization'] = 'Bearer ' + $env:GH_TOKEN }}
                $releases = Invoke-RestMethod -Uri 'https://api.github.com/repos/FaserF/OmniDesk/releases' -Headers $headers -TimeoutSec 4
            }} catch {{}}
        }}
        if (-not $releases) {{ exit 1 }}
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

    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-Command", &ps_script]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let output = cmd.output().context("Failed to run update check query")?;

    let stdout_str = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if stdout_str.is_empty() {
        bail!("Could not fetch release metadata from GitHub repository FaserF/OmniDesk.");
    }

    let val: serde_json::Value =
        serde_json::from_str(&stdout_str).context("Failed to parse GitHub release response")?;
    let tag = val
        .get("tag")
        .and_then(|s| s.as_str())
        .unwrap_or("v0.1.0-b0");
    let clean_tag = tag.trim_start_matches('v');
    let title = val.get("name").and_then(|s| s.as_str()).unwrap_or(tag);
    let html_url = val
        .get("url")
        .and_then(|s| s.as_str())
        .unwrap_or("https://github.com/FaserF/OmniDesk/releases");
    let download_url = val.get("download_url").and_then(|s| s.as_str());

    if !silent {
        println!("Latest Available:  {tag} ({title})");
        println!("Release Notes:     {html_url}");
    }

    let is_update_needed = clean_tag != installed_version && clean_tag != "0.1.0";
    if !is_update_needed {
        if !silent {
            println!("\nOmniDesk is already up to date! (v{installed_version})");
        }
        return Ok(());
    }

    if check {
        println!("\nUpdate available: v{installed_version} -> {tag}");
        println!("Run `omnidesk-cli update` without `--check` to download and apply.");
        return Ok(());
    }

    let setup_url =
        download_url.context("No Windows Inno Setup executable asset found in release")?;
    if !silent {
        println!("\nDownloading installer from {setup_url}...");
    }

    let dl_script = format!(
        r#"
        $installer = Join-Path $env:TEMP 'OmniDesk-Latest-Setup.exe'
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri '{setup_url}' -OutFile $installer -UseBasicParsing
        if (Test-Path $installer) {{
            Write-Output 'OK'
            Start-Process -FilePath $installer -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait
        }} else {{
            Write-Error 'Download failed'
        }}
        "#
    );

    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-Command", &dl_script]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let res = cmd.output().context("Failed to execute update installer")?;

    if !res.status.success() {
        bail!(
            "Update installation failed: {}",
            String::from_utf8_lossy(&res.stderr)
        );
    }

    if !silent {
        println!("Update applied successfully! Services have been upgraded to {tag}.");
    }

    Ok(())
}
