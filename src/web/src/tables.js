/**
 * Data Tables for CodeAtlas
 *
 * Renders hotspots, temporal coupling, and bus factor tables from the analysis report.
 */

import { escapeHtml } from "./utils/escape.js";

/**
 * Initialize all tables from the report
 */
export function initializeTables(report) {
  renderHotspotsTable(report);
  renderCouplingTable(report);
  renderBusFactorTable(report);
}

/**
 * Render hotspots table
 */
function renderHotspotsTable(report) {
  const container = document.getElementById("hotspots-table");
  const hotspots = report.history?.hotspots ?? [];

  if (hotspots.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="padding: var(--space-6);">
        <h3>No Hotspots</h3>
        <p>No bug-fix hotspots were detected in the current time window.</p>
      </div>
    `;
    return;
  }

  const rows = hotspots.map((h, index) => `
    <tr>
      <td>${index + 1}</td>
      <td class="path-cell" title="${escapeHtml(h.path)}">${escapeHtml(h.path)}</td>
      <td class="numeric">${formatNumber(h.commits)}</td>
      <td class="numeric">${formatNumber(h.churn)}</td>
      <td class="numeric">${formatNumber(h.bugFixCommits)}</td>
      <td class="numeric">${h.score?.toFixed(2) ?? "—"}</td>
      <td><span class="inspector-badge ${getConfidenceClass(h.confidence)}">${escapeHtml(h.confidence)}</span></td>
    </tr>
  `).join("");

  container.innerHTML = `
    <table class="data-table" role="grid">
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col">Path</th>
          <th scope="col" class="numeric">Commits</th>
          <th scope="col" class="numeric">Churn</th>
          <th scope="col" class="numeric">Bug Fixes</th>
          <th scope="col" class="numeric">Score</th>
          <th scope="col">Confidence</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;

  // Add click handlers for navigation
  container.querySelectorAll("tbody tr").forEach((row, index) => {
    row.style.cursor = "pointer";
    row.addEventListener("click", () => {
      const hotspot = hotspots[index];
      if (window.graphInstance?.selectNode) {
        window.graphInstance.selectNode(hotspot.path);
        switchView("graph");
      }
    });
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        row.click();
      }
    });
    row.setAttribute("tabindex", "0");
  });
}

/**
 * Render temporal coupling table
 */
function renderCouplingTable(report) {
  const container = document.getElementById("coupling-table");
  const coupling = report.history?.coupling ?? [];

  if (coupling.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="padding: var(--space-6);">
        <h3>No Temporal Coupling</h3>
        <p>No file pairs exceeded the support and confidence thresholds.</p>
      </div>
    `;
    return;
  }

  const rows = coupling.map((c, index) => `
    <tr>
      <td>${index + 1}</td>
      <td class="path-cell" title="${escapeHtml(c.a)}">${escapeHtml(c.a)}</td>
      <td class="path-cell" title="${escapeHtml(c.b)}">${escapeHtml(c.b)}</td>
      <td class="numeric">${formatNumber(c.support)}</td>
      <td class="numeric">${(c.confidence * 100).toFixed(1)}%</td>
      <td class="path-cell" title="${escapeHtml(c.lastCoChange)}">${escapeHtml(c.lastCoChange.substring(0, 8))}</td>
    </tr>
  `).join("");

  container.innerHTML = `
    <table class="data-table" role="grid">
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col">File A</th>
          <th scope="col">File B</th>
          <th scope="col" class="numeric">Support</th>
          <th scope="col" class="numeric">Confidence</th>
          <th scope="col">Last Co-change</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;

  container.querySelectorAll("tbody tr").forEach((row, index) => {
    row.style.cursor = "pointer";
    row.addEventListener("click", () => {
      const pair = coupling[index];
      if (window.graphInstance?.selectNodes) {
        window.graphInstance.selectNodes([pair.a, pair.b]);
        switchView("graph");
      }
    });
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        row.click();
      }
    });
    row.setAttribute("tabindex", "0");
  });
}

/**
 * Render bus factor table
 */
function renderBusFactorTable(report) {
  const container = document.getElementById("bus-factor-table");
  const busFactor = report.history?.busFactor ?? [];

  if (busFactor.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="padding: var(--space-6);">
        <h3>No Bus Factor Data</h3>
        <p>No contributor concentration data available for the current window.</p>
      </div>
    `;
    return;
  }

  const rows = busFactor.map((b, index) => {
    const topContributor = b.contributors?.[0];
    const contributorName = topContributor ? `${topContributor.name} (${topContributor.commits} commits)` : "—";
    const scopeLabel = `${b.scope.type}: ${b.scope.path}`;

    return `
      <tr>
        <td>${index + 1}</td>
        <td class="path-cell" title="${escapeHtml(scopeLabel)}">${escapeHtml(scopeLabel)}</td>
        <td class="numeric">${b.factor}</td>
        <td>${escapeHtml(contributorName)}</td>
        <td class="numeric">${b.contributors?.length ?? 0}</td>
        <td><span class="inspector-badge ${getBusFactorClass(b.factor)}">Factor ${b.factor}</span></td>
      </tr>
    `;
  }).join("");

  container.innerHTML = `
    <table class="data-table" role="grid">
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col">Scope</th>
          <th scope="col" class="numeric">Bus Factor</th>
          <th scope="col">Top Contributor</th>
          <th scope="col" class="numeric">Contributors</th>
          <th scope="col">Risk</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;

  container.querySelectorAll("tbody tr").forEach((row, index) => {
    row.style.cursor = "pointer";
    row.addEventListener("click", () => {
      const bf = busFactor[index];
      if (window.graphInstance?.selectNode && bf.scope.type === "file") {
        window.graphInstance.selectNode(bf.scope.path);
        switchView("graph");
      }
    });
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        row.click();
      }
    });
    row.setAttribute("tabindex", "0");
  });
}

/**
 * Switch view helper
 */
function switchView(view) {
  const event = new CustomEvent("view-change", { detail: { view } });
  document.dispatchEvent(event);
}

/**
 * Format number with K/M suffixes
 */
function formatNumber(num) {
  if (typeof num !== "number" || !Number.isFinite(num)) return "—";
  if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
  if (num >= 1000) return (num / 1000).toFixed(1) + "K";
  return String(num);
}

/**
 * Get confidence badge class
 */
function getConfidenceClass(confidence) {
  if (confidence === "high") return "high";
  if (confidence === "medium") return "medium";
  if (confidence === "low") return "low";
  return "";
}

/**
 * Get bus factor badge class
 */
function getBusFactorClass(factor) {
  if (factor <= 1) return "high";
  if (factor <= 2) return "medium";
  return "low";
}