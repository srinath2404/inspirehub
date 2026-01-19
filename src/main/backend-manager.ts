/**
 * Generic Backend Manager
 *
 * Manages the lifecycle of Python backend processes for inspirehub modules.
 * Replaces the per-module functions in python-bridge.ts with a single,
 * parameterized manager that handles any backend defined in a module manifest.
 *
 * Each backend is identified by a moduleId and managed independently.
 * The manager handles:
 * - Port allocation within specified ranges
 * - Python environment detection (venv vs bundled)
 * - Process spawning with sanitized environment
 * - READY signal detection (READY:port:token protocol)
 * - Graceful shutdown with SIGTERM → timeout → SIGKILL
 * - Status and progress events
 */

import { spawn, ChildProcess } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as net from "net";
import { app } from "electron";
import kill from "tree-kill";
import { EventEmitter } from "events";

// ============================================================
// Build Config Loading
// ============================================================

interface BuildConfig {
  DATABASE_URL?: string;
}

/**
 * Load build-time configuration from config.json (injected during CI build).
 * Falls back to environment variables for development.
 */
function loadBuildConfig(): BuildConfig {
  // First try environment variable (for development)
  if (process.env.DATABASE_URL) {
    return { DATABASE_URL: process.env.DATABASE_URL };
  }
  // Then try config file (for packaged app)
  try {
    const configPath = path.join(__dirname, "..", "config.json");
    const config = JSON.parse(fs.readFileSync(configPath, "utf-8"));
    return { DATABASE_URL: config.DATABASE_URL || "" };
  } catch {
    return {};
  }
}

const buildConfig = loadBuildConfig();

// ============================================================
// Types
// ============================================================

/**
 * Possible states for a backend process.
 */
export type BackendStatus = "stopped" | "starting" | "ready" | "error";

/**
 * Configuration for starting a backend.
 */
export interface BackendConfig {
  /**
   * Path to the Python script entry point.
   * For development, this is the script path.
   * For production, this determines the bundled executable name.
   */
  entry: string;

  /**
   * Port range [start, end] inclusive for the backend server.
   * The manager will find an available port within this range.
   */
  portRange: [number, number];

  /**
   * Optional working directory for the subprocess.
   * If not provided, uses the default (project root in dev, app resources in prod).
   */
  cwd?: string;

  /**
   * Optional production binary name override.
   * If not provided, derives from moduleId (e.g., "equipment" -> "equipment-backend").
   */
  productionBinaryName?: string;
}

/**
 * Internal state for a running backend instance.
 */
interface BackendInstance {
  moduleId: string;
  process: ChildProcess | null;
  port: number | null;
  shutdownToken: string | null;
  status: BackendStatus;
  error?: string;
}

/**
 * Events emitted by the BackendManager.
 *
 * - 'status-change': (moduleId: string, status: BackendStatus, details?: object) => void
 * - 'ready': (moduleId: string, port: number) => void
 * - 'error': (moduleId: string, error: Error) => void
 * - 'stopped': (moduleId: string) => void
 * - 'startup-progress': (moduleId: string, info: { elapsed: number, maxWait: number }) => void
 * - 'crashed': (moduleId: string, info: { code: number | null, signal: string | null }) => void
 */
export interface BackendManagerEvents {
  on(
    event: "status-change",
    listener: (
      moduleId: string,
      status: BackendStatus,
      details?: object
    ) => void
  ): this;
  on(
    event: "ready",
    listener: (moduleId: string, port: number) => void
  ): this;
  on(event: "error", listener: (moduleId: string, error: Error) => void): this;
  on(event: "stopped", listener: (moduleId: string) => void): this;
  on(
    event: "startup-progress",
    listener: (
      moduleId: string,
      info: { elapsed: number; maxWait: number }
    ) => void
  ): this;
  on(
    event: "crashed",
    listener: (
      moduleId: string,
      info: { code: number | null; signal: string | null }
    ) => void
  ): this;
  emit(event: string, ...args: unknown[]): boolean;
}

// ============================================================
// Constants
// ============================================================

// Startup configuration
// Increased to 45s to accommodate slow machines and large PDFs during extraction.
const STARTUP_TIMEOUT_MS = 45000;
const PROGRESS_INTERVAL_MS = 2000;

// ============================================================
// Logging
// ============================================================

const logFile = path.join(app.getPath("userData"), "backend-manager.log");
const logFileOld = path.join(app.getPath("userData"), "backend-manager.log.old");
const LOG_MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

/**
 * Rotate log file if it exceeds the size limit.
 */
function rotateLogIfNeeded(): void {
  try {
    const stats = fs.statSync(logFile);
    if (stats.size >= LOG_MAX_SIZE_BYTES) {
      fs.renameSync(logFile, logFileOld);
    }
  } catch {
    // File doesn't exist or other error - ignore
  }
}

/**
 * Clear log file at startup.
 */
function clearLogOnStartup(): void {
  try {
    if (fs.existsSync(logFile)) {
      fs.renameSync(logFile, logFileOld);
    }
  } catch {
    // Ignore - file may not exist or rename may fail
  }
}

function log(msg: string): void {
  const timestamp = new Date().toISOString();
  const line = `${timestamp} - ${msg}\n`;
  console.log(`[BackendManager] ${msg}`);
  try {
    rotateLogIfNeeded();
    fs.appendFileSync(logFile, line);
  } catch {
    // ignore
  }
}

// ============================================================
// Utility Functions
// ============================================================

/**
 * Check if a port is available.
 */
function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => {
      resolve(false);
    });
    server.once("listening", () => {
      server.close(() => {
        resolve(true);
      });
    });
    server.listen(port, "127.0.0.1");
  });
}

/**
 * Find an available port in the specified range.
 * @param startPort - First port to try
 * @param endPort - Last port to try
 * @param moduleId - Module identifier for logging
 * @returns An available port
 * @throws {Error} If no ports are available in the range
 */
async function findAvailablePort(
  startPort: number,
  endPort: number,
  moduleId: string
): Promise<number> {
  for (let port = startPort; port <= endPort; port++) {
    if (await isPortAvailable(port)) {
      log(`Found available port for ${moduleId}: ${port}`);
      return port;
    }
    log(`Port ${port} is in use, trying next...`);
  }
  throw new Error(
    `No available ports for ${moduleId} in range ${startPort}-${endPort}`
  );
}

/**
 * Get the path to the Python interpreter.
 * In development, uses the project's virtual environment.
 * In production, returns null (bundled executable doesn't need Python path).
 */
function getVenvPythonPath(): string | null {
  const isDev = process.env.NODE_ENV === "development";

  if (!isDev) {
    return null;
  }

  // Development: use project's virtual environment
  // Use app.getAppPath() for robust path resolution instead of hardcoded relative paths
  const projectRoot = app.getAppPath();
  const venvPython =
    process.platform === "win32"
      ? path.join(projectRoot, ".venv", "Scripts", "python.exe")
      : path.join(projectRoot, ".venv", "bin", "python");

  if (!fs.existsSync(venvPython)) {
    throw new Error(
      `Python virtual environment not found at: ${venvPython}\n` +
        'Please run "uv sync" or "python -m venv .venv && pip install -r requirements.txt" to create it.'
    );
  }

  return venvPython;
}

/**
 * Create a sanitized environment for the Python subprocess.
 * Only passes necessary environment variables, excluding sensitive ones
 * like SSH keys, cloud credentials, and personal identifiers.
 */
function sanitizeEnvironment(): NodeJS.ProcessEnv {
  const allowedVars = [
    // Path variables essential for finding executables and libraries
    "PATH",
    "PYTHONPATH",
    "PYTHONHOME",
    // System locale settings for proper text handling
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    // Temp directory for file operations
    "TMPDIR",
    "TEMP",
    "TMP",
    // Platform-specific
    "SystemRoot", // Windows: required for many operations
    "SYSTEMROOT", // Windows: alternate casing
    "WINDIR", // Windows: Windows directory
    "COMSPEC", // Windows: command processor
    // macOS-specific paths that may be needed for fonts/libraries
    "DYLD_LIBRARY_PATH",
    "DYLD_FALLBACK_LIBRARY_PATH",
    // Linux library paths
    "LD_LIBRARY_PATH",
    // Development/debug flags
    "NODE_ENV",
    "PYTHON_BACKEND_DEBUG",
  ];

  const sanitizedEnv: NodeJS.ProcessEnv = {};

  for (const varName of allowedVars) {
    if (process.env[varName] !== undefined) {
      sanitizedEnv[varName] = process.env[varName];
    }
  }

  // Add DATABASE_URL from build config (injected at build time or from env)
  if (buildConfig.DATABASE_URL) {
    sanitizedEnv.DATABASE_URL = buildConfig.DATABASE_URL;
    log(`DATABASE_URL configured for backend`);
  }

  return sanitizedEnv;
}

/**
 * Kill a process with timeout, returning a promise.
 */
function killWithTimeout(
  pid: number,
  signal: string,
  timeoutMs: number = 5000
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Kill ${signal} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    kill(pid, signal, (err?: Error) => {
      clearTimeout(timeout);
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

/**
 * Check if a process is still running.
 */
function isProcessRunning(pid: number): boolean {
  try {
    // Sending signal 0 checks if process exists without killing it
    process.kill(pid, 0);
    return true;
  } catch (e: unknown) {
    // ESRCH means process doesn't exist, EPERM means it exists but we can't signal it
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

// ============================================================
// BackendManager Class
// ============================================================

/**
 * Manages Python backend processes for inspirehub modules.
 *
 * Usage:
 * ```typescript
 * import { backendManager } from './backend-manager';
 *
 * // Start a backend
 * const port = await backendManager.start('equipment', {
 *   entry: 'equipment/api.py',
 *   portRange: [8090, 8099],
 *   cwd: '/path/to/python'
 * });
 *
 * // Check status
 * if (backendManager.isReady('equipment')) {
 *   console.log(`Equipment backend running on port ${backendManager.getPort('equipment')}`);
 * }
 *
 * // Listen for events
 * backendManager.getEvents().on('crashed', (moduleId, info) => {
 *   console.error(`${moduleId} crashed with code ${info.code}`);
 * });
 *
 * // Stop all backends on app quit
 * await backendManager.stopAll();
 * ```
 */
export class BackendManager {
  private backends: Map<string, BackendInstance> = new Map();
  private events: EventEmitter = new EventEmitter();
  private logCleared: boolean = false;

  /**
   * Start a backend for the specified module.
   *
   * @param moduleId - Unique identifier for the module
   * @param config - Backend configuration
   * @returns The port the backend is running on
   * @throws {Error} If the backend fails to start
   */
  async start(moduleId: string, config: BackendConfig): Promise<number> {
    // Clear log on first start
    if (!this.logCleared) {
      clearLogOnStartup();
      this.logCleared = true;
    }

    // Check if already running
    const existing = this.backends.get(moduleId);
    if (existing && existing.status === "ready") {
      log(`Backend ${moduleId} is already running on port ${existing.port}`);
      return existing.port!;
    }

    // Create initial instance
    const instance: BackendInstance = {
      moduleId,
      process: null,
      port: null,
      shutdownToken: null,
      status: "starting",
    };
    this.backends.set(moduleId, instance);
    this.events.emit("status-change", moduleId, "starting");

    // Determine executable and arguments
    const isDev = process.env.NODE_ENV === "development";
    let executable: string;
    let args: string[];
    const cwd: string | undefined = config.cwd;

    if (isDev) {
      // Development: use venv Python
      const venvPython = getVenvPythonPath();
      if (!venvPython) {
        const error = new Error("Failed to get Python path in development mode");
        this.setError(moduleId, error);
        throw error;
      }
      executable = venvPython;

      // Check if entry looks like a module path (e.g., "equipment.api")
      if (config.entry.includes(".") && !config.entry.endsWith(".py")) {
        // Module-style import
        args = ["-m", config.entry];
      } else {
        // Script path
        // Use app.getAppPath() for robust path resolution instead of hardcoded relative paths
        const projectRoot = app.getAppPath();
        const scriptPath = path.isAbsolute(config.entry)
          ? config.entry
          : path.join(projectRoot, config.entry);

        if (!fs.existsSync(scriptPath)) {
          const error = new Error(`Backend script not found at: ${scriptPath}`);
          this.setError(moduleId, error);
          throw error;
        }
        args = [scriptPath];
      }

      // Add debug flag if enabled
      if (process.env.PYTHON_BACKEND_DEBUG === "1") {
        log(
          `WARNING: Debug mode enabled for ${moduleId} via PYTHON_BACKEND_DEBUG=1`
        );
        args.push("--debug");
      }
    } else {
      // Production: use bundled PyInstaller executable
      const binaryName =
        config.productionBinaryName ||
        `${moduleId}-backend${process.platform === "win32" ? ".exe" : ""}`;
      executable = path.join(process.resourcesPath, moduleId + "-backend", binaryName);

      if (!fs.existsSync(executable)) {
        const error = new Error(
          `Backend executable not found at: ${executable}\n` +
            "The application may not have been packaged correctly."
        );
        this.setError(moduleId, error);
        throw error;
      }
      args = [];
    }

    log(`Starting backend ${moduleId}: ${executable} ${args.join(" ")}`);
    log(`Working directory: ${cwd || "(default)"}`);

    // Find available port
    let port: number;
    try {
      port = await findAvailablePort(
        config.portRange[0],
        config.portRange[1],
        moduleId
      );
    } catch (err) {
      this.setError(
        moduleId,
        err instanceof Error ? err : new Error(String(err))
      );
      throw err;
    }

    // Spawn the process
    return new Promise((resolve, reject) => {
      const fullArgs = [...args, "--port", port.toString()];
      const sanitizedEnv = sanitizeEnvironment();

      const childProcess = spawn(executable, fullArgs, {
        stdio: ["pipe", "pipe", "pipe"],
        env: sanitizedEnv,
        cwd,
      });

      instance.process = childProcess;

      let started = false;
      let finished = false;
      const startTime = Date.now();

      // Emit progress events during startup
      const progressInterval = setInterval(() => {
        if (!started) {
          const elapsed = Math.round((Date.now() - startTime) / 1000);
          log(`${moduleId} startup progress: ${elapsed}s elapsed`);
          this.events.emit("startup-progress", moduleId, {
            elapsed,
            maxWait: Math.round(STARTUP_TIMEOUT_MS / 1000),
          });
        }
      }, PROGRESS_INTERVAL_MS);

      // Timeout if backend doesn't start
      const startupTimeout = setTimeout(() => {
        if (!started) {
          finish(
            false,
            new Error(
              `Backend ${moduleId} failed to start within ${STARTUP_TIMEOUT_MS / 1000} seconds`
            )
          );
        }
      }, STARTUP_TIMEOUT_MS);

      // Helper to clean up timers and finish (only runs once)
      const finish = (success: boolean, result: number | Error): void => {
        if (finished) return;
        finished = true;
        clearInterval(progressInterval);
        clearTimeout(startupTimeout);
        if (success) {
          resolve(result as number);
        } else {
          reject(result);
        }
      };

      childProcess.stdout?.on("data", (data: Buffer) => {
        const output = data.toString();

        // Look for the READY signal with format READY:port:token
        if (!started && output.includes("READY:")) {
          const match = output.match(/^READY:(\d+):([A-Za-z0-9_-]+)$/m);
          if (match) {
            instance.port = parseInt(match[1], 10);
            instance.shutdownToken = match[2];
            instance.status = "ready";
            started = true;
            this.events.emit("status-change", moduleId, "ready");
            this.events.emit("ready", moduleId, instance.port);
            log(`[${moduleId} stdout] READY signal received on port ${instance.port}`);
            finish(true, instance.port);
            return;
          }
        }

        // Log other stdout lines, but redact any READY signals to avoid leaking shutdown tokens
        const redactedOutput = output.replace(/^READY:\d+:[A-Za-z0-9_-]+$/gm, "READY:[REDACTED]");
        log(`[${moduleId} stdout] ${redactedOutput}`);
      });

      childProcess.stderr?.on("data", (data: Buffer) => {
        log(`[${moduleId} stderr] ${data.toString()}`);
      });

      childProcess.on("error", (error: Error) => {
        log(`Failed to start ${moduleId} process: ${error.message}`);
        if (!started) {
          this.setError(moduleId, error);
          finish(false, error);
        }
      });

      childProcess.on(
        "exit",
        (code: number | null, signal: NodeJS.Signals | null) => {
          log(`${moduleId} process exited with code ${code}, signal ${signal}`);
          const wasReady = instance.status === "ready";

          instance.process = null;
          instance.port = null;
          instance.shutdownToken = null;

          // Only emit crash if it was ready (not intentional stop)
          if (wasReady && code !== 0) {
            instance.status = "error";
            instance.error = `Process exited with code ${code}`;
            this.events.emit("status-change", moduleId, "error", {
              code,
              signal,
            });
            this.events.emit("crashed", moduleId, { code, signal });
          } else {
            instance.status = "stopped";
            this.events.emit("status-change", moduleId, "stopped");
            this.events.emit("stopped", moduleId);
          }

          if (!started) {
            const error = new Error(
              `${moduleId} process exited unexpectedly (code: ${code}, signal: ${signal})`
            );
            this.setError(moduleId, error);
            finish(false, error);
          }
        }
      );
    });
  }

  /**
   * Stop a specific backend.
   *
   * @param moduleId - The module identifier
   */
  async stop(moduleId: string): Promise<void> {
    const instance = this.backends.get(moduleId);
    if (!instance || !instance.process) {
      return;
    }

    log(`Stopping backend ${moduleId}...`);

    // Mark as stopped to prevent crash event
    instance.status = "stopped";

    const pid = instance.process.pid;
    if (!pid) {
      log(`No PID available for ${moduleId} process`);
      return;
    }

    // Clear references immediately to prevent re-entry
    instance.process = null;
    instance.port = null;
    instance.shutdownToken = null;
    this.events.emit("status-change", moduleId, "stopped");
    this.events.emit("stopped", moduleId);

    // Attempt graceful shutdown with SIGTERM
    try {
      await killWithTimeout(pid, "SIGTERM", 3000);
      log(`Successfully stopped ${moduleId} (PID ${pid}) with SIGTERM`);
      return;
    } catch (err) {
      log(
        `SIGTERM failed for ${moduleId} PID ${pid}: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    // Check if process is still running before trying SIGKILL
    if (!isProcessRunning(pid)) {
      log(`${moduleId} process ${pid} already terminated`);
      return;
    }

    // Force kill with SIGKILL
    try {
      await killWithTimeout(pid, "SIGKILL", 3000);
      log(`Successfully stopped ${moduleId} (PID ${pid}) with SIGKILL`);
      return;
    } catch (err) {
      log(
        `SIGKILL failed for ${moduleId} PID ${pid}: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    // Final check - if process is still running, log warning
    if (isProcessRunning(pid)) {
      log(
        `WARNING: Failed to terminate ${moduleId} process ${pid}. Manual cleanup may be required.`
      );
      if (process.platform !== "win32") {
        try {
          process.kill(pid, "SIGKILL");
          log(`Direct SIGKILL sent to ${moduleId} PID ${pid}`);
        } catch (e) {
          log(
            `Direct SIGKILL failed: ${e instanceof Error ? e.message : String(e)}`
          );
        }
      }
    } else {
      log(`${moduleId} process ${pid} confirmed terminated`);
    }
  }

  /**
   * Stop all running backends.
   */
  async stopAll(): Promise<void> {
    const stopPromises: Promise<void>[] = [];

    for (const [moduleId] of this.backends) {
      stopPromises.push(this.stop(moduleId));
    }

    await Promise.all(stopPromises);
    log("All backends stopped");
  }

  /**
   * Get the port for a running backend.
   *
   * @param moduleId - The module identifier
   * @returns The port number or null if not running
   */
  getPort(moduleId: string): number | null {
    return this.backends.get(moduleId)?.port ?? null;
  }

  /**
   * Get the shutdown token for a backend (used for authenticated shutdown).
   *
   * @param moduleId - The module identifier
   * @returns The shutdown token or null if not running
   */
  getShutdownToken(moduleId: string): string | null {
    return this.backends.get(moduleId)?.shutdownToken ?? null;
  }

  /**
   * Get the status of a backend.
   *
   * @param moduleId - The module identifier
   * @returns The current status
   */
  getStatus(moduleId: string): BackendStatus {
    return this.backends.get(moduleId)?.status ?? "stopped";
  }

  /**
   * Check if a backend is ready (running and accepting connections).
   *
   * @param moduleId - The module identifier
   * @returns True if the backend is ready
   */
  isReady(moduleId: string): boolean {
    const instance = this.backends.get(moduleId);
    return (
      instance?.status === "ready" &&
      instance.process !== null &&
      instance.port !== null
    );
  }

  /**
   * Get the last error for a backend.
   *
   * @param moduleId - The module identifier
   * @returns The error message or undefined
   */
  getError(moduleId: string): string | undefined {
    return this.backends.get(moduleId)?.error;
  }

  /**
   * Get the event emitter for backend events.
   *
   * Events:
   * - 'status-change': (moduleId, status, details?) - Status changed
   * - 'ready': (moduleId, port) - Backend is ready
   * - 'error': (moduleId, error) - Error occurred
   * - 'stopped': (moduleId) - Backend stopped
   * - 'startup-progress': (moduleId, { elapsed, maxWait }) - Startup progress
   * - 'crashed': (moduleId, { code, signal }) - Backend crashed
   *
   * @returns The EventEmitter instance
   */
  getEvents(): EventEmitter & BackendManagerEvents {
    return this.events as EventEmitter & BackendManagerEvents;
  }

  /**
   * Get all running module IDs.
   *
   * @returns Array of module IDs that are currently ready
   */
  getRunningModules(): string[] {
    const running: string[] = [];
    for (const [moduleId, instance] of this.backends) {
      if (instance.status === "ready") {
        running.push(moduleId);
      }
    }
    return running;
  }

  /**
   * Helper to set error state for a backend.
   */
  private setError(moduleId: string, error: Error): void {
    const instance = this.backends.get(moduleId);
    if (instance) {
      instance.status = "error";
      instance.error = error.message;
    }
    this.events.emit("status-change", moduleId, "error");
    this.events.emit("error", moduleId, error);
  }
}

// ============================================================
// Singleton Export
// ============================================================

/**
 * Singleton instance of BackendManager.
 * Use this for most cases rather than creating new instances.
 */
export const backendManager = new BackendManager();
