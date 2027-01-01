## 1.1.113 - 2027-01-01

- **Mapa do link compartilhado: centro da cidade certo e legenda grudada no fundo**: print do Paulo (territorio "2 - Santa Paula / Vila Engracia / Martani / Amendola", endereco sem coordenadas) mostrava o mapa no centro de Sao Paulo, sem marcador, e vao vazio abaixo da legenda. Causa: a tela resolvia o centro geocodificando `notes` do territorio, que e a descricao do cartao, nao a cidade. Agora o centro vem, em ordem, da cidade gravada no retrato do territorio (criacao do link grava `cityName`/`parentCity`/`cityUf`/`cityLat`/`cityLng` lendo a cidade com quem gera o link, porque quem abre sem login nao le a colecao `cities`), das coordenadas do retrato e da cidade/UF/coordenadas da congregacao (leitura publica por ID, agora devolvidas por `getSharedListWithData` — cobre link ja existente). Endereco sem `lat/lng` continua sem marcador e sem geocodificacao, como Paulo decidiu; sem centro, sem marcadores e sem pontos de referencia, a tela mostra estado vazio ("Nao foi possivel localizar esta area no mapa.") em vez de mapa em Sao Paulo. Layout: pagina em coluna `min-h-dvh`, mapa ocupando o espaco restante (`flex-1`, sem `aspect-square`/`max-h`) e legenda grudada no fundo, logo acima da navegacao inferior, sem espaco embaixo. Testes em `__tests__/shared-map-center.test.ts`.

## 1.1.110 - 2027-01-01

- **Avatar do Google de quem criou a conta por e-mail/senha**: Paulo mostrou a lista de membros com avatar so em alguns, todos entrando com Gmail. Causa: o sync lia so `user.photoURL` (topo do Firebase Auth), que so e preenchido quando o Google cria a conta; quem criou com e-mail/senha (mesmo com Gmail) e depois entrou com Google tem o topo nulo e a foto so em `providerData` do provedor `google.com`, entao o sync gravava `null` e a lista caia nas iniciais. Novo `googlePhotoURLFromUser` em `lib/avatar.ts` (topo valido, senao providerData do Google, sempre validando o dominio googleusercontent), usado no sync do `AuthContext`, na criacao do perfil e no avatar proprio das Configuracoes. Falha do sync nao trava mais a chave: libera para o proximo snapshot tentar de novo. Membro afetado sincroniza no proximo login/abertura do app. Testes em `__tests__/avatar-google.test.ts`.

## 1.1.109 - 2027-01-01

- **F-Droid: indice buscado sem cache do Pages**: o `prepare-fdroid-repo.mjs` busca o `index-v1.json` publicado com cache-bust, para um pacote publicado minutos antes nao sumir do indice regenerado por causa do CDN do GitHub Pages.

## 1.1.107 - 2027-01-01

- **F-Droid: um repositorio so com tres pacotes**: print do Paulo mostrou o cliente F-Droid tratando o repositorio de desenvolvimento como espelho do ja adicionado, porque os tres repositorios assinavam o indice com a mesma chave. Em vez de criar mais chaves, fica **um repositorio** (`https://campobranco.github.io/campobranco/repo`, a identidade que ja esta no aparelho) com tres pacotes: `com.campobranco.app` (producao verde), `com.campobranco.app.canary` (canario amarelo, dados reais) e `com.campobranco.app.dev` (desenvolvimento cinza, banco isolado). Cada workflow publica so o seu APK release, mas antes baixa do indice publicado o APK mais recente dos outros pacotes (`scripts/prepare-fdroid-repo.mjs`, com conferencia de SHA-256 e erro alto se nao conferir) e escreve os metadados dos tres, entao o indice regenerado nunca apaga os outros. Icone/nome do repositorio continuam os de producao, publique quem publicar. Os repositorios separados `repo-canary`/`repo-desenvolvimento` deixam de ser atualizados. Testes em `__tests__/fdroid-release.test.ts` e `__tests__/prepare-fdroid-repo.test.ts`.

## 1.1.104 - 2027-01-01

- **Correcao: so o logo muda por ambiente, a cor do aplicativo nao**: Paulo corrigiu a v1.1.103 — producao/canario/desenvolvimento tem o mesmo aplicativo verde (fundo, botoes, theme-color); o que muda e so o logo, no mesmo estilo das versoes normais, mudando a cor (verde/amarelo/cinza). Paleta cinza da tela removida; fica o logo dev cinza `*-dev-gray.png` (nome novo contra o cache do quadrado azul antigo), manifest dev com os icones cinza e theme verde, e estado inicial sem flash. Testes em `__tests__/development-environment.test.ts`.

## 1.1.103 - 2027-01-01

- **Desenvolvimento cinza na tela inteira, nao so no icone**: print do Paulo no site dev mostrava fundo verde e icone azul (cache da arte azul da v1.1.98, mesmo nome de arquivo). Agora o build de desenvolvimento nasce cinza: paleta primaria em escala de cinza via `data-environment` no layout + `globals.css` (fundo do login, botoes e destaques sem verde, claro e escuro), `manifest-dev.json` proprio com theme `#525252`, icones renomeados para `*-dev-gray.png` (nome novo fura o cache do azul), estado inicial do `AppIconContext` vindo da variavel do build (sem flash) e login com vidro/icone/Google em cinza. Producao verde e canario amarelo intocados. Testes em `__tests__/development-environment.test.ts`.

## 1.1.102 - 2027-01-01

- **F-Droid: URLs terminam em /repo**: `fdroid update` recusou `repo_url` sem sufixo `/repo`. Canario `https://campobranco.github.io/campobranco/repo-canary/repo`, desenvolvimento `https://campobranco.github.io/campobranco/repo-desenvolvimento/repo`.

## 1.1.100 - 2027-01-01

- **F-Droid do desenvolvimento e identidade cinza**: revisao dos tres APKs/repositorios pedida por Paulo, com identidade por ambiente — producao verde, canario amarelo, desenvolvimento em escala de cinza (icones `*-dev.png` dessaturados, web e APK). O workflow de desenvolvimento gera `assembleRelease` com a chave unica e publica o APK **release** no repositorio proprio `https://campobranco.github.io/campobranco/repo-desenvolvimento`; o F-Droid do canario (v1.1.99, `repo-canary`) tambem entra nesta branch para a promocao nao reverter. Secret `GOOGLE_SERVICES_JSON_DESENVOLVIMENTO_B64` validado (projeto `campobrancodev`, pacote `com.campobranco.app.dev`, SHA-1 da chave unica). Teste em `__tests__/fdroid-release.test.ts`.

## 1.1.98 - 2027-01-01

- **Ambiente de desenvolvimento isolado**: com o canario virando pre-producao com dados reais (v1.1.97), desenvolvimento ganha ambiente proprio para quebrar sem tocar em dado real. Branch `desenvolvimento` -> `development.yml` -> site `campobrancodesenvolvimento.web.app` (segundo site de Hosting no projeto `campobrancodev`, criado pelo workflow se nao existir) e `android-development.yml` -> APK `Campo Branco Dev` (pacote `com.campobranco.app.dev`, icone azul), os dois buildando so com a configuracao Firebase dev (`*_DEV`, Auth/Firestore do `campobrancodev`), `NEXT_PUBLIC_ENVIRONMENT=development` e regras do Firestore so no banco dev. Fluxo de promocao: `desenvolvimento` -> `dev` (canario, dados reais) -> `main` (producao). APK dev e so artefato debug, sem Play/F-Droid, e o build para alto sem o secret `GOOGLE_SERVICES_JSON_DESENVOLVIMENTO_B64` (registrar `com.campobranco.app.dev` no Firebase `campobrancodev` com o SHA-1 da chave unica e baixar o JSON). Testes em `__tests__/development-environment.test.ts`.

## 1.1.97 - 2027-01-01

- **Canario vira pre-producao com dados de producao**: decisao de Paulo de usar a versao canary com os dados de producao e criar depois outra URL/app para desenvolvimento isolado. Web canario (`campobrancodev.web.app`, Hosting no projeto `campobrancodev`) e APK canario (pacote `com.campobranco.app.canary`, nome/icone canario) agora buildam com a configuracao Firebase de producao (`*_PROD`): Auth e Firestore sao os reais, entao testar no canario mexe em dado real. `authDomain` fica o de producao via novo `NEXT_PUBLIC_AUTH_DOMAIN_SAME_DOMAIN=false` (o handler `/__/auth` do dominio canario pertence ao projeto dev); pre-requisito no Console: `campobrancodev.web.app` nos dominios autorizados do Firebase Auth de producao. Push na `dev` continua publicando regras do Firestore so no projeto dev, nunca em producao; regra nova chega a producao/canario via `main`. Checker do `google-services.json` ganhou o projeto esperado: APK canario exige JSON do projeto de producao com o app Android canario registrado (SHA-1 da chave unica), senao o build para alto em vez de gerar APK com login Google quebrado. Testes em `__tests__/canary-production-data.test.ts`.

## 1.1.96 - 2027-01-01

- **F-Droid nao fica refem do Play**: na publicacao da v1.1.95 o Play recusou o AAB pela upload key nova (esperado ate o reset no Play Console) e os passos do F-Droid foram pulados. Agora o passo do Play e `continue-on-error` e os passos do F-Droid rodam com `always()`, entao a recusa do Play aparece no log sem travar APK/F-Droid.

## 1.1.95 - 2027-01-01

- **Uma chave so para APK, F-Droid e Play**: decisao de Paulo de nao cadastrar o SHA da antiga chave release/F-Droid nem manter um monte de chaves. A chave nova ja registrada no Firebase (secret `DEBUG_KEYSTORE_B64`, nome historico, alias `androiddebugkey`) agora assina debug, release, APK do F-Droid, indice do repositorio F-Droid e AAB enviado ao Play; workflows e `build.gradle` nao leem mais `FDROID_KEYSTORE_*` nem `release-keystore.p12`, e o build release para sem a chave unica. Variables `ANDROID_SHA256_FINGERPRINTS_DEV/PROD` reduzidas ao SHA-256 dela, entao o `assetlinks.json` gerado lista so essa chave. Impacto: quem instalou pelo F-Droid troca de assinatura uma vez (desinstalar/reinstalar) e o cliente F-Droid pode pedir para readicionar o repositorio pela troca da chave do indice; no Play, AAB com upload key diferente so entra depois do reset da upload key no Play Console (se o Play App Signing estiver ativo, o APK entregue pela loja continua reassinado pelo Google). Testes de invariante atualizados; nada publicado neste lote.

## 1.1.94 - 2027-01-01

- **F-Droid publica APK release assinado com a chave F-Droid**: auditoria do repositorio `https://campobranco.github.io/campobranco/repo` (integro, v1.1.91) achou que o workflow copiava o `app-debug.apk` para o F-Droid, enquanto o AAB release assinado com a chave F-Droid ia so para a Play. Agora o passo release gera `assembleRelease` + `bundleRelease` com a mesma chave, sobe o APK release como artefato e e ele que entra no repositorio F-Droid, com metadados basicos gerados no workflow (licenca MIT, categoria Productivity, fonte, issues, changelog, resumo e descricao) e URL documentada no README. O build para se o secret da chave estiver vazio e valida que o SHA-1 release esta no `google-services.json` injetado, para o APK release nao sair sem login Google. Troca unica de assinatura para quem instalou pelo F-Droid: desinstalar e reinstalar uma vez. Teste de invariante em `__tests__/fdroid-release.test.ts`; nada publicado neste lote (producao segue v1.1.91 ate o sim para a `main`).

## 1.1.93 - 2027-01-01

- **APK debug assinado com chave propria via secret**: workflows Android injetam `DEBUG_KEYSTORE_B64`/`DEBUG_KEYSTORE_PASSWORD` (secrets do GitHub) em `android/app/debug-signing.keystore` e o `build.gradle` assina o debug com ela; sem os secrets (fork/local), cai para a `debug.keystore` publica do repositorio, que continua no repo por enquanto. O checker do `google-services.json` confere o SHA-1 da chave efetivamente usada, entao APK com a chave nova so sai depois de registrar o SHA-1 novo no Firebase e atualizar o `google-services.json` em secret. Guia self-hosted atualizado.

## 1.1.92 - 2027-01-01

- **Removido `apphosting.yaml` morto**: producao e canario sao Firebase Hosting estatico via GitHub Actions (`firebase.json`, `output: 'export'`); nenhum workflow lia o `apphosting.yaml`, que ainda apontava para o projeto do mantenedor e confundia fork. Arquivo removido e referencias no README/`SELF_HOSTED.md` ajustadas. `assetlinks.json` saiu do repositorio com os fingerprints do mantenedor e passou a ser gerado no build (`scripts/build-assetlinks.mjs`, via `prebuild`) a partir de `CAPACITOR_APP_ID_*` + variable `ANDROID_SHA256_FINGERPRINTS_*` de cada instalacao: quem gera o proprio APK cadastra pacote e SHA-256 das suas chaves e o arquivo nasce sozinho; sem fingerprints, nenhum assetlinks e publicado, e fingerprints sem pacote e erro de build. Testes em `__tests__/build-assetlinks.test.ts`.

## 1.1.91 - 2027-01-01

- **Captura de tela do relato de bug funciona no APK (plugin nativo PixelCopy)**: print do aparelho de producao logado mostrava o toast "Nao foi possivel capturar a tela." ao testar o botao de reportar problema. Causa: no WebView do Capacitor nao existe `getDisplayMedia` (primeira via, so web) e a segunda via, html2canvas, nao parseia o CSS moderno do tema (`color-mix` das cores com opacidade desde a v1.1.63), entao a captura falhava sempre no Android. Novo plugin local `Screenshot` (`android/.../ScreenshotPlugin.java`, registrado na `MainActivity`, sem dependencia nova): captura a janela real com `PixelCopy` (API 26+, enxerga o WebView com aceleracao de hardware; abaixo, desenha a decor view) e devolve JPEG reduzido (largura maxima 720, qualidade 70) em base64, para caber no documento do Firestore. O botao flutuante tenta nativo primeiro (escondendo o proprio botao por dois frames), depois getDisplayMedia na web e html2canvas por ultimo; se todas falharem, avisa e abre o relato sem imagem em vez de bloquear quem quer reportar. Decisao e invariantes em `__tests__/native-screenshot.test.ts` (5 testes). Ressalva: sem aparelho neste lote, a prova final e tocar no botao no APK canario e ver a captura no modal.

## 1.1.90 - 2027-01-01

- **Fork sem dados do mantenedor (auditoria open-source)**: Sentry sem DSN fixo (so `NEXT_PUBLIC_SENTRY_DSN`; sem ele nada e enviado, org/project por env), workflows web com projeto/site por variables e fallback oficial, Android com defaults de pacote/nome, App Links por `CAPACITOR_APP_LINK_HOSTS` (manifest + MainActivity), release/Play/F-Droid opt-in fora do upstream (`PUBLISH_ANDROID_RELEASE=true`), checker do `google-services.json` conferindo o SHA-1 da assinatura, CSP `frame-src` generica Firebase, icone canary por `NEXT_PUBLIC_ENVIRONMENT`, trava de projeto Firebase generica (`.firebase-environment` fora do git) e setup sem caminho pessoal. Guia self-hosted atualizado, incluindo o aviso da `debug.keystore` publica e o que continua do mantenedor (assetlinks, apphosting, .agents).

## 1.1.89 - 2027-01-01

- **Login Google no APK canário: fallback do Credential Manager e erro visível de verdade**: APK v1.1.88 instalado no aparelho falhou de novo sem código no print. Conferência do APK baixado: assinatura SHA-1 `d383ec0e...` idêntica ao `certificate_hash` registrado, pacote `com.campobranco.app.canary`, projeto e cliente OAuth web embutidos conferindo com o `google-services.json` novo — não era SHA-1 nem JSON. O código não aparecia porque o plugin só preenche `code` para `FirebaseAuthException`; `GetCredentialException` do Credential Manager chega com `code: null` e o diagnóstico em `message`, que a tela descartava. Agora a tela mostra `code` ou `message`, e falha do Credential Manager sem cancelamento tenta uma vez o fluxo GoogleSignIn legado (`useCredentialManager: false`); cancelamento não tenta de novo. Testes de fallback, cancelamento e formatação em `native-google-auth`. Ressalva: sem o aparelho, a causa interna do Credential Manager só fecha com o próximo print/APK; se o legado também falhar, o status dele aparece na tela.

## 1.1.88 - 2027-01-01

- **Login Google no APK: erro diagnosticável e build Android que não gera APK quebrado**: print do aparelho mostrava só "Erro ao conectar com Google" caindo para e-mail/senha, sem código — falha de SHA-1/OAuth e falha de rede eram indistinguíveis. A tela de login agora mostra o código do erro junto da mensagem e não consulta mais `getRedirectResult` no nativo (o login do APK é nativo via `@capacitor-firebase/authentication`, sem redirect web; erro dessa consulta derrubava a tela para e-mail/senha sem ser erro do login). Causa provável no aparelho: SHA-1 da chave que assina o APK não registrado no app Android do Firebase Console, ou `google-services.json` baixado antes do registro/sem cliente OAuth — o build aceitava qualquer JSON e o `default_web_client_id` caía no placeholder do plugin. Novo `scripts/check-google-services.mjs` valida o JSON injetado nos workflows Android (pacote igual ao `applicationId`, cliente OAuth web `client_type 3`, cliente Android `client_type 1` com `certificate_hash`) e para o build com erro claro antes de gerar APK que instala mas não loga. `SELF_HOSTED.md` documenta o registro do SHA-1 (debug, release/F-Droid e Play) e o download do JSON depois dele. Testes em `__tests__/check-google-services.test.ts` (5) e `native-google-auth` verdes. Ressalva: registrar o SHA-1 e atualizar os secrets `GOOGLE_SERVICES_JSON_*_B64` é ação no Console/GitHub do mantenedor; sem aparelho real, a conferência final é instalar o APK novo e logar.

## 1.1.87 - 2027-01-01

- **Issue #4 encerrada sem ressuscitar log morto: o registro LGPD silencioso já não existe e agora não volta sem decisão**: levantamento na dev v1.1.86 confirmou zero chamadores de `logDataAccess`/`logDataDeletion`/`logFormalRequest` — nenhuma operação principal de acesso, exclusão ou solicitação formal dependia dessa escrita, e `lib/lgpd-registry.ts` (try/catch que só logava no console) já tinha sido removido como código morto na v1.1.33. Critério declarado: sem chamador, não há erro para propagar nem mensagem i18n para exibir, e recriar o registro só para propagar falha seria código morto sustentando uma falsa promessa de conformidade que o `LEGAL.md` explicitamente não faz. Novo `__tests__/lgpd-registry-removed.test.ts` (4 testes) trava a regressão: arquivo ausente, nenhuma referência às funções removidas, nenhuma escrita nas coleções históricas `lgpd_logs`/`lgpd_requests` (mantidas só nas regras, para migração) e `LEGAL.md` sem promessa de conformidade — com o arquivo antigo restaurado, 3 dos 4 testes falham. Se um canal formal de LGPD for criado no futuro, ele nasce com escrita obrigatória, erro propagado e aviso visível ao usuário antes de qualquer sucesso.

## 1.1.86 - 2027-01-01

- **Download de PDF/PNG/CSV funciona no APK: helper único com Filesystem + Share (issue #10)**: no WebView do Capacitor, `<a download>` sobre blob:/data: e o `pdf.save()` do jsPDF falhavam silenciosamente — nenhum arquivo, nenhum erro. Novo helper `downloadFile`/`downloadFiles` (`lib/download-file.ts`, decisão pura em `lib/download.ts`): na web mantém a âncora temporária com `download`; no nativo grava o arquivo em base64 no Cache (`@capacitor/filesystem`, instalados na 1.1.80) e abre a folha de compartilhamento (`@capacitor/share`), de onde a pessoa salva em Downloads/Drive ou envia — Cache e não Documents porque o arquivo é transitório e Documents no Android exige permissão de armazenamento. Lote (PDFs/PNGs individuais do cartão) grava todos e abre uma folha só no nativo, com nomes repetidos desambiguados (`-2`, `-3`); na web segue um download por arquivo com pausa. Cancelar a folha não é erro nem sucesso (sem toast); qualquer outra falha rejeita e quem chamou mostra toast — novo `common.downloadError` em pt/en/es onde não havia mensagem específica. Inventário aplicado (nenhum download solto fora do helper, travado em teste): cartão de mapa (PDF A6/A4 único via `pdf.output('blob')`, PDFs e PNGs individuais), `CSVActionButtons` (exportação e template), `CSVImportModal` (relatório de erros), `AddressActionsMenu` (template; exportação via `lib/services/export.ts`, que agora propaga falha/cancelamento em vez de sucesso falso) e logs do admin (CSV/JSON, antes data URI). Fora do helper, de propósito: S-13/relatórios e impressão do cartão (`window.print`, não é arquivo) e screenshot do relato de bug (data URL gravada no Firestore, não download). Lógica, executor e inventário testados em `__tests__/download-file.test.ts` (13 testes). Ressalva: sem aparelho Android real neste lote — folha de compartilhamento, salvar em Downloads e lote com vários arquivos precisam de conferência no APK do canário.

## 1.1.85 - 2027-01-01

- **Reload em subrota do APK não dá mais 404: export em pastas com `trailingSlash: true` (issue #11)**: com `trailingSlash: false` o Next exportava `dashboard.html`/`my-maps.html` e o servidor local do Capacitor não resolvia `/dashboard` num reload ou restauração do WebView, exibindo 404/tela branca. Agora o export sai em pastas (`out/dashboard/index.html`, `out/share/index.html`, `out/auth/callback/index.html` etc., 42 rotas, sem rota dinâmica no app — tudo é query string) e a URL no WebView carrega a barra final, que o servidor local resolve direto no `index.html`. O Firebase Hosting acompanha nos dois targets (`trailingSlash: true`, `cleanUrls` mantido): link antigo compartilhado sem barra (`/share?id=...&t=...`, `/invite?token=...`) recebe 301 para a forma canônica com barra, query preservada — nenhum link já enviado quebra, só ganha um redirect; links novos já nascem canônicos (`sharePath` → `/share/?id=`, share-setup e convite em configurações → `/share/?id=` e `/invite/?token=`). Navegações duras que contornam o router (`window.location.href` para `/login` e `/dashboard` em convite, consentimento legal, configurações e modais de login) e âncoras cruas (`/dashboard/#meus-cartoes`, documentos `/legal/*/`) ganharam a barra, porque no Capacitor não há camada de redirect para corrigir; `Link`/`router.push` o Next normaliza sozinho. `BottomNav` normaliza o `usePathname` (que agora vem `/dashboard/`) antes de comparar a aba ativa; botão voltar do Android já normalizava. Auth/OAuth intocado: o handler é o reservado do Hosting (`/__/auth/handler`, fora do export) e `/auth/callback/` é só redirecionador de segurança; PWA mantém `start_url: "/"`, `scope: "/"` e o precache do `~offline` (a URL sem barra redireciona no Hosting). Alternativa de copiar `*.html` para `*/index.html` só no build Android foi descartada: a URL continuaria sem barra e o reload pediria `/dashboard`, sem garantia de o asset loader servir o índice da pasta. Invariante Next × Hosting travada em `__tests__/hosting-export-config.test.ts` (suíte 589). Prova local: build export com `out/dashboard/index.html` presente e nenhum `dashboard.html` solto, servido estaticamente `/dashboard/` e `/share/?id=x` 200; dev server redireciona `/share?id=x&t=y` → `/share/?id=x&t=y` (308, query intacta). Ressalvas: e2e local não rodou (sem Java para o emulador nesta máquina; o Playwright do CI cobre, e os `goto` antigos sem barra viram prova de compatibilidade), sem aparelho Android real para o reload no WebView, e o 301 do canário precisa ser conferido pós-deploy.

## 1.1.84 - 2027-01-01

- **SW antigo de APK anterior é desregistrado e limpo ao abrir o app nativo (issue #13)**: a #21 (1.1.79) impede embarcar/registrar um service worker novo no Capacitor (`CAPACITOR_BUILD`, limpeza de artefatos residuais, assert `out/sw.js`, guard no layout), mas não removia o registro que um APK antigo já deixou no WebView instalado — o ramo nativo do layout só logava que não registraria. A única limpeza existente era a do cache buster, que só roda na troca de versão e pode recarregar pelo timeout de 1500 ms antes do `unregister()` terminar, com a versão nova já gravada, deixando o SW antigo controlando o app. Agora, a cada abertura nativa (handler de `load`, fora do gate de versão), o layout desregistra todos os registros (`getRegistrations()` + `unregister()`) e apaga todos os caches (`caches.keys()` + `caches.delete()`), só no nativo: na web o SW continua sendo registrado normalmente, sem unregister nem limpeza neste bloco. Se havia registro/controlador antigo, um único reload guardado por sessão (`cbNativeSwCleaned`, sem loop se o unregister falhar) já carrega do disco local do Capacitor sem interceptação; sem SW antigo, nada acontece e não há reload. Invariantes travadas em `__tests__/capacitor-pwa-invariant.test.ts` (3 testes novos: limpeza só no ramo nativo com web intacta e um único `register`, independência do gate de versão, reload único guardado; suíte 588). Ressalva: sem aparelho Android real neste lote — a remoção do registro antigo precisa de conferência num APK instalado sobre uma versão que tenha registrado SW.

## 1.1.83 - 2027-01-01

- **Links externos não sequestram mais a tela do APK (issue #14)**: novo helper `openExternalUrl` (`lib/open-external-url.ts`, decisão pura em `lib/external-url.ts`) — http(s) de outro host abre com `Browser.open` do `@capacitor/browser` (já instalado na 1.1.80) no nativo e com `window.open(url, '_blank', 'noopener,noreferrer')` na web; esquema de aplicativo (`mailto:`, `geo:`, `waze://`, `maps://`...) é entregue ao app dono dele por navegação, porque Custom Tab não abre esses esquemas; link interno nunca vai para o navegador embutido e esquema perigoso/desconhecido (`javascript:`, `data:`, `intent:`...) é rejeitado. Inventário aplicado: os 13 `window.open` soltos (Maps/Waze em `MapAppSelectModal`, `SharedListView`, território, endereço e testemunho; rota em lote em `AddressActionsMenu`; `geo:`/`maps://` de endereço/ponto) e as âncoras `target="_blank"` externas (licenças/GitHub/créditos de mapa em `/legal/open-source`, GitHub/GitGuard em configurações, ícones Maps/Waze do publicador no território e os 3 links do Firebase Console em erros de índice) passam pelo helper, mantendo `href`/`target`/`rel` para clique do meio/modificadores e web sem JS; os 5 `mailto:` de suporte também. Os 4 documentos internos do consentimento legal (`/legal/*`, `_blank` morto no WebView) mantêm aba nova na web e no nativo navegam dentro do app, com o botão voltar retornando. Fora do helper, de propósito: screenshot de relato em `/admin/reports` (imagem `data:` embutida, não link externo), links internos, download de cartão/CSV e o compartilhar (`navigator.share` intocado). Se o `Browser.open` rejeitar (sem provedor de Custom Tab), a URL é entregue ao sistema em vez de sequestrar a tela, com a falha no console. Lógica, executor, clique e inventário (nenhum `window.open` solto, todo `_blank` interceptado) testados em `__tests__/external-url.test.ts` (19 testes; suíte 585). Ressalva: sem aparelho Android real neste lote — Custom Tab, entrega de `geo:`/`mailto:` e o retorno ao app precisam de conferência no APK do canário.

## 1.1.82 - 2026-12-31

- **Botão voltar do Android volta na navegação em vez de fechar o app (issue #16)**: instalado `@capacitor/app@^8.1.3` (última estável do major 8, peer `@capacitor/core >=8.0.0`; a 9.x exige core >=9), sincronizado no Android com `npx cap sync android` e registrado na lista de licenças open-source (MIT). O layout monta o componente cliente `AndroidBackButton`, que registra o listener `backButton` só no Android nativo (web/PWA/iOS não registram nada) e decide pela lógica pura de `lib/android-back-button.ts`: tela interna com histórico volta uma tela (`router.back()`); tela inicial (`/`, `/dashboard`, `/login`) minimiza com `App.minimizeApp()` em vez de fechar — com precedência sobre o histórico, para o voltar do dashboard não cair no login quando ele fez `push`; tela interna sem histórico (aberta direto, ex.: link de cartão) vai para `/dashboard` em vez de minimizar a partir de uma tela interna. Modal aberto não é fechado pelo voltar: não há padrão global de modal no app (estado local por tela, sem registro/contexto) e inventar essa infraestrutura seria overengineering para este lote — hoje o voltar com modal aberto navega para trás. Lógica e invariantes (versão/peer, registro no Gradle, listener no layout, `minimizeApp` sem `exitApp`) testadas em `__tests__/android-back-button.test.ts` (suíte 566). Ressalva: sem aparelho Android real neste lote — gesto/botão físico e a minimização precisam de conferência no APK do canário.

## 1.1.81 - 2026-12-31

- **Teclado Android não empurra mais os rodapés fixos (issue #17)**: instalado `@capacitor/keyboard@^8.0.7` (última estável do major 8, peer `@capacitor/core >=8.0.0`; a 9.x exige core >=9) e sincronizado no Android com `npx cap sync android`. No `capacitor.config.ts`, `Keyboard.resize: KeyboardResize.None` com `resizeOnFullScreen: false` — Ionic foi descartado porque só redimensiona `ion-app` (o app não usa Ionic) e Body porque encolhe só o `<body>`, conflitando com páginas `min-h-screen` e modais `fixed inset-0` com `max-h-[90dvh]` e rolagem interna; com None o layout fica estável e o rodapé fixo (`BottomNav` `fixed bottom-0`) permanece ancorado no fundo real, atrás do teclado. Como a própria tipagem do plugin declara `resize` como iOS-only, o Android ganhou a alavanca que realmente manda nele: `android:windowSoftInputMode="adjustPan"` na `MainActivity` — a janela não redimensiona (o rodapé não reancora no topo do teclado) e o sistema só desloca a janela para revelar o campo focado, em vez de `adjustNothing`, que poderia deixar o input coberto pelo teclado. Invariante travada em `__tests__/capacitor-keyboard.test.ts` (versão/peer, config None, `adjustPan` sem `adjustResize`, registro do plugin no Gradle) e o plugin entra na lista de licenças open-source (MIT). Ressalva: sem aparelho Android real neste lote — o comportamento do teclado (inclusive Android 15+, onde o SystemBars do Capacitor trata os insets do IME) precisa de conferência no APK do canário.

## 1.1.80 - 2026-12-31

- **Plugins Capacitor filesystem/share/browser instalados e sincronizados (issue #20)**: `@capacitor/filesystem@^8.1.7`, `@capacitor/share@^8.0.4` e `@capacitor/browser@^8.0.6` entram nas dependências — últimas estáveis do major 8, compatíveis com o `@capacitor/core@^8.5.0` do projeto (as 9.x exigem core >=9 e ficaram de fora). `npx cap sync android` registrou os três no projeto nativo (`android/capacitor.settings.gradle` e `android/app/capacitor.build.gradle`, só linhas geradas dos plugins, sem segredo; assets gerados seguem ignorados pelo git). Presença e compatibilidade travadas em `__tests__/capacitor-plugins.test.ts` (package.json + lock com peer `>=8.0.0` + registro no Android) e os três entram na lista de licenças open-source (`lib/open-source-licenses.ts`, MIT), como a suíte exige de toda dependência de produção. Só instalação neste lote: usar filesystem/share no download/exportação e browser nos links externos é #10/#14, nenhum fluxo mudou.

## 1.1.79 - 2026-12-31

- **PWA fora do APK Capacitor, inclusive SW residual (issue #21)**: a desativação já existia (`CAPACITOR_BUILD=true` no `next.config.mjs` e nos workflows Android, registro manual no layout com guard `isNativePlatform`, `register: false` no plugin), mas havia um buraco provado em build local: um `public/sw.js` residual de build web anterior era copiado para `out/` mesmo com o PWA desativado, embarcando o service worker no APK. Os workflows Android (canary e production) agora removem os artefatos gerados do SW (`sw.js`, `workbox-*`, `swe-worker-*`, `fallback-*`) de `public/` antes do build e falham se `out/sw.js` existir depois dele. Invariante completa travada em `__tests__/capacitor-pwa-invariant.test.ts` (config + workflows + layout + `.gitignore`). Prova local: build `CAPACITOR_BUILD=true` com residual presente gerou `out/sw.js` (20.310 bytes); após a limpeza, o mesmo build sai sem nenhum artefato de SW em `out/`.

## 1.1.78 - 2026-12-31

- **Mapa: busca integrada, toque longo para criar e navegação por toque (issue #24)**: o `MapView` ganha barra de busca de endereços dentro do mapa (debounce de 600 ms, mínimo de 3 caracteres, reutilizando o `geocodeAddress` existente — Nominatim com throttle de 1 req/s, fallback Photon, sem chave, attribution OpenStreetMap nos tiles e na lista de resultados; selecionar voa até o local com pino temporário). Toque longo (550 ms parado, um dedo, movimento cancela) no mapa de endereços leva ao fluxo existente com coordenadas pré-preenchidas: novo endereço (lat/lng + links Google/Waze gerados) e/ou novo ponto de referência (`initialCoords` no modal), com seletor quando a pessoa pode criar os dois. Permissões sem mudança: endereço só para quem já via "novo endereço" (ancião/servo/admin), ponto de referência na mesma fórmula do modal, quem não pode criar nada não tem ação nenhuma (sem callback, sem gesto). Navegação por toque revisada para WebView/Capacitor via `lib/map-interaction.ts`: `dragging`/`touchZoom`/`doubleClickZoom` conforme o cadeado (travado continua desenho intencional), `tapTolerance` 15 (o `tap` não existe no Leaflet 1.9), inércia e `bounceAtZoomLimits` desligado. Busca que já existia nos seletores (picker de endereço e modais de pontos) fica como está, sem duplicar. i18n pt/en/es e tema escuro na busca/seletor. Lógica pura testada em `__tests__/map-interaction.test.ts` (8 testes; suíte 545). Ressalva: sem teste em aparelho Android real neste lote — gesto e fluidez no WebView precisam de conferência no canário/APK.

## 1.1.77 - 2026-12-31

- **Lockfile consertado: o `npm ci` da 1.1.76 expôs o que o `npm install` mascarava (issue #28)**: no primeiro push, staging/playwright/android falharam no `npm ci` — faltava `rollup@5.2.1` no lock (peer opcional `>=3.2.0` do `@sentry/bundler-plugins` aninhado no `@sentry/webpack-plugin`, com os binários `@rollup/rollup-*` órfãos em 4.70.0) e o gate segurou o deploy, como desenhado. Lock regenerado com `npm install --package-lock-only`: entra o `rollup@5.2.1` aninhado (exatamente o que o `npm install` do CI já resolvia e instalava a cada run, sem mudança de comportamento), binários `@rollup/*` alinhados em 5.2.1 e sai o `@types/estree` órfão; nenhum outro pacote muda de versão. `npm ci --dry-run` local verde.

## 1.1.76 - 2026-12-31

- **Deploy com gate de testes e `sw.js` conferido (issue #28)**: `staging.yml` e `production.yml` ganham job `tests` (lint + unit + contracts + `i18n:check`) e o `build_and_deploy` só roda com `needs: tests` verde no mesmo commit — push com teste vermelho não publica mais. O build explícito (`next build --webpack`, export estático para `out/`, sem webframeworks) já existia desde a 1.1.32; agora o workflow também falha se `public/sw.js` (dest do next-pwa) não for gerado, além do `out/sw.js` já conferido, e registra tamanho/hash dos dois no log. Todos os workflows (staging, production, playwright, android canary/production) instalam com `npm ci` puro, sem `npm install` nem fallback `npm ci || npm install` mascarando lockfile quebrado; `i18n:check` também entra no `playwright.yml`. Invariantes travadas em `__tests__/hosting-export-config.test.ts`. Prova local: `npm run build` (env demo `demo-test`, sem `.env` local) emite `public/sw.js` e `out/sw.js` idênticos, 20.310 bytes, sha256 `0c99eab52beab5456eb41ed5378ba5b8811bb34b4273cb2184e273f106ec49e6`. Gate local verde: lint (3 warnings pré-existentes), 537 unit, contracts e i18n (1564/1564 en/es).

## 1.1.75 - 2026-12-31

- **E2E de designar/devolver território executando de verdade (issue #29)**: Flow 1 e Flow 2 de `e2e/core-mutations.spec.ts` não chamam mais `test.skip()` incondicional — skip só quando o Firebase Emulator (Firestore 8080 + Auth 9099) não responde, com o motivo na mensagem. Cada fluxo semeia a própria fixture no emulador (congregação, cidade, território, endereço, ancião real de e-mail/senha com perfil ANCIAO e publicador; o seed é do próprio teste porque a suíte de integração limpa o banco `demo-test` antes do E2E no CI), designa/devolve pela interface real e afirma o estado final na tela (selo Link Gerado, link aberto com "Designado para", toast de devolução e botão Desfazer) e no Firestore do emulador (território `Emprestado` com cartão ativo e responsável; depois `Disponível`, sem link nem responsável, retrato `completed`). Helpers fictícios antigos (`loginAsAdmin`/`assignTerritory`/`returnTerritory`) substituídos pelos fluxos reais; novo `e2e/actions/emulator.ts` com REST do emulador. Playwright: locale pt-BR determinístico, projeto fictício `demo-test` fixo no webServer (nunca projeto real, mesmo com `.env.development`), sem reaproveitar dev server já de pé, 1 worker local e CI, timeout de compilação fria maior. Suíte e2e local: 7 passed, 0 skipped. Junto, snapshot de contratos atualizado: o drift que deixava o `contracts:check` vermelho era só o campo `photoURL` de `EnsureUserProfileInput`, adicionado na 1.1.49 (avatar Google) sem atualizar o snapshot — nenhuma assinatura mudou neste lote.

## 1.1.74 - 2026-12-31

- **Zero warnings `exhaustive-deps` (issue #30)**: os 15 restantes corrigidos sem novo `eslint-disable`. `t` já era estável (`useCallback([locale])` no `I18nProvider`), então entrou nas dependências de dashboard, notificações, relatórios, share-setup, testemunho/cidade, histórico do território e pontos de referência — efeitos só reexecutam na troca de idioma. Dashboard passa a reagir a `circuitId`/`isCircuitOverseer`/`profileName` (superintendente de circuito sem congregação não fica com estatística velha) e relatórios a `canSelectCongregation`/`circuitCongregations`/`effectiveCongregationId`. `avatarSyncKey` virou ref para não re-assinar o listener de perfil; `activeAddresses`/`filteredAddresses` memoizados antes de entrar no `useMemo` do seletor de mapa; `fetchOrphans` em `useCallback`; `displayItems` no efeito de centro/zoom do mapa, protegido pelas refs de centro/zoom anteriores. Harnesses de teste do `AuthProvider` ganharam `useRef` mínimo e o teste de hosting passou a travar a ausência de deploy direto (v1.1.73) em vez de exigir os scripts removidos. Restam só 3 warnings `anonymous-export` fora de escopo.

## 1.1.73 - 2026-12-31

- **Contradições limpas: deploy direto, `private` e instalador**: removidos `deploy`, `deploy:rules` e `deploy:hosting` do `package.json` (apontavam direto para o canário, contra a regra "deploy só pelo GitHub Actions"); nenhum workflow ou documento usava esses comandos. O instalador visual, mantido para quem instala a própria cópia, agora recusa publicar nos projetos do mantenedor (`campo-branco`, `campobrancodev`) e escuta só em `127.0.0.1`, em vez de aceitar conexão de qualquer interface. README explica o `"private": true`: app, não biblioteca npm; impede publicação acidental e não afeta fork nem a licença MIT. Plano de documentação aprovado pelo Paulo, lote 5 de 5.

## 1.1.72 - 2026-12-31

- **Documento legal (`LEGAL.md`) sem promessa de compliance**: declara explicitamente que não é parecer jurídico e não declara conformidade com a LGPD; descreve natureza MIT/independente, quem decide sobre os dados em instalação pública e self-hosted, quais dados o software trata, o ponto sensível dos moradores que nunca usaram o app, serviços de terceiros (Firebase/Google, OpenStreetMap/CARTO, Sentry opcional, GitHub), direitos/retenção/exclusão no estado atual — incluindo o que não existe: exportação completa de um clique, retenção automática e canal de encarregado — e checklist antes de adotar. README e guia self-hosted apontam para ele. Plano de documentação aprovado pelo Paulo, lote 4 de 5.

## 1.1.71 - 2026-12-31

- **Colaboração completa**: CONTRIBUTING ganha fluxo inteiro (issue → fork/branch a partir da `dev` → commit `tipo(escopo): descrição` → PR para a `dev`, nunca `main` → CI → revisão), versionamento com CHANGELOG e tag, regras que o CI não pega (Spark sem Storage, termos por extenso, cores de designar/remover, segredo nunca no diff, sem fallback silencioso) e governança/suporte; sai o `npm run setup` como "verificação" antes do PR. Novos: templates de issue (bug/recurso), template de pull request, `SECURITY.md` (vulnerabilidade por canal privado, nunca issue pública) e `CODE_OF_CONDUCT.md`. Plano de documentação aprovado pelo Paulo, lote 3 de 5.

## 1.1.70 - 2026-12-31

- **Guia self-hosted (`SELF_HOSTED.md`)**: passo a passo de instalar a própria cópia no próprio projeto Firebase Spark — criar projeto, Auth Google, Firestore `default`, `.env` e e-mail master, domínio/handler do login, publicar pelo Actions do fork com inventário de variables/secrets (e o aviso de que os workflows trazem os IDs de projeto do mantenedor e precisam ser trocados) ou pelo instalador visual no próprio projeto, primeiro circuito e congregação, convites, atualizar instalação existente, limites práticos do Spark, backup/exportação sem promessa de um clique e falhas comuns. README aponta para o guia. Plano de documentação aprovado pelo Paulo, lote 2 de 5.

## 1.1.69 - 2026-12-31

- **README: funcionalidades completas**: seção reescrita com o produto atual — estudante e revisitando, cartão devolvido bloqueando visitas por 24h, convites, solicitar congregação, notificações, relatórios circuito → congregação e registro, testemunho público, idiomas pt-BR/en/es, Android Capacitor e PWA, avatar Google sem Storage no Spark. Sai a promessa de "privacidade (LGPD)" da abertura: conformidade legal não é declarada sem revisão. Plano de documentação aprovado pelo Paulo, lote 1 de 5.

## 1.1.68 - 2026-12-31

- **Revisão da documentação**: README, ARQUITETURA e CONTRIBUTING conferidos contra o estado atual. Produção é `campobranco.web.app` (não `campo-branco.web.app`); deploy só pelo GitHub Actions, sem comandos de deploy direto; sem Firebase Storage, avatar é o da conta Google e o app funciona no Spark; papéis com superintendente de circuito cuidando das congregações do próprio circuito, superintendente de serviço e servo de territórios por extenso; Next.js 16; links locais `file:///C:/...` viraram relativos; lista dos scripts mantidos após a limpeza da 1.1.67 e `npm run dev` documentado como emulador populado com seed. Instalador visual mantido, com deploy direto ainda em revisão. Pedido do Paulo.

## 1.1.67 - 2026-12-31

- **Limpeza de scripts descartáveis**: removidos 22 scripts de ação única (migrações concluídas, ajustes/backfills pontuais, diagnósticos, sync de produção e demo) e o teste da migração de UID. Continuam no repositório o recurso de popular o Firebase emulador, os scripts de build/CI e o instalador visual self-hosted. Pedido do Paulo.

## 1.1.66 - 2026-12-31

- **Superintendente de circuito exclui cartão e cuida dos territórios no circuito**: excluir cartão ainda barrava o SC fora da congregação do perfil — a regra exigia a mesma congregação por fora de quem cuida dos territórios, anulando o alcance do SC, e a tela escondia Excluir/remover responsável pelo mesmo desencontro. Auditoria das ações irmãs achou o mesmo defeito em editar/devolver/arquivar cartão e remover responsável, criar registro manual, criar/editar/excluir cidades, territórios e endereços, gerenciar pontos de testemunho público e de referência, fechar o ano de serviço e registrar visita sem link: todas passam a valer para o SC nas congregações do próprio circuito, tenha entrado ou não. SC de outro circuito (inclusive com a congregação no perfil), SC sem circuito, publicador sem permissão e permissão granular de outra congregação continuam negados; cartão arquivado (S-13) continua só do master. Pedido do Paulo.

## 1.1.65 - 2026-12-31

- **Prova de geração de link por papel**: o teste de integração passa a rodar a geração real de link para todos os papéis autorizados — superintendente de circuito (sem congregação e com outra do circuito), ancião, servo de territórios e publicador com permissão granular de links na congregação do cartão — em seis cenários cada, com as negações de quem não pode. Ancião, servo e granular já geravam; o erro era só do superintendente fora da congregação do cartão, corrigido na 1.1.64. Pedido do Paulo.

## 1.1.64 - 2026-12-31

- **Superintendente de circuito gera link nas congregações do circuito**: Abrir, Copiar e Compartilhar na tela Configurar Link davam "Missing or insufficient permissions" para o SC numa congregação do circuito que não é a do perfil dele. A regra de gerar link agora espelha quem cuida dos territórios: servo, ancião ou permissão de links com vínculo na congregação, e o SC nas congregações do próprio circuito. A tela passa a carimbar a congregação do território (não a do perfil) e recusa territórios de congregações diferentes num mesmo cartão. SC de outro circuito e publicador comum continuam sem gerar. Pedido do Paulo.

## 1.1.63 - 2026-12-31

- **Tema escuro: campo de busca branco e classes de cor com opacidade**: as cores baseadas em variável CSS do Tailwind não aceitavam modificador de opacidade, então classes como `bg-surface/70` (campo "Buscar congregação (nome ou nº)...") não eram geradas e o input caía no fundo branco padrão do navegador. As cores passam a usar `color-mix` com alpha, valendo para todos os inputs/buscas auditados e demais classes com opacidade (`bg-background/50`, `ring-primary/20` etc.). `text-main`/`text-muted` e variantes (placeholder, hover, opacidade) também passam a existir como utilitário, e o tema escuro declara `color-scheme: dark` para controles nativos. Pedido do Paulo.

## 1.1.62 - 2026-12-31

- **Membros do circuito aparecem para o superintendente de circuito**: a tela Membros passa a buscar quem é das congregações do circuito, mesmo sem o carimbo de circuito no cadastro ou com carimbo antigo, além dos sem congregação do circuito e do próprio superintendente. Antes a lista ficava vazia. Pedido do Paulo.

## 1.1.61 - 2026-12-31

- **Seção "O Circuito" soma todas as congregações**: os residentes do circuito passam a ser contados como na congregação (número informado; sem ele, casal conta 2 e os demais 1), em vez de somar só os endereços com número preenchido. A cobertura também passa a usar a mesma regra: considera data manual e última visita além das devoluções, não conta identificador que não é mapa e arredonda para baixo. Pedido do Paulo.

## 1.1.60 - 2026-12-31

- **Menu de membro: cores e duas opções ao remover Superintendente de Serviço**: designar privilégio aparece verde e remover privilégio laranja (remover Superintendente de Serviço estava verde e designar Superintendente de Serviço estava âmbar). Quem é Superintendente de Serviço agora tem exatamente duas opções de remover, ambas laranja: "passa a Publicador" e "passa a Servo de Territórios", gravando o papel de destino escolhido. Pedido do Paulo.

## 1.1.59 - 2026-12-31

- **Congregação excluída sai da lista**: excluir congregação reflete na lista sem recarregar a página e tentar excluir de novo não quebra com erro interno do Firestore. Pedido do Paulo.

## 1.1.58 - 2026-12-31

- **Tipo de congregação segue o circuito**: no cadastro de congregação, o campo "Tipo de congregação" continua bloqueado, mas agora puxa e mostra o tipo do circuito selecionado na criação (inclusive para superintendente de circuito, pelo circuito dele) e na edição, e é esse tipo que salva. Antes a categoria do circuito era descartada na busca, o campo ficava vazio na criação salvando sem tipo, e a edição assumia Tradicional. Circuito sem tipo válido não vira Tradicional silencioso: o campo fica vazio e salvar é barrado com erro pedindo corrigir o tipo do circuito. Pedido do Paulo.

## 1.1.57 - 2026-12-31

- **Relatórios em cascata circuito → congregação (visão master)**: quem pode selecionar congregação escolhe primeiro o circuito e depois a congregação, filtrada só pelas daquele circuito; trocar de circuito limpa a congregação de outro circuito, e limpar a congregação não volta para a vinculada. Superintendente de circuito fica travado no próprio circuito. A congregação vinculada já abre com o circuito dela selecionado. Pedido do Paulo.

## 1.1.56 - 2026-12-31

- **Menu vazio em cartão arquivado**: em Cartões Enviados e no painel, o botão ⋮ não aparece mais quando o cartão não tem nenhuma opção para o usuário, como no cartão arquivado, que abria um menu só com título e X. As opções dos demais cartões não mudam, inclusive Excluir no Registro Manual arquivado. Pedido do Paulo.

## 1.1.55 - 2026-12-31

- **Ver congregações do circuito**: o menu do circuito em Gerenciar Circuitos ganha "Ver congregações", que abre Gerenciar Congregações filtrado só pelas congregações daquele circuito (`?circuit=LS-04`), com selo do filtro ativo, botão para ver todas e estado vazio próprio. O filtro só restringe o que o privilégio já mostra: ADMIN vê o circuito pedido e superintendente de circuito continua vendo só o próprio circuito, mesmo com parâmetro de outro na URL. Código inválido na URL é ignorado. Pedido do Paulo.

## 1.1.54 - 2026-12-31

- **Termo completo dos privilégios onde há espaço**: selos da gestão de membros, menu de designar/remover privilégio, admin global, convite e textos operacionais mostram "Servo de Territórios" e "Superintendente de Serviço" (e equivalentes em inglês/espanhol), sem abreviar para "Servo"/"Ancião". Os selos quebram linha em vez de truncar no celular. Código curto segue só em anotação apertada, como o selo de papel na tabela de logs. Pedido do Paulo.

## 1.1.53 - 2026-12-31

- **Botão "Marcar como estudante" sem texto auxiliar**: removido "Sai das contagens. Só quem cuida dos territórios desfaz." do botão no modal de visita; fica só o título com ícone. Pedido do Paulo.

## 1.1.52 - 2026-12-31

- **Estudante e revisitando no endereço**: o cadastro ganha "Estudante" e "Revisitando" ao lado de "Não visitar". Estudante desativa o endereço (fora das contagens, cobertura e "todas trabalhadas"), com visual calmo, e continua aceitando visitas sem reativar; "Não é mais estudante" (quem cuida dos territórios) reativa sem apagar histórico. Revisitando exige o nome, segue ativo e, no modal de visita, permite "Marcar como estudante" a qualquer membro da congregação, com ou sem resultado de visita. Estudante exclui revisita e "não visitar", conferido no formulário, no serviço e nas regras do Firestore. Links ativos refletem estudante, revisita e "não visitar" feitos no cadastro. Pedido do Paulo.

## 1.1.51 - 2026-12-31

- **Link compartilhado sem cobertura fantasma**: um link recém-gerado mostrava cobertura (ex.: 50%, 1 de 2) sem nenhuma visita, porque o status antigo gravado no retrato contava mesmo sem visita no ciclo atual. Agora, endereço sem visita no ciclo volta a não trabalhado, ao gerar de novo e ao abrir o link com login; o progresso do cartão é recalculado junto na geração. Visitas do ciclo, "não visitar" e o histórico ficam, e nada é zerado se as visitas não puderem ser lidas do servidor. As regras do Firestore passam a aceitar o progresso na troca do link de cartão ativo.

## 1.1.50 - 2026-12-31

- **Login Google no celular/PWA ("missing initial state")**: o app servido em `<projeto>.web.app` usava `authDomain` em `<projeto>.firebaseapp.com`; com storage particionado, o helper de login em outro site perdia o `sessionStorage` e o login quebrava no celular. Agora, servido por `*.web.app` ou `*.firebaseapp.com`, o `authDomain` é o próprio domínio (o Firebase Hosting serve `/__/auth/*` nos dois, sem custo, Spark). PWA instalado usa `signInWithRedirect` na mesma janela (popup vira aba separada e perde o opener), navegador usa popup com fallback para redirect se bloqueado, e a volta do redirect é finalizada com `getRedirectResult`. Pré-requisito no Console: autorizar `https://<dominio>/__/auth/handler` no provedor Google e o domínio em Authentication → Authorized domains (README).

## 1.1.49 - 2026-12-31

- **Avatar só da conta Google, sem upload nem Firebase Storage**: removida a opção de enviar foto em Configurações; o avatar exibido é o `photoURL` da conta Google, sincronizado em `users.photoURL` para os outros membros, com iniciais do nome quando não há foto. Bucket novo do Storage exige Blaze e o projeto precisa funcionar inteiro no Spark, então saíram também o SDK/configuração de Storage do app, `storage.rules`, `firebase.storage.json` e o passo de Storage do workflow do canário que falhava. Decisão do Paulo em 2026-12-31.

## 1.1.48 - 2026-12-31

- **Deploy do canário também manual**: workflow de staging ganha `workflow_dispatch`, para disparar o deploy do canário pelo GitHub sem novo commit quando o push não disparar o Actions.

## 1.1.47 - 2026-12-31

- **Regras de Storage publicadas pelo Actions do canário**: o workflow de staging (`dev` → campobrancodev) passa a publicar também as `storage.rules` geradas com o e-mail master, no mesmo desenho das regras do Firestore, usando a credencial já existente no GitHub Actions. Decisão do Paulo em 2026-12-31: envio pelo GitHub na branch `dev`, nunca deploy direto para o Firebase. Produção (`main`) não muda nesta versão.

## 1.1.46 - 2026-12-31

- **Devolvido bloqueia também nas regras do Firestore**: criar, editar e excluir visita de cartão devolvido sem retomar (e de território devolvido sozinho) negado por escrita direta para qualquer privilégio, inclusive ADMIN master, SC e quem cuida dos territórios. Cascata de exclusão de congregação apaga os cartões antes das visitas, em lotes menores pelo limite de leituras das regras; "todas trabalhadas" divide os lotes por território. Decisão do Paulo em 2026-12-30, lote 13.

## 1.1.45 - 2026-12-30

- **Cartão devolvido vale para todos**: removida a exceção de quem cuida dos territórios. Devolvido sem retomar, ninguém registra, edita ou exclui visita, nem SERVO, ANCIAO, SC, permissão de mapas ou ADMIN master, pelo link e pelo histórico, cartão inteiro e território devolvido sozinho. Pegar de volta libera. Decisão do Paulo em 2026-12-30.

## 1.1.44 - 2026-12-30

- **Tiles do mapa e avatar**: CARTO com maxNativeZoom 18 (zoom 19 dava 403) e fallback automático para OpenStreetMap após erros seguidos de tile, nos três mapas, com invalidateSize/ResizeObserver para cobrir o contêiner; CSP libera tile.openstreetmap.org. Cache-buster de versão aguarda limpar caches e desregistrar service workers antes de recarregar, /sw.js e /sw-kill.js sem cache HTTP e sw-kill limpa os caches; build Android define CAPACITOR_BUILD=true para o service worker não ir embarcado no APK. Avatar: validação de imagem raster até 5 MB na tela (sem SVG) e storage.rules cobre avatars/{uid} só do dono — **as regras de Storage precisam de publicação à parte** (README), não entram no deploy comum.

## 1.1.43 - 2026-12-30

- **Decisões do Paulo e território devolvido sozinho**: "revisitando" leva o nome do campo; nova passagem pelo mesmo link dias depois edita a visita anterior sem mudar a data; outra pessoa pelo mesmo link tira o "não visitar" editando a visita que marcou. Território devolvido sozinho pelo botão do cartão (cartão segue ativo) não recebe visita nem edição até ser retomado, pelo link, pelo histórico e no "todas trabalhadas" (que pula o território devolvido no mapa inteiro), com ou sem validade no link. Quem cuida dos territórios segue podendo trabalhar, como no lote 2.

## 1.1.42 - 2026-12-30

- **Fixes visuais do canário**: tiles do Leaflet, avatar do perfil em Configurações e navegação inferior em Notificações.

## 1.1.41 - 2026-12-30

- **Correções do teste real no canário**: cartão devolvido nas 24h bloqueia registrar/editar pela tela do link sem retomar; histórico do endereço sem duplicar visita; link avisa "não visitar"; gerar link mostra a data de expiração calculada.

## 1.1.40 - 2026-12-30

- **Correções lote 9 — apagar cartão**: conferido e provado por teste de integração que apagar cartão limpa designação e snapshot do link, preserva visitas e quem tem permissão de mapas apaga. Sem mudança de código, já estava conforme desde o lote 1.

## 1.1.39 - 2026-12-30

- **Correções lote 10 — aceitar cartão de outra congregação**: quem já tem vínculo ajuda como responsável em cartão aberto de outra congregação sem trocar o próprio vínculo, na tela e nas regras.

## 1.1.38 - 2026-12-30

- **Correção do lote 5 — gerar link para outra pessoa**: com cartão ativo, o ciclo atual encerra no dia da troca e fica registrado para o S-13; o cartão novo começa nesse dia para a pessoa escolhida, valendo só para frente.

## 1.1.37 - 2026-12-30

- **Correções lote 8 — servo gera o próprio convite**: servo da congregação cria e lista convite sem depender de ancião ou ADMIN, na tela e nas regras.

## 1.1.36 - 2026-12-30

- **Correções lote 7 — remover responsável em cartão fechado**: cartão fechado (completed, archived, expired) e Registro Manual não perdem o nome gravado do S-13, na tela, na remoção em massa, no serviço e nas regras. Cartão aberto segue designado para ninguém ao remover o responsável.

## 1.1.35 - 2026-12-30

- **Correções lote 6 — apagar a própria conta por privilégio**: publicador e servo apagam livre; ancião e superintendente com aviso a quem cuida ou outro ancião na congregação; ADMIN master não apaga a própria conta pelo app (troca pelo env). Nome preservado no S-13.

## 1.1.34 - 2026-12-30

- **Correções lote 12 — linguagem de privilégio**: texto "nível de acesso" trocado por "designar este privilégio" na tela de usuários.

## 1.1.33 - 2026-12-30

- **Correções lote 11 — código morto de LGPD**: removido lib/lgpd-registry.ts, sem uso. Referências históricas às coleções lgpd_logs/lgpd_requests mantidas para compatibilidade de migração. lib/rate-limit.ts mantido para depois.

## 1.1.32 - 2026-12-30

- **404 do canary (sw.js e prefetch RSC)**: o deploy publicava pelo modo webframeworks do firebase-tools, que buildava sem --webpack (sem gerar o sw.js do next-pwa) e descartava os payloads de prefetch __next.*.txt. Agora o workflow roda npm run build (export estático) e o hosting publica a pasta out/ direto, com cleanUrls. Vale para canary e produção.

## 1.1.31 - 2026-12-30

- **Correções lote 5 — validade do link**: gerar de novo o link de um cartão ativo substitui o anterior com a validade escolhida, e o link antigo para de abrir; responsável, visitas e progresso continuam. A validade padrão passa a ser 30 dias, e o link só nunca expira se escolhido. Subir app e regras juntos.

## 1.1.30 - 2026-12-30

- **Correções lote 4 — editar visita**: o nome de quem visitou não troca sozinho ao editar, pelo link ou pelo histórico: aparece o nome do registro e a pessoa altera se quiser. A data e o horário originais se mantêm, e a edição no histórico deixa de ter campo de data.

## 1.1.29 - 2026-12-30

- **Correções lote 3 — não visitar**: o publicador marca direto no registro da visita e outra visita no mesmo endereço não sobrepõe a marcação; editar ou excluir a visita que marcou a remove, inclusive das cópias nos cartões. Fora isso, só desativa quem cuida dos territórios (servo e ancião da congregação, superintendente no circuito, ADMIN e permissão de mapas), na tela e nas regras. Subir app e regras juntos.

## 1.1.28 - 2026-12-30

- **Correções lote 2 — cartão devolvido**: devolvido é trabalho acabado; nas 24 horas o responsável retoma para registrar ou mudar visita e devolver de verdade, reiniciando a contagem. Sem retomar, não registra, edita nem exclui visita; quem cuida dos territórios (servo e ancião da congregação, superintendente no circuito, ADMIN e permissão de mapas) segue trabalhando.

## 1.1.27 - 2026-12-30

- **Correções lote 1 — apagar de baixo para cima**: circuito só o ADMIN cria e apaga, e circuito em uso não apaga; superintendente só apaga congregação vazia (sem cidades, territórios, cartões, pontos de testemunho público e sem membros), com dados só o ADMIN forçando em cascata. Cada nível só apaga quando vazio; endereço leva o histórico de anotações, visita guarda o endereço escrito, visitas e S-13 apagam em cascata com a congregação e quem fica sem congregação vira publicador.

## 1.1.26 - 2026-12-30

- **Matriz lote 9 — logado sem congregação lê pelo link**: quem cria conta pelo link lê cartão, território, endereços e visitas daquele link válido para registrar a visita e se vincular à congregação dona do link; sem link válido, continua sem leitura dos territórios.

## 1.1.25 - 2026-12-30

- **Matriz lote 8 — código morto**: remoção do código morto no caminho da matriz de permissões, sem resto desligado no lugar.

## 1.1.24 - 2026-12-30

- **Matriz lote 7 — linguagem de privilégio**: telas, mensagens e documentação passam a dizer designar privilégio e remover privilégio, sem cargo, promover ou rebaixar.

## 1.1.23 - 2026-12-30

- **Matriz lote 6 — excluir a própria conta**: decisão individual permitida, preservando o nome nos registros da congregação, como o S-13, e liberando os cartões sem apagar o histórico.

## 1.1.22 - 2026-12-30

- **Matriz lote 5 — link**: validade escolhida por quem gera o link, janela de 24 horas na devolução para retomar o cartão e snapshot público sem histórico de visitas para quem não tem conta.

## 1.1.21 - 2026-12-30

- **Script de migração de UID**: migração dos registros de uma conta recriada para o novo UID, com simulação por padrão, backup fora do repositório e sem designar privilégio de ADMIN.

## 1.1.20 - 2026-12-30

- **Matriz lote 4 — publicador**: excluir cartão só quem cuida dos territórios, remover responsável pelo servo e acima ou pelo próprio responsável, e gerar link como permissão granular própria, separada da de mapas.

## 1.1.19 - 2026-12-30

- **ADMIN master por e-mail do env**: cada instalação configura o e-mail master dela no env e esse e-mail é o único ADMIN, nas regras e na tela, sem e-mail pessoal no código e sem `SUPER_ADMIN`.

## 1.1.18 - 2026-12-30

- **Matriz lote 3 — escopo e privilégio**: quem perde o escopo perde o privilégio e volta a publicador; superintendente só no circuito dele, ancião e servo só na congregação deles, e congregação sempre com circuito, herdado pelo membro.

## 1.1.17 - 2026-12-30

- **Matriz lote 2 — vínculo automático pelo link**: publicador sem congregação entra na congregação dona do link ao registrar visita por ele, sem sobrescrever vínculo existente; sem visita, continua sem congregação.

## 1.1.16 - 2026-12-30

- **Matriz lote 1 — regras de acesso**: leitura de territórios só com vínculo, convite com prova, edição e exclusão de visita por quem trabalha no link ou cuida dos territórios, e logs e relatórios fechados para quem não cuida.

## 1.1.15 - 2026-12-30

- **Remoção do `SUPER_ADMIN`**: privilégio morto removido por completo de regras, tipos e testes, junto com credenciais fixas que estavam em scripts.

## 1.1.14 - 2026-12-29

- **Auditoria, issues fechadas com evidência**: gate de consentimento sem montar a página durante loading ou erro, falha de gravação de auditoria reportada, datas futuras, confirmação nativa, permissão de localização, identificação Nominatim, service worker fora do build Android, `exhaustive-deps` e rotas com múltiplas paradas no Google Maps.

## 1.1.13 - 2026-12-29

- **Visitas, configurações e PWA**: marcação "Revisitando" com erros visíveis ao salvar visita, textos traduzidos e erro visível ao carregar membros, service worker gerado no build, página sem montar sem o aceite dos termos e acessos diretos a serviços movidos para a camada de contratos.

## 1.1.12 - 2026-12-07

- **Painel, membros e segurança**: paginação de cartões e histórico com menos leituras, acesso por congregação restringido nas regras, `users.circuitCode` mantido em dia, busca completa de membros, captura de tela no relatório de erro e efeito de vidro no botão de idioma do login.

## 1.1.11 - 2026-12-01

- **Ano de serviço, circuito e relatórios**: fechamento de ano de serviço, data de início e tipo da congregação por circuito, fluxo do superintendente com relatórios por circuito, seletor global de congregação em relatórios, cache de estatísticas e aviso global de indisponibilidade temporária por cota.

## 1.1.10 - 2026-11-30

- **UX/UI Mobile, Mapas e Regras de Negócio**:
  - **Cards e Navegação**: reorganizados cards de mapas (número + descrição lado a lado, barra de progresso, data da última conclusão e contagem de conclusões por ano de serviço), ajustado modal de seleção de app de mapa (Google Maps no topo, estilo neutro e menor arredondamento), adicionados ícones na seleção de gênero e compactado card de Cobertura do Mapa e legenda externa em proporção 1:1.
  - **Listas Compartilhadas e Visitas**: `ActionSheetModal` ao clicar no card em `/share/preview`, cabeçalho acompanhando scroll, correção de upsert em `reportVisit` (sem duplicar registros ao alterar publicador), correção no input de publicador e edição de data/hora e responsável no histórico de visitas.
  - **Permissões, Membros e Segurança**: simplificação de permissões para Visualizar/Editar, fluxo sequencial (Circuito -> Privilégio -> Congregação) na criação e edição de membros, ocultação de opções administrativas globais para `SC`, correção de `firestore.rules` para `reference_points` e `shared_lists` (`isCircuitOverseer()`) e isolamento de leitura em `users` no `VisitsHistory`.
  - **Modais e Espaçamento**: scroll interno sem cortar cantos arredondados em `NewPointModal`/`EditPointModal` e `Permissões Detalhadas`, além de redução de paddings laterais em mobile.

## 1.1.9 - 2026-11-30

- **Notificação de Permanência no Testemunho Público**:
  - Adicionado card no `ActionCenter` (`/dashboard` e `/notifications`) informando em qual ponto de Testemunho Público o usuário está com check-in ativo, lembrando-o de clicar em Check-out ao sair e direcionando para o ponto.

## 1.1.8 - 2026-11-30

- **Menus em Lista (`ActionSheetModal`) e Responsividade Mobile**:
  - Expandido o uso do `ActionSheetModal` com botões amplos (`DropDownItem size="lg"`) para todos os menus de ações do app: **Territórios**, **Cidades/Bairros**, **Endereços**, **Testemunho Público**, **Meus Cartões (Ver Tudo)**, **Lista Compartilhada**, **Menu de Compartilhamento/CSV de Endereços** e **Gestão de Membros** (`/settings`).
  - Otimizado o padding lateral e espaçamento em telas pequenas na página de **Relatórios** (`/reports`).
  - Reduzido arredondamento dos modais de Cidades/Bairros (`/my-maps/city`) para `rounded-xl`.
  - Corrigido alinhamento do privilégio e tamanho do e-mail em **Minha Conta** (`/settings`).

## 1.1.7 - 2026-11-30

- **Testemunho Público e Centro de Ação para Publicadores**:
  - Liberada a aba **T. Público** no `BottomNav` para publicadores com congregação definida (modo somente leitura com check-in/check-out nos pontos).
  - Liberado o `ActionCenter` no Dashboard para publicadores (exibindo **Mapas Pendentes**, **Mapas Vencendo** com link âncora `#meus-cartoes` e **Sem Congregação**).

## 1.1.6 - 2026-11-30

- **Menus de Ações em Lista (`ActionSheetModal`) e Responsividade**:
  - Criado `ActionSheetModal` (bottom-sheet no mobile / modal centralizado no desktop) com opções amplas (`DropDownItem size="lg"`) para **Meus Cartões**, **Histórico Recente**, **Congregações** e **Membros**.
  - Corrigida sobreposição de `ÚLTIMAS 4` com `Histórico Recente` em `VisitsHistory`.
  - Reduzido padding lateral em telas pequenas no Dashboard, `VisitsHistory` e Configurações.
  - Exibição do privilégio `SC` no cabeçalho do Dashboard (`roleLabel`) e e-mail sem quebra em **Minha Conta** e `/solicitar-congregacao`.
  - Menu de **Manutenção CSV** (`CSVActionButtons`) restrito a telas grandes (`hidden lg:block`).
  - Card **Mapas Pendentes** no `ActionCenter` transformado em link âncora para `#meus-cartoes`.

## 1.1.5 - 2026-11-30

- **Ajustes de UI e Responsividade**:
  - Centralizados os itens no `BottomNav` quando há 2 ou menos opções (`Início` e `Config`).
  - Centralizado e evitada quebra no botão `VER TUDO` em `VisitsHistory`.
  - Corrigido overflow do e-mail em **Minha Conta** (`/settings`) em telas estreitas.
  - Reduzido arredondamento do modal **Editar Perfil** em `/settings` (`rounded-xl`).
  - Removido container externo em card na tela `/solicitar-congregacao`.

## 1.1.4 - 2026-11-30

- **Responsividade em telas pequenas (Dashboard)**:
  - Ocultado o título `Campo Branco` no cabeçalho em telas estreitas (`hidden sm:block`) para evitar truncamento.
  - Adicionado espaçamento lateral (`px-6`) e quebra de linha adequada no estado vazio de **Meus Cartões** (`Nenhum cartão encontrado`).

## 1.1.3 - 2026-11-30

- **Tema padrão `auto`**: definido `'auto'` como tema padrão no `ThemeContext` e no script inicial do `<head>` (`app/layout.tsx`) para novos usuários sem preferência salva.

## 1.1.2 - 2026-11-30

- **Dashboard & AuthContext**:
  - Corrigido vazamento de `congregationName`, `congregationType` e `circuitId` ao trocar de conta ou deslogar.
  - Exibição de `"Sem congregação vinculada"` no cabeçalho do Dashboard e liberação do `ActionCenter` na página inicial para publicadores sem congregação.

## 1.1.1 - 2026-11-30

- **Card de Residentes**: adicionado card `Residentes` na seção **A Congregação** do Dashboard para congregações de Língua de Sinais e Língua Estrangeira (contabilizando casais como 2 pessoas).

## 1.1.0 - 2026-11-30

- **Superintendente de Circuito (`SC`) & Gestão de Circuitos** *(inclui entregas base `1.0.51 – 1.0.53`)*:
  - Adicionado privilégio `SC` com acesso equivalente ao de Ancião nas congregações do próprio circuito, sem acesso a áreas técnicas (`bug_reports`, `error_reports`, `security_logs`, `lgpd_logs`, `system_logs`, dados órfãos).
  - Criada tela `/admin/circuits` para `ADMIN` global gerenciar circuitos (`XX-00` e região) com associação 1:1 bidirecional a um usuário (designando automaticamente o privilégio `SC`, transferindo entre circuitos e revertendo o anterior para `ANCIAO`/`PUBLICADOR` ao desvincular).
  - Sincronização bidirecional também em `/admin/users` (seletor de circuito para `SC` + scroll corrigido nos modais).
  - Em `/admin/congregations`: código da congregação (`000000`) e código do circuito (`XX-00` com dropdown pesquisável) obrigatórios no topo do modal; usuários `SC` visualizam apenas congregações do próprio circuito e só podem entrar/sair delas.
  - Regras `firestore.rules` atualizadas e implantadas em `campobrancodev`, além de suíte unitária `__tests__/circuit-overseer-sync.test.ts`.
  - Usuários sem congregação passam a acessar `/dashboard` e `/settings` com notificação de pendência; correção no `[AutoReturn]` do Dashboard; exibição do código da congregação em Configurações no lugar do slug; i18n 100% consistente (`1454/1454` chaves).

## 1.0.49 - 2026-11-27

- Internationalization (pt-BR, en, es): translated settings, admin panels, reports, registry (S-13-E), map card (S-12-E), dashboard, login, notifications, witnessing, my-maps, shared list, visit report/history modals, reference points, share setup, legal pages (terms, privacy, data usage, user commitment, open source, about, contact), no-congregation and request-congregation screens.
- Added searchable language picker (LanguagePickerModal) to the login screen, reused from Settings.
- Language files kept in 100% key parity (1395 keys), validated by `npm run i18n:check`.
- Bumped package version to `1.0.49` (Android versionCode 34).
## 1.0.14 – 1.0.48 - 2026-11-25 to 2026-11-27

> Grouped entry: patch versions in this range were not individually tagged. Summary reconstructed from commits.

- Maps: switched Leaflet tiles to CartoDB Voyager with API key fallback; CSP updated for CARTO.
- Maps: Waze/Google Maps selector, pins and popups remain interactive when the map is locked.
- Shared lists: internal share links use `router.push` instead of `window.open`; snapshot coordinates synced.
- Visits: access to visit history, last-cycle status, gender badges/icons on shared pins; gender hidden for Traditional congregations; direct click to edit address.
- i18n base (pt-BR, en, es), automatic Waze/Maps links, geocoding improvements and environment fixes.
- CI: production AAB auto-uploaded to the Google Play internal track.

## 1.0.13 - 2026-11-25

- Updated RBAC, settings, reports and Firestore rules; added k6 load test.

## 1.0.0 - 2026-11-23

First official (non-beta) release.

- Fixed Capacitor app icon/URLs and added Android App Links; release signing, AAB build and `assetlinks` configured.
- Reports: removed `new Date(0)` fallback that produced ~20781 idle days on unworked maps.
- Addresses: allow removing the DNV mark and approving without visit dependency; city map centered on congregation location; fixed address count label.
- CI: made the androguard patch dynamic for modern fdroidserver packaging.

## 0.11.23-beta – 0.11.87-beta - 2026-08-07 to 2026-11-16

- Android: APK build pipelines (canary and production) decoupled; self-hosted multi-environment F-Droid repositories with auto-deploy; dynamic application id; app version synced from `package.json`; Capacitor assets and app icon.
- CI: Node 22 and Java 21 (Capacitor 8); npm install in Playwright workflow; fixes for androguard/fdroidserver packaging; artifact names include app version; `.env.production` leak prevented.
- Security: keystores removed from Git tracking for open-source compliance; hardcoded F-Droid keystore password removed; security hardening updates.
- Maps: Leaflet migrated from CDN to NPM to fix SSR memory leaks; city map centering fix.
- Sharing: `NEXT_PUBLIC_APP_URL` used to avoid localhost links in Capacitor.
- Auth: Google sign-in fixes (native auth, fixed debug keystore); `useAppIcon` hook moved before early returns.
- Sentry organization slug updated to `campobranco`.

## 0.9.69-beta – 0.11.22-beta - 2026-07-13 to 2026-08-07

- Audit: audit log coverage with structured schema; automatic return of expired territory assignments (client-side trigger).
- Validation: strict mandatory-field checks and enums for visit statuses and user privileges; removed string fallbacks; open links no longer require `assignedTo`/`assignedName`.
- Congregation type: category read directly from Firestore (`TRADITIONAL` / `SIGN_LANGUAGE`), legacy values migrated, `SIGN_LANGUAGE` resolution fixes in shared lists, preview and visit modal.
- Shared lists: deterministic snapshot IDs, deduplicated items, inactive addresses filtered out.
- Settings/header: active congregation badge in header and member management.
- UI: dark mode fixes (modals, tokens, `ThemeContext` localStorage/SSR guard); mobile-first header and S-13 registry screen; default link validity set to "Never expires".

## 0.9.44-beta – 0.9.68-beta - 2026-06-18 to 2026-07-13

- Security: multi-tenant isolation, blocked self-assignment of privileges, Next.js upgraded to mitigate vulnerabilities.
- Invites: no automatic congregation transfer, friendly block message, payloads respecting Firestore rules.
- Territories: "mark all addresses as worked" on territory return.
- Auth: unauthenticated users redirected to login in `AuthReadyGate`; Firestore rules and admin bootstrap fixes.
- Dashboard: visit history isolated per congregation for the global admin; address formatting fixes.
- Tooling: `next.config` migrated to ESM, Jest config renamed to `.cjs`, Playwright E2E against the Firebase emulator, Node 22 and JDK 21 in workflows.
## 0.9.43-beta - 2026-06-18

- Security hardening: isolated collections by `congregationId` in Firestore rules.
- Removed hardcoded admin backdoor email.
- Restricted public reads on sensitive collections.
- Added `sanitizeUrl` helper to block dangerous URL protocols.
- Updated update rule syntax for `users` collection.
- Bumped package version to `0.9.43-beta`.
