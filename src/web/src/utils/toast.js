/**
 * Toast Notifications for CodeAtlas
 *
 * Non-blocking notifications for success, error, warning, and info messages.
 */

const TOAST_CONTAINER_ID = "toast-container";
const DEFAULT_DURATION = 4000;

/**
 * Show a toast notification
 */
export function showToast(type, title, message, duration = DEFAULT_DURATION) {
  const container = document.getElementById(TOAST_CONTAINER_ID);
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.setAttribute("role", "alert");
  toast.setAttribute("aria-live", "polite");

  const icon = getIcon(type);

  toast.innerHTML = `
    ${icon}
    <div class="toast-content">
      <div class="toast-title">${escapeHtml(title)}</div>
      <div class="toast-message">${escapeHtml(message)}</div>
    </div>
    <button class="toast-close" aria-label="Dismiss">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><path d="M18 6L6 18M6 6l12 12"/></svg>
    </button>
  `;

  // Close button
  toast.querySelector(".toast-close").addEventListener("click", () => removeToast(toast));

  // Auto-remove
  const timeoutId = setTimeout(() => removeToast(toast), duration);

  // Pause on hover
  toast.addEventListener("mouseenter", () => clearTimeout(timeoutId));
  toast.addEventListener("mouseleave", () => {
    const remaining = Math.min(duration, 1000);
    setTimeout(() => removeToast(toast), remaining);
  });

  container.appendChild(toast);

  // Trigger animation
  requestAnimationFrame(() => {
    toast.style.animation = "toast-in var(--transition-normal) ease-out";
  });

  return toast;
}

/**
 * Remove a toast with animation
 */
function removeToast(toast) {
  if (toast.classList.contains("removing")) return;
  toast.classList.add("removing");
  toast.addEventListener("animationend", () => toast.remove());
}

/**
 * Get SVG icon for toast type
 */
function getIcon(type) {
  const icons = {
    error: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>',
    warning: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
    success: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    info: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
  };
  return icons[type] || icons.info;
}

/**
 * Convenience methods
 */
export const toast = {
  error: (title, message, duration) => showToast("error", title, message, duration),
  warning: (title, message, duration) => showToast("warning", title, message, duration),
  success: (title, message, duration) => showToast("success", title, message, duration),
  info: (title, message, duration) => showToast("info", title, message, duration),
};

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}