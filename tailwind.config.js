/**
 * Cor baseada em variável CSS com suporte a modificador de opacidade
 * (ex.: bg-surface/70, ring-primary/20).
 *
 * "var(--surface)" puro não aceita alpha: o Tailwind 3 não gera classe
 * alguma para bg-surface/70 e o elemento cai no fundo padrão do navegador
 * (branco no tema escuro). Com <alpha-value> dentro de color-mix(), o
 * Tailwind substitui o alpha (0.7, ou var(--tw-bg-opacity) sem modificador)
 * e a classe passa a existir nos dois temas, sem mudar os valores das
 * variáveis em globals.css.
 */
const withAlpha = (variable) =>
    `color-mix(in srgb, var(${variable}) calc(<alpha-value> * 100%), transparent)`;

/** @type {import('tailwindcss').Config} */
const config = {
    content: [
        "./app/**/*.{js,ts,jsx,tsx,mdx}",
        "./components/**/*.{js,ts,jsx,tsx,mdx}",
    ],
    darkMode: 'class',
    theme: {
        extend: {
            colors: {
                background: withAlpha("--background"),
                foreground: withAlpha("--text-main"),
                surface: withAlpha("--surface"),
                "surface-highlight": withAlpha("--surface-highlight"),
                "surface-border": withAlpha("--surface-border"),
                // "main"/"muted" geram text-main, text-muted,
                // placeholder:text-muted, hover:text-main, text-main/80 etc.
                // Sem eles, essas classes não existiam (a cor "text-main"
                // geraria text-text-main) e só a herança/.text-muted manual
                // do globals.css segurava o visual.
                main: withAlpha("--text-main"),
                muted: withAlpha("--text-muted"),
                "text-main": withAlpha("--text-main"),
                "text-muted": withAlpha("--text-muted"),
                primary: {
                    DEFAULT: withAlpha("--primary"),
                    dark: withAlpha("--primary-dark"),
                    light: withAlpha("--primary-light"),
                    foreground: withAlpha("--primary-foreground"),
                },
            },
        },
    },
    plugins: [],
};

export default config;
