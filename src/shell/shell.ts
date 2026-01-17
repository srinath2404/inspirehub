/**
 * Shell navigation controller
 * Manages switching between apps in the sidebar
 */

// Note: window.api types are defined in src/apps/*/global.d.ts

/**
 * Initialize the API bridge for iframe communication
 * Relays postMessage requests from iframes to main process via preload API
 */
function initShellBridge(): void {
    window.addEventListener('message', async (event) => {
        // Only handle API requests
        const data = event.data;
        if (data?.type !== 'api-request') return;

        const { id, method, args } = data;
        const source = event.source as Window;

        try {
            const api = window.api;
            if (!api) {
                throw new Error('API not available');
            }

            // Handle nested method calls (e.g., 'shellLog.add')
            let apiMethod: any;
            if (method.includes('.')) {
                const parts = method.split('.');
                let obj: any = api;
                for (let i = 0; i < parts.length - 1; i++) {
                    obj = obj[parts[i]];
                    if (!obj) {
                        throw new Error(`Unknown API path: ${method}`);
                    }
                }
                apiMethod = obj[parts[parts.length - 1]];
            } else {
                apiMethod = api[method];
            }

            if (typeof apiMethod !== 'function') {
                throw new Error(`Unknown API method: ${method}`);
            }

            const result = await apiMethod(...args);
            source.postMessage({ type: 'api-response', id, result }, '*');

        } catch (error) {
            source.postMessage({
                type: 'api-response',
                id,
                error: error instanceof Error ? error.message : 'Unknown error'
            }, '*');
        }
    });

    console.log('Shell API bridge initialized');
}

/**
 * Set up listener for menu actions from the main process.
 * Forwards menu actions to the active module's iframe.
 */
function setupMenuActionListener(): void {
    if (!window.api?.onMenuAction) {
        console.warn('Menu action listener not available');
        return;
    }

    window.api.onMenuAction((data: { moduleId: string; action: string }) => {
        const { moduleId, action } = data;
        console.log(`Menu action received: ${moduleId}/${action}`);

        // Only forward to the active module
        if (moduleId !== currentApp) {
            console.warn(`Menu action for ${moduleId} but current app is ${currentApp}`);
            return;
        }

        const appFrame = document.getElementById('app-frame') as HTMLIFrameElement;
        if (!appFrame?.contentWindow) {
            console.error('App frame not available');
            return;
        }

        // Forward menu action to iframe
        appFrame.contentWindow.postMessage({
            type: 'menu-action',
            moduleId,
            action
        }, '*');
    });

    console.log('Menu action listener initialized');
}

/**
 * Set up listener for file-opened events from the main process.
 * Forwards file paths to the active module's iframe.
 */
function setupFileOpenedListener(): void {
    if (!window.api?.onFileOpened) {
        console.warn('File opened listener not available');
        return;
    }

    window.api.onFileOpened((filePath: string) => {
        console.log('File opened event received:', filePath);

        const appFrame = document.getElementById('app-frame') as HTMLIFrameElement;
        if (!appFrame?.contentWindow) {
            console.error('App frame not available');
            return;
        }

        // Forward as api-event for api-bootstrap to receive
        appFrame.contentWindow.postMessage({
            type: 'api-event',
            method: 'onFileOpened',
            args: [filePath]
        }, '*');
    });

    console.log('File opened listener initialized');
}

interface AppConfig {
    id: string;
    name: string;
    icon: string;
    path: string;
}

// Apps loaded dynamically from module registry + hardcoded hub services
let apps: AppConfig[] = [];
let currentApp: string = '';

// Bugspray is a hub service, not a module - hardcoded
const BUGSPRAY_CONFIG: AppConfig = {
    id: 'bugspray',
    name: 'Bug Spray',
    icon: 'bug',  // SVG icon identifier
    path: '../apps/bugspray/index.html'
};

// Error toast state
const promptedErrors = new Set<string>();
let promptCount = 0;
const MAX_PROMPTS_PER_SESSION = 3;
const TOAST_AUTO_DISMISS_MS = 10000;
let toastTimeout: number | null = null;

/**
 * Show the error toast notification
 */
function showErrorToast(errorMessage: string): void {
    // Create a dedupe key from the error message
    const key = errorMessage.slice(0, 100);

    // Skip if we've already prompted for this error
    if (promptedErrors.has(key)) {
        console.log('Error toast: skipping duplicate error');
        return;
    }

    // Skip if we've hit the session limit
    if (promptCount >= MAX_PROMPTS_PER_SESSION) {
        console.log('Error toast: session limit reached');
        return;
    }

    // Track this error
    promptedErrors.add(key);
    promptCount++;

    const toast = document.getElementById('errorToast');
    if (!toast) return;

    // Show the toast
    toast.classList.add('visible');
    toast.classList.remove('hiding');

    // Auto-dismiss after timeout
    if (toastTimeout) {
        clearTimeout(toastTimeout);
    }
    toastTimeout = window.setTimeout(() => {
        hideErrorToast();
    }, TOAST_AUTO_DISMISS_MS);

    console.log(`Error toast: shown (${promptCount}/${MAX_PROMPTS_PER_SESSION})`);
}

/**
 * Hide the error toast notification
 */
function hideErrorToast(): void {
    const toast = document.getElementById('errorToast');
    if (!toast) return;

    if (toastTimeout) {
        clearTimeout(toastTimeout);
        toastTimeout = null;
    }

    // Animate out
    toast.classList.add('hiding');
    setTimeout(() => {
        toast.classList.remove('visible');
        toast.classList.remove('hiding');
    }, 300);
}

/**
 * Set up error toast event listeners
 */
function setupErrorToast(): void {
    const reportBtn = document.getElementById('errorToastReport');
    const dismissBtn = document.getElementById('errorToastDismiss');

    reportBtn?.addEventListener('click', () => {
        hideErrorToast();
        // Trigger Bug Spray modal (exposed by bug-report-modal.ts)
        (window as any).showBugReportModal?.();
    });

    dismissBtn?.addEventListener('click', () => {
        hideErrorToast();
    });
}

/**
 * Set up global error capturing for the shell and iframes
 */
function setupErrorCapture(): void {
    // Capture uncaught errors in shell
    window.onerror = (message, filename, lineno, colno, error) => {
        const errorInfo = {
            message: String(message),
            stack: error?.stack,
            filename: filename,
            lineno: lineno,
            colno: colno
        };
        console.error('[Shell Error]', errorInfo);
        window.api?.logError('shell', errorInfo);
        showErrorToast(String(message));
        return false; // Don't suppress the error
    };

    // Capture unhandled promise rejections
    window.onunhandledrejection = (event) => {
        const errorInfo = {
            message: `Unhandled Promise Rejection: ${event.reason}`,
            stack: event.reason?.stack
        };
        console.error('[Shell Unhandled Rejection]', errorInfo);
        window.api?.logError('shell', errorInfo);
        showErrorToast(errorInfo.message);
    };
}

/**
 * Set up error capture for iframe content
 * Note: This only works for same-origin iframes
 */
function setupIframeErrorCapture(iframe: HTMLIFrameElement, appId: string): void {
    iframe.addEventListener('load', () => {
        try {
            const iframeWindow = iframe.contentWindow;
            if (!iframeWindow) return;

            // Capture errors in iframe
            iframeWindow.onerror = (message, filename, lineno, colno, error) => {
                const errorInfo = {
                    message: String(message),
                    stack: error?.stack,
                    filename: filename,
                    lineno: lineno,
                    colno: colno
                };
                console.error(`[${appId} Error]`, errorInfo);
                window.api?.logError(appId, errorInfo);
                showErrorToast(String(message));
                return false;
            };

            // Capture unhandled promise rejections in iframe
            iframeWindow.onunhandledrejection = (event: PromiseRejectionEvent) => {
                const errorInfo = {
                    message: `Unhandled Promise Rejection: ${event.reason}`,
                    stack: event.reason?.stack
                };
                console.error(`[${appId} Unhandled Rejection]`, errorInfo);
                window.api?.logError(appId, errorInfo);
                showErrorToast(errorInfo.message);
            };

        } catch (e) {
            // Cross-origin iframe - can't access contentWindow
            console.warn(`Cannot capture errors for ${appId} (cross-origin)`);
        }
    });
}

/**
 * Create SVG icon for bugspray (hub service with hardcoded icon)
 */
function createBugSprayIcon(): string {
    return `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M8 2l1.88 1.88"></path>
        <path d="M14.12 3.88 16 2"></path>
        <path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"></path>
        <path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"></path>
        <path d="M12 20v-9"></path>
        <path d="M6.53 9C4.6 8.8 3 7.1 3 5"></path>
        <path d="M6 13H2"></path>
        <path d="M3 21c0-2.1 1.7-3.9 3.8-4"></path>
        <path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"></path>
        <path d="M22 13h-4"></path>
        <path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"></path>
    </svg>`;
}

/**
 * Render navigation items dynamically based on loaded modules
 */
function renderNavigation(): void {
    const navItemsContainer = document.querySelector('.nav-items');
    if (!navItemsContainer) {
        console.error('Navigation container not found');
        return;
    }

    // Clear existing navigation
    navItemsContainer.innerHTML = '';

    // Render each app
    apps.forEach((app, index) => {
        const button = document.createElement('button');
        button.className = 'nav-item' + (index === 0 ? ' active' : '');
        button.setAttribute('data-app', app.id);
        button.setAttribute('title', app.name);

        // Create icon element
        let iconHtml: string;
        if (app.icon === 'bug') {
            // Special case for bugspray SVG icon
            iconHtml = createBugSprayIcon();
        } else {
            // Emoji icon from module manifest
            iconHtml = `<span class="nav-icon nav-icon-emoji">${app.icon}</span>`;
        }

        button.innerHTML = `
            ${iconHtml}
            <span class="nav-label">${app.name}</span>
        `;

        // Add click handler
        button.addEventListener('click', () => {
            if (app.id !== currentApp) {
                navigateToApp(app.id);
            }
        });

        navItemsContainer.appendChild(button);
    });
}

/**
 * Load modules from the registry and initialize navigation
 */
async function loadModules(): Promise<void> {
    try {
        const api = window.api;
        if (!api || !api.getModules) {
            console.error('Module API not available');
            return;
        }

        const modules = await api.getModules();
        console.log('Loaded modules from registry:', modules);

        // Convert modules to AppConfig format
        apps = modules.map((m: { id: string; name: string; icon: string; path: string }) => ({
            id: m.id,
            name: m.name,
            icon: m.icon,
            path: m.path
        }));

        // Add bugspray as a hub service
        apps.push(BUGSPRAY_CONFIG);

        // Set default app to first module
        if (apps.length > 0) {
            currentApp = apps[0].id;
        }

    } catch (error) {
        console.error('Failed to load modules:', error);
        // Fallback to bugspray only
        apps = [BUGSPRAY_CONFIG];
        currentApp = 'bugspray';
    }
}

async function initShell(): Promise<void> {
    // Initialize API bridge for iframe communication
    initShellBridge();

    // Set up menu action listener to forward menu actions to active module
    setupMenuActionListener();

    // Set up file opened listener to forward file paths to active module
    setupFileOpenedListener();

    // Set up error capture
    setupErrorCapture();

    // Set up error toast
    setupErrorToast();

    const appFrame = document.getElementById('app-frame') as HTMLIFrameElement;

    if (!appFrame) {
        console.error('App frame not found');
        return;
    }

    // Load modules from registry
    await loadModules();

    // Render navigation based on loaded modules
    renderNavigation();

    // Set up error capture for iframe
    if (currentApp) {
        setupIframeErrorCapture(appFrame, currentApp);
    }

    // Load default app
    if (currentApp) {
        navigateToApp(currentApp);
    }
}

function navigateToApp(appId: string): void {
    const app = apps.find(a => a.id === appId);
    if (!app) {
        console.error(`Unknown app: ${appId}`);
        return;
    }

    const appFrame = document.getElementById('app-frame') as HTMLIFrameElement;
    const navItems = document.querySelectorAll('.nav-item');

    // Update active state in sidebar
    navItems.forEach(item => {
        if (item.getAttribute('data-app') === appId) {
            item.classList.add('active');
        } else {
            item.classList.remove('active');
        }
    });

    // Set up error capture for the new app before loading
    setupIframeErrorCapture(appFrame, appId);

    // Load app in iframe
    appFrame.src = app.path;
    currentApp = appId;

    // Notify main process of active module change (updates menu)
    if (window.api?.setActiveModule) {
        window.api.setActiveModule(appId);
    }

    console.log(`Navigated to app: ${appId}`);
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', initShell);
