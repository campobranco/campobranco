/**
 * Regressão: campo "Buscar congregação (nome ou nº)..." branco no tema escuro.
 *
 * Causa: as cores do tailwind.config.js eram "var(--surface)" puro, sem
 * suporte a alpha. O Tailwind 3 não gera classe alguma para bg-surface/70
 * (nem bg-background/50, ring-primary/20, text-main/80...), então o input
 * caía no fundo branco padrão do navegador. Além disso, text-main/text-muted
 * não existiam como utilitário (a cor "text-main" geraria text-text-main).
 *
 * Este teste compila o CSS real do projeto (config + content de app/ e
 * components/) e exige as classes geradas com color-mix. No config antigo
 * todas as asserções de classe abaixo falham.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';

let css = '';

beforeAll(async () => {
    const result = await postcss([
        tailwindcss(join(process.cwd(), 'tailwind.config.js')),
    ]).process('@tailwind utilities;', { from: undefined });
    css = result.css;
}, 60000);

/** Regra CSS da classe (seletor já escapado), ou '' se não foi gerada. */
const rule = (selector: string): string => {
    const start = css.indexOf(`${selector} {`);
    if (start === -1) return '';
    return css.slice(start, css.indexOf('}', start) + 1);
};

describe('cores var(--*) com modificador de opacidade', () => {
    it('gera bg-surface/70 do campo de busca do dashboard', () => {
        expect(rule('.bg-surface\\/70')).toContain(
            'background-color: color-mix(in srgb, var(--surface) calc(0.7 * 100%), transparent)'
        );
        // O campo continua usando a classe (agora existente) nos dois temas.
        const dashboard = readFileSync('app/dashboard/page.tsx', 'utf8');
        expect(dashboard).toContain('Buscar congregação (nome ou nº)...');
        expect(dashboard).toContain('bg-surface/70');
    });

    it.each([
        ['.bg-background\\/50', 'var(--background) calc(0.5 * 100%)'],
        ['.bg-background\\/60', 'var(--background) calc(0.6 * 100%)'],
        ['.bg-primary\\/10', 'var(--primary) calc(0.1 * 100%)'],
        ['.bg-primary-light\\/50', 'var(--primary-light) calc(0.5 * 100%)'],
        ['.hover\\:bg-surface-highlight\\/50:hover', 'var(--surface-highlight) calc(0.5 * 100%)'],
        ['.border-surface-border\\/50', 'var(--surface-border) calc(0.5 * 100%)'],
        ['.focus\\:ring-primary\\/20:focus', 'var(--primary) calc(0.2 * 100%)'],
        ['.focus\\:border-primary\\/40:focus', 'var(--primary) calc(0.4 * 100%)'],
        ['.text-main\\/80', 'var(--text-main) calc(0.8 * 100%)'],
        ['.text-muted\\/60', 'var(--text-muted) calc(0.6 * 100%)'],
    ])('gera %s com color-mix', (selector, declaration) => {
        expect(rule(selector)).toContain(`color-mix(in srgb, ${declaration}, transparent)`);
    });

    it('gera text-main/text-muted e variantes que não existiam', () => {
        expect(rule('.text-main')).toContain('color: color-mix(in srgb, var(--text-main)');
        expect(rule('.text-muted')).toContain('color: color-mix(in srgb, var(--text-muted)');
        expect(rule('.placeholder\\:text-muted::placeholder')).toContain(
            'color: color-mix(in srgb, var(--text-muted)'
        );
        expect(rule('.hover\\:text-main:hover')).toContain(
            'color: color-mix(in srgb, var(--text-main)'
        );
    });

    it('sem modificador, a cor continua cheia (alpha 1)', () => {
        expect(rule('.bg-surface')).toContain(
            'background-color: color-mix(in srgb, var(--surface) calc(var(--tw-bg-opacity, 1) * 100%), transparent)'
        );
    });

    it('tema escuro declara color-scheme para controles nativos', () => {
        const globals = readFileSync('app/globals.css', 'utf8');
        const darkBlock = globals.slice(globals.indexOf('.dark {'));
        expect(darkBlock).toContain('color-scheme: dark');
    });
});
