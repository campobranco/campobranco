import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';

const emulatorEnv = {
    ...process.env,
    NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
};

function waitForPort(port, host = '127.0.0.1', timeoutMs = 60000) {
    const start = Date.now();
    return new Promise((resolve, reject) => {
        const tryConnect = () => {
            const socket = net.createConnection({ port, host });
            socket.once('connect', () => {
                socket.end();
                resolve();
            });
            socket.once('error', () => {
                socket.destroy();
                if (Date.now() - start >= timeoutMs) {
                    reject(new Error(`Timeout aguardando porta ${host}:${port}`));
                    return;
                }
                setTimeout(tryConnect, 300);
            });
        };
        tryConnect();
    });
}

// Com um emulador já rodando (ex.: `firebase emulators:exec` no CI), reutiliza-o sem rodar o seed.
// Subir um segundo falharia por porta ocupada e derrubaria este processo.
const reuseEmulator = await waitForPort(8080, '127.0.0.1', 0).then(() => true, () => false);

// O emulador lê firestore.generated.rules (firebase.json)
if (!reuseEmulator && spawnSync(process.execPath, ['scripts/build-firestore-rules.mjs', '--emulator'], { stdio: 'inherit' }).status !== 0) {
    process.exit(1);
}

const emulator = reuseEmulator ? null : spawn('npx', [
    'firebase',
    'emulators:start',
    '--only',
    'firestore,auth',
    '--project',
    'demo-test',
    '--import=./.firebase-emulator-data',
    '--export-on-exit=./.firebase-emulator-data',
], {
    stdio: 'inherit',
    shell: true,
});

let nextDev = null;
let isShuttingDown = false;

function shutdown(signal) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    if (nextDev && !nextDev.killed) nextDev.kill(signal);
    if (!emulator) process.exit(0);
    if (!emulator.killed) emulator.kill('SIGINT');
    // Aguarda o emulador concluir --export-on-exit antes de encerrar o processo pai
    setTimeout(() => process.exit(0), 8000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

emulator?.on('exit', (code) => {
    if (nextDev && !nextDev.killed) nextDev.kill('SIGTERM');
    process.exit(code ?? 0);
});

async function runSeedIfEmpty() {
    try {
        // Mesmo projeto/banco usados pelo seed; 'Bearer owner' ignora as regras no emulador
        const res = await fetch(
            'http://127.0.0.1:8080/v1/projects/campobrancodev/databases/default/documents/congregations?pageSize=1',
            { headers: { Authorization: 'Bearer owner' } }
        );
        if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.documents) && data.documents.length > 0) {
                return;
            }
        }
    } catch {
        // Se falhar a checagem, tenta executar o seed por segurança
    }
    console.log('[dev] Emulador sem congregações detectado. Executando seed inicial...');
    await new Promise((resolve, reject) => {
        const seed = spawn('node', ['scripts/seed-emulator-full.mjs'], {
            stdio: 'inherit',
            shell: true,
            env: emulatorEnv,
        });
        seed.on('exit', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`Seed falhou com código ${code}`));
        });
    });
}

Promise.all([waitForPort(8080), waitForPort(9099)])
    .then(() => (reuseEmulator ? undefined : runSeedIfEmpty()))
    .then(() => {
        nextDev = spawn('npx', ['next', 'dev'], {
            stdio: 'inherit',
            shell: true,
            env: emulatorEnv,
        });
        nextDev.on('exit', (code) => {
            if (!emulator.killed) emulator.kill('SIGTERM');
            process.exit(code ?? 0);
        });
    })
    .catch((err) => {
        console.error(err.message);
        if (!emulator.killed) emulator.kill('SIGTERM');
        process.exit(1);
    });
