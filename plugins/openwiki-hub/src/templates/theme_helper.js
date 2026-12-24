export const THEME_INIT_SCRIPT = `(function() {
  var allowed = { light: 1, dark: 1, oled: 1 };
  var params = new URLSearchParams(window.location.search);
  var requested = (params.get("theme") || "").toLowerCase();
  var stored = "";
  try { stored = (localStorage.getItem("openwiki-theme") || "").toLowerCase(); } catch (e) {}
  var mode = allowed[requested] ? requested : (allowed[stored] ? stored : "dark");
  var root = document.documentElement;
  if (mode === "oled") {
    root.setAttribute("data-faserf-theme", "dark");
    root.setAttribute("data-faserf-oled", "");
  } else {
    root.setAttribute("data-faserf-theme", mode);
    root.removeAttribute("data-faserf-oled");
  }
  root.dataset.openwikiTheme = mode;
})();`;

export const THEME_CYCLE_SCRIPT = `window.cycleOpenWikiTheme = function() {
  var order = ["dark", "oled", "light"];
  var root = document.documentElement;
  var current = root.dataset.openwikiTheme || "dark";
  var next = order[(order.indexOf(current) + 1) % order.length];
  if (next === "oled") {
    root.setAttribute("data-faserf-theme", "dark");
    root.setAttribute("data-faserf-oled", "");
  } else {
    root.setAttribute("data-faserf-theme", next);
    root.removeAttribute("data-faserf-oled");
  }
  root.dataset.openwikiTheme = next;
  try { localStorage.setItem("openwiki-theme", next); } catch (e) {}
  var btn = document.getElementById("theme") || document.getElementById("themeToggle");
  if (btn) {
    btn.setAttribute("aria-label", "Theme: " + next + " (click to switch)");
    btn.setAttribute("title", "Theme: " + next);
  }
};`;
