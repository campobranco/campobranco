import { readFileSync } from 'fs';

const source = (path: string) => readFileSync(path, 'utf8');

// Issue #20: filesystem/share/browser instalados e sincronizados no Android.
// Só presença/compatibilidade neste lote; o uso nos fluxos é #10/#14.
// As versões 9.x dos plugins exigem @capacitor/core >=9, então o major
// travado é o 8, compatível com o core 8.5 do projeto.
const PLUGINS = ['browser', 'filesystem', 'share'] as const;

describe('plugins Capacitor instalados e sincronizados (issue #20)', () => {
    it('package.json declara os três plugins no major 8, junto do core 8.x', () => {
        const pkg = JSON.parse(source('package.json'));
        expect(pkg.dependencies['@capacitor/core']).toMatch(/^\^8\./);
        for (const plugin of PLUGINS) {
            expect(pkg.dependencies[`@capacitor/${plugin}`]).toMatch(/^\^8\./);
        }
    });

    it('package-lock resolve os três no major 8 com peer de core 8 (não 9)', () => {
        const lock = JSON.parse(source('package-lock.json'));
        for (const plugin of PLUGINS) {
            const entry = lock.packages[`node_modules/@capacitor/${plugin}`];
            expect(entry).toBeDefined();
            expect(entry.version).toMatch(/^8\./);
            expect(entry.peerDependencies['@capacitor/core']).toBe('>=8.0.0');
        }
    });

    it('cap sync registrou os três plugins no projeto Android', () => {
        const settings = source('android/capacitor.settings.gradle');
        const build = source('android/app/capacitor.build.gradle');
        for (const plugin of PLUGINS) {
            expect(settings).toContain(`include ':capacitor-${plugin}'`);
            expect(settings).toContain(
                `project(':capacitor-${plugin}').projectDir = new File('../node_modules/@capacitor/${plugin}/android')`,
            );
            expect(build).toContain(`implementation project(':capacitor-${plugin}')`);
        }
    });
});
