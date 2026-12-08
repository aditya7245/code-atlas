/**
 * CodeAtlas Frontend Application Entry Point
 *
 * Initializes the UI, handles API communication, manages loading/error/empty states,
 * and coordinates all visualizer components.
 */

import { apiClient, fetchAnalysisWithState, ApiError } from "./api/client.js";
import { initializeTheme, toggleTheme } from "./theme/theme.js";
import { initializeCommandPalette } from "./command-palette.js";
import { initializeGraphView } from "./graph/graph-view.js";
import { initializeTables } from "./tables.js";
import { initializeInspector } from "./inspector/inspector.js";
import { showToast } from "./utils/toast.js";
import { initializeNavigation } from "./navigation.js";
import { escapeHtml } from "./utils/escape.js";

// ============================================================================
// Application State
// ============================================================================

const state = {
  report: null,
  graph: null,
  currentView: "graph",
  selectedNode: null,
  theme: "dark",
};

// ============================================================================
// DOM Element References
// ============================================================================

const elements = {
  // Views
  viewGraph: document.getElementById("view-graph"),
  viewHotspots: document.getElementById("view-hotspots"),
  viewCoupling: document.getElementById("view-coupling"),
  viewBusFactor: document.getElementById("view-bus-factor"),

  // Graph
  graphCanvas: document.getElementById("graph-canvas"),
  graphOverlay: document.getElementById("graph-overlay"),

  // Inspector
  inspector: document.getElementById("inspector"),
  inspectorContent: document.getElementById("inspector-content"),
  inspectorClose: document.getElementById("inspector-close"),

  // Status
  statusConnection: document.getElementById("status-connection"),
  statusNodes: document.getElementById("status-nodes"),
  statusEdges: document.getElementById("status-edges"),

  // Theme
  themeToggle: document.getElementById("theme-toggle"),

  // Command palette
  commandPaletteTrigger: document.getElementById("command-palette-trigger"),

  // Repo info
  repoInfo: document.getElementById("repo-info"),

  // App subtitle
  appSubtitle: document.getElementById("app-subtitle"),
};

// ============================================================================
// Loading / Error / Empty State Rendering
// ============================================================================

function renderLoadingState(container) {
  container.innerHTML = `
    <div class="loading-state" role="status" aria-live="polite">
      <div class="loading-spinner" aria-hidden="true"></div>
      <p>Loading analysis…</p>
    </div>
  `;
}

function renderErrorState(container, error, onRetry) {
  const message = error instanceof ApiError
    ? error.message
    : "An unexpected error occurred";
  const code = error instanceof ApiError ? error.code : "UNKNOWN";

  container.innerHTML = `
    <div class="error-state">
      <svg class="error-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <circle cx="12" cy="12" r="10"/>
        <path d="M12 8v4M12 16h.01"/>
      </svg>
      <h3>Failed to Load Analysis</h3>
      <p>${escapeHtml(message)}</p>
      ${error instanceof ApiError && error.status === 503
        ? '<p class="hint">The server is still starting. Please wait a moment and retry.</p>'
        : ""}
      <button class="btn btn-primary" id="retry-btn">Retry</button>
    </div>
  `;

  const retryBtn = container.querySelector("#retry-btn");
  if (retryBtn && onRetry) {
    retryBtn.addEventListener("click", onRetry);
  }
}

function renderEmptyState(container) {
  container.innerHTML = `
    <div class="empty-state">
      <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
      </svg>
      <h3>No Data Available</h3>
      <p>The repository analysis returned no metrics. This may indicate an empty repository or a configuration issue.</p>
      <button class="btn btn-primary" id="retry-btn">Refresh</button>
    </div>
  `;

  const retryBtn = container.querySelector("#retry-btn");
  if (retryBtn) {
    retryBtn.addEventListener("click", () => loadAnalysis());
  }
}

// ============================================================================
// Analysis Loading
// ============================================================================

async function loadAnalysis() {
  // Show loading state in graph view
  renderLoadingState(elements.graphOverlay);
  elements.statusConnection.textContent = "Loading…";

  const result = await fetchAnalysisWithState(apiClient);

  if (result.error) {
    renderErrorState(elements.graphOverlay, result.error, loadAnalysis);
    elements.statusConnection.textContent = "Error";
    showToast("error", "Failed to load analysis", result.error.message);
    return;
  }

  if (result.empty) {
    renderEmptyState(elements.graphOverlay);
    elements.statusConnection.textContent = "Empty";
    showToast("warning", "No data", "The analysis returned no metrics");
    return;
  }

  // Success - store the metrics report
  state.report = result.report;
  elements.graphOverlay.innerHTML = "";
  elements.statusConnection.textContent = "Connected";

  // Update repository info
  updateRepoInfo(result.report);

  // Initialize tables
  initializeTables(result.report);

  // Update status bar
  updateStatusBar(result.report);

  // Fetch graph data for visualization
  await loadGraph();

  showToast("success", "Analysis loaded", `${result.report.counters?.["scanner.files.included"] ?? 0} files analyzed`);
}

async function loadGraph() {
  try {
    const graph = await apiClient.getGraph();
    state.graph = graph;
    
    // Combine graph data into report for GraphView
    const reportWithGraph = {
      ...state.report,
      graph: graph
    };
    
    // Initialize graph view with the combined report
    if (state.currentView === "graph") {
      initializeGraphView(elements.graphCanvas, elements.graphOverlay, reportWithGraph);
    }
    
    // Update status bar with actual graph counts
    updateStatusBarFromGraph(graph);
  } catch (error) {
    console.warn("Failed to load graph data:", error);
    // Fall back to metrics-only status bar
    updateStatusBar(state.report);
    showToast("warning", "Graph unavailable", "Using metrics-only view");
  }
}

function updateStatusBarFromGraph(graph) {
  const nodes = graph.nodes?.filter(n => n.kind === "file").length ?? 0;
  const edges = graph.edges?.length ?? 0;

  elements.statusNodes.textContent = `${formatNumber(nodes)} nodes`;
  elements.statusEdges.textContent = `${formatNumber(edges)} edges`;
}

function updateRepoInfo(report) {
  const repo = report.sections?.scanner?.find(m => m.id === "scanner.files.included");
  const langCount = report.sections?.scanner?.find(m => m.id === "scanner.languages.distinct");
  const lines = report.sections?.profile?.find(m => m.id === "profile.lines.total");

  elements.repoInfo.innerHTML = `
    <div class="repo-name">${report.snapshotId || "Unknown repository"}</div>
    <div class="repo-meta">
      <span>${repo?.value ?? 0} files</span>
      <span>${langCount?.value ?? 0} languages</span>
      <span>${formatNumber(lines?.value ?? 0)} lines</span>
    </div>
  `;

  elements.appSubtitle.textContent = `${report.snapshotId || "Local repository"}`;
}

function updateStatusBar(report) {
  const nodes = report.sections?.graph?.find(m => m.id === "graph.nodes.files")?.value ?? 0;
  const edges = report.sections?.graph?.find(m => m.id === "graph.edges.internal")?.value ?? 0;

  elements.statusNodes.textContent = `${formatNumber(nodes)} nodes`;
  elements.statusEdges.textContent = `${formatNumber(edges)} edges`;
}

function formatNumber(num) {
  if (typeof num !== "number") return "0";
  if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
  if (num >= 1000) return (num / 1000).toFixed(1) + "K";
  return String(num);
}

// ============================================================================
// View Navigation (exported for use by other modules)
// ============================================================================

/**
 * Switch the active view
 * @param {string} viewName
 */
export function switchView(viewName) {
  // Update nav items
  document.querySelectorAll(".nav-item").forEach(item => {
    const isActive = item.dataset.view === viewName;
    item.classList.toggle("active", isActive);
    item.setAttribute("aria-current", isActive ? "true" : "false");
  });

  // Update views
  document.querySelectorAll(".view").forEach(view => {
    view.classList.toggle("hidden", view.dataset.view !== viewName);
  });

  state.currentView = viewName;

  // Initialize view-specific content if needed
  if (viewName === "graph" && state.report && !state.graph) {
    initializeGraphView(elements.graphCanvas, elements.graphOverlay, state.report);
  }
}

// Make switchView globally available for command palette
window.switchView = switchView;

// ============================================================================
// Event Listeners
// ============================================================================

function setupEventListeners() {
  // Theme toggle
  elements.themeToggle.addEventListener("click", () => {
    state.theme = toggleTheme();
    showToast("info", "Theme changed", `Switched to ${state.theme} mode`);
  });

  // Navigation
  document.querySelectorAll(".nav-item").forEach(item => {
    item.addEventListener("click", () => switchView(item.dataset.view));
  });

  // Inspector close
  elements.inspectorClose.addEventListener("click", () => {
    elements.inspector.classList.remove("open");
    document.querySelector(".inspector-overlay")?.classList.remove("visible");
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", handleGlobalKeydown);

  // Window resize
  window.addEventListener("resize", handleResize);
}

function handleGlobalKeydown(event) {
  // Ctrl/Cmd + K for command palette
  if ((event.ctrlKey || event.metaKey) && event.key === "k") {
    event.preventDefault();
    document.getElementById("command-palette").classList.remove("hidden");
    document.getElementById("command-palette-input").focus();
  }

  // Escape to close modals/inspector
  if (event.key === "Escape") {
    document.getElementById("command-palette").classList.add("hidden");
    elements.inspector.classList.remove("open");
    document.querySelector(".inspector-overlay")?.classList.remove("visible");
  }

  // T for theme toggle
  if (event.key === "t" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const activeElement = document.activeElement;
    if (!(activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement)) {
      state.theme = toggleTheme();
    }
  }
}

function handleResize() {
  // Trigger graph resize if graph is initialized
  if (state.graph && typeof state.graph.resize === "function") {
    state.graph.resize();
  }
}

// ============================================================================
// Initialization
// ============================================================================

async function initializeApp() {
  // Initialize theme
  state.theme = initializeTheme();

  // Initialize theme toggle button icons
  updateThemeIcons();

  // Setup event listeners
  setupEventListeners();

  // Initialize navigation (mobile)
  initializeNavigation();

  // Initialize command palette
  initializeCommandPalette(state);

  // Initialize inspector
  initializeInspector(elements.inspectorContent);

  // Load analysis
  await loadAnalysis();
}

function updateThemeIcons() {
  const isDark = state.theme === "dark";
  elements.themeToggle.querySelector(".icon-sun").style.display = isDark ? "none" : "block";
  elements.themeToggle.querySelector(".icon-moon").style.display = isDark ? "block" : "none";
}

// Start the application
document.addEventListener("DOMContentLoaded", initializeApp);

// Export state for other modules
export { state, elements };