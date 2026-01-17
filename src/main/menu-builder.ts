/**
 * Menu Builder
 *
 * Dynamically builds the application menu from module manifests.
 * Menu items from modules only appear when that module is active.
 */

import { app, Menu, dialog, BrowserWindow, shell } from "electron";
import {
  ModuleManifest,
  MenuContribution,
  MenuLocation,
} from "../shared/module-manifest";

/**
 * Callback type for when a module menu action is triggered.
 * The main process should forward this to the active module's renderer.
 */
export type MenuActionCallback = (
  moduleId: string,
  action: string,
  data?: unknown
) => void;

/**
 * Options for building the application menu.
 */
export interface MenuBuilderOptions {
  /** All discovered modules */
  modules: ModuleManifest[];
  /** Currently active module ID (or null if none) */
  activeModuleId: string | null;
  /** Main browser window reference */
  mainWindow: BrowserWindow | null;
  /** Callback when a module menu action is triggered */
  onMenuAction: MenuActionCallback;
}

/**
 * Builds and manages the application menu based on module manifests.
 *
 * The File menu shows module-specific items only when that module is active.
 * Other menus (Edit, View, Window, Help) are static.
 */
export class MenuBuilder {
  private modules: ModuleManifest[];
  private activeModuleId: string | null;
  private mainWindow: BrowserWindow | null;
  private onMenuAction: MenuActionCallback;

  constructor(options: MenuBuilderOptions) {
    this.modules = options.modules;
    this.activeModuleId = options.activeModuleId;
    this.mainWindow = options.mainWindow;
    this.onMenuAction = options.onMenuAction;
  }

  /**
   * Update the active module and rebuild the menu.
   */
  setActiveModule(moduleId: string | null): void {
    this.activeModuleId = moduleId;
    this.buildAndApply();
  }

  /**
   * Update the main window reference.
   */
  setMainWindow(window: BrowserWindow | null): void {
    this.mainWindow = window;
  }

  /**
   * Build the menu template and apply it to the application.
   */
  buildAndApply(): void {
    const template = this.buildTemplate();
    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
  }

  /**
   * Build the complete menu template.
   */
  private buildTemplate(): Electron.MenuItemConstructorOptions[] {
    const template: Electron.MenuItemConstructorOptions[] = [
      this.buildFileMenu(),
      this.buildEditMenu(),
      this.buildViewMenu(),
      this.buildWindowMenu(),
      this.buildHelpMenu(),
    ];

    // macOS: Add app menu at the beginning
    if (process.platform === "darwin") {
      template.unshift(this.buildMacAppMenu());
    }

    return template;
  }

  /**
   * Build the File menu with module-specific items.
   */
  private buildFileMenu(): Electron.MenuItemConstructorOptions {
    const submenu: Electron.MenuItemConstructorOptions[] = [];

    // Add module-specific menu items if a module is active
    if (this.activeModuleId) {
      const activeModule = this.modules.find(
        (m) => m.id === this.activeModuleId
      );
      if (activeModule?.contributions?.menus) {
        const fileMenuItems = activeModule.contributions.menus.filter(
          (item) => item.location === "file"
        );

        for (const item of fileMenuItems) {
          if (item.separator) {
            submenu.push({ type: "separator" });
          } else {
            submenu.push(this.createMenuItem(activeModule.id, item));
          }
        }

        // Add separator after module items if there are any
        if (fileMenuItems.length > 0) {
          submenu.push({ type: "separator" });
        }
      }
    }

    // Always add Quit at the end (except on macOS where it's in the app menu)
    if (process.platform !== "darwin") {
      submenu.push({ role: "quit" });
    }

    // If submenu is empty (no module items and on macOS), add a placeholder
    if (submenu.length === 0) {
      submenu.push({
        label: "No actions available",
        enabled: false,
      });
    }

    return {
      label: "File",
      submenu,
    };
  }

  /**
   * Create a menu item from a module's menu contribution.
   */
  private createMenuItem(
    moduleId: string,
    contribution: MenuContribution
  ): Electron.MenuItemConstructorOptions {
    const menuItem: Electron.MenuItemConstructorOptions = {
      label: contribution.label,
      click: () => {
        this.handleMenuAction(moduleId, contribution.action);
      },
    };

    if (contribution.accelerator) {
      menuItem.accelerator = contribution.accelerator;
    }

    return menuItem;
  }

  /**
   * Handle a menu action by forwarding it to the callback.
   * Special handling for file dialogs.
   */
  private handleMenuAction(moduleId: string, action: string): void {
    // Special handling for common actions that need native dialogs
    if (action === "open-pdf" || action === "open-file") {
      this.handleOpenFile(moduleId, action);
      return;
    }

    if (action === "export-pdf" || action === "save-file") {
      // Just forward to the module - it will request a save dialog if needed
      this.onMenuAction(moduleId, action);
      return;
    }

    // Forward other actions to the module
    this.onMenuAction(moduleId, action);
  }

  /**
   * Handle open file action with native dialog.
   */
  private async handleOpenFile(
    moduleId: string,
    action: string
  ): Promise<void> {
    if (!this.mainWindow) return;

    // Determine file filters based on module
    const filters: Electron.FileFilter[] =
      moduleId === "price-list"
        ? [{ name: "PDF Files", extensions: ["pdf"] }]
        : [{ name: "All Files", extensions: ["*"] }];

    const result = await dialog.showOpenDialog(this.mainWindow, {
      properties: ["openFile"],
      filters,
    });

    if (!result.canceled && result.filePaths.length > 0) {
      // Send the file path to the module via IPC
      this.mainWindow.webContents.send("file-opened", result.filePaths[0]);
    }
  }

  /**
   * Build the Edit menu (standard items).
   */
  private buildEditMenu(): Electron.MenuItemConstructorOptions {
    return {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    };
  }

  /**
   * Build the View menu.
   */
  private buildViewMenu(): Electron.MenuItemConstructorOptions {
    const submenu: Electron.MenuItemConstructorOptions[] = [
      { role: "reload" },
      { role: "forceReload" },
    ];

    // Only include DevTools in development
    if (!app.isPackaged) {
      submenu.push({ role: "toggleDevTools" });
    }

    submenu.push(
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" }
    );

    return {
      label: "View",
      submenu,
    };
  }

  /**
   * Build the Window menu.
   */
  private buildWindowMenu(): Electron.MenuItemConstructorOptions {
    return {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "close" }],
    };
  }

  /**
   * Build the Help menu with Bug Spray.
   */
  private buildHelpMenu(): Electron.MenuItemConstructorOptions {
    return {
      label: "Help",
      submenu: [
        {
          label: "Bug Spray...",
          accelerator: "CmdOrCtrl+Shift+B",
          click: () => {
            if (this.mainWindow && !this.mainWindow.isDestroyed()) {
              this.mainWindow.webContents.send("show-bug-report-modal");
            }
          },
        },
      ],
    };
  }

  /**
   * Build the macOS app menu.
   */
  private buildMacAppMenu(): Electron.MenuItemConstructorOptions {
    return {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    };
  }
}

/**
 * Create a new MenuBuilder instance.
 */
export function createMenuBuilder(
  options: MenuBuilderOptions
): MenuBuilder {
  return new MenuBuilder(options);
}
