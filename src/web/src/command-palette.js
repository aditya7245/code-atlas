/**
 * Command Palette for CodeAtlas
 *
 * Implements Ctrl+K / Cmd+K fuzzy search over files, symbols, and commands.
 * Keyboard-first navigation with accessible focus management.
 */

import { apiClient } from "./api/client.js";

const COMMANDS = [
  { id: "view-graph", title: "Show Dependency Graph", subtitle: "View the dependency graph", action: () => switchView("graph"), shortcut: "G" },
  { id: "view-hotspots", title: "Show Hotspots", subtitle: "View bug-fix hotspots", action: () => switchView("hotspots"), shortcut: "H" },
  { id: "view-coupling", title: "Show Temporal Coupling", subtitle: "View file co-change patterns", action: () => switchView("coupling"), shortcut: "C" },
  { id: "view-bus-factor", title: "Show Bus Factor", subtitle: "View contributor concentration", action: () => switchView("bus-factor"), shortcut: "B" },
  { id: "toggle-theme", title: "Toggle Theme", subtitle: "Switch between dark and light mode", action: () => { import("./theme/theme.js").then(m => m.toggleTheme()); }, shortcut: "T" },
  { id: "fit-view", title: "Fit Graph to View", subtitle: "Zoom and pan to show all nodes", action: () => { if (window.graphInstance?.fitView) window.graphInstance.fitView(); }, shortcut: "F" },
  { id: "reset-view", title: "Reset Graph View", subtitle: "Reset zoom and pan to default", action: () => { if (window.graphInstance?.resetView) window.graphInstance.resetView(); }, shortcut: "R" },
  { id: "toggle-labels", title: "Toggle Node Labels", subtitle: "Show or hide node labels", action: () => { const cb = document.getElementById("show-labels"); if (cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event("change")); } }, shortcut: "L" },
  { id: "toggle-minimap", title: "Toggle Minimap", subtitle: "Show or hide the minimap", action: () => { const cb = document.getElementById("show-minimap"); if (cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event("change")); } }, shortcut: "M" },
  { id: "layout-force", title: "Force-Directed Layout", subtitle: "Use force-directed graph layout", action: () => { const sel = document.getElementById("layout-select"); if (sel) { sel.value = "force"; sel.dispatchEvent(new Event("change")); } } },
  { id: "layout-hierarchical", title: "Hierarchical Layout", subtitle: "Use hierarchical/module graph layout", action: () => { const sel = document.getElementById("layout-select"); if (sel) { sel.value = "hierarchical"; sel.dispatchEvent(new Event("change")); } } },
];

let searchCache = {
  files: [],
  symbols: [],
  loaded: false,
};

let selectedIndex = -1;
let currentResults = [];

/**
 * Initialize the command palette
 */
export function initializeCommandPalette(appState) {
  const palette = document.getElementById("command-palette");
  const input = document.getElementById("command-palette-input");
  const results = document.getElementById("command-palette-results");
  const footer = document.getElementById("command-palette-footer");
  const backdrop = document.getElementById("command-palette-backdrop");

  // Close on backdrop click
  backdrop.addEventListener("click", closePalette);

  // Input handling
  input.addEventListener("input", debounce(handleInput, 50));
  input.addEventListener("keydown", handleInputKeydown);

  // Prevent closing when clicking inside the window
  palette.querySelector(".command-palette-window").addEventListener("click", (e) => e.stopPropagation());

  // Load search index when palette opens (lazy)
  const observer = new MutationObserver(() => {
    if (!palette.classList.contains("hidden") && !searchCache.loaded) {
      loadSearchIndex(appState);
    }
  });
  observer.observe(palette, { attributes: true, attributeFilter: ["class"] });

  // Global switchView function for commands
  window.switchView = (view) => {
    const event = new CustomEvent("view-change", { detail: { view } });
    document.dispatchEvent(event);
  };
}

function closePalette() {
  const palette = document.getElementById("command-palette");
  const input = document.getElementById("command-palette-input");
  palette.classList.add("hidden");
  input.value = "";
  clearResults();
  input.blur();
}

function clearResults() {
  const results = document.getElementById("command-palette-results");
  const footer = document.getElementById("command-palette-footer");
  results.innerHTML = "";
  footer.textContent = "";
  selectedIndex = -1;
  currentResults = [];
}

function handleInput() {
  const input = document.getElementById("command-palette-input");
  const query = input.value.trim().toLowerCase();
  renderResults(query);
}

function handleInputKeydown(event) {
  const results = document.getElementById("command-palette-results");
  const items = results.querySelectorAll(".command-palette-item");

  switch (event.key) {
    case "ArrowDown":
      event.preventDefault();
      selectedIndex = Math.min(selectedIndex + 1, items.length - 1);
      updateSelection(items);
      break;
    case "ArrowUp":
      event.preventDefault();
      selectedIndex = Math.max(selectedIndex - 1, -1);
      updateSelection(items);
      break;
    case "Enter":
      event.preventDefault();
      if (selectedIndex >= 0 && items[selectedIndex]) {
        items[selectedIndex].click();
      }
      break;
    case "Escape":
      closePalette();
      break;
  }
}

function updateSelection(items) {
  items.forEach((item, index) => {
    item.classList.toggle("selected", index === selectedIndex);
    if (index === selectedIndex) {
      item.scrollIntoView({ block: "nearest" });
    }
  });
}

function renderResults(query) {
  const results = document.getElementById("command-palette-results");
  const footer = document.getElementById("command-palette-footer");

  const matchedCommands = COMMANDS.filter(cmd =>
    cmd.title.toLowerCase().includes(query) ||
    cmd.subtitle.toLowerCase().includes(query) ||
    cmd.id.includes(query)
  );

  let matchedFiles = [];
  let matchedSymbols = [];

  if (query.length >= 2 && searchCache.loaded) {
    matchedFiles = fuzzyMatch(query, searchCache.files, "path").slice(0, 10);
    matchedSymbols = fuzzyMatch(query, searchCache.symbols, "name").slice(0, 10);
  }

  currentResults = [
    ...matchedCommands.map(c => ({ ...c, type: "command" })),
    ...matchedFiles.map(f => ({ ...f, type: "file" })),
    ...matchedSymbols.map(s => ({ ...s, type: "symbol" })),
  ];

  if (currentResults.length === 0) {
    results.innerHTML = '<li class="command-palette-empty">No matches found</li>';
    footer.textContent = "";
    selectedIndex = -1;
    return;
  }

  results.innerHTML = currentResults.map((item, index) => renderResultItem(item, index)).join("");
  footer.textContent = `${currentResults.length} result${currentResults.length !== 1 ? "s" : ""}`;

  // Add click handlers
  results.querySelectorAll(".command-palette-item").forEach((el, index) => {
    el.addEventListener("click", () => {
      const item = currentResults[index];
      if (item.action) {
        item.action();
      } else if (item.type === "file" && item.path) {
        // Navigate to file in graph
        if (window.graphInstance?.selectNode) {
          window.graphInstance.selectNode(item.path);
        }
        closePalette();
      } else if (item.type === "symbol" && item.path && item.name) {
        if (window.graphInstance?.selectSymbol) {
          window.graphInstance.selectSymbol(item.path, item.name);
        }
        closePalette();
      }
    });
  });

  selectedIndex = -1;
}

function renderResultItem(item, index) {
  let icon, title, subtitle, shortcut;

  switch (item.type) {
    case "command":
      icon = `<svg class="command-palette-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9h6v6H9z"/></svg>`;
      title = item.title;
      subtitle = item.subtitle;
      shortcut = item.shortcut ? `<kbd class="kbd-shortcut">${item.shortcut}</kbd>` : "";
      break;
    case "file":
      icon = `<svg class="command-palette-item-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
      title = item.path;
      subtitle = `File · ${item.language || "unknown"}`;
      shortcut = "";
      break;
    case "symbol":
      icon = getSymbolIcon(item.kind);
      title = item.name;
      subtitle = `Symbol · ${item.path}:${item.line || "?"}`;
      shortcut = "";
      break;
  }

  return `
    <li class="command-palette-item" role="option" tabindex="-1" data-index="${index}">
      ${icon}
      <div class="command-palette-item-content">
        <span class="command-palette-item-title">${escapeHtml(title)}</span>
        <span class="command-palette-item-subtitle">${escapeHtml(subtitle)}</span>
      </div>
      ${shortcut}
    </li>
  `;
}

function getSymbolIcon(kind) {
  const icons = {
    function: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>',
    class: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M12 9v11"/></svg>',
    method: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>',
    variable: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 21h8"/><path d="M12 3v18"/></svg>',
    type: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/></svg>',
    interface: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/></svg>',
    enum: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9h6v6H9z"/></svg>',
    default: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>',
  };
  return icons[kind] || icons.default;
}

/**
 * Load search index from the API
 */
async function loadSearchIndex(appState) {
  if (searchCache.loaded) return;

  try {
    // Use the analysis report we already have
    if (appState.report?.parser?.symbols) {
      searchCache.symbols = appState.report.parser.symbols.map(s => ({
        id: s.id,
        type: "symbol",
        name: s.name,
        kind: s.kind,
        path: s.file,
        line: s.startLine,
        language: s.language,
      }));

      // Files from the report
      if (appState.report.snapshot?.files) {
        searchCache.files = appState.report.snapshot.files.map(f => ({
          id: f.path,
          type: "file",
          path: f.path,
          language: f.language,
          sizeBytes: f.sizeBytes,
        }));
      }

      searchCache.loaded = true;
    }
  } catch (error) {
    console.warn("Failed to load search index:", error);
  }
}

/**
 * Simple fuzzy matching for search
 */
function fuzzyMatch(query, items, key) {
  const lowerQuery = query.toLowerCase();

  return items
    .map(item => {
      const text = String(item[key] || "").toLowerCase();
      const score = calculateFuzzyScore(lowerQuery, text);
      return { ...item, score };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score);
}

function calculateFuzzyScore(query, text) {
  if (query === text) return 100;
  if (text.startsWith(query)) return 90;
  if (text.includes(query)) return 80;

  // Character subsequence matching
  let queryIdx = 0;
  let score = 0;
  let lastMatchIdx = -2;

  for (let i = 0; i < text.length && queryIdx < query.length; i++) {
    if (text[i] === query[queryIdx]) {
      score += 10;
      if (i === lastMatchIdx + 1) score += 5; // Consecutive bonus
      if (i === 0 || text[i - 1] === "/" || text[i - 1] === "." || text[i - 1] === "_") score += 15; // Boundary bonus
      lastMatchIdx = i;
      queryIdx++;
    }
  }

  return queryIdx === query.length ? score : 0;
}

function debounce(fn, delay) {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delay);
  };
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}