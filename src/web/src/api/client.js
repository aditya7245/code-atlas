/**
 * Frontend API Client for CodeAtlas
 *
 * Typed client for the local versioned JSON API. Handles loading, error,
 * and empty states. Uses only local endpoints (127.0.0.1).
 *
 * @module api/client
 */

const API_BASE = "/api/v1";
const API_SCHEMA_VERSION = "1.0.0";

/** @type {Readonly<{
 *   NOT_FOUND: "API_NOT_FOUND",
 *   METHOD_NOT_ALLOWED: "API_METHOD_NOT_ALLOWED",
 *   NOT_IMPLEMENTED: "API_NOT_IMPLEMENTED",
 *   INTERNAL: "API_INTERNAL",
 *   INVALID_PATH: "INVALID_PATH",
 *   PATH_TRAVERSAL: "PATH_TRAVERSAL",
 *   SYMBOLIC_LINK_ESCAPE: "SYMBOLIC_LINK_ESCAPE"
 * }>} */
export const API_ERROR_CODES = Object.freeze({
  NOT_FOUND: "API_NOT_FOUND",
  METHOD_NOT_ALLOWED: "API_METHOD_NOT_ALLOWED",
  NOT_IMPLEMENTED: "API_NOT_IMPLEMENTED",
  INTERNAL: "API_INTERNAL",
  INVALID_PATH: "INVALID_PATH",
  PATH_TRAVERSAL: "PATH_TRAVERSAL",
  SYMBOLIC_LINK_ESCAPE: "SYMBOLIC_LINK_ESCAPE",
});

/**
 * Custom error class for API errors
 */
export class ApiError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} status
   */
  constructor(code, message, status) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }

  /**
   * @param {Response} response
   * @param {object} body
   * @returns {ApiError}
   */
  static fromResponse(response, body) {
    const code = body?.error?.code ?? "API_UNKNOWN";
    const message = body?.error?.message ?? `HTTP ${response.status}`;
    return new ApiError(code, message, response.status);
  }
}

/**
 * @typedef {object} RequestOptions
 * @property {AbortSignal} [signal]
 * @property {number} [timeout]
 */

/**
 * @typedef {object} HealthResponse
 * @property {"ok"} status
 * @property {string} schemaVersion
 * @property {string} apiVersion
 */

/**
 * @typedef {object} Metric
 * @property {string} id
 * @property {string} label
 * @property {number|string|boolean|null} value
 * @property {string} unit
 * @property {string} source
 * @property {string} explanation
 * @property {number} [rank]
 */

/**
 * @typedef {object} Diagnostic
 * @property {string} code
 * @property {"error"|"warning"|"info"} severity
 * @property {string} message
 * @property {string|null} file
 * @property {number|null} line
 */

/**
 * @typedef {object} AnalysisReport
 * @property {string} schemaVersion
 * @property {string} snapshotId
 * @property {Record<string, Metric[]>} sections
 * @property {Metric[]} metrics
 * @property {Record<string, number>} counters
 * @property {Diagnostic[]} diagnostics
 * @property {Record<string, string>} formulaVersions
 */

/**
 * @typedef {object} GraphNode
 * @property {string} id
 * @property {"file"|"symbol"|"external"} kind
 * @property {string} [path]
 * @property {string} [name]
 * @property {string} [language]
 * @property {number} [sizeBytes]
 * @property {number} [complexity]
 */

/**
 * @typedef {object} GraphEdge
 * @property {string} id
 * @property {string} from
 * @property {string|null} to
 * @property {string} specifier
 * @property {string} kind
 * @property {number} line
 * @property {boolean} resolved
 * @property {boolean} external
 */

/**
 * @typedef {object} GraphCycle
 * @property {string} id
 * @property {string[]} nodes
 * @property {"self-loop"|"multi-node"} kind
 */

/**
 * @typedef {object} NodeMetrics
 * @property {number} fanIn
 * @property {number} fanOut
 * @property {number} degree
 */

/**
 * @typedef {object} GraphResponse
 * @property {string} schemaVersion
 * @property {GraphNode[]} nodes
 * @property {GraphEdge[]} edges
 * @property {string[][]} sccs
 * @property {GraphCycle[]} cycles
 * @property {Record<string, NodeMetrics>} metrics
 * @property {Diagnostic[]} unresolved
 */

/**
 * @typedef {object} SearchResult
 * @property {string} id
 * @property {"file"|"symbol"} type
 * @property {string} path
 * @property {string} name
 * @property {string} [language]
 * @property {number} [line]
 * @property {number} score
 */

/**
 * @typedef {object} SearchResponse
 * @property {string} schemaVersion
 * @property {SearchResult[]} files
 * @property {SearchResult[]} symbols
 */

/**
 * @typedef {object} TimeTravelCommit
 * @property {string} hash
 * @property {string} subject
 * @property {string} author
 * @property {number} timestamp
 * @property {AnalysisReport} analysis
 */

/**
 * @typedef {object} TimeTravelResponse
 * @property {string} schemaVersion
 * @property {TimeTravelCommit[]} commits
 * @property {string} current
 */

/**
 * @typedef {object} DiffChange
 * @property {"added"|"modified"|"deleted"|"renamed"|"copied"} status
 * @property {string|null} oldPath
 * @property {string|null} newPath
 * @property {number} insertions
 * @property {number} deletions
 * @property {boolean} binary
 */

/**
 * @typedef {object} HotspotDelta
 * @property {string} path
 * @property {"new"|"cleared"|"increased"|"decreased"} change
 * @property {number|null} baseScore
 * @property {number|null} headScore
 */

/**
 * @typedef {object} DiffImpact
 * @property {string[]} directFiles
 * @property {string[]} indirectFiles
 * @property {string[]} affectedCycles
 * @property {HotspotDelta[]} hotspotDeltas
 */

/**
 * @typedef {object} DiffImpactResponse
 * @property {string} schemaVersion
 * @property {DiffChange[]} changes
 * @property {DiffImpact} impact
 */

/** Generic fetch with timeout and abort support */
/**
 * @param {string} url
 * @param {RequestInit} [options]
 * @param {number} [timeout]
 * @returns {Promise<Response>}
 */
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
/**
 * @param {Response} response
 * @returns {Promise<object|null>}
 */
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
  /** @type {string} */
  #baseUrl = "";

  /**
   * @param {string} [baseUrl]
   */
  constructor(baseUrl = "") {
    this.#baseUrl = baseUrl.replace(/\/$/, "");
  }

  /**
   * @returns {string}
   */
  get baseUrl() {
    return this.#baseUrl;
  }

  /**
   * @param {string} path
   * @param {RequestInit & { timeout?: number }} [options]
   * @returns {Promise<object>}
   */
  async #request(path, options = {}) {
    const url = `${this.#baseUrl}${API_BASE}${path}`;
    /** @type {RequestInit & { timeout?: number }} */
    const requestOptions = {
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
   * @param {RequestOptions} [options]
   * @returns {Promise<HealthResponse>}
   */
  async health(options) {
    return this.#request("/health", options);
  }

  /**
   * Fetch the full analysis report (MetricsReport)
   * @param {RequestOptions} [options]
   * @returns {Promise<AnalysisReport>}
   */
  async getAnalysis(options) {
    return this.#request("/analysis", options);
  }

  /**
   * Fetch the dependency graph (Phase 4)
   * @param {RequestOptions} [options]
   * @returns {Promise<GraphResponse>}
   */
  async getGraph(options) {
    return this.#request("/graph", options);
  }

  /**
   * Search files and symbols (Phase 4)
   * @param {string} query
   * @param {RequestOptions} [options]
   * @returns {Promise<SearchResponse>}
   */
  async search(query, options) {
    const params = new URLSearchParams({ q: query });
    return this.#request(`/search?${params.toString()}`, options);
  }

  /**
   * Get time-travel snapshot (Phase 5)
   * @param {string} commit
   * @param {RequestOptions} [options]
   * @returns {Promise<TimeTravelResponse>}
   */
  async getTimeTravel(commit, options) {
    const params = new URLSearchParams({ commit });
    return this.#request(`/time-travel?${params.toString()}`, options);
  }

  /**
   * Get diff impact preview (E1)
   * @param {string} base
   * @param {string} head
   * @param {RequestOptions} [options]
   * @returns {Promise<DiffImpactResponse>}
   */
  async getDiffImpact(base, head, options) {
    const params = new URLSearchParams({ base, head });
    return this.#request(`/diff?${params.toString()}`, options);
  }
}

/** Default client instance */
export const apiClient = new ApiClient();

/**
 * Fetch analysis with loading/error/empty state handling.
 * Returns an object with the report and metadata about the fetch state.
 * @param {ApiClient} [client]
 * @returns {Promise<{loading: boolean, error: ApiError|null, empty: boolean, report: AnalysisReport|null}>}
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
 * @template T
 * @param {(...args: unknown[]) => Promise<T>} fn
 * @param {number} [maxRetries]
 * @param {number} [baseDelay]
 * @returns {(...args: unknown[]) => Promise<T>}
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