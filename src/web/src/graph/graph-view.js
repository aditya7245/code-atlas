/**
 * Graph View for CodeAtlas
 *
 * Canvas-based dependency graph visualization with:
 * - Force-directed layout (deterministic seeding)
 * - Hierarchical layout for module views
 * - Viewport culling for performance
 * - High-DPI support
 * - Zoom, pan, fit-to-view, minimap
 * - Keyboard navigation
 * - Node selection and inspector integration
 */

import { escapeHtml } from "../utils/escape.js";

// ============================================================================
// Configuration
// ============================================================================

const CONFIG = {
  // Layout
  forceIterations: 300,
  forceStrength: 0.1,
  repulsionStrength: 5000,
  springLength: 80,
  springStrength: 0.05,
  centerForce: 0.01,
  maxNodeVelocity: 50,

  // Rendering
  nodeBaseRadius: 8,
  nodeMinRadius: 4,
  nodeMaxRadius: 32,
  labelFontSize: 11,
  labelMaxWidth: 100,
  edgeWidth: 1,
  edgeSelectedWidth: 2,
  edgeHoverWidth: 2,

  // Viewport
  minZoom: 0.1,
  maxZoom: 5,
  zoomSensitivity: 0.001,
  panSensitivity: 1,

  // Minimap
  minimapSize: 180,
  minimapScale: 0.15,

  // Colors (CSS variables used at render time)
  // Selection
  selectionRingWidth: 3,
};

// ============================================================================
// Deterministic Pseudo-Random Number Generator
// ============================================================================

class SeededRandom {
  constructor(seed = 0) {
    this.seed = seed >>> 0;
  }

  next() {
    // xorshift32
    this.seed ^= this.seed << 13;
    this.seed ^= this.seed >>> 17;
    this.seed ^= this.seed << 5;
    return (this.seed >>> 0) / 0x100000000;
  }

  nextFloat(min, max) {
    return min + this.next() * (max - min);
  }

  nextInt(min, max) {
    return Math.floor(this.nextFloat(min, max + 1));
  }

  shuffle(array) {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}

// ============================================================================
// Graph Data Structures
// ============================================================================

class GraphNode {
  constructor(data) {
    this.id = data.id;
    this.kind = data.kind; // "file" | "symbol" | "external"
    this.path = data.path;
    this.name = data.name || data.path;
    this.language = data.language;
    this.sizeBytes = data.sizeBytes || 0;
    this.complexity = data.complexity || 0;

    // Layout
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.fixed = false;

    // Visual
    this.radius = CONFIG.nodeBaseRadius;
    this.color = null;
    this.selected = false;
    this.hovered = false;

    // Cached label
    this.label = this.computeLabel();
    this.labelWidth = 0;
  }

  computeLabel() {
    if (this.kind === "file") {
      const parts = this.path.split("/");
      return parts[parts.length - 1] || this.path;
    }
    return this.name;
  }

  getDisplayName() {
    return this.kind === "file" ? this.path : this.name;
  }
}

class GraphEdge {
  constructor(data) {
    this.id = data.id;
    this.fromId = data.from;
    this.toId = data.to;
    this.specifier = data.specifier;
    this.kind = data.kind;
    this.line = data.line;
    this.resolved = data.resolved;
    this.external = data.external;
    this.from = null;
    this.to = null;
    this.selected = false;
    this.hovered = false;
  }
}

// ============================================================================
// Force-Directed Layout
// ============================================================================

function runForceLayout(nodes, edges, width, height, seed = 42, iterations = CONFIG.forceIterations) {
  const random = new SeededRandom(seed);

  // Initialize positions deterministically
  const fileNodes = nodes.filter(n => n.kind === "file");
  const symbolNodes = nodes.filter(n => n.kind === "symbol");
  const externalNodes = nodes.filter(n => n.kind === "external");

  // Place file nodes in a circle initially
  fileNodes.forEach((node, i) => {
    const angle = (i / fileNodes.length) * Math.PI * 2;
    const radius = Math.min(width, height) * 0.3;
    node.x = width / 2 + Math.cos(angle) * radius + random.nextFloat(-20, 20);
    node.y = height / 2 + Math.sin(angle) * radius + random.nextFloat(-20, 20);
  });

  // Place symbol nodes near their file
  symbolNodes.forEach(node => {
    const fileNode = nodes.find(n => n.id === node.path);
    if (fileNode) {
      node.x = fileNode.x + random.nextFloat(-30, 30);
      node.y = fileNode.y + random.nextFloat(-30, 30);
    } else {
      node.x = width / 2 + random.nextFloat(-100, 100);
      node.y = height / 2 + random.nextFloat(-100, 100);
    }
  });

  // Place external nodes on the periphery
  externalNodes.forEach((node, i) => {
    const angle = (i / externalNodes.length) * Math.PI * 2;
    const radius = Math.max(width, height) * 0.6;
    node.x = width / 2 + Math.cos(angle) * radius;
    node.y = height / 2 + Math.sin(angle) * radius;
  });

  // Build adjacency for force calculation
  const adjacency = new Map();
  nodes.forEach(node => adjacency.set(node.id, { outgoing: [], incoming: [] }));
  edges.forEach(edge => {
    if (edge.from && edge.to) {
      adjacency.get(edge.from.id)?.outgoing.push(edge.to.id);
      adjacency.get(edge.to.id)?.incoming.push(edge.from.id);
    }
  });

  // Force simulation
  for (let iter = 0; iter < iterations; iter++) {
    const progress = iter / iterations;
    const temperature = (1 - progress) * 50; // Cooling

    // Reset forces
    nodes.forEach(node => {
      node.fx = 0;
      node.fy = 0;
    });

    // Repulsion between all nodes (Barnes-Hut would be faster but this is simpler)
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      if (a.fixed) continue;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        if (b.fixed) continue;

        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 0.1;
        const force = CONFIG.repulsionStrength / (dist * dist);

        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;

        a.fx += fx;
        a.fy += fy;
        b.fx -= fx;
        b.fy -= fy;
      }
    }

    // Spring forces for edges
    edges.forEach(edge => {
      if (!edge.from || !edge.to || edge.from.fixed || edge.to.fixed) return;

      const dx = edge.to.x - edge.from.x;
      const dy = edge.to.y - edge.from.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.1;
      const force = (dist - CONFIG.springLength) * CONFIG.springStrength;

      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;

      edge.from.fx += fx;
      edge.from.fy += fy;
      edge.to.fx -= fx;
      edge.to.fy -= fy;
    });

    // Center force
    nodes.forEach(node => {
      if (node.fixed) return;
      const dx = width / 2 - node.x;
      const dy = height / 2 - node.y;
      node.fx += dx * CONFIG.centerForce;
      node.fy += dy * CONFIG.centerForce;
    });

    // Apply forces with velocity damping
    nodes.forEach(node => {
      if (node.fixed) return;
      node.vx = (node.vx + node.fx) * 0.8;
      node.vy = (node.vy + node.fy) * 0.8;

      // Clamp velocity
      const speed = Math.sqrt(node.vx * node.vx + node.vy * node.vy);
      if (speed > CONFIG.maxNodeVelocity) {
        node.vx = (node.vx / speed) * CONFIG.maxNodeVelocity;
        node.vy = (node.vy / speed) * CONFIG.maxNodeVelocity;
      }

      node.x += node.vx;
      node.y += node.vy;
    });
  }

  // Final pass: snap to grid for determinism
  nodes.forEach(node => {
    node.x = Math.round(node.x);
    node.y = Math.round(node.y);
  });
}

// ============================================================================
// Hierarchical Layout (Module/Package View)
// ============================================================================

function runHierarchicalLayout(nodes, edges, width, height) {
  // Group files by directory (module)
  const modules = new Map();
  const fileNodes = nodes.filter(n => n.kind === "file");

  fileNodes.forEach(node => {
    const path = node.path;
    const parts = path.split("/");
    const modulePath = parts.length > 1 ? parts.slice(0, -1).join("/") : "(root)";
    if (!modules.has(modulePath)) {
      modules.set(modulePath, { name: modulePath, nodes: [], x: 0, y: 0, width: 0, height: 0 });
    }
    modules.get(modulePath).nodes.push(node);
  });

  // Sort modules by name for determinism
  const sortedModules = [...modules.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  // Layout modules in a grid
  const cols = Math.ceil(Math.sqrt(sortedModules.length));
  const rows = Math.ceil(sortedModules.length / cols);
  const cellWidth = width / cols;
  const cellHeight = height / rows;

  sortedModules.forEach(([modulePath, module], i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    module.x = col * cellWidth + cellWidth / 2;
    module.y = row * cellHeight + cellHeight / 2;

    // Layout nodes within module in a circle
    const moduleNodes = module.nodes;
    moduleNodes.forEach((node, j) => {
      const angle = (j / moduleNodes.length) * Math.PI * 2;
      const radius = Math.min(cellWidth, cellHeight) * 0.35;
      node.x = module.x + Math.cos(angle) * radius;
      node.y = module.y + Math.sin(angle) * radius;
      node.fixed = true; // Keep in module position
    });
  });

  // Place symbol nodes near their file
  const symbolNodes = nodes.filter(n => n.kind === "symbol");
  symbolNodes.forEach(node => {
    const fileNode = nodes.find(n => n.id === node.path);
    if (fileNode) {
      node.x = fileNode.x + (Math.random() - 0.5) * 40;
      node.y = fileNode.y + (Math.random() - 0.5) * 40;
    }
  });

  // External nodes on periphery
  const externalNodes = nodes.filter(n => n.kind === "external");
  externalNodes.forEach((node, i) => {
    const angle = (i / externalNodes.length) * Math.PI * 2;
    const radius = Math.max(width, height) * 0.6;
    node.x = width / 2 + Math.cos(angle) * radius;
    node.y = height / 2 + Math.sin(angle) * radius;
  });
}

// ============================================================================
// Graph View Class
// ============================================================================

export class GraphView {
  constructor(canvas, overlay, report) {
    this.canvas = canvas;
    this.overlay = overlay;
    this.report = report;
    this.ctx = canvas.getContext("2d");

    // State
    this.nodes = [];
    this.edges = [];
    this.nodeMap = new Map();
    this.edgeMap = new Map();

    // Viewport
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.targetScale = 1;
    this.targetOffsetX = 0;
    this.targetOffsetY = 0;

    // Interaction
    this.dragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.dragStartOffsetX = 0;
    this.dragStartOffsetY = 0;
    this.hoveredNode = null;
    this.hoveredEdge = null;
    this.selectedNode = null;
    this.selectedNodes = new Set();

    // Layout
    this.layoutType = "force"; // "force" | "hierarchical"
    this.showLabels = true;
    this.showMinimap = false;
    this.animating = false;

    // Minimap
    this.minimapCanvas = null;
    this.minimapCtx = null;

    // High-DPI
    this.dpr = window.devicePixelRatio || 1;

    // Bind methods
    this.handleResize = this.handleResize.bind(this);
    this.handleWheel = this.handleWheel.bind(this);
    this.handleMouseDown = this.handleMouseDown.bind(this);
    this.handleMouseMove = this.handleMouseMove.bind(this);
    this.handleMouseUp = this.handleMouseUp.bind(this);
    this.handleClick = this.handleClick.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.render = this.render.bind(this);
    this.animate = this.animate.bind(this);

    // Initialize
    this.buildGraph();
    this.setupCanvas();
    this.setupEventListeners();
    this.fitView();
    this.startAnimation();
  }

  buildGraph() {
    const { graph } = this.report;

    // Create nodes
    this.nodes = (graph.nodes || []).map(data => {
      const node = new GraphNode(data);
      this.nodeMap.set(node.id, node);
      return node;
    });

    // Create edges
    this.edges = (graph.edges || []).map(data => {
      const edge = new GraphEdge(data);
      edge.from = this.nodeMap.get(edge.fromId);
      edge.to = this.nodeMap.get(edge.toId);
      this.edgeMap.set(edge.id, edge);
      return edge;
    }).filter(edge => edge.from && edge.to); // Only render connected edges

    // Calculate node radii based on size/complexity
    this.calculateNodeRadii();

    // Run initial layout
    this.runLayout();
  }

  calculateNodeRadii() {
    const fileNodes = this.nodes.filter(n => n.kind === "file");
    if (fileNodes.length === 0) return;

    // Find min/max for normalization
    let minMetric = Infinity;
    let maxMetric = -Infinity;

    fileNodes.forEach(node => {
      const metric = node.sizeBytes || node.complexity || 1;
      minMetric = Math.min(minMetric, metric);
      maxMetric = Math.max(maxMetric, metric);
    });

    const range = maxMetric - minMetric || 1;

    fileNodes.forEach(node => {
      const metric = node.sizeBytes || node.complexity || 1;
      const normalized = (metric - minMetric) / range;
      node.radius = CONFIG.nodeMinRadius + normalized * (CONFIG.nodeMaxRadius - CONFIG.nodeMinRadius);
    });

    // Symbol and external nodes get fixed sizes
    this.nodes.filter(n => n.kind === "symbol").forEach(node => {
      node.radius = CONFIG.nodeMinRadius + 2;
    });
    this.nodes.filter(n => n.kind === "external").forEach(node => {
      node.radius = CONFIG.nodeMinRadius + 4;
    });
  }

  runLayout() {
    const width = this.canvas.width / this.dpr;
    const height = this.canvas.height / this.dpr;

    if (this.layoutType === "force") {
      runForceLayout(this.nodes, this.edges, width, height);
    } else {
      runHierarchicalLayout(this.nodes, this.edges, width, height);
    }
  }

  setupCanvas() {
    this.handleResize();
    window.addEventListener("resize", this.handleResize);
  }

  handleResize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const width = Math.max(rect.width, 100);
    const height = Math.max(rect.height, 100);

    this.canvas.width = width * this.dpr;
    this.canvas.height = height * this.dpr;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;

    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Update minimap if exists
    if (this.minimapCanvas) {
      this.setupMinimap();
    }
  }

  setupEventListeners() {
    this.canvas.addEventListener("wheel", this.handleWheel, { passive: false });
    this.canvas.addEventListener("mousedown", this.handleMouseDown);
    this.canvas.addEventListener("mousemove", this.handleMouseMove);
    this.canvas.addEventListener("mouseup", this.handleMouseUp);
    this.canvas.addEventListener("click", this.handleClick);
    this.canvas.addEventListener("keydown", this.handleKeyDown);
    this.canvas.addEventListener("contextmenu", e => e.preventDefault());

    // Make canvas focusable for keyboard navigation
    this.canvas.setAttribute("tabindex", "0");
  }

  // ============================================================================
  // Viewport Transform
  // ============================================================================

  screenToWorld(screenX, screenY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (screenX - rect.left - this.offsetX) / this.scale;
    const y = (screenY - rect.top - this.offsetY) / this.scale;
    return { x, y };
  }

  worldToScreen(worldX, worldY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = worldX * this.scale + this.offsetX + rect.left;
    const y = worldY * this.scale + this.offsetY + rect.top;
    return { x, y };
  }

  applyTransform() {
    this.ctx.save();
    this.ctx.translate(this.offsetX, this.offsetY);
    this.ctx.scale(this.scale, this.scale);
  }

  resetTransform() {
    this.ctx.restore();
  }

  // ============================================================================
  // Zoom & Pan
  // ============================================================================

  zoomAt(factor, centerX, centerY) {
    const newScale = Math.max(CONFIG.minZoom, Math.min(CONFIG.maxZoom, this.scale * factor));
    const scaleRatio = newScale / this.scale;

    const rect = this.canvas.getBoundingClientRect();
    const worldCenter = this.screenToWorld(centerX, centerY);

    this.offsetX = centerX - rect.left - worldCenter.x * newScale;
    this.offsetY = centerY - rect.top - worldCenter.y * newScale;
    this.scale = newScale;

    this.targetScale = this.scale;
    this.targetOffsetX = this.offsetX;
    this.targetOffsetY = this.offsetY;
  }

  pan(deltaX, deltaY) {
    this.offsetX += deltaX;
    this.offsetY += deltaY;
    this.targetOffsetX = this.offsetX;
    this.targetOffsetY = this.offsetY;
  }

  fitView() {
    if (this.nodes.length === 0) return;

    const width = this.canvas.width / this.dpr;
    const height = this.canvas.height / this.dpr;
    const padding = 50;

    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;

    this.nodes.forEach(node => {
      const r = node.radius / this.scale;
      minX = Math.min(minX, node.x - r);
      maxX = Math.max(maxX, node.x + r);
      minY = Math.min(minY, node.y - r);
      maxY = Math.max(maxY, node.y + r);
    });

    const graphWidth = maxX - minX;
    const graphHeight = maxY - minY;

    if (graphWidth === 0 || graphHeight === 0) return;

    const scaleX = (width - padding * 2) / graphWidth;
    const scaleY = (height - padding * 2) / graphHeight;
    const newScale = Math.min(scaleX, scaleY, CONFIG.maxZoom);

    this.scale = newScale;
    this.offsetX = width / 2 - (minX + maxX) / 2 * newScale;
    this.offsetY = height / 2 - (minY + maxY) / 2 * newScale;

    this.targetScale = this.scale;
    this.targetOffsetX = this.offsetX;
    this.targetOffsetY = this.offsetY;
  }

  resetView() {
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.fitView();
  }

  setLayout(type) {
    if (type === this.layoutType) return;
    this.layoutType = type;
    this.runLayout();
  }

  setShowLabels(show) {
    this.showLabels = show;
  }

  setShowMinimap(show) {
    this.showMinimap = show;
    if (show && !this.minimapCanvas) {
      this.setupMinimap();
    }
  }

  setupMinimap() {
    if (this.minimapCanvas) return;

    this.minimapCanvas = document.createElement("canvas");
    this.minimapCanvas.className = "minimap-canvas";
    this.minimapCanvas.width = CONFIG.minimapSize;
    this.minimapCanvas.height = CONFIG.minimapSize;

    const container = document.createElement("div");
    container.className = "minimap";
    container.appendChild(this.minimapCanvas);

    const viewport = document.createElement("div");
    viewport.className = "minimap-viewport";
    container.appendChild(viewport);

    this.overlay.appendChild(container);
    this.minimapCtx = this.minimapCanvas.getContext("2d");
    this.minimapViewport = viewport;
  }

  updateMinimap() {
    if (!this.minimapCtx || !this.minimapViewport) return;

    const ctx = this.minimapCtx;
    const size = CONFIG.minimapSize;
    const scale = CONFIG.minimapScale;

    // Clear
    ctx.clearRect(0, 0, size, size);

    // Draw nodes
    this.nodes.forEach(node => {
      if (node.kind !== "file") return;
      const x = (node.x + this.canvas.width / this.dpr / 2) * scale;
      const y = (node.y + this.canvas.height / this.dpr / 2) * scale;
      const r = Math.max(1, node.radius * scale);

      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--node-fill").trim();
      ctx.fill();
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--node-stroke").trim();
      ctx.lineWidth = 0.5;
      ctx.stroke();
    });

    // Draw viewport rectangle
    const width = this.canvas.width / this.dpr;
    const height = this.canvas.height / this.dpr;
    const vpX = (-this.offsetX / this.scale + width / 2) * scale;
    const vpY = (-this.offsetY / this.scale + height / 2) * scale;
    const vpW = width / this.scale * scale;
    const vpH = height / this.scale * scale;

    this.minimapViewport.style.left = `${vpX}px`;
    this.minimapViewport.style.top = `${vpY}px`;
    this.minimapViewport.style.width = `${vpW}px`;
    this.minimapViewport.style.height = `${vpH}px`;
  }

  // ============================================================================
  // Interaction
  // ============================================================================

  handleWheel(event) {
    event.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const factor = event.deltaY > 0 ? 1 - CONFIG.zoomSensitivity * Math.abs(event.deltaY) : 1 + CONFIG.zoomSensitivity * Math.abs(event.deltaY);
    this.zoomAt(factor, event.clientX, event.clientY);
  }

  handleMouseDown(event) {
    if (event.button !== 0) return; // Only left click
    this.canvas.focus();
    this.dragging = true;
    this.dragStartX = event.clientX;
    this.dragStartY = event.clientY;
    this.dragStartOffsetX = this.offsetX;
    this.dragStartOffsetY = this.offsetY;
    this.canvas.style.cursor = "grabbing";
  }

  handleMouseMove(event) {
    const rect = this.canvas.getBoundingClientRect();
    const world = this.screenToWorld(event.clientX, event.clientY);

    if (this.dragging) {
      const dx = event.clientX - this.dragStartX;
      const dy = event.clientY - this.dragStartY;
      this.offsetX = this.dragStartOffsetX + dx;
      this.offsetY = this.dragStartOffsetY + dy;
      this.targetOffsetX = this.offsetX;
      this.targetOffsetY = this.offsetY;
      return;
    }

    // Find hovered node
    let foundNode = null;
    let minDist = Infinity;

    this.nodes.forEach(node => {
      if (node.kind !== "file") return; // Only hover file nodes for performance
      const dx = node.x - world.x;
      const dy = node.y - world.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const radius = node.radius / this.scale;
      if (dist < radius && dist < minDist) {
        minDist = dist;
        foundNode = node;
      }
    });

    if (foundNode !== this.hoveredNode) {
      if (this.hoveredNode) this.hoveredNode.hovered = false;
      this.hoveredNode = foundNode;
      if (this.hoveredNode) this.hoveredNode.hovered = true;
      this.canvas.style.cursor = this.hoveredNode ? "pointer" : "grab";
    }
  }

  handleMouseUp(event) {
    if (this.dragging) {
      this.dragging = false;
      this.canvas.style.cursor = this.hoveredNode ? "pointer" : "grab";
    }
  }

  handleClick(event) {
    if (this.dragging) return; // Don't select after drag

    const rect = this.canvas.getBoundingClientRect();
    const world = this.screenToWorld(event.clientX, event.clientY);

    // Find clicked node
    let foundNode = null;
    let minDist = Infinity;

    this.nodes.forEach(node => {
      if (node.kind !== "file") return;
      const dx = node.x - world.x;
      const dy = node.y - world.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const radius = node.radius / this.scale;
      if (dist < radius && dist < minDist) {
        minDist = dist;
        foundNode = node;
      }
    });

    if (foundNode) {
      this.selectNode(foundNode.id);
    } else {
      this.clearSelection();
    }
  }

  handleKeyDown(event) {
    const zoomStep = 0.1;
    const panStep = 50;

    switch (event.key) {
      case "+":
      case "=":
        event.preventDefault();
        this.zoomAt(1 + zoomStep, this.canvas.width / 2, this.canvas.height / 2);
        break;
      case "-":
      case "_":
        event.preventDefault();
        this.zoomAt(1 - zoomStep, this.canvas.width / 2, this.canvas.height / 2);
        break;
      case "0":
        event.preventDefault();
        this.resetView();
        break;
      case "f":
      case "F":
        event.preventDefault();
        this.fitView();
        break;
      case "ArrowLeft":
        event.preventDefault();
        this.pan(panStep, 0);
        break;
      case "ArrowRight":
        event.preventDefault();
        this.pan(-panStep, 0);
        break;
      case "ArrowUp":
        event.preventDefault();
        this.pan(0, panStep);
        break;
      case "ArrowDown":
        event.preventDefault();
        this.pan(0, -panStep);
        break;
      case "Escape":
        this.clearSelection();
        break;
    }
  }

  // ============================================================================
  // Selection
  // ============================================================================

  selectNode(nodeId) {
    // Clear previous selection
    this.nodes.forEach(n => n.selected = false);
    this.edges.forEach(e => e.selected = false);
    this.selectedNodes.clear();

    const node = this.nodeMap.get(nodeId);
    if (node) {
      node.selected = true;
      this.selectedNodes.add(nodeId);

      // Highlight connected edges
      this.edges.forEach(edge => {
        if (edge.fromId === nodeId || edge.toId === nodeId) {
          edge.selected = true;
        }
      });

      this.selectedNode = node;
      this.showInspector(node);
    }
  }

  selectNodes(nodeIds) {
    this.nodes.forEach(n => n.selected = false);
    this.edges.forEach(e => e.selected = false);
    this.selectedNodes.clear();

    nodeIds.forEach(id => {
      const node = this.nodeMap.get(id);
      if (node) {
        node.selected = true;
        this.selectedNodes.add(id);
      }
    });

    this.edges.forEach(edge => {
      if (this.selectedNodes.has(edge.fromId) || this.selectedNodes.has(edge.toId)) {
        edge.selected = true;
      }
    });

    if (this.selectedNodes.size === 1) {
      const node = this.nodeMap.get([...this.selectedNodes][0]);
      this.selectedNode = node;
      this.showInspector(node);
    } else {
      this.selectedNode = null;
      this.showInspector(null);
    }
  }

  clearSelection() {
    this.nodes.forEach(n => n.selected = false);
    this.edges.forEach(e => e.selected = false);
    this.selectedNodes.clear();
    this.selectedNode = null;
    this.showInspector(null);
  }

  showInspector(node) {
    if (!node) {
      if (window.inspectorInstance) {
        window.inspectorInstance.renderPlaceholder();
      }
      return;
    }

    if (window.inspectorInstance) {
      if (node.kind === "file") {
        window.inspectorInstance.showFileNode(node, this.report);
      } else if (node.kind === "symbol") {
        window.inspectorInstance.showSymbolNode(node, this.report);
      } else {
        window.inspectorInstance.showExternalNode(node, this.report);
      }
    }

    // Open inspector on mobile
    if (window.innerWidth <= 900) {
      import("../navigation.js").then(m => m.openInspector());
    }
  }

  // ============================================================================
  // Animation Loop
  // ============================================================================

  startAnimation() {
    this.animating = true;
    requestAnimationFrame(this.animate);
  }

  stopAnimation() {
    this.animating = false;
  }

  animate() {
    if (!this.animating) return;

    // Smooth zoom/pan interpolation
    const lerp = 0.15;
    this.scale += (this.targetScale - this.scale) * lerp;
    this.offsetX += (this.targetOffsetX - this.offsetX) * lerp;
    this.offsetY += (this.targetOffsetY - this.offsetY) * lerp;

    this.render();

    requestAnimationFrame(this.animate);
  }

  // ============================================================================
  // Rendering
  // ============================================================================

  render() {
    const ctx = this.ctx;
    const width = this.canvas.width / this.dpr;
    const height = this.canvas.height / this.dpr;

    // Clear
    ctx.clearRect(0, 0, width, height);

    // Apply viewport transform
    this.applyTransform();

    // Draw edges first (behind nodes)
    this.renderEdges(ctx);

    // Draw nodes
    this.renderNodes(ctx);

    // Draw labels
    if (this.showLabels) {
      this.renderLabels(ctx);
    }

    // Reset transform
    this.resetTransform();

    // Update minimap
    if (this.showMinimap) {
      this.updateMinimap();
    }
  }

  renderEdges(ctx) {
    ctx.lineCap = "round";

    // Draw non-selected edges first
    this.edges.forEach(edge => {
      if (edge.selected) return;
      this.drawEdge(ctx, edge);
    });

    // Draw selected edges on top
    this.edges.forEach(edge => {
      if (!edge.selected) return;
      this.drawEdge(ctx, edge);
    });
  }

  drawEdge(ctx, edge) {
    if (!edge.from || !edge.to) return;

    const from = edge.from;
    const to = edge.to;

    const fromScreen = { x: from.x, y: from.y };
    const toScreen = { x: to.x, y: to.y };

    // Adjust for node radius
    const dx = toScreen.x - fromScreen.x;
    const dy = toScreen.y - fromScreen.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    const startX = fromScreen.x + ux * (from.radius + 2);
    const startY = fromScreen.y + uy * (from.radius + 2);
    const endX = toScreen.x - ux * (to.radius + 2);
    const endY = toScreen.y - uy * (to.radius + 2);

    const isHovered = edge.hovered;
    const isSelected = edge.selected;
    const isExternal = edge.external;
    const isResolved = edge.resolved;

    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);

    if (isSelected) {
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--node-stroke-selected").trim();
      ctx.lineWidth = CONFIG.edgeSelectedWidth;
    } else if (isHovered) {
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--edge-stroke-hover").trim();
      ctx.lineWidth = CONFIG.edgeHoverWidth;
    } else if (isExternal) {
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--edge-stroke").trim();
      ctx.lineWidth = CONFIG.edgeWidth;
      ctx.setLineDash([4, 4]);
    } else if (!isResolved) {
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--edge-stroke").trim();
      ctx.lineWidth = CONFIG.edgeWidth;
      ctx.setLineDash([2, 6]);
    } else {
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--edge-stroke").trim();
      ctx.lineWidth = CONFIG.edgeWidth;
      ctx.setLineDash([]);
    }

    ctx.stroke();
    ctx.setLineDash([]);

    // Arrowhead for directed edges
    if (dist > 20) {
      const arrowSize = 6;
      const angle = Math.atan2(dy, dx);
      ctx.beginPath();
      ctx.moveTo(endX, endY);
      ctx.lineTo(
        endX - arrowSize * Math.cos(angle - Math.PI / 6),
        endY - arrowSize * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        endX - arrowSize * Math.cos(angle + Math.PI / 6),
        endY - arrowSize * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
    }
  }

  renderNodes(ctx) {
    // Draw non-selected nodes first
    this.nodes.forEach(node => {
      if (!node.selected) this.drawNode(ctx, node);
    });

    // Draw selected nodes on top
    this.nodes.forEach(node => {
      if (node.selected) this.drawNode(ctx, node);
    });
  }

  drawNode(ctx, node) {
    const isHovered = node.hovered;
    const isSelected = node.selected;
    const r = node.radius;

    // Node fill
    ctx.beginPath();
    ctx.arc(node.x, node.y, r, 0, Math.PI * 2);

    let fillColor;
    if (isSelected) {
      fillColor = getComputedStyle(document.documentElement).getPropertyValue("--node-fill-selected").trim();
    } else if (isHovered) {
      fillColor = getComputedStyle(document.documentElement).getPropertyValue("--node-fill").trim();
    } else {
      fillColor = getComputedStyle(document.documentElement).getPropertyValue("--node-fill").trim();
    }
    ctx.fillStyle = fillColor;
    ctx.fill();

    // Node stroke
    let strokeColor;
    let lineWidth = 1.5;

    if (isSelected) {
      strokeColor = getComputedStyle(document.documentElement).getPropertyValue("--node-stroke-selected").trim();
      lineWidth = CONFIG.selectionRingWidth;
    } else if (isHovered) {
      strokeColor = getComputedStyle(document.documentElement).getPropertyValue("--node-stroke-hover").trim();
      lineWidth = 2;
    } else {
      strokeColor = getComputedStyle(document.documentElement).getPropertyValue("--node-stroke").trim();
    }

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidth;
    ctx.stroke();

    // External node indicator (dashed ring)
    if (node.kind === "external") {
      ctx.beginPath();
      ctx.arc(node.x, node.y, r + 3, 0, Math.PI * 2);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Symbol node indicator (inner dot)
    if (node.kind === "symbol") {
      ctx.beginPath();
      ctx.arc(node.x, node.y, Math.max(2, r * 0.4), 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.fill();
    }
  }

  renderLabels(ctx) {
    const style = getComputedStyle(document.documentElement);
    const textColor = style.getPropertyValue("--text-secondary").trim();
    const fontSize = CONFIG.labelFontSize;
    const fontFamily = style.getPropertyValue("--font-mono").trim() || "monospace";

    ctx.font = `${fontSize}px ${fontFamily}`;
    ctx.fillStyle = textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    // Only label file nodes that are large enough on screen
    const minScreenRadius = 12 / this.scale;

    this.nodes
      .filter(n => n.kind === "file" && n.radius / this.scale >= minScreenRadius)
      .forEach(node => {
        const label = node.label;
        const y = node.y + node.radius + 4;

        // Measure and cache
        if (!node.labelWidth) {
          node.labelWidth = ctx.measureText(label).width;
        }

        // Truncate if too wide
        let displayLabel = label;
        const maxWidth = CONFIG.labelMaxWidth / this.scale;
        if (node.labelWidth > maxWidth) {
          while (displayLabel.length > 1 && ctx.measureText(displayLabel + "…").width > maxWidth) {
            displayLabel = displayLabel.slice(0, -1);
          }
          displayLabel += "…";
        }

        // Background for readability
        const textMetrics = ctx.measureText(displayLabel);
        const padding = 2;
        const bgX = node.x - textMetrics.width / 2 - padding;
        const bgY = y - padding;
        const bgW = textMetrics.width + padding * 2;
        const bgH = fontSize + padding * 2;

        const bgColor = style.getPropertyValue("--surface-1").trim();
        ctx.fillStyle = bgColor;
        ctx.fillRect(bgX, bgY, bgW, bgH);

        // Text
        ctx.fillStyle = textColor;
        ctx.fillText(displayLabel, node.x, y);
      });
  }
}

// ============================================================================
// Initialization Function
// ============================================================================

let graphInstance = null;

export function initializeGraphView(canvas, overlay, report) {
  // Clean up previous instance
  if (graphInstance) {
    graphInstance.stopAnimation();
    graphInstance = null;
  }

  // Clear overlay
  overlay.innerHTML = "";

  // Create new instance
  graphInstance = new GraphView(canvas, overlay, report);
  window.graphInstance = graphInstance;

  // Setup UI controls
  setupGraphControls(graphInstance);

  return graphInstance;
}

function setupGraphControls(graphView) {
  const zoomIn = document.getElementById("zoom-in");
  const zoomOut = document.getElementById("zoom-out");
  const fitView = document.getElementById("fit-view");
  const resetView = document.getElementById("reset-view");
  const layoutSelect = document.getElementById("layout-select");
  const showLabels = document.getElementById("show-labels");
  const showMinimap = document.getElementById("show-minimap");

  if (zoomIn) zoomIn.addEventListener("click", () => graphView.zoomAt(1.2, graphView.canvas.width / 2, graphView.canvas.height / 2));
  if (zoomOut) zoomOut.addEventListener("click", () => graphView.zoomAt(0.83, graphView.canvas.width / 2, graphView.canvas.height / 2));
  if (fitView) fitView.addEventListener("click", () => graphView.fitView());
  if (resetView) resetView.addEventListener("click", () => graphView.resetView());
  if (layoutSelect) layoutSelect.addEventListener("change", (e) => graphView.setLayout(e.target.value));
  if (showLabels) showLabels.addEventListener("change", (e) => graphView.setShowLabels(e.target.checked));
  if (showMinimap) showMinimap.addEventListener("change", (e) => graphView.setShowMinimap(e.target.checked));
}