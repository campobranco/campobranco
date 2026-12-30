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
