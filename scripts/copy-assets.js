/**
 * Copy static assets (HTML, CSS) from source to dist
 * Run after TypeScript compilation
 */

const fs = require('fs');
const path = require('path');

const projectRoot = path.join(__dirname, '..');

// Static asset configurations: [sourceDir, destDir, files[]]
// These are non-module assets that need explicit paths
const staticAssets = [
    // Shell (includes Bug Spray modal - shared component)
    // Note: dest is dist/src/shell to match TypeScript output (rootDirs config)
    ['src/shell', 'dist/src/shell', ['index.html', 'shell.css', 'bug-report-modal.css']],
    // Bug Spray app (still in src/apps/)
    ['src/apps/bugspray', 'dist/src/apps/bugspray', ['index.html', 'bugspray.css']]
];

/**
 * Copy files matching extensions from source to destination directory
 */
function copyFilesWithExtensions(srcDir, destDir, extensions) {
    if (!fs.existsSync(srcDir)) {
        return;
    }

    fs.mkdirSync(destDir, { recursive: true });

    const files = fs.readdirSync(srcDir);
    for (const file of files) {
        const ext = path.extname(file).toLowerCase();
        if (extensions.includes(ext)) {
            const srcPath = path.join(srcDir, file);
            const destPath = path.join(destDir, file);
            // Only copy files, not directories
            if (fs.statSync(srcPath).isFile()) {
                fs.copyFileSync(srcPath, destPath);
                console.log(`Copied ${srcPath} -> ${destPath}`);
            }
        }
    }
}

/**
 * Dynamically discover and copy module assets
 */
function copyModuleAssets() {
    const modulesDir = path.join(projectRoot, 'modules');

    if (!fs.existsSync(modulesDir)) {
        console.log('No modules/ directory found');
        return;
    }

    // Find all modules (directories with manifest.json)
    const moduleNames = fs.readdirSync(modulesDir).filter(name => {
        const modulePath = path.join(modulesDir, name);
        const manifestPath = path.join(modulePath, 'manifest.json');
        return fs.statSync(modulePath).isDirectory() && fs.existsSync(manifestPath);
    });

    console.log(`Found modules: ${moduleNames.join(', ')}`);

    for (const moduleName of moduleNames) {
        const moduleDir = path.join(modulesDir, moduleName);
        const destModuleDir = path.join(projectRoot, 'dist', 'modules', moduleName);

        // Copy manifest.json
        const manifestSrc = path.join(moduleDir, 'manifest.json');
        const manifestDest = path.join(destModuleDir, 'manifest.json');
        fs.mkdirSync(destModuleDir, { recursive: true });
        fs.copyFileSync(manifestSrc, manifestDest);
        console.log(`Copied ${manifestSrc} -> ${manifestDest}`);

        // Copy UI assets (HTML, CSS only - TypeScript is compiled by tsc)
        const uiSrcDir = path.join(moduleDir, 'ui');
        const uiDestDir = path.join(destModuleDir, 'ui');
        copyFilesWithExtensions(uiSrcDir, uiDestDir, ['.html', '.css']);
    }
}

// Copy static assets
for (const [srcDir, destDir, files] of staticAssets) {
    // Skip if source directory doesn't exist
    if (!fs.existsSync(srcDir)) {
        console.log(`Skipping ${srcDir} (not found)`);
        continue;
    }

    // Create destination directory
    fs.mkdirSync(destDir, { recursive: true });

    // Copy each file
    for (const file of files) {
        const srcPath = path.join(srcDir, file);
        const destPath = path.join(destDir, file);

        if (fs.existsSync(srcPath)) {
            fs.copyFileSync(srcPath, destPath);
            console.log(`Copied ${srcPath} -> ${destPath}`);
        } else {
            console.log(`Skipping ${srcPath} (not found)`);
        }
    }
}

// Copy module assets dynamically
copyModuleAssets();

// Copy shared JS to modules directory (modules reference ../../shared/)
const sharedSrcDir = path.join(projectRoot, 'dist/src/shared');
const sharedDestDir = path.join(projectRoot, 'dist/modules/shared');
if (fs.existsSync(sharedSrcDir)) {
    fs.mkdirSync(sharedDestDir, { recursive: true });
    const sharedFiles = fs.readdirSync(sharedSrcDir).filter(f => f.endsWith('.js'));
    for (const file of sharedFiles) {
        const src = path.join(sharedSrcDir, file);
        const dest = path.join(sharedDestDir, file);
        fs.copyFileSync(src, dest);
        console.log(`Copied ${src} -> ${dest}`);
    }
}

console.log('Asset copy complete');
