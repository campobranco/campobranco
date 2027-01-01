import { withSentryConfig } from '@sentry/nextjs';
import { readFileSync } from 'fs';
import { join } from 'path';

// Como o package.json está no mesmo diretório, lemos a versão dele usando fs.readFileSync
// para evitar problemas com import assertions ou experimental json modules.
const pkgPath = join(process.cwd(), 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

/** @type {import('next').NextConfig} */
const nextConfig = {
    output: 'export',
    // Issue #11: export em pastas (dashboard/index.html) para o servidor
    // local do Capacitor resolver reload/restauração em subrota; com
    // `false` saía dashboard.html e o WebView dava 404. O Firebase Hosting
    // acompanha (trailingSlash: true): link antigo sem barra (/share?id=...)
    // recebe 301 para a forma canônica com barra, query preservada.
    trailingSlash: true,
    typescript: {
        ignoreBuildErrors: false,
    },
    images: {
        unoptimized: true,
        formats: ['image/webp', 'image/avif'],
        deviceSizes: [640, 750, 828, 1080, 1200],
        imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
        minimumCacheTTL: 8640,
        remotePatterns: [
            {
                protocol: 'https',
                hostname: 'lh3.googleusercontent.com',
                pathname: '/**',
            },
            {
                protocol: 'https',
                hostname: 'firebasestorage.googleapis.com',
                pathname: '/**',
            },
        ],
    },
    compiler: {
        removeConsole: process.env.NODE_ENV === 'production',
    },
    env: {
        NEXT_PUBLIC_APP_VERSION: pkg.version,
    },
    turbopack: {},
};

import withPWAPkg, { runtimeCaching as defaultRuntimeCaching } from "@ducanh2912/next-pwa";

// Workbox serializa cada função `urlPattern` com `.toString()` dentro do sw.js;
// por isso cada matcher precisa ser auto-contido, sem closures externas.
const SAME_ORIGIN_MATCHERS = {
    'static-font-assets': ({ sameOrigin, url: { pathname } }) => sameOrigin && /\.(?:eot|otf|ttc|ttf|woff|woff2|font.css)$/i.test(pathname),
    'static-image-assets': ({ sameOrigin, url: { pathname } }) => sameOrigin && /\.(?:jpg|jpeg|gif|png|svg|ico|webp)$/i.test(pathname),
    'static-audio-assets': ({ sameOrigin, url: { pathname } }) => sameOrigin && /\.(?:mp3|wav|ogg)$/i.test(pathname),
    'static-video-assets': ({ sameOrigin, url: { pathname } }) => sameOrigin && /\.(?:mp4|webm)$/i.test(pathname),
    'static-js-assets': ({ sameOrigin, url: { pathname } }) => sameOrigin && /\.(?:js)$/i.test(pathname),
    'static-style-assets': ({ sameOrigin, url: { pathname } }) => sameOrigin && /\.(?:css|less)$/i.test(pathname),
    'static-data-assets': ({ sameOrigin, url: { pathname } }) => sameOrigin && /\.(?:json|xml|csv)$/i.test(pathname),
};

// Não interceptar tiles de mapa, avatares Google nem outros recursos cross-origin no SW:
// dentro do SW o fetch() passa por connect-src da CSP e bloqueava imagens liberadas em img-src.
const sameOriginRuntimeCaching = defaultRuntimeCaching
    .filter((entry) => entry.options?.cacheName !== 'cross-origin')
    .map((entry) => {
        const matcher = SAME_ORIGIN_MATCHERS[entry.options?.cacheName];
        return matcher ? { ...entry, urlPattern: matcher } : entry;
    });

const withPWA = withPWAPkg({
    dest: "public",
    cacheOnFrontEndNav: true,
    aggressiveFrontEndNavCaching: true,
    reloadOnOnline: true,
    // No build Android (Capacitor) o service worker não pode ser embarcado no APK.
    disable: process.env.NODE_ENV === "development" || process.env.CAPACITOR_BUILD === "true",
    skipWaiting: true,
    register: false,
    scope: "/",
    workboxOptions: {
        disableDevLogs: true,
        cleanupOutdatedCaches: true,
        // Source maps são removidos após o build; se entrarem no precache, o SW não instala.
        exclude: [/middleware-manifest\.json$/, /_buildManifest\.js$/, /\.map$/],
        runtimeCaching: sameOriginRuntimeCaching,
    },
});

export default withSentryConfig(withPWA(nextConfig), {
  // For all available options, see:
  // https://www.npmjs.com/package/@sentry/webpack-plugin#options

  org: process.env.SENTRY_ORG,

  project: process.env.SENTRY_PROJECT,

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  // This can increase your server load as well as your hosting bill.
  // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
  // side errors will fail.
  tunnelRoute: "/monitoring",

  webpack: {
    // Enables automatic instrumentation of Vercel Cron Monitors. (Does not yet work with App Router route handlers.)
    // See the following for more information:
    // https://docs.sentry.io/product/crons/
    // https://vercel.com/docs/cron-jobs
    automaticVercelMonitors: true,

    // Tree-shaking options for reducing bundle size
    treeshake: {
      // Automatically tree-shake Sentry logger statements to reduce bundle size
      removeDebugLogging: true,
    },
  },
});
