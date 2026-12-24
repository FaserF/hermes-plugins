export const INDEX_SCRIPT = `    function navigateRepo() {
      const input = document.getElementById("repoInput");
      let val = (input ? input.value : "").trim();
      if (!val) return;
      val = val.replace(/^https?:\\/\\//i, "").replace(/^github\\.com\\//i, "").replace(/\\.git$/i, "").replace(/\\/+$/, "");
      window.location.href = "/github.com/" + val;
    }

    window.quickNav = function(repo) {
      if (!repo) return;
      const cleanRepo = repo.replace(/^https?:\\/\\//i, "").replace(/^github\\.com\\//i, "").replace(/\\.git$/i, "").replace(/\\/+$/, "");
      window.location.href = "/github.com/" + cleanRepo;
    };

    const form = document.getElementById("searchForm");
    if (form) {
      form.onsubmit = function(e) {
        if (e && e.preventDefault) e.preventDefault();
        navigateRepo();
        return false;
      };
    }

    const input = document.getElementById("repoInput");
    if (input) {
      input.addEventListener("keydown", function(e) {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          navigateRepo();
        }
      });
    }

    let currentBotUsername = "";
    let cachedOidcConfig = null;

    async function fetchOidcConfig() {
      if (cachedOidcConfig) return cachedOidcConfig;
      try {
        const res = await fetch("/api/auth/oidc/config");
        if (res.ok) cachedOidcConfig = await res.json();
      } catch {}
      return cachedOidcConfig || { oidc_providers: [], telegram_legacy_widget_enabled: false };
    }

    window.openLoginModal = async function() {
      const modal = document.getElementById("loginModal");
      if (modal) modal.classList.add("open");
      const cfg = await fetchOidcConfig();
      const container = document.getElementById("telegramWidgetWrap");
      if (container) {
        container.innerHTML = "";
        const providers = Array.isArray(cfg.oidc_providers) ? cfg.oidc_providers : [];
        for (const p of providers) {
          const btn = document.createElement("a");
          btn.href = p.login_path;
          btn.textContent = p.name || p.id;
          btn.style.cssText = "display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;padding:12px 16px;margin-bottom:8px;border-radius:var(--faserf-radius-sm);text-align:center;font-weight:700;text-decoration:none;background:" + (p.id === "telegram" ? "var(--faserf-accent)" : "var(--faserf-surface-3)") + ";color:" + (p.id === "telegram" ? "var(--faserf-on-accent)" : "var(--faserf-text)") + ";";
          container.appendChild(btn);
        }
        if (cfg.telegram_legacy_widget_enabled && currentBotUsername) {
          const script = document.createElement("script");
          script.src = "https://telegram.org/js/telegram-widget.js?22";
          script.setAttribute("data-telegram-login", currentBotUsername);
          script.setAttribute("data-size", "large");
          script.setAttribute("data-radius", "10");
          script.setAttribute("data-auth-url", "/api/auth/telegram");
          script.setAttribute("data-request-access", "write");
          script.async = true;
          container.appendChild(script);
        }
      }
      const directBtn = document.getElementById("jarvisHubDirectLogin");
      if (directBtn) {
        const returnUrl = encodeURIComponent(window.location.href);
        const hubBase = (window.__OPENWIKI_HUB_URL__ || window.location.origin).replace(/\\/+$/, "");
        directBtn.href = hubBase + "/api/auth/oidc/telegram/login?redirect=" + returnUrl;
        if (Array.isArray(cfg.oidc_providers) && cfg.oidc_providers.length > 0) {
          directBtn.style.display = "none";
        }
      }
    };

    (async function maybeAutoTelegramSso() {
      const params = new URLSearchParams(window.location.search);
      const skip = params.has("logout") || params.has("choose") || params.has("oidc_error") || params.has("token") || sessionStorage.getItem("tg_auto_sso_attempted") === "1";
      if (skip) return;
      try {
        const meRes = await fetch("/api/auth/me");
        if (meRes.ok) {
          const me = await meRes.json();
          if (me && me.authenticated) return;
        }
        const cfg = await fetchOidcConfig();
        if (cfg && cfg.telegram_auto_sso && cfg.telegram_oidc_enabled) {
          sessionStorage.setItem("tg_auto_sso_attempted", "1");
          window.location.href = "/api/auth/oidc/telegram/login";
        }
      } catch {}
    })();

    window.closeLoginModal = function() {
      const modal = document.getElementById("loginModal");
      if (modal) modal.classList.remove("open");
    };

    window.addEventListener("click", function(e) {
      const modal = document.getElementById("loginModal");
      if (e.target === modal) closeLoginModal();
    });

    async function loadRepos() {
      const authBadge = document.getElementById("auth-status");
      const authDot = document.getElementById("auth-dot");
      const authLabel = document.getElementById("auth-label");
      const authActions = document.getElementById("auth-actions");
      const grid = document.getElementById("repoGrid");
      const quickJump = document.getElementById("quickJumpChips");

      try {
        const res = await fetch("/api/repos");
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();

        if (data && data.botUsername) currentBotUsername = data.botUsername;

        if (data && data.authenticated) {
          const profile = data.profile || {};
          const roleTitle = profile.role === "owner" ? "Owner" : (profile.role === "operator" ? "Operator" : "Member");
          const name = profile.first_name || "User " + String(data.user).slice(-4);
          
          if (authLabel) authLabel.textContent = name + " (" + roleTitle + " · Full Access)";
          if (authDot) authDot.className = "auth-dot online";
          if (authBadge) {
            authBadge.style.borderColor = "var(--faserf-ok)";
            authBadge.style.color = "var(--faserf-ok)";
          }
          if (authActions) {
            authActions.innerHTML = '<a href="/api/auth/logout" class="btn-logout" title="Sign out">Sign out</a>';
          }
        } else {
          if (authLabel) authLabel.textContent = "Guest Mode (Whitelisted Repos)";
          if (authDot) authDot.className = "auth-dot";
          if (authBadge) {
            authBadge.style.borderColor = "var(--border-subtle)";
            authBadge.style.color = "var(--text-secondary)";
          }
          if (authActions) {
            authActions.innerHTML = '<button onclick="openLoginModal()" class="btn-login"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z"/></svg><span class="btn-login-full">Login via Jarvis Hub</span><span class="btn-login-short">Login</span></button>';
          }
        }

        // Dynamically build Quick Jump chips from indexed and popular repos
        const reposList = (data && Array.isArray(data.repos)) ? data.repos : [];
        if (quickJump) {
          if (reposList.length > 0) {
            const chipsHtml = reposList.slice(0, 5).map(function(r) {
              return '<button type="button" class="chip" data-repo="' + r.repo + '" onclick="quickNav(this.dataset.repo)">' + r.repo + '</button>';
            }).join("");
            quickJump.innerHTML = '<span>Quick jump:</span>' + chipsHtml;
          } else {
            quickJump.innerHTML = '<span>Quick jump:</span><button type="button" class="chip" data-repo="FaserF/ShieldDNS" onclick="quickNav(this.dataset.repo)">FaserF/ShieldDNS</button>';
          }
        }

        if (!grid) return;

        if (reposList.length === 0) {
          grid.innerHTML = '<div class="grid-placeholder">No repositories indexed yet. Enter any GitHub repository above to trigger autonomous architecture mapping!</div>';
          return;
        }

        grid.innerHTML = reposList.map(function(r) {
          const statusBadge = r.status === "generating" 
            ? '<span style="color:var(--faserf-warn);font-weight:600;font-size:11px;">● Synthesizing...</span>'
            : (r.status === "error"
              ? '<span style="color:var(--faserf-err);font-weight:600;font-size:11px;">● Needs Sync</span>'
              : '<span style="color:var(--faserf-ok);font-weight:600;font-size:11px;">● Ready</span>');
          return '<a class="repo-card" href="/github.com/' + r.repo + '">' +
            '<div>' +
              '<div class="repo-card-head">' +
                '<div class="repo-card-name">' + r.repo + '</div>' +
                statusBadge +
              '</div>' +
              '<div class="repo-card-desc">Living architecture documentation, force-directed topological knowledge graph, and code claims.</div>' +
            '</div>' +
            '<div class="repo-card-footer">' +
              '<span>' + (r.pages_count || 0) + ' Architecture Pages</span>' +
              '<span>' + new Date(r.last_indexed_at || r.created_at || Date.now()).toLocaleDateString() + '</span>' +
            '</div>' +
          '</a>';
        }).join("");
      } catch (e) {
        console.warn("Could not load repo index:", e);
        if (authLabel) authLabel.textContent = "Guest Mode (Whitelisted Repos)";
        if (quickJump) {
          quickJump.innerHTML = '<span>Quick jump:</span><button type="button" class="chip" data-repo="FaserF/ShieldDNS" onclick="quickNav(this.dataset.repo)">FaserF/ShieldDNS</button>';
        }
        if (grid) {
          grid.innerHTML = '<div class="grid-placeholder">Explore available repositories above or enter a GitHub repository URL.</div>';
        }
      }
    }
    loadRepos();`;
