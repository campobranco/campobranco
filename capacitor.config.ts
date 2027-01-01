/// <reference types="@capacitor/keyboard" />

import type { CapacitorConfig } from '@capacitor/cli';
import type { KeyboardResize } from '@capacitor/keyboard';

const config: CapacitorConfig = {
  appId: process.env.CAPACITOR_APP_ID || 'com.campobranco.app.canary',
  appName: process.env.CAPACITOR_APP_NAME || 'Campo Branco',
  webDir: 'out',
  plugins: {
    FirebaseAuthentication: {
      skipNativeAuth: false,
      providers: ['google.com']
    },
    // Issue #17: o teclado não pode empurrar os rodapés fixos (BottomNav
    // `fixed bottom-0`, banners) para cima dos formulários.
    // - Ionic: descartado, só redimensiona `ion-app` e o app não usa Ionic.
    // - Body: descartado, encolhe só o <body>; as páginas são
    //   `min-h-screen` e os modais são `fixed inset-0` com `max-h-[90dvh]`
    //   e rolagem interna, então a área de rolagem ficaria inconsistente
    //   com o modal, que continuaria em tela cheia atrás do teclado.
    // - None: nem app nem WebView redimensionam; o layout fica estável e
    //   o rodapé fixo permanece ancorado no fundo real, atrás do teclado.
    // Ressalva da própria tipagem do plugin: `resize` só vale no iOS.
    // No Android quem manda é o `windowSoftInputMode="adjustPan"` do
    // AndroidManifest.xml (sem resize da janela, só desloca para revelar
    // o campo focado); `resizeOnFullScreen: false` impede o workaround
    // do plugin de voltar a encolher a WebView em tela cheia.
    Keyboard: {
      // KeyboardResize.None como literal: importar o enum em runtime
      // registraria o plugin ao carregar o config (CLI e testes).
      resize: 'none' as KeyboardResize,
      resizeOnFullScreen: false
    }
  }
};

export default config;
