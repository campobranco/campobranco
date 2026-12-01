import { spawn } from 'node:child_process';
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

const emulator = spawn('npx', [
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

function shutdown(signal) {
    if (nextDev && !nextDev.killed) nextDev.kill(signal);
    if (!emulator.killed) emulator.kill(signal);
    process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

emulator.on('exit', (code) => {
    if (code && code !== 0) {
        if (nextDev && !nextDev.killed) nextDev.kill('SIGTERM');
        process.exit(code);
    }
});

Promise.all([waitForPort(8080), waitForPort(9099)])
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
