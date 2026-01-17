/**
 * Module Registry
 *
 * Discovers and manages modules from the modules/ directory.
 * Replaces hardcoded app arrays with dynamic module discovery.
 */

import { app } from "electron";
import * as fs from "fs/promises";
import * as path from "path";
import { ModuleManifest, isValidManifest } from "../shared/module-manifest";

/**
 * Registry for discovering and managing inspirehub modules.
 * Scans the modules/ directory for valid module manifests and provides
 * access to module metadata and paths.
 */
export class ModuleRegistry {
  private modules: Map<string, ModuleManifest> = new Map();
  private modulesPath: string;

  /**
   * Create a new ModuleRegistry.
   * @param modulesPath - Optional custom path to the modules directory.
   *                      Defaults to appropriate path based on dev/prod environment.
   */
  constructor(modulesPath?: string) {
    if (modulesPath) {
      this.modulesPath = modulesPath;
    } else {
      // In production (packaged app), modules are in resources/modules
      // In development, modules are in dist/modules (compiled output)
      this.modulesPath = app.isPackaged
        ? path.join(process.resourcesPath, "modules")
        : path.join(app.getAppPath(), "dist/modules");
    }
  }

  /**
   * Scan the modules directory and load all valid module manifests.
   * Invalid manifests are logged and skipped.
   */
  async discoverModules(): Promise<void> {
    this.modules.clear();

    console.log(`[ModuleRegistry] Discovering modules in: ${this.modulesPath}`);

    // Check if modules directory exists
    try {
      await fs.access(this.modulesPath);
    } catch {
      console.log(
        `[ModuleRegistry] Modules directory does not exist: ${this.modulesPath}`
      );
      return;
    }

    // Read all entries in the modules directory
    let entries: string[];
    try {
      entries = await fs.readdir(this.modulesPath);
    } catch (error) {
      console.warn(
        `[ModuleRegistry] Failed to read modules directory: ${error}`
      );
      return;
    }

    // Process each potential module directory
    for (const entry of entries) {
      const modulePath = path.join(this.modulesPath, entry);
      const manifestPath = path.join(modulePath, "manifest.json");

      // Check if this is a directory with a manifest.json
      try {
        const stat = await fs.stat(modulePath);
        if (!stat.isDirectory()) {
          continue;
        }

        await fs.access(manifestPath);
      } catch {
        // Not a directory or no manifest.json - skip silently
        continue;
      }

      // Try to load and validate the manifest
      try {
        const manifest = await this.validateManifest(manifestPath);
        this.modules.set(manifest.id, manifest);
        console.log(
          `[ModuleRegistry] Discovered module: ${manifest.id} (${manifest.name} v${manifest.version})`
        );
      } catch (error) {
        console.warn(
          `[ModuleRegistry] Skipping invalid module in ${entry}: ${error}`
        );
      }
    }

    console.log(
      `[ModuleRegistry] Discovery complete. Found ${this.modules.size} module(s).`
    );
  }

  /**
   * Get a module by its ID.
   * @param id - The module ID
   * @returns The module manifest, or undefined if not found
   */
  getModule(id: string): ModuleManifest | undefined {
    return this.modules.get(id);
  }

  /**
   * Get all discovered modules.
   * @returns Array of all module manifests
   */
  getAllModules(): ModuleManifest[] {
    return Array.from(this.modules.values());
  }

  /**
   * Get all modules that have a backend configured.
   * @returns Array of module manifests with backends
   */
  getModulesWithBackend(): ModuleManifest[] {
    return this.getAllModules().filter((module) => module.backend !== undefined);
  }

  /**
   * Get the absolute path to a module's directory.
   * @param id - The module ID
   * @returns Absolute path to the module directory
   * @throws Error if module not found
   */
  getModulePath(id: string): string {
    const module = this.modules.get(id);
    if (!module) {
      throw new Error(`Module not found: ${id}`);
    }
    return path.join(this.modulesPath, id);
  }

  /**
   * Get the absolute path to a module's UI entry point (index.html).
   * @param id - The module ID
   * @returns Absolute path to the UI entry file
   * @throws Error if module not found
   */
  getUIPath(id: string): string {
    const module = this.modules.get(id);
    if (!module) {
      throw new Error(`Module not found: ${id}`);
    }
    return path.join(this.modulesPath, id, module.ui.entry);
  }

  /**
   * Get the absolute path to a module's backend entry point.
   * @param id - The module ID
   * @returns Absolute path to the backend entry, or null if no backend configured
   * @throws Error if module not found
   */
  getBackendPath(id: string): string | null {
    const module = this.modules.get(id);
    if (!module) {
      throw new Error(`Module not found: ${id}`);
    }
    if (!module.backend) {
      return null;
    }
    return path.join(this.modulesPath, id, module.backend.entry);
  }

  /**
   * Validate a manifest.json file and return the parsed manifest.
   * @param manifestPath - Absolute path to the manifest.json file
   * @returns The validated ModuleManifest
   * @throws Error if manifest is invalid or cannot be read
   */
  async validateManifest(manifestPath: string): Promise<ModuleManifest> {
    // Read the manifest file
    let content: string;
    try {
      content = await fs.readFile(manifestPath, "utf-8");
    } catch (error) {
      throw new Error(`Failed to read manifest: ${error}`);
    }

    // Parse JSON
    let data: unknown;
    try {
      data = JSON.parse(content);
    } catch (error) {
      throw new Error(`Invalid JSON in manifest: ${error}`);
    }

    // Validate structure
    if (!isValidManifest(data)) {
      throw new Error("Manifest does not match required schema");
    }

    return data;
  }

  /**
   * Get the base modules path.
   * @returns The absolute path to the modules directory
   */
  getModulesBasePath(): string {
    return this.modulesPath;
  }
}

/**
 * Singleton instance of the ModuleRegistry.
 * Use this for application-wide module discovery and access.
 */
export const moduleRegistry = new ModuleRegistry();
