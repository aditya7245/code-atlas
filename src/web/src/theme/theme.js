/**
 * Theme Management for CodeAtlas
 *
 * Handles dark/light theme switching with persistence and system preference detection.
 * Follows the monochrome slate palette from AGENTS.md Section 2.1.
 */

const THEME_KEY = "codeatlas-theme";
const THEME_ATTR = "data-theme";

/**
 * Get the initial theme preference.
 * Priority: localStorage > system preference > dark (default)
 */
function getInitialTheme() {
  // Check localStorage
  const stored = localStorage.getItem(THEME_KEY);
  if (stored === "dark" || stored === "light") {
    return stored;
  }

  // Check system preference
  if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }

  return "dark"; // Default to dark per AGENTS.md
}

/**
 * Apply theme to document
 */
function applyTheme(theme) {
  document.documentElement.setAttribute(THEME_ATTR, theme);
  localStorage.setItem(THEME_KEY, theme);
}

/**
 * Initialize theme on page load
 */
export function initializeTheme() {
  const theme = getInitialTheme();
  applyTheme(theme);

  // Listen for system theme changes (only if user hasn't set a preference)
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  mediaQuery.addEventListener("change", (event) => {
    const stored = localStorage.getItem(THEME_KEY);
    if (!stored) {
      const newTheme = event.matches ? "dark" : "light";
      applyTheme(newTheme);
      updateThemeIcons(newTheme);
    }
  });

  return theme;
}

/**
 * Toggle between dark and light themes
 */
export function toggleTheme() {
  const current = document.documentElement.getAttribute(THEME_ATTR);
  const next = current === "dark" ? "light" : "dark";
  applyTheme(next);
  updateThemeIcons(next);
  return next;
}

/**
 * Update theme toggle button icons
 */
function updateThemeIcons(theme) {
  const sunIcon = document.querySelector(".icon-sun");
  const moonIcon = document.querySelector(".icon-moon");
  if (sunIcon && moonIcon) {
    sunIcon.style.display = theme === "dark" ? "none" : "block";
    moonIcon.style.display = theme === "dark" ? "block" : "none";
  }
}

/**
 * Get current theme
 */
export function getCurrentTheme() {
  return document.documentElement.getAttribute(THEME_ATTR) || "dark";
}