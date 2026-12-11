// packages/lintbase-mcp/src/core/safe-paths.ts
//
// Path containment for MCP tool inputs (fix for CWE-22 path traversal).
//
// MCP tool parameters are attacker-reachable in some deployments (e.g. the
// server wrapped behind an unauthenticated HTTP gateway). Any parameter that
// reaches the filesystem must therefore be confined to an explicit base
// directory, and errors must never echo file contents back to the caller
// (JSON.parse quotes the file's leading bytes, which turns a bad path into a
// file-disclosure oracle).
//
// Base directories:
//   keyPath  → $LINTBASE_KEY_DIR, defaulting to the current working directory
//   outPath  → $LINTBASE_OUT_DIR, defaulting to the current working directory
//
// Symlink escapes are rejected: paths are compared after realpath resolution.

import * as fs from 'fs';
import * as path from 'path';
import * as admin from 'firebase-admin';

function realBaseDir(envVar: 'LINTBASE_KEY_DIR' | 'LINTBASE_OUT_DIR'): string {
    const configured = process.env[envVar];
    const base = path.resolve(configured ?? process.cwd());
    try {
        return fs.realpathSync(base);
    } catch {
        throw new Error(`${envVar} points to a directory that does not exist: ${base}`);
    }
}

function assertContained(realPath: string, base: string, label: string, envVar: string): void {
    if (realPath !== base && !realPath.startsWith(base + path.sep)) {
        throw new Error(
            `${label} resolves outside the allowed directory (${base}). ` +
            `Set ${envVar} to permit another directory.`
        );
    }
}

/**
 * Resolve a service-account key path, confined to $LINTBASE_KEY_DIR (default:
 * cwd). Follows symlinks and rejects any path whose real location escapes the
 * base directory.
 */
export function resolveKeyPath(keyPath: string): string {
    const base = realBaseDir('LINTBASE_KEY_DIR');
    const resolved = path.resolve(base, keyPath);
    let real: string;
    try {
        real = fs.realpathSync(resolved);
    } catch {
        throw new Error(`Service account file not found: ${resolved}`);
    }
    assertContained(real, base, 'keyPath', 'LINTBASE_KEY_DIR');
    if (!fs.statSync(real).isFile()) {
        throw new Error(`keyPath is not a file: ${resolved}`);
    }
    return real;
}

/**
 * Load and parse a service-account key with a confined path and generic
 * errors: file contents are never included in an error message.
 */
export function loadServiceAccount(keyPath: string): {
    serviceAccount: admin.ServiceAccount;
    resolvedKey: string;
} {
    const resolvedKey = resolveKeyPath(keyPath);
    let parsed: unknown;
    try {
        parsed = JSON.parse(fs.readFileSync(resolvedKey, 'utf-8'));
    } catch {
        // Deliberately generic: never surface parser output here.
        throw new Error('The file at keyPath is not valid JSON.');
    }
    if (
        typeof parsed !== 'object' || parsed === null ||
        !('project_id' in parsed) || !('private_key' in parsed)
    ) {
        throw new Error(
            'The file at keyPath is not a Firebase service account key ' +
            '(expected JSON with project_id and private_key).'
        );
    }
    return { serviceAccount: parsed as admin.ServiceAccount, resolvedKey };
}

/**
 * Resolve an output path, confined to $LINTBASE_OUT_DIR (default: cwd). The
 * target may not exist yet, so the deepest existing ancestor is realpath'd to
 * reject symlink escapes before any directory is created.
 */
export function resolveOutPath(outPath: string): string {
    const base = realBaseDir('LINTBASE_OUT_DIR');
    const resolved = path.resolve(base, outPath);

    let probe = resolved;
    const pending: string[] = [];
    while (!fs.existsSync(probe)) {
        pending.unshift(path.basename(probe));
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
    }
    const real = path.join(fs.realpathSync(probe), ...pending);
    assertContained(real, base, 'outPath', 'LINTBASE_OUT_DIR');
    return real;
}
