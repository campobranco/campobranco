# Guia self-hosted — instalar a própria cópia

Cada instalação do Campo Branco roda no **próprio projeto Firebase** de quem instala. Nenhum recurso exige plano pago: o app foi desenhado para o **Spark** (gratuito, sem cartão). Quem instala assume a responsabilidade pelos dados da sua instalação — leia [LEGAL.md](LEGAL.md) antes de colocar dados reais.

## 1. Pré-requisitos

- Conta Google e um projeto novo no [Firebase Console](https://console.firebase.google.com).
- Node.js 18+ e, para desenvolvimento local com emulador, Java JDK 21+.
- Um fork ou clone deste repositório.

## 2. Criar o projeto Firebase

1. Crie o projeto (pode recusar o Google Analytics).
2. **Authentication → Sign-in method**: ative o provedor **Google**.
3. **Firestore Database**: crie o banco com ID `default`, no modo de produção (as regras deste repositório substituem as padrão).
4. **Configurações do projeto → Seus aplicativos**: registre um app **Web** e guarde a configuração (`apiKey`, `authDomain`, `projectId`, `messagingSenderId`, `appId`). Esses valores identificam o projeto e vão para o bundle público; a proteção real são as regras do Firestore.
5. **Hosting**: ative, se for publicar em `<seu-projeto>.web.app`.

Não crie bucket do Firebase Storage: o app não usa Storage nem upload de foto (avatar é o da conta Google), justamente porque bucket novo exige plano Blaze.

## 3. Configurar o ambiente

```bash
git clone https://github.com/<voce>/campobranco.git
cd campobranco
cp .env.example .env
npm run setup
```

Preencha o `.env` com a configuração do **seu** projeto e o seu e-mail em `NEXT_PUBLIC_MASTER_EMAIL`. Esse e-mail é o único ADMIN da instalação (precisa ter e-mail verificado; login Google atende). Nenhuma tela cria ADMIN.

Desenvolvimento local, sem tocar o seu projeto:

```bash
npm run dev   # emulador Firestore/Auth populado com seed + app em http://localhost:3000
```

## 4. Login Google no seu domínio

1. **Authentication → Settings → Authorized domains**: inclua o domínio que serve o app (ex.: `seu-projeto.web.app`).
2. **Google Cloud → APIs e serviços → Credenciais → cliente OAuth do provedor Google → URIs de redirecionamento autorizados**: inclua `https://seu-projeto.web.app/__/auth/handler`.

Servido pelo Firebase Hosting, o app usa o próprio domínio como `authDomain`; sem isso o login quebra no celular/PWA. Domínio personalizado: coloque-o em `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` e autorize o handler dele do mesmo jeito.

## 5. Publicar

Neste repositório, deploy é só pelo GitHub Actions (`dev` → canário, `main` → produção) e os workflows apontam para os projetos do mantenedor. Num fork, você tem dois caminhos:

**A. GitHub Actions no seu fork (recomendado).** Nao edite os workflows: cadastre em *Settings → Secrets and variables → Actions* as variables/secrets abaixo. Projeto e site vem de variables (fallback = projetos do mantenedor, so para o repositorio oficial).

| Tipo | Nome | Para quê |
|---|---|---|
| Variable | `MASTER_EMAIL` | E-mail master (público no bundle, não precisa ser secret) |
| Variable | `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_APP_URL_DEV`, `NEXT_PUBLIC_APP_URL_PROD` | Nome e URLs da instalação |
| Variable | `NEXT_PUBLIC_FIREBASE_PROJECT_ID_DEV`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID_PROD`, `NEXT_PUBLIC_FIREBASE_DATABASE_ID_DEV`, `NEXT_PUBLIC_FIREBASE_DATABASE_ID_PROD` | Projeto e banco de cada ambiente |
| Variable | `FIREBASE_HOSTING_SITE_DEV`, `FIREBASE_HOSTING_SITE_PROD` | Site do Hosting de cada ambiente (opcional; dev cai para o projeto, prod para `campobranco`) |
| Variable | `CAPACITOR_APP_ID_DEV/PROD`, `CAPACITOR_APP_NAME_DEV/PROD`, `CAPACITOR_APP_LINK_HOSTS_DEV/PROD` | Pacote, nome e hosts de App Links do seu Android (opcional; defaults do mantenedor) |
| Variable | `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Sentry da sua instalacao (opcional; sem DSN nada e enviado) |
| Variable | `ANDROID_SHA256_FINGERPRINTS_DEV/PROD` | SHA-256 da chave unica que assina o seu APK; junto com `CAPACITOR_APP_ID_DEV/PROD`, gera o `/.well-known/assetlinks.json` no build (App Links verificados). Sem ela, nenhum assetlinks é publicado |
| Variable | `SUPPORT_EMAIL` | E-mail de suporte exibido (opcional; cai para o master) |
| Secret | `FIREBASE_API_KEY_DEV/PROD`, `FIREBASE_AUTH_DOMAIN_DEV/PROD`, `FIREBASE_MESSAGING_SENDER_ID_DEV/PROD`, `FIREBASE_APP_ID_DEV/PROD` | Configuração web do seu projeto |
| Secret | `FIREBASE_SERVICE_ACCOUNT_CAMPOBRANCODEV`, `FIREBASE_SERVICE_ACCOUNT_CAMPO_BRANCO` | Conta de servico do SEU projeto (dev/prod); os nomes sao os que os workflows leem, o valor e seu |
| Secret | `NEXT_PUBLIC_CARTO_API_KEY` | Opcional: tiles CARTO; sem ela, usa OpenStreetMap |
| Secret | `SENTRY_AUTH_TOKEN` | Opcional: só se você ligar o Sentry da sua instalação |
| Secret | `DEBUG_KEYSTORE_B64`, `DEBUG_KEYSTORE_PASSWORD` | Chave unica da instalacao (nome historico do secret): assina debug, release, APK do F-Droid, indice do repositorio F-Droid unico (producao, canario e desenvolvimento como tres pacotes) e AAB do Play (keystore em base64 + senha; alias `androiddebugkey`). Sem eles, so o debug usa a `debug.keystore` publica do repositorio e release nao e assinado |

Os workflows de Android geram o APK debug em qualquer fork. APK/AAB release, Google Play e F-Droid (APK release, nunca o debug) so rodam no repositorio oficial ou com a variable `PUBLISH_ANDROID_RELEASE=true` (e os secrets de assinatura/loja correspondentes). Quem publica Android precisa, no Firebase Console do próprio projeto: registrar um **app Android** com o pacote do build (`com.campobranco.app` produção, `com.campobranco.app.canary` canário, ou o seu `CAPACITOR_APP_ID`), adicionar o **SHA-1 da chave unica que assina o APK/AAB** (se o Play App Signing estiver ativo, o APK entregue pela Play e reassinado pelo Google e o SHA-1 dessa chave do Play tambem precisa entrar para login/App Links da versao da loja) em *Configurações do projeto → Seus apps → app Android → Impressões digitais SHA*, baixar o `google-services.json` **depois** disso e guardar em base64 nos secrets `GOOGLE_SERVICES_JSON_DEV_B64`/`GOOGLE_SERVICES_JSON_PROD_B64`. Sem o SHA-1 registrado, o APK instala e abre, mas o login Google nativo falha no aparelho. Os workflows validam o JSON injetado com `scripts/check-google-services.mjs`, incluindo conferir que o SHA-1 da chave unica efetivamente usada esta registrado, e param antes de gerar APK quebrado. **Atencao:** a `debug.keystore` do repositorio e publica (senha conhecida) e serve so de fallback local/fork; para distribuir o seu APK, gere a sua propria chave (`keytool -genkeypair -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000`), guarde em base64 no secret `DEBUG_KEYSTORE_B64` com a senha em `DEBUG_KEYSTORE_PASSWORD`, registre o SHA-1 dela no Firebase, atualize o `google-services.json` em secret e o SHA-256 em `ANDROID_SHA256_FINGERPRINTS_DEV/PROD`. A mesma chave assina debug e release; nao crie chave separada para F-Droid ou Play: e um repositorio F-Droid so, com os tres pacotes, e cada workflow preserva os APKs dos outros pacotes ao regenerar o indice (`scripts/prepare-fdroid-repo.mjs`). Trocar a chave de upload do Play exige reset da upload key no Play Console antes do envio.

**B. Instalador visual.** `install.bat` (Windows) ou `node scripts/manager-server.mjs` abre uma tela local para configurar `.env.development`/`.env.production` e publicar **no seu próprio projeto**. Ele escuta só em `127.0.0.1` e **recusa** publicar nos projetos do mantenedor (`campo-branco`, `campobrancodev`): se o `.env` apontar para um deles, o deploy é barrado com erro. Detalhes e limites no [README](README.md#scripts-mantidos-no-repositório).

Em qualquer caminho, as regras publicadas são as geradas por `scripts/build-firestore-rules.mjs` (com o seu e-mail master). Nunca publique o `firestore.rules` cru pelo Console: com o marcador, ninguém é ADMIN.

## 6. Primeiro uso: circuito, congregação e pessoas

1. Entre com a conta master. Você é o ADMIN global da instalação.
2. **Gerenciar Circuitos → Novo Circuito**: crie o circuito (código, ex.: `SP-56`, e tipo — o tipo do circuito define o tipo das congregações dele).
3. **Gerenciar Congregações → Nova**: crie a congregação dentro do circuito. O campo de tipo é bloqueado de propósito: ele puxa o tipo do circuito.
4. Designe o **superintendente de circuito** e, na congregação, anciãos, superintendente de serviço e servo de territórios (termos por extenso no app; designar é verde, remover privilégio é laranja, remover da congregação é vermelho).
5. Convide as demais pessoas pelo link de convite da congregação; quem ainda não tem vínculo pode usar **Solicitar congregação**.
6. Cadastre cidades, territórios e endereços e gere o primeiro link de cartão.

## 7. Atualizar uma instalação existente

1. Atualize o fork/clone (`git pull` ou sincronize com o upstream) e leia o [CHANGELOG](CHANGELOG.md) das versões novas — mudanças de regra e de permissão vêm descritas lá.
2. Publique pelo mesmo caminho da instalação (Actions ou instalador). Regras e app sobem juntos; não atualize só um dos dois.
3. Se trocou o e-mail master, publique regras **e** app, e gere novo APK se usa Android.
4. Confira login, um link de cartão e a tela de membros depois de publicar.

## 8. Limites do Spark, backup e saída dos dados

- O Spark tem cotas diárias de leituras, escritas e hospedagem. Ao estourar, o Firebase **para de atender** até a cota resetar (não gera cobrança sem cartão). Congregação grande ou vários circuitos no mesmo projeto podem precisar de Blaze só por volume — nunca por recurso do app.
- **Backup**: o Firestore no Spark não tem backup automático gerenciado. Exporte periodicamente pelo Console/CLI (`gcloud firestore export` exige bucket, ou seja, Blaze) ou mantenha cópia dos relatórios e registros que a congregação precisa guardar. Teste a restauração antes de precisar dela.
- **Exportação**: relatórios e registro saem pelas telas do app; não há exportação completa de um clique de todos os dados. Se isso é requisito para a sua congregação, abra uma issue antes de adotar.
- Serviços externos opcionais: Sentry (erros), CARTO/OpenStreetMap (tiles de mapa) e Google (login). Sem chave CARTO, os tiles caem para OpenStreetMap.

## 9. Quando algo falha

- **"Missing or insufficient permissions"**: quase sempre papel/vínculo — confira se a pessoa está na congregação certa, com o privilégio certo, e se as regras publicadas são as geradas com o seu master.
- **Login Google volta sem entrar no celular**: falta autorizar domínio/handler (passo 4).
- **Ninguém é ADMIN**: regras publicadas sem o build (marcador cru) ou `MASTER_EMAIL` diferente do e-mail da conta.
- **App abre mas lista vem vazia**: confira `NEXT_PUBLIC_FIREBASE_PROJECT_ID` e o ID do banco (`default`).

Suporte é por issue neste repositório, sem prazo garantido. Vulnerabilidade: veja a política de segurança do repositório.

## 10. O que continua sendo do mantenedor (troque ou ignore)

- `assetlinks.json` nao fica no repositorio: e gerado no build a partir de `CAPACITOR_APP_ID_*` + `ANDROID_SHA256_FINGERPRINTS_*` (secao 5), entao nenhum fingerprint do mantenedor vai para o seu fork.
- `.agents/` e `AGENTS.md`: instrucoes internas dos agentes do mantenedor, nao fazem parte do produto.
- Links para o repositorio oficial, Play Store e GitGuard no README/tela de configuracoes apontam para o projeto upstream.
