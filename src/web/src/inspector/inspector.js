/**
 * Node Inspector for CodeAtlas
 *
 * Displays detailed information about selected graph nodes including
 * metrics, provenance, and related files.
 */

import { escapeHtml } from "../utils/escape.js";

let currentNodeData = null;
let inspectorContent = null;

/**
 * Initialize the inspector
 */
export function initializeInspector(contentElement) {
  inspectorContent = contentElement;
  renderPlaceholder();
}

/**
 * Render the placeholder state
 */
function renderPlaceholder() {
  if (!inspectorContent) return;
  inspectorContent.innerHTML = `
    <p class="inspector-placeholder">Select a node in the graph to view details.</p>
  `;
}

/**
 * Show details for a file node
 */
export function showFileNode(node, report) {
  if (!inspectorContent) return;
  currentNodeData = { node, report };

  const fileMetrics = getFileMetrics(node.id, report);
  const complexity = getFileComplexity(node.id, report);
  const hotspot = getFileHotspot(node.id, report);
  const coupling = getFileCoupling(node.id, report);
  const dependents = getDependents(node.id, report);
  const dependencies = getDependencies(node.id, report);

  inspectorContent.innerHTML = `
    <div class="inspector-section">
      <h3 class="inspector-section-title">File</h3>
      <div class="inspector-row">
        <span class="inspector-label">Path</span>
        <span class="inspector-value" title="${escapeHtml(node.path)}">${escapeHtml(node.path)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Language</span>
        <span class="inspector-value">${escapeHtml(node.language || "unknown")}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Size</span>
        <span class="inspector-value metric">${formatBytes(node.sizeBytes)}</span>
      </div>
    </div>

    ${fileMetrics ? `
    <div class="inspector-section">
      <h3 class="inspector-section-title">Lines of Code</h3>
      <div class="inspector-row">
        <span class="inspector-label">Total</span>
        <span class="inspector-value metric">${formatNumber(fileMetrics.total)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Source</span>
        <span class="inspector-value metric">${formatNumber(fileMetrics.source)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Comments</span>
        <span class="inspector-value metric">${formatNumber(fileMetrics.comment)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Blank</span>
        <span class="inspector-value metric">${formatNumber(fileMetrics.blank)}</span>
      </div>
    </div>
    ` : ""}

    ${complexity ? `
    <div class="inspector-section">
      <h3 class="inspector-section-title">Complexity Proxy</h3>
      <div class="inspector-row">
        <span class="inspector-label">Score</span>
        <span class="inspector-value metric">${complexity.score?.toFixed(2) ?? "—"}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Branch Keywords</span>
        <span class="inspector-value metric">${formatNumber(complexity.branchCount)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Max Nesting Depth</span>
        <span class="inspector-value metric">${formatNumber(complexity.maxNestingDepth)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Formula</span>
        <span class="inspector-value">${escapeHtml(complexity.formulaVersion)}</span>
      </div>
    </div>
    ` : ""}

    ${hotspot ? `
    <div class="inspector-section">
      <h3 class="inspector-section-title">Hotspot</h3>
      <div class="inspector-row">
        <span class="inspector-label">Score</span>
        <span class="inspector-value metric">${hotspot.score?.toFixed(2) ?? "—"}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Rank</span>
        <span class="inspector-value metric">#${hotspot.rank}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Commits</span>
        <span class="inspector-value metric">${formatNumber(hotspot.commits)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Churn</span>
        <span class="inspector-value metric">${formatNumber(hotspot.churn)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Bug-fix Commits</span>
        <span class="inspector-value metric">${formatNumber(hotspot.bugFixCommits)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Confidence</span>
        <span class="inspector-value"><span class="inspector-badge ${getConfidenceClass(hotspot.confidence)}">${escapeHtml(hotspot.confidence)}</span></span>
      </div>
    </div>
    ` : ""}

    ${dependents.length > 0 ? `
    <div class="inspector-section">
      <h3 class="inspector-section-title">Direct Dependents (${dependents.length})</h3>
      <ul class="inspector-related">
        ${dependents.slice(0, 10).map(d => `
          <li class="inspector-related-item" data-path="${escapeHtml(d)}" title="${escapeHtml(d)}">${escapeHtml(d)}</li>
        `).join("")}
        ${dependents.length > 10 ? `<li class="inspector-related-item" style="color: var(--text-tertiary); cursor: default;">…and ${dependents.length - 10} more</li>` : ""}
      </ul>
    </div>
    ` : ""}

    ${dependencies.length > 0 ? `
    <div class="inspector-section">
      <h3 class="inspector-section-title">Direct Dependencies (${dependencies.length})</h3>
      <ul class="inspector-related">
        ${dependencies.slice(0, 10).map(d => `
          <li class="inspector-related-item" data-path="${escapeHtml(d)}" title="${escapeHtml(d)}">${escapeHtml(d)}</li>
        `).join("")}
        ${dependencies.length > 10 ? `<li class="inspector-related-item" style="color: var(--text-tertiary); cursor: default;">…and ${dependencies.length - 10} more</li>` : ""}
      </ul>
    </div>
    ` : ""}
  `;

  // Add click handlers for related files
  inspectorContent.querySelectorAll(".inspector-related-item[data-path]").forEach(item => {
    item.addEventListener("click", () => {
      const path = item.dataset.path;
      if (window.graphInstance?.selectNode) {
        window.graphInstance.selectNode(path);
      }
    });
  });
}

/**
 * Show details for a symbol node
 */
export function showSymbolNode(node, report) {
  if (!inspectorContent) return;
  currentNodeData = { node, report };

  inspectorContent.innerHTML = `
    <div class="inspector-section">
      <h3 class="inspector-section-title">Symbol</h3>
      <div class="inspector-row">
        <span class="inspector-label">Name</span>
        <span class="inspector-value">${escapeHtml(node.name)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Kind</span>
        <span class="inspector-value">${escapeHtml(node.kind)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">File</span>
        <span class="inspector-value" title="${escapeHtml(node.file)}">${escapeHtml(node.file)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Lines</span>
        <span class="inspector-value">${node.startLine}–${node.endLine}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Exported</span>
        <span class="inspector-value">${node.exported ? "Yes" : "No"}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Language</span>
        <span class="inspector-value">${escapeHtml(node.language)}</span>
      </div>
    </div>
  `;
}

/**
 * Show details for an external node
 */
export function showExternalNode(node, report) {
  if (!inspectorContent) return;
  currentNodeData = { node, report };

  inspectorContent.innerHTML = `
    <div class="inspector-section">
      <h3 class="inspector-section-title">External Dependency</h3>
      <div class="inspector-row">
        <span class="inspector-label">Name</span>
        <span class="inspector-value">${escapeHtml(node.name || node.id)}</span>
      </div>
      <div class="inspector-row">
        <span class="inspector-label">Type</span>
        <span class="inspector-value">External package / system include</span>
      </div>
    </div>
  `;
}

/**
 * Get file-level metrics from report
 */
function getFileMetrics(filePath, report) {
  const files = report.snapshot?.files;
  if (!files) return null;
  const file = files.find(f => f.path === filePath);
  return file?.lines ? {
    total: file.lines.total,
    source: file.lines.source,
    comment: file.lines.comment,
    blank: file.lines.blank,
  } : null;
}

/**
 * Get complexity data for a file
 */
function getFileComplexity(filePath, report) {
  const files = report.snapshot?.files;
  if (!files) return null;
  const file = files.find(f => f.path === filePath);
  return file?.complexity ? {
    score: file.complexity.score,
    branchCount: file.complexity.branchCount,
    maxNestingDepth: file.complexity.maxNestingDepth,
    formulaVersion: file.complexity.formulaVersion,
  } : null;
}

/**
 * Get hotspot data for a file
 */
function getFileHotspot(filePath, report) {
  const hotspots = report.history?.hotspots;
  if (!hotspots) return null;
  return hotspots.find(h => h.path === filePath) || null;
}

/**
 * Get coupling data for a file
 */
function getFileCoupling(filePath, report) {
  const coupling = report.history?.coupling;
  if (!coupling) return [];
  return coupling.filter(c => c.a === filePath || c.b === filePath);
}

/**
 * Get direct dependents (files that import this file)
 */
function getDependents(filePath, report) {
  const edges = report.graph?.edges;
  if (!edges) return [];
  return edges
    .filter(e => e.to === filePath && e.resolved && !e.external)
    .map(e => e.from)
    .filter((v, i, a) => a.indexOf(v) === i) // unique
    .sort();
}

/**
 * Get direct dependencies (files this file imports)
 */
function getDependencies(filePath, report) {
  const edges = report.graph?.edges;
  if (!edges) return [];
  return edges
    .filter(e => e.from === filePath && e.resolved && !e.external)
    .map(e => e.to)
    .filter((v, i, a) => a.indexOf(v) === i) // unique
    .sort();
}

/**
 * Format bytes
 */
function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

function getConfidenceClass(confidence) {
  if (confidence === "high") return "high";
  if (confidence === "medium") return "medium";
  if (confidence === "low") return "low";
  return "";
}

/**
 * Get current node data
 */
export function getCurrentNode() {
  return currentNodeData;
}