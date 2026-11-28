"use client";

import { useCallback, useEffect, useState } from "react";
import { Moon, Sun, Monitor } from "lucide-react";

export const THEME_STORAGE_KEY = "creata_theme";

type Theme = "light" | "dark" | "system";

function systemPrefersDark() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function apply(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && systemPrefersDark());
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

/**
 * Dark mode toggle (fix list item 1).
 * Default is the system preference; an explicit choice is stored in localStorage
 * and wins from then on. The class is applied to <html> before paint by the
 * inline script in app/layout.tsx so there is no flash of the wrong theme.
 */
export default function ThemeToggle() {
  // Starts as "system": the no-flash script already applied the right class, so
  // the icon is corrected in the effect below rather than during render (which
  // would produce a hydration mismatch).
  const [theme, setTheme] = useState<Theme>("system");
  const [prefersDark, setPrefersDark] = useState(false);

  useEffect(() => {
    let stored: Theme = "system";
    try {
      const raw = localStorage.getItem(THEME_STORAGE_KEY);
      if (raw === "light" || raw === "dark" || raw === "system") stored = raw;
    } catch {
      // localStorage unavailable (private mode) - keep following the system
    }
    setTheme(stored);
    setPrefersDark(systemPrefersDark());

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      setPrefersDark(media.matches);
      // A user with no explicit choice follows the system live.
      setTheme((current) => (current === "system" ? "system" : current));
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const cycle = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === "system" ? "dark" : current === "dark" ? "light" : "system";
      apply(next);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // ignore storage failures
      }
      return next;
    });
  }, []);

  const isDark = theme === "dark" || (theme === "system" && prefersDark);
  const label = theme === "system" ? `Theme: system (${isDark ? "dark" : "light"})` : `Theme: ${theme}`;
  const Icon = theme === "system" ? Monitor : isDark ? Moon : Sun;

  return (
    <button
      type="button"
      onClick={cycle}
      title={`${label}. Click to change.`}
      aria-label={`${label}. Click to change theme.`}
      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}
