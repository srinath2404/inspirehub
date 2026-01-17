/**
 * Module Manifest Schema and Types
 *
 * Defines the structure for module manifest.json files used by inspirehub's
 * module discovery and loading system.
 *
 * Modules are discovered from the `modules/` directory. Each module must have
 * a manifest.json file at its root that conforms to the ModuleManifest interface.
 */

/**
 * Type alias for module identifiers.
 * Module IDs should be lowercase, kebab-case strings (e.g., "price-list", "equipment").
 */
export type ModuleId = string;

/**
 * Defines where a menu item should be placed in the application menu bar.
 */
export type MenuLocation =
  | "file"
  | "edit"
  | "view"
  | "tools"
  | "help";

/**
 * Defines a menu item contribution from a module.
 * Modules can add items to the application's menu bar.
 */
export interface MenuContribution {
  /**
   * The menu bar location where this item should appear.
   * @example "file", "tools"
   */
  location: MenuLocation;

  /**
   * Display label for the menu item.
   * Use "&" before a character to set the mnemonic (e.g., "&Save" -> Alt+S).
   * @example "Export PDF", "&Open File"
   */
  label: string;

  /**
   * Keyboard shortcut for the menu item.
   * Uses Electron accelerator format.
   * @example "CmdOrCtrl+S", "CmdOrCtrl+Shift+E"
   */
  accelerator?: string;

  /**
   * The action identifier that will be sent to the module when this menu item is triggered.
   * The module's UI will receive this via IPC.
   * @example "export-pdf", "open-file"
   */
  action: string;

  /**
   * Optional submenu label to group this item under.
   * If provided, the item will appear in a submenu with this name.
   * @example "Recent Files"
   */
  submenu?: string;

  /**
   * Whether this menu item is a separator.
   * If true, other properties except `location` are ignored.
   */
  separator?: boolean;
}

/**
 * Defines the UI entry point configuration for a module.
 */
export interface ModuleUI {
  /**
   * Relative path from the module root to the main HTML file.
   * This file will be loaded in an Electron BrowserWindow or webview.
   * @example "index.html", "ui/main.html"
   */
  entry: string;
}

/**
 * Defines the backend configuration for a module.
 * Currently only Python backends are supported.
 */
export interface ModuleBackend {
  /**
   * The type of backend. Currently only "python" is supported.
   * Future versions may support "node" or other backend types.
   */
  type: "python";

  /**
   * Relative path from the module root to the backend entry script.
   * For Python backends, this is the main Python file that starts the HTTP server.
   * @example "backend.py", "server/main.py"
   */
  entry: string;

  /**
   * Port range for the backend server as [start, end] inclusive.
   * The module loader will assign an available port within this range.
   * Different modules should use non-overlapping ranges to avoid conflicts.
   * @example [8080, 8089] for a 10-port range starting at 8080
   */
  portRange: [number, number];
}

/**
 * Defines contributions a module makes to the shell application.
 * Contributions allow modules to extend the application's UI and functionality.
 */
export interface ModuleContributions {
  /**
   * Menu items this module contributes to the application menu bar.
   * These items will be added to the appropriate menus when the module is active.
   */
  menus?: MenuContribution[];
}

/**
 * The complete manifest for an inspirehub module.
 * This interface defines the structure of the manifest.json file that must
 * exist at the root of each module directory.
 */
export interface ModuleManifest {
  /**
   * Unique identifier for the module.
   * Should be lowercase, kebab-case (e.g., "price-list", "equipment").
   * This ID is used for routing, IPC, and configuration storage.
   * @example "price-list", "equipment"
   */
  id: ModuleId;

  /**
   * Human-readable display name for the module.
   * Shown in the navigation sidebar and window titles.
   * @example "Price List Editor", "Equipment Request"
   */
  name: string;

  /**
   * Semantic version string for the module.
   * Should follow semver format (major.minor.patch).
   * @example "1.0.0", "2.3.1"
   */
  version: string;

  /**
   * Icon for the module, displayed in navigation and headers.
   * Can be an emoji character or a relative path to an icon file.
   * @example "📋", "icons/module-icon.svg"
   */
  icon?: string;

  /**
   * UI configuration for the module.
   * Every module must have a UI entry point.
   */
  ui: ModuleUI;

  /**
   * Optional backend configuration.
   * If provided, the shell will spawn and manage this backend process.
   * The backend runs as an HTTP server that the UI communicates with.
   */
  backend?: ModuleBackend;

  /**
   * Optional contributions this module makes to the shell.
   * Allows modules to extend menus, commands, and other shell features.
   */
  contributions?: ModuleContributions;
}

/**
 * Type guard to validate that an unknown object is a valid ModuleManifest.
 * Performs runtime validation of the manifest structure.
 *
 * @param obj - The object to validate
 * @returns True if the object is a valid ModuleManifest, false otherwise
 *
 * @example
 * ```typescript
 * const data = JSON.parse(manifestJson);
 * if (isValidManifest(data)) {
 *   // data is typed as ModuleManifest
 *   console.log(data.id);
 * } else {
 *   console.error("Invalid manifest");
 * }
 * ```
 */
export function isValidManifest(obj: unknown): obj is ModuleManifest {
  if (typeof obj !== "object" || obj === null) {
    return false;
  }

  const manifest = obj as Record<string, unknown>;

  // Required string fields
  if (typeof manifest.id !== "string" || manifest.id.length === 0) {
    return false;
  }
  if (typeof manifest.name !== "string" || manifest.name.length === 0) {
    return false;
  }
  if (typeof manifest.version !== "string" || manifest.version.length === 0) {
    return false;
  }

  // Optional icon field
  if (manifest.icon !== undefined && typeof manifest.icon !== "string") {
    return false;
  }

  // Required ui object
  if (typeof manifest.ui !== "object" || manifest.ui === null) {
    return false;
  }
  const ui = manifest.ui as Record<string, unknown>;
  if (typeof ui.entry !== "string" || ui.entry.length === 0) {
    return false;
  }

  // Optional backend object
  if (manifest.backend !== undefined) {
    if (typeof manifest.backend !== "object" || manifest.backend === null) {
      return false;
    }
    const backend = manifest.backend as Record<string, unknown>;

    if (backend.type !== "python") {
      return false;
    }
    if (typeof backend.entry !== "string" || backend.entry.length === 0) {
      return false;
    }
    if (!Array.isArray(backend.portRange) || backend.portRange.length !== 2) {
      return false;
    }
    if (
      typeof backend.portRange[0] !== "number" ||
      typeof backend.portRange[1] !== "number"
    ) {
      return false;
    }
    if (backend.portRange[0] > backend.portRange[1]) {
      return false;
    }
  }

  // Optional contributions object
  if (manifest.contributions !== undefined) {
    if (
      typeof manifest.contributions !== "object" ||
      manifest.contributions === null
    ) {
      return false;
    }
    const contributions = manifest.contributions as Record<string, unknown>;

    if (contributions.menus !== undefined) {
      if (!Array.isArray(contributions.menus)) {
        return false;
      }
      for (const menu of contributions.menus) {
        if (!isValidMenuContribution(menu)) {
          return false;
        }
      }
    }
  }

  return true;
}

/**
 * Helper function to validate a MenuContribution object.
 * Used internally by isValidManifest.
 */
function isValidMenuContribution(obj: unknown): obj is MenuContribution {
  if (typeof obj !== "object" || obj === null) {
    return false;
  }

  const menu = obj as Record<string, unknown>;

  // Valid menu locations
  const validLocations: MenuLocation[] = [
    "file",
    "edit",
    "view",
    "tools",
    "help",
  ];

  if (
    typeof menu.location !== "string" ||
    !validLocations.includes(menu.location as MenuLocation)
  ) {
    return false;
  }

  // Separator items only need location
  if (menu.separator === true) {
    return true;
  }

  // Non-separator items need label and action
  if (typeof menu.label !== "string" || menu.label.length === 0) {
    return false;
  }
  if (typeof menu.action !== "string" || menu.action.length === 0) {
    return false;
  }

  // Optional string fields
  if (menu.accelerator !== undefined && typeof menu.accelerator !== "string") {
    return false;
  }
  if (menu.submenu !== undefined && typeof menu.submenu !== "string") {
    return false;
  }

  return true;
}
