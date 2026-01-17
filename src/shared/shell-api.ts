/**
 * Shell API Interface Definition
 *
 * This file defines the typed contract for the shellApi - the narrow API surface
 * that modules running in iframes can access. This establishes the security boundary
 * where modules call `window.shellApi.*` only, with no direct Node/Electron access.
 *
 * Implementation note: This interface will be exposed to the renderer process via
 * Electron's contextBridge in preload.ts. All methods use IPC under the hood.
 */

// =============================================================================
// Supporting Types
// =============================================================================

/**
 * Options for the file open dialog.
 */
export interface FileDialogOptions {
  /** Dialog window title */
  title?: string;
  /** Default path to open the dialog in */
  defaultPath?: string;
  /** File type filters (e.g., [{ name: 'PDFs', extensions: ['pdf'] }]) */
  filters?: FileFilter[];
  /** Allow selecting multiple files */
  multiSelections?: boolean;
}

/**
 * Options for the file save dialog.
 */
export interface SaveDialogOptions {
  /** Dialog window title */
  title?: string;
  /** Default file name to suggest */
  defaultPath?: string;
  /** File type filters */
  filters?: FileFilter[];
}

/**
 * File type filter for dialogs.
 */
export interface FileFilter {
  /** Display name for the filter (e.g., "PDF Files") */
  name: string;
  /** File extensions without dots (e.g., ["pdf", "PDF"]) */
  extensions: string[];
}

/**
 * Status of a module's backend process.
 */
export type BackendStatus = 'starting' | 'ready' | 'error' | 'stopped';

/**
 * Detailed backend status information.
 */
export interface BackendStatusInfo {
  /** Current status of the backend */
  status: BackendStatus;
  /** Port number if backend is ready, null otherwise */
  port: number | null;
  /** Error message if status is 'error' */
  error?: string;
  /** Startup progress message if status is 'starting' */
  progress?: string;
}

/**
 * Log level for shell logging service.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * A single log entry in the centralized logging service.
 */
export interface LogEntry {
  /** Unique identifier for the log entry */
  id?: string;
  /** Source module or component that generated the log */
  source: string;
  /** Log severity level */
  level: LogLevel;
  /** Log message */
  message: string;
  /** Optional structured data associated with the log */
  data?: unknown;
  /** ISO 8601 timestamp (auto-generated if not provided) */
  timestamp?: string;
}

/**
 * Options for filtering log entries.
 */
export interface LogFilterOptions {
  /** Filter by source module */
  source?: string;
  /** Only return entries after this ISO 8601 timestamp */
  since?: string;
  /** Minimum log level to include */
  level?: LogLevel;
  /** Maximum number of entries to return */
  limit?: number;
}

/**
 * Information about a registered module.
 */
export interface ModuleInfo {
  /** Unique module identifier (e.g., "price-list", "equipment") */
  id: string;
  /** Human-readable module name */
  name: string;
  /** Whether the module has a backend process */
  hasBackend: boolean;
  /** Current backend status if applicable */
  backendStatus?: BackendStatus;
  /** Module icon path or identifier */
  icon?: string;
}

/**
 * Options for displaying a message dialog.
 */
export interface MessageDialogOptions {
  /** Dialog type affects icon display */
  type?: 'none' | 'info' | 'error' | 'question' | 'warning';
  /** Dialog title */
  title?: string;
  /** Main message to display */
  message: string;
  /** Additional detail text */
  detail?: string;
  /** Button labels (defaults to ['OK']) */
  buttons?: string[];
  /** Index of the default button */
  defaultId?: number;
  /** Index of the cancel button (for Escape key) */
  cancelId?: number;
}

/**
 * Result from a message dialog.
 */
export interface MessageDialogResult {
  /** Index of the clicked button */
  response: number;
  /** Whether the checkbox was checked (if shown) */
  checkboxChecked?: boolean;
}

/**
 * Backend crash information.
 */
export interface BackendCrashInfo {
  /** Module ID of the crashed backend */
  moduleId: string;
  /** Exit code if available */
  exitCode?: number;
  /** Error message or last output */
  error?: string;
}

/**
 * Function type for unsubscribing from events.
 */
export type UnsubscribeFn = () => void;

// =============================================================================
// Shell API Interface
// =============================================================================

/**
 * The Shell API interface - the typed contract for module-to-shell communication.
 *
 * Modules running in iframes access this via `window.shellApi`. All privileged
 * operations (file dialogs, backend ports, logging) flow through this API,
 * maintaining a clear security boundary.
 */
export interface ShellApi {
  // ---------------------------------------------------------------------------
  // File Operations
  // ---------------------------------------------------------------------------

  /**
   * Opens a native file dialog for selecting files.
   * @param options - Dialog configuration options
   * @returns Selected file path(s) or null if canceled
   */
  openFileDialog(options?: FileDialogOptions): Promise<string | string[] | null>;

  /**
   * Opens a native save dialog for choosing a save location.
   * @param options - Dialog configuration options
   * @returns Selected save path or null if canceled
   */
  saveFileDialog(options?: SaveDialogOptions): Promise<string | null>;

  /**
   * Opens a file or folder with the system's default application.
   * @param path - Absolute path to the file or folder to open
   */
  openPath(path: string): Promise<void>;

  // ---------------------------------------------------------------------------
  // Backend Management
  // ---------------------------------------------------------------------------

  /**
   * Gets the port number for a module's backend process.
   * @param moduleId - The module identifier (e.g., "price-list", "equipment")
   * @returns Port number if backend is ready, null otherwise
   */
  getBackendPort(moduleId: string): Promise<number | null>;

  /**
   * Gets detailed status information for a module's backend.
   * @param moduleId - The module identifier
   * @returns Backend status information
   */
  getBackendStatus(moduleId: string): Promise<BackendStatusInfo>;

  // ---------------------------------------------------------------------------
  // Logging (Centralized for Bug Spray)
  // ---------------------------------------------------------------------------

  /**
   * Centralized logging service for all modules.
   * Logs are stored in-memory and used by Bug Spray for error reporting.
   */
  log: {
    /**
     * Adds a log entry to the centralized log.
     * @param entry - The log entry to add
     */
    add(entry: LogEntry): Promise<void>;

    /**
     * Retrieves log entries, optionally filtered.
     * @param options - Filter options
     * @returns Array of log entries matching the filter
     */
    get(options?: LogFilterOptions): Promise<LogEntry[]>;

    /**
     * Retrieves log entries as formatted strings for display.
     * @param options - Filter options
     * @returns Array of formatted log strings
     */
    getFormatted(options?: LogFilterOptions): Promise<string[]>;

    /**
     * Checks if there are any error-level logs.
     * @param source - Optional source to check (all sources if omitted)
     * @returns True if error logs exist
     */
    hasErrors(source?: string): Promise<boolean>;

    /**
     * Clears all log entries. Use with caution.
     */
    clear(): Promise<void>;

    /**
     * Gets a list of all log sources that have entries.
     * @returns Array of source identifiers
     */
    getSources(): Promise<string[]>;
  };

  // ---------------------------------------------------------------------------
  // Identity / Configuration
  // ---------------------------------------------------------------------------

  /**
   * Gets the configured branch ID for this installation.
   * Used to identify which branch/location the app is running at.
   * @returns Branch ID string or null if not configured
   */
  getBranchId(): Promise<string | null>;

  /**
   * Sets the branch ID for this installation.
   * @param id - The branch identifier to store
   * @returns Success status and optional error message
   */
  setBranchId(id: string): Promise<{ success: boolean; error?: string }>;

  // ---------------------------------------------------------------------------
  // Module Information
  // ---------------------------------------------------------------------------

  /**
   * Gets information about all registered modules.
   * @returns Array of module information objects
   */
  getModules(): Promise<ModuleInfo[]>;

  /**
   * Gets the ID of the currently active/focused module.
   * @returns Module ID or null if no module is active
   */
  getActiveModule(): Promise<string | null>;

  // ---------------------------------------------------------------------------
  // UI Dialogs
  // ---------------------------------------------------------------------------

  /**
   * Shows a native message dialog.
   * @param options - Dialog configuration
   * @returns User's response (button index clicked)
   */
  showMessage(options: MessageDialogOptions): Promise<MessageDialogResult>;

  // ---------------------------------------------------------------------------
  // Events (Shell-to-Module Communication)
  // ---------------------------------------------------------------------------

  /**
   * Event listeners for shell-to-module communication.
   * Each method registers a callback and returns an unsubscribe function.
   */
  events: {
    /**
     * Called when a file is opened via the shell (e.g., File menu, drag-drop).
     * @param callback - Handler receiving the file path
     * @returns Unsubscribe function
     */
    onFileOpened(callback: (filePath: string) => void): UnsubscribeFn;

    /**
     * Called when the shell requests an export operation (e.g., File > Export).
     * @param callback - Handler to trigger export
     * @returns Unsubscribe function
     */
    onRequestExport(callback: () => void): UnsubscribeFn;

    /**
     * Called when a backend process crashes unexpectedly.
     * @param callback - Handler receiving crash information
     * @returns Unsubscribe function
     */
    onBackendCrashed(callback: (info: BackendCrashInfo) => void): UnsubscribeFn;

    /**
     * Called when a backend's status changes.
     * @param callback - Handler receiving the new status
     * @returns Unsubscribe function
     */
    onBackendStatusChange(callback: (moduleId: string, status: BackendStatus) => void): UnsubscribeFn;

    /**
     * Called during backend startup with progress updates.
     * @param callback - Handler receiving progress information
     * @returns Unsubscribe function
     */
    onBackendStartupProgress(callback: (moduleId: string, progress: string) => void): UnsubscribeFn;

    /**
     * Called when the shell wants to show the bug report modal.
     * @param callback - Handler to show the modal
     * @returns Unsubscribe function
     */
    onShowBugReportModal(callback: () => void): UnsubscribeFn;

    /**
     * Called when the shell requests the current app state for bug reports.
     * Module should respond by calling sendAppState().
     * @param callback - Handler to gather and send app state
     * @returns Unsubscribe function
     */
    onRequestAppState(callback: () => void): UnsubscribeFn;
  };

  /**
   * Sends the current app state to the shell (in response to onRequestAppState).
   * Used for bug reports to capture module state at time of issue.
   * @param state - Serializable object representing current module state
   */
  sendAppState(state: unknown): void;
}

// =============================================================================
// Bug Spray API (Development Mode Only)
// =============================================================================

/**
 * Bug report status for triage.
 */
export type BugReportStatus = 'open' | 'deferred' | 'closed';

/**
 * Filter options for listing bug reports.
 */
export interface BugReportFilters {
  status?: BugReportStatus;
  label?: string;
  hasError?: boolean;
}

/**
 * Summary information for a bug report.
 */
export interface BugReportSummary {
  id: string;
  title: string;
  status: BugReportStatus;
  priority: number;
  labels: string[];
  createdAt: string;
  hasError: boolean;
  voteCount?: number;
}

/**
 * Full detail for a bug report.
 */
export interface BugReportDetail extends BugReportSummary {
  description: string;
  logs?: string;
  appState?: unknown;
  systemInfo?: {
    platform: string;
    osVersion: string;
    appVersion: string;
  };
}

/**
 * Triage parameters for updating a bug report.
 */
export interface TriageParams {
  status?: BugReportStatus;
  priority?: number;
  addLabels?: string[];
  removeLabels?: string[];
  reason?: string;
}

/**
 * Extended Shell API including Bug Spray functionality.
 * These methods are only available in development mode.
 */
export interface ShellApiWithBugSpray extends ShellApi {
  /**
   * Bug Spray API - only available in development mode.
   */
  bugSpray: {
    /**
     * Checks if the app is running in development mode.
     * @returns True if development mode is enabled
     */
    isDevelopmentMode(): Promise<boolean>;

    /**
     * Gets a list of bug reports, optionally filtered.
     * @param filters - Optional filter criteria
     * @returns Array of bug report summaries
     */
    getBugReports(filters?: BugReportFilters): Promise<BugReportSummary[]>;

    /**
     * Gets full details for a specific bug report.
     * @param id - Bug report ID
     * @returns Full bug report detail or null if not found
     */
    getBugReportDetail(id: string): Promise<BugReportDetail | null>;

    /**
     * Triages a bug report (approve, reject, change priority, etc.).
     * @param id - Bug report ID
     * @param params - Triage parameters
     * @returns Success status and optional error
     */
    triageBugReport(id: string, params: TriageParams): Promise<{ success: boolean; error?: string }>;

    /**
     * Gets an attachment from a bug report.
     * @param id - Bug report ID
     * @param type - Attachment type (e.g., 'logs', 'screenshot')
     * @returns Attachment content as string or null
     */
    getAttachment(id: string, type: string): Promise<string | null>;

    /**
     * Submits a new bug report.
     * @param bugData - Bug report data
     * @returns Submission result
     */
    submitBugReport(bugData: {
      title: string;
      description: string;
      logs?: string;
      appState?: unknown;
    }): Promise<{ success: boolean; id?: string; error?: string }>;

    /**
     * Searches for similar existing bugs.
     * @param query - Search query
     * @returns Array of similar bug report summaries
     */
    searchSimilarBugs(query: string): Promise<BugReportSummary[]>;

    /**
     * Adds a "me too" vote to an existing bug report.
     * @param issueId - Bug report ID to vote on
     * @param note - Optional note from the voter
     * @returns Success status
     */
    meTooVote(issueId: string, note: string): Promise<{ success: boolean; error?: string }>;

    /**
     * Gets filtered logs suitable for bug reports.
     * @returns Array of formatted log strings
     */
    getFilteredLogs(): Promise<string[]>;

    /**
     * Resets the bug session (clears temporary bug report state).
     */
    resetBugSession(): Promise<void>;

    /**
     * Checks if there are error-level entries in the logs.
     * @returns True if errors exist
     */
    hasErrorInLogs(): Promise<boolean>;
  };
}

// =============================================================================
// Type Guards and Utilities
// =============================================================================

/**
 * Type guard to check if an API response indicates an error.
 */
export function isApiError(result: unknown): result is { error: true; message: string } {
  return (
    typeof result === 'object' &&
    result !== null &&
    'error' in result &&
    (result as any).error === true
  );
}

/**
 * Declare the global shellApi on the window object.
 * Modules can access this as `window.shellApi`.
 */
declare global {
  interface Window {
    shellApi?: ShellApi | ShellApiWithBugSpray;
  }
}
