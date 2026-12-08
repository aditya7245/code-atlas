/**
 * Frontend API Client for CodeAtlas
 *
 * Typed client for the local versioned JSON API. Handles loading, error,
 * and empty states. Uses only local endpoints (127.0.0.1).
 */

const API_BASE = "/api/v1";
const API_SCHEMA_VERSION = "1.0.0";

/** API error codes from the server */
export const API_ERROR_CODES = Object.freeze({
  NOT_FOUND: "API_NOT_FOUND",
  METHOD_NOT_ALLOWED: "API_METHOD_NOT_ALLOWED",
  NOT_IMPLEMENTED: "API_NOT_IMPLEMENTED",
  INTERNAL: "API_INTERNAL",
  INVALID_PATH: "INVALID_PATH",
  PATH_TRAVERSAL: "PATH_TRAVERSAL",
  SYMBOLIC_LINK_ESCAPE: "SYMBOLIC_LINK_ESCAPE",
});

/** Custom error class for API errors */
export class ApiError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }

  static fromResponse(response, body) {
    const code = body?.error?.code ?? "API_UNKNOWN";
    const message = body?.error?.message ?? `HTTP ${response.status}`;
    return new ApiError(code, message, response.status);
  }
}

/** Request options */
export interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
}

/** Health check response */
export interface HealthResponse {
  status: "ok";
  schemaVersion: string;
  apiVersion: string;
}

/** Full analysis report (MetricsReport) */
export interface AnalysisReport {
  schemaVersion: string;
  snapshotId: string;
  sections: Record<string, Metric[]>;
  metrics: Metric[];
  counters: Record<string, number>;
  diagnostics: Diagnostic[];
  formulaVersions: Record<string, string>;
}

/** Individual metric */
export interface Metric {
  id: string;
  label: string;
  value: number | string | boolean | null;
  unit: string;
  source: string;
  explanation: string;
  rank?: number;
}

/** Diagnostic entry */
export interface Diagnostic {
  code: string;
  severity: "error" | "warning" | "info";
  message: string;
  file: string | null;
  line: number | null;
}

/** Graph payload (for future use) */
export interface GraphResponse {
  schemaVersion: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  sccs: string[][];
  cycles: GraphCycle[];
  metrics: Record<string, NodeMetrics>;
  unresolved: Diagnostic[];
}

export interface GraphNode {
  id: string;
  kind: "file" | "symbol" | "external";
  path?: string;
  name?: string;
  language?: string;
  sizeBytes?: number;
  complexity?: number;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string | null;
  specifier: string;
  kind: string;
  line: number;
  resolved: boolean;
  external: boolean;
}

export interface GraphCycle {
  id: string;
  nodes: string[];
  kind: "self-loop" | "multi-node";
}

export interface NodeMetrics {
  fanIn: number;
  fanOut: number;
  degree: number;
}

/** Search response (for future use) */
export interface SearchResponse {
  schemaVersion: string;
  files: SearchResult[];
  symbols: SearchResult[];
}

export interface SearchResult {
  id: string;
  type: "file" | "symbol";
  path: string;
  name: string;
  language?: string;
  line?: number;
  score: number;
}

/** Time-travel response (for future use) */
export interface TimeTravelResponse {
  schemaVersion: string;
  commits: TimeTravelCommit[];
  current: string;
}

export interface TimeTravelCommit {
  hash: string;
  subject: string;
  author: string;
  timestamp: number;
  analysis: AnalysisReport;
}

/** Diff impact response (for future E1) */
export interface DiffImpactResponse {
  schemaVersion: string;
  changes: DiffChange[];
  impact: DiffImpact;
}

export interface DiffChange {
  status: "added" | "modified" | "deleted" | "renamed" | "copied";
  oldPath: string | null;
  newPath: string | null;
  insertions: number;
  deletions: number;
  binary: boolean;
}

export interface DiffImpact {
  directFiles: string[];
  indirectFiles: string[];
  affectedCycles: string[];
  hotspotDeltas: HotspotDelta[];
}

export interface HotspotDelta {
  path: string;
  change: "new" | "cleared" | "increased" | "decreased";
  baseScore: number | null;
  headScore: number | null;
}

/** Generic fetch with timeout and abort support */
async function fetchWithTimeout(url, options = {}, timeout = 30000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  const mergedSignal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;

  try {
    const response = await fetch(url, {
      ...options,
      signal: mergedSignal,
      headers: {
        "accept": "application/json",
        ...options.headers,
      },
    });
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Parse JSON response with error handling */
async function parseJsonResponse(response) {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ApiError(
      "API_INVALID_JSON",
      "Server returned invalid JSON",
      response.status,
    );
  }
}

/**
 * API Client class
 */
export class ApiClient {
  #baseUrl: string;

  constructor(baseUrl = "") {
    this.#baseUrl = baseUrl.replace(/\/$/, "");
  }

  get baseUrl() {
    return this.#baseUrl;
  }

  async #request(path, options = {}) {
    const url = `${this.#baseUrl}${API_BASE}${path}`;
    const requestOptions: RequestInit & { timeout?: number } = {
      method: "GET",
      credentials: "same-origin",
      ...options,
    };

    const timeout = requestOptions.timeout ?? 30000;
    delete requestOptions.timeout;

    let response;
    try {
      response = await fetchWithTimeout(url, requestOptions, timeout);
    } catch (error) {
      if (error.name === "AbortError") {
        throw new ApiError("API_TIMEOUT", "Request timed out", 408);
      }
      if (error.name === "TypeError" && error.message.includes("fetch")) {
        throw new ApiError("API_NETWORK", "Network error - is the server running?", 0);
      }
      throw error;
    }

    const body = await parseJsonResponse(response);

    if (!response.ok) {
      throw ApiError.fromResponse(response, body);
    }

    return body;
  }

  /**
   * Check server health and API version compatibility
   */
  async health(options?: RequestOptions): Promise<HealthResponse> {
    return this.#request("/health", options);
  }

  /**
   * Fetch the full analysis report (MetricsReport)
   */
  async getAnalysis(options?: RequestOptions): Promise<AnalysisReport> {
    return this.#request("/analysis", options);
  }

  /**
   * Fetch the dependency graph (Phase 4)
   */
  async getGraph(options?: RequestOptions): Promise<GraphResponse> {
    return this.#request("/graph", options);
  }

  /**
   * Search files and symbols (Phase 4)
   */
  async search(query, options?: RequestOptions): Promise<SearchResponse> {
    const params = new URLSearchParams({ q: query });
    return this.#request(`/search?${params.toString()}`, options);
  }

  /**
   * Get time-travel snapshot (Phase 5)
   */
  async getTimeTravel(commit, options?: RequestOptions): Promise<TimeTravelResponse> {
    const params = new URLSearchParams({ commit });
    return this.#request(`/time-travel?${params.toString()}`, options);
  }

  /**
   * Get diff impact preview (E1)
   */
  async getDiffImpact(base, head, options?: RequestOptions): Promise<DiffImpactResponse> {
    const params = new URLSearchParams({ base, head });
    return this.#request(`/diff?${params.toString()}`, options);
  }
}

/** Default client instance */
export const apiClient = new ApiClient();

/**
 * Fetch analysis with loading/error/empty state handling.
 * Returns an object with the report and metadata about the fetch state.
 */
export async function fetchAnalysisWithState(client = apiClient) {
  const state = {
    loading: true,
    error: null,
    empty: false,
    report: null,
  };

  try {
    const report = await client.getAnalysis();
    state.loading = false;
    state.report = report;
    state.empty = !report || (report.metrics?.length ?? 0) === 0;
    return state;
  } catch (error) {
    state.loading = false;
    state.error = error instanceof ApiError ? error : new ApiError("API_UNKNOWN", String(error), 0);
    return state;
  }
}

/**
 * Create a retry wrapper for failed requests
 */
export function withRetry(fn, maxRetries = 3, baseDelay = 500) {
  return async (...args) => {
    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await fn(...args);
      } catch (error) {
        lastError = error;
        if (attempt < maxRetries) {
          const delay = baseDelay * Math.pow(2, attempt);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }
    throw lastError;
  };
}