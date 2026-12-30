/**
 * Regras geradas pelo script real do deploy, sempre com um e-mail master fictício.
 */
import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

export const MASTER_EMAIL = 'master@example.com';

export function buildRules(email = MASTER_EMAIL, rules: 'firestore' | 'storage' = 'firestore'): string {
    const dir = mkdtempSync(join(tmpdir(), 'rules-'));
    const out = join(dir, 'firestore.rules');
    try {
        const run = spawnSync('node', ['scripts/build-firestore-rules.mjs', `--rules=${rules}`, `--out=${out}`], {
            encoding: 'utf8',
            env: { ...process.env, NEXT_PUBLIC_MASTER_EMAIL: email },
        });
        if (run.status !== 0) throw new Error(run.stderr);
        return readFileSync(out, 'utf8');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** Claims do token: o uid `admin` das suítes é o master; os demais são contas comuns. */
export const claims = (uid: string) => uid === 'admin'
    ? { email: MASTER_EMAIL, email_verified: true }
    : { email: `${uid}@teste.com`, email_verified: true };
