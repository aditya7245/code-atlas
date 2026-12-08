/**
 * Navigation for CodeAtlas
 *
 * Handles mobile sidebar/inspector toggles and keyboard navigation.
 */

let sidebarOverlay = null;
let inspectorOverlay = null;

/**
 * Initialize navigation (mobile responsive behavior)
 */
export function initializeNavigation() {
  // Create overlays for mobile
  createOverlays();

  // Toggle buttons would be added to header on mobile
  // For now, we just ensure the overlays work when sidebar/inspector get .open class
}

/**
 * Create overlay elements for mobile
 */
function createOverlays() {
  // Sidebar overlay
  sidebarOverlay = document.createElement("div");
  sidebarOverlay.className = "sidebar-overlay";
  sidebarOverlay.addEventListener("click", () => closeSidebar());
  document.body.appendChild(sidebarOverlay);

  // Inspector overlay
  inspectorOverlay = document.createElement("div");
  inspectorOverlay.className = "inspector-overlay";
  inspectorOverlay.addEventListener("click", () => closeInspector());
  document.body.appendChild(inspectorOverlay);
}

/**
 * Open sidebar (mobile)
 */
export function openSidebar() {
  const sidebar = document.querySelector(".sidebar");
  if (sidebar) {
    sidebar.classList.add("open");
    sidebarOverlay?.classList.add("visible");
    document.body.style.overflow = "hidden";
  }
}

/**
 * Close sidebar (mobile)
 */
export function closeSidebar() {
  const sidebar = document.querySelector(".sidebar");
  if (sidebar) {
    sidebar.classList.remove("open");
    sidebarOverlay?.classList.remove("visible");
    document.body.style.overflow = "";
  }
}

/**
 * Open inspector (mobile)
 */
export function openInspector() {
  const inspector = document.querySelector(".inspector");
  if (inspector) {
    inspector.classList.add("open");
    inspectorOverlay?.classList.add("visible");
    document.body.style.overflow = "hidden";
  }
}

/**
 * Close inspector (mobile)
 */
export function closeInspector() {
  const inspector = document.querySelector(".inspector");
  if (inspector) {
    inspector.classList.remove("open");
    inspectorOverlay?.classList.remove("visible");
    document.body.style.overflow = "";
  }
}

/**
 * Toggle sidebar
 */
export function toggleSidebar() {
  const sidebar = document.querySelector(".sidebar");
  if (sidebar?.classList.contains("open")) {
    closeSidebar();
  } else {
    openSidebar();
  }
}

/**
 * Toggle inspector
 */
export function toggleInspector() {
  const inspector = document.querySelector(".inspector");
  if (inspector?.classList.contains("open")) {
    closeInspector();
  } else {
    openInspector();
  }
}

/**
 * Handle keyboard navigation for views
 */
export function handleViewNavigation(event) {
  const views = ["graph", "hotspots", "coupling", "bus-factor"];
  const currentView = document.querySelector(".nav-item.active")?.dataset.view;
  const currentIndex = views.indexOf(currentView);

  if (currentIndex === -1) return;

  let newIndex = currentIndex;

  switch (event.key) {
    case "ArrowLeft":
    case "ArrowUp":
      event.preventDefault();
      newIndex = (currentIndex - 1 + views.length) % views.length;
      break;
    case "ArrowRight":
    case "ArrowDown":
      event.preventDefault();
      newIndex = (currentIndex + 1) % views.length;
      break;
    default:
      return;
  }

  const newView = views[newIndex];
  const navItem = document.querySelector(`.nav-item[data-view="${newView}"]`);
  if (navItem) {
    navItem.click();
    navItem.focus();
  }
}