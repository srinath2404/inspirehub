/**
 * Development Server - HTTP endpoint for real-time error monitoring
 *
 * Only runs in development mode. Provides /api/dev/errors endpoint
 * for Claude to query errors without polling log files.
 */

import * as http from 'http';
import { app } from 'electron';
import { getLogs, LogEntry } from './shell-logger';

const DEV_SERVER_PORT = 9876;

let server: http.Server | null = null;

interface ErrorResponse {
    errors: LogEntry[];
    count: number;
    hasErrors: boolean;
    timestamp: string;
}

/**
 * Start the development server (only in dev mode)
 */
export function startDevServer(): void {
    // Only run in development mode
    if (app.isPackaged) {
        return;
    }

    server = http.createServer((req, res) => {
        // CORS headers for local development
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', 'application/json');

        const url = new URL(req.url || '/', `http://localhost:${DEV_SERVER_PORT}`);

        if (url.pathname === '/api/dev/errors' && req.method === 'GET') {
            handleGetErrors(url, res);
        } else if (url.pathname === '/api/dev/health' && req.method === 'GET') {
            handleHealth(res);
        } else {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'Not found' }));
        }
    });

    server.listen(DEV_SERVER_PORT, '127.0.0.1', () => {
        console.log(`Dev server running on http://127.0.0.1:${DEV_SERVER_PORT}`);
        console.log(`  - GET /api/dev/errors - Get recent errors and warnings`);
        console.log(`  - GET /api/dev/errors?level=error - Errors only`);
        console.log(`  - GET /api/dev/errors?since=<ISO timestamp> - Errors since timestamp`);
        console.log(`  - GET /api/dev/health - Health check`);
    });

    server.on('error', (err) => {
        console.error('Dev server error:', err);
    });
}

/**
 * Stop the development server
 */
export function stopDevServer(): void {
    if (server) {
        server.close();
        server = null;
    }
}

/**
 * Handle GET /api/dev/errors
 */
function handleGetErrors(url: URL, res: http.ServerResponse): void {
    // Parse query params
    const level = url.searchParams.get('level') as 'error' | 'warn' | null;
    const since = url.searchParams.get('since');
    const limit = parseInt(url.searchParams.get('limit') || '100', 10);

    // Get errors and warnings from shell-logger
    const errors = getLogs({
        level: level || 'warn',  // Default to warn and above (warn + error)
        since: since || undefined,
        limit: Math.min(limit, 500)  // Cap at 500
    });

    const response: ErrorResponse = {
        errors,
        count: errors.length,
        hasErrors: errors.some(e => e.level === 'error'),
        timestamp: new Date().toISOString()
    };

    res.statusCode = 200;
    res.end(JSON.stringify(response, null, 2));
}

/**
 * Handle GET /api/dev/health
 */
function handleHealth(res: http.ServerResponse): void {
    res.statusCode = 200;
    res.end(JSON.stringify({
        status: 'ok',
        timestamp: new Date().toISOString()
    }));
}

/**
 * Get the dev server port
 */
export function getDevServerPort(): number {
    return DEV_SERVER_PORT;
}
