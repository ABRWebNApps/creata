/** Applies the stored theme before first paint (no flash of the wrong theme).
 *  Loaded from <head> as a same-origin script so the production CSP
 *  (script-src 'self') allows it. Default follows the system preference. */
(function () {
  try {
    var stored = localStorage.getItem("creata_theme");
    var dark =
      stored === "dark" ||
      ((stored === null || stored === "system") &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    if (dark) document.documentElement.classList.add("dark");
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
  } catch (e) {
    /* no storage: fall through to the CSS default */
  }
})();
