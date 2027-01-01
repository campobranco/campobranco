import type { Metadata, Viewport } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import Script from 'next/script'
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { AppIconProvider } from './context/AppIconContext';
import { I18nProvider } from './context/I18nContext';
// import FCMManager from './components/FCMManager'; // Removed
import FloatingReportButton from './components/FloatingReportButton';
import AndroidBackButton from './components/AndroidBackButton';
import CookieBanner from './components/CookieBanner';
import TermsConsentModal from './components/TermsConsentModal';
import PreviewIndicator from './components/PreviewIndicator';
import QuotaUnavailableBanner from './components/QuotaUnavailableBanner';
import { appVersion } from '@/lib/version';
import { Toaster } from 'sonner';


const inter = Inter({ subsets: ['latin'] })

// Identidade por ambiente (Paulo, 2027-01-01): producao verde, canario
// amarelo, desenvolvimento em escala de cinza. O build de cada ambiente
// ja nasce com a identidade certa (manifest, icones, theme-color e
// data-environment para a paleta em globals.css), sem flash da cor de
// outro ambiente nem depender de effect no cliente.
const isDevelopmentEnv = process.env.NEXT_PUBLIC_ENVIRONMENT === 'development'

export const metadata: Metadata = {
  title: process.env.NEXT_PUBLIC_APP_NAME || 'Campo Branco',
  description: process.env.NEXT_PUBLIC_APP_DESCRIPTION || 'Gestão de Territórios para Testemunhas de Jeová',
  manifest: isDevelopmentEnv ? '/manifest-dev.json' : '/manifest.json',
  icons: isDevelopmentEnv
    ? {
        icon: '/app-icon-dev-gray.png',
        shortcut: '/icon-192x192-dev-gray.png',
        apple: '/apple-touch-icon-dev-gray.png',
      }
    : {
        icon: '/app-icon.svg',
        shortcut: '/app-icon.png',
        apple: '/apple-touch-icon.png',
      },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: process.env.NEXT_PUBLIC_APP_NAME || 'Campo Branco',
    startupImage: [
      {
        url: isDevelopmentEnv ? '/icon-512x512-dev-gray.png' : '/icon-512x512.png',
        media: '(device-width: 320px) and (device-height: 568px) and (-webkit-device-pixel-ratio: 2)',
      },
    ],
  },
  formatDetection: {
    telephone: false,
  },
  applicationName: process.env.NEXT_PUBLIC_APP_NAME || 'Campo Branco',
  other: {
    'mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-capable': 'yes',
    'apple-mobile-web-app-status-bar-style': 'black-translucent',
    'apple-mobile-web-app-title': process.env.NEXT_PUBLIC_APP_NAME || 'Campo Branco',
  }
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  themeColor: isDevelopmentEnv ? '#525252' : '#16a34a',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="pt-BR" data-environment={process.env.NEXT_PUBLIC_ENVIRONMENT || 'production'} suppressHydrationWarning={true}>
      <head>
        <meta charSet="utf-8" />
        <script dangerouslySetInnerHTML={{
          __html: `
          // Inicialização síncrona do tema antes do render da página (previne FOUC / flash de tema)
          try {
            const savedPrefs = localStorage.getItem('app-preferences');
            let mode = 'auto';
            if (savedPrefs) {
              const parsed = JSON.parse(savedPrefs);
              if (parsed.themeMode) mode = parsed.themeMode;
            }
            let isDark = false;
            if (mode === 'dark') {
              isDark = true;
            } else if (mode === 'light') {
              isDark = false;
            } else if (mode === 'auto') {
              const hour = new Date().getHours();
              isDark = hour >= 19 || hour < 7;
            } else if (mode === 'system') {
              isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
            }
            if (isDark) {
              document.documentElement.classList.add('dark');
            } else {
              document.documentElement.classList.remove('dark');
            }
          } catch (e) {}

          // Injetando versão do app para o script
          const CURRENT_VERSION = "${appVersion}";
          
          // Cache Buster Agressivo (v4) - Aguarda limpeza de caches/SWs antes de recarregar
          try {
            const lastVersion = localStorage.getItem('appVersion');
            
            if (lastVersion !== CURRENT_VERSION) {
              window.__CB_VERSION_UPDATING = true;
              console.log('Versão alterada detectada (' + lastVersion + ' -> ' + CURRENT_VERSION + '). Limpando caches...');

              const cleanupTasks = [];

              // 1. Limpa todos os caches nomeados
              if ('caches' in window) {
                cleanupTasks.push(
                  caches.keys().then(names => Promise.all(names.map(name => caches.delete(name))))
                    .then(() => { console.log('Todos os caches de armazenamento foram removidos.'); })
                    .catch(err => console.log('Erro ao limpar caches:', err))
                );
              }

              // 2. Desregistra todos os Service Workers
              if ('serviceWorker' in navigator) {
                cleanupTasks.push(
                  navigator.serviceWorker.getRegistrations()
                    .then(registrations => Promise.all(registrations.map(registration => registration.unregister())))
                    .then(() => { console.log('Service Workers desregistrados.'); })
                    .catch(err => console.log('Erro ao limpar SWs:', err))
                );
              }

              // 3. Salva a nova versão e força reload total após limpeza (com fallback de timeout)
              localStorage.setItem('appVersion', CURRENT_VERSION);

              let reloaded = false;
              const reloadOnce = () => {
                if (reloaded) return;
                reloaded = true;
                const url = new URL(window.location.href);
                url.searchParams.set('cv', Date.now().toString());
                window.location.replace(url.toString());
              };

              Promise.all(cleanupTasks).finally(reloadOnce);
              setTimeout(reloadOnce, 1500);
            }
          } catch (e) {
            console.error('Erro no Cache Buster:', e);
          }

          // PWA: na web registra o Service Worker; no Capacitor, desregistra e
          // limpa qualquer SW antigo já registrado no APK instalado (issue #13).
          // A #21 impede embarcar/registrar um SW novo no nativo, mas não remove
          // o registro que um APK anterior já deixou no WebView. O cache buster
          // acima só limpa na troca de versão (e pode expirar no timeout de
          // 1500 ms antes do unregister terminar, com a versão já gravada);
          // por isso a limpeza nativa é incondicional a cada abertura — é
          // idempotente e, sem registro nem cache, não faz nada. Na web nada
          // muda: o SW continua sendo registrado normalmente.
          window.addEventListener('load', function() {
            if (window.__CB_VERSION_UPDATING) return;
            const isNative = typeof window !== 'undefined' && window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
            if (!isNative) {
              if ('serviceWorker' in navigator) {
                navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(
                  function (registration) {
                    console.log('ServiceWorker registrado via Web: ', registration.scope);
                    registration.update().catch(function () {});
                  },
                  function (err) {
                    console.log('Falha ao registrar ServiceWorker: ', err);
                  }
                );
              }
            } else {
              const nativeCleanupTasks = [];
              let hadRegistration = !!(
                'serviceWorker' in navigator && navigator.serviceWorker.controller
              );
              if ('serviceWorker' in navigator) {
                nativeCleanupTasks.push(
                  navigator.serviceWorker.getRegistrations()
                    .then(function (registrations) {
                      if (registrations.length > 0) hadRegistration = true;
                      return Promise.all(registrations.map(function (registration) {
                        return registration.unregister();
                      }));
                    })
                    .catch(function (err) { console.log('Erro ao desregistrar SW antigo no nativo:', err); })
                );
              }
              if ('caches' in window) {
                nativeCleanupTasks.push(
                  caches.keys()
                    .then(function (names) {
                      return Promise.all(names.map(function (name) { return caches.delete(name); }));
                    })
                    .catch(function (err) { console.log('Erro ao limpar caches do SW antigo no nativo:', err); })
                );
              }
              Promise.all(nativeCleanupTasks).then(function () {
                // Sem registro antigo, nada a fazer. Com registro, o documento
                // atual ainda pode estar sob o controle do SW removido: um
                // único reload (guardado por sessão, sem loop) já carrega do
                // disco local do Capacitor, sem interceptação.
                if (!hadRegistration) return;
                try {
                  if (sessionStorage.getItem('cbNativeSwCleaned')) return;
                  sessionStorage.setItem('cbNativeSwCleaned', '1');
                } catch (e) { return; }
                window.location.reload();
              });
            }
          });
        ` }} />
      </head>
      <body className={`${inter.className} min-h-screen flex flex-col`} suppressHydrationWarning={true}>
        <AppIconProvider>
          <I18nProvider>
            <AuthProvider>
              <ThemeProvider>
                <AndroidBackButton />
                <PreviewIndicator />
                <QuotaUnavailableBanner />
                {/* <FCMManager /> Removed */}
                <CookieBanner />
                <Toaster richColors position="top-center" />
                <TermsConsentModal>
                  <FloatingReportButton />
                  <main className="app-shell flex-1 relative">
                    {children}
                  </main>
                </TermsConsentModal>
                <footer className="py-4 text-center print:hidden">
                  <p className="text-[10px] text-gray-400 font-mono opacity-60">
                    v{appVersion}
                  </p>
                </footer>
              </ThemeProvider>
            </AuthProvider>
          </I18nProvider>
        </AppIconProvider>
      </body>
    </html>
  )
}
