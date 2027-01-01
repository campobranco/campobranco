# Campo Branco

[![Secured by GitGuard](https://img.shields.io/badge/Secured%20by-GitGuard-success?style=flat-square)](https://www.gitguard.com.br/paulojacomelli)

O **Campo Branco** é uma aplicação web moderna e progressiva (PWA) desenvolvida para digitalizar e otimizar a gestão de territórios, visitas e testemunho público para congregações locais. Focada em usabilidade, privacidade, performance e resiliência lógica, a aplicação serve desde a administração central da congregação até o uso diário pelos publicadores no campo.

> 🚀 Construído com **Vibe Coding Google Antigravity**

---

> [!TIP]
> ### 🎉 Novidade: Acesso Antecipado no Android
>
> O aplicativo **Campo Branco** já está disponível em versão de **acesso antecipado** na Google Play Store. Interessados podem acessar e baixar diretamente pelo link abaixo:
>
> 👉 **[Participar no Android](https://play.google.com/store/apps/details?id=com.campobranco.app)**
>
> Tambem ha um **repositorio F-Droid proprio**: adicione
> `https://campobranco.github.io/campobranco/repo` no cliente F-Droid.
> Ele publica o APK **release** assinado com a mesma chave unica do APK direto e do AAB enviado ao Play.
> Quem instalou versoes antigas desse repositorio, assinadas com a chave
> debug, precisa desinstalar e reinstalar uma unica vez na troca de
> assinatura; depois disso as atualizacoes voltam a ser por cima.

---

### ⚠️ Aviso Importante

Este aplicativo é uma iniciativa **independente e open source**. Ele **não** é uma ferramenta oficial da organização religiosa das Testemunhas de Jeová, embora seja projetado especificamente para ser útil e compatível com as atividades locais das congregações.

---

## ✨ Funcionalidades Principais

Para quem é: congregações que organizam territórios, visitas e testemunho público, do superintendente de circuito ao publicador no campo. Cada congregação pode usar a instalação pública ou instalar a própria cópia (self-hosted, [guia passo a passo](SELF_HOSTED.md)).

### 🗺️ Territórios, cartões e visitas
- **Mapas interativos** (Leaflet, OpenStreetMap/CARTO) com status, cobertura e residentes por território, congregação e circuito.
- **Cartões digitais e links compartilhados**: link único com validade, designado a um membro ou aberto; quem recebe registra visitas sem precisar de conta. Cobertura conta só o ciclo atual do cartão.
- **Histórico completo** de designações, devoluções, conclusões e visitas, com registro manual e fechamento/reabertura do ano de serviço.
- **Marcações do endereço**: "não visitar" (desativa, com alerta), **estudante** (desativa fora das contagens, visual calmo, visitas continuam aceitas sem reativar; "não é mais estudante" reativa) e **revisitando** (não desativa, exige o nome de quem revisita, permite marcar como estudante).
- **Cartão devolvido bloqueia** registro e alteração de visitas por 24h para todo mundo, sem exceção, até ser retomado.
- **Cidades, territórios e endereços** com geocodificação, pontos de referência e pontos de testemunho público.

### 👥 Pessoas, convites e permissões
- **Convites** por link para entrar na congregação; **solicitar congregação** para quem ainda não tem vínculo.
- **Notificações** no app, com opção de ativar/desativar nas configurações.
- Papéis por extenso e permissão granular: ver [Controle de Acesso](#-controle-de-acesso-por-privilégio-rbac) abaixo.

### 📊 Relatórios e registro
- **Relatórios** por circuito → congregação (visão master), com cobertura, visitas e residentes somando o circuito inteiro.
- **Registro** de cartões enviados, concluídos e arquivados (S-13), com menu só quando há opção para aquele usuário.

### 🌍 Idiomas, Android e PWA
- **Português, inglês e espanhol** (pt-BR, en, es), conferidos por `npm run i18n:check`.
- **Android** (Capacitor, acesso antecipado na Play Store) e **PWA instalável** em Android/iOS, com tema escuro.
- Avatar é o da conta Google; sem foto, iniciais. Sem upload e sem Firebase Storage: funciona inteiro no plano Spark gratuito.

### 🔒 Privacidade e dados
- Minimização: só os dados necessários à atividade. Páginas legais no app: privacidade, termos, uso de dados, compromisso do usuário e open-source (rotas `/legal/*`).
- Responsabilidades, limites e o que **não** está prometido: [LEGAL.md](LEGAL.md). Este projeto não declara conformidade legal revisada.

---

## 🏗️ Arquitetura e Engenharia de Software

O projeto adota uma arquitetura robusta pensada para tolerância a falhas, concorrência e consistência de dados:

```
[ UI Componentes (React 19) ]
             │
             ▼ (Uso Obrigatório para Escritas)
[ Mutation Layer / Contratos ]
             │
             ▼ (Integridade e Domínio Puro)
[ Domain Layer / Regras ] ◄──► [ Jest Unit Tests ]
             │
             ▼ (Transações e Concorrência)
[ Services ] ◄───────────────► [ Firestore / Emulator ]
```

### 🚫 Regras Críticas de Desenvolvimento:
1. **Zero UI Direct Writes:** A UI nunca acessa escritas no Firestore diretamente (`updateDoc`, `deleteDoc`, `setDoc`). Toda mutação deve passar por `lib/contracts/mutations/` de forma transacional.
2. **Camada de Domínio Pura:** As lógicas puras de negócio (como transições de estado de territórios ou regras de concorrência) residem isoladas em [territoryRules.ts](lib/domain/territoryRules.ts), desacopladas do Firebase e testadas via Jest.
3. **Padrão Híbrido de Banco de Dados:** Coleções usam `snake_case` e os atributos/campos usam estritamente `camelCase` (migração concluída na v0.8.31-beta).
4. **Desnormalização no Cliente:** Contadores de estatísticas de territórios e endereços são computados transacionalmente por bairro via `FieldValue.increment()` para eliminar queries custosas na tela inicial.

---

## 🚀 Tecnologias

- **Frontend:** [Next.js 16](https://nextjs.org/) (App Router), React 19
- **Estilização:** [Tailwind CSS](https://tailwindcss.com/)
- **Mapas:** [Leaflet](https://leafletjs.com/) & OpenStreetMap
- **Banco de Dados & Auth:** [Firebase Client SDK](https://firebase.google.com/) (Firestore/Auth) - *Static-First (Plano Spark Gratuito)*
- **Hospedagem:** [Firebase Hosting](https://firebase.google.com/hosting)
- **PWA:** `@ducanh2912/next-pwa`

---

## 🛠️ Configuração e Instalação

### 1. Pré-requisitos
- Node.js 18+
- Java JDK 21+ (necessário para rodar o emulador do Firebase localmente)
- Projeto no Firebase com Firestore e Auth ativados

### 2. Instalação e Configuração Automática
O projeto dispõe de um instalador e assistente visual automatizado:
```bash
git clone https://github.com/campobranco/campobranco.git
cd campobranco

# Roda o script de setup para configurar dependências e verificar o ambiente
npm run setup
```

### 3. Rodando o Projeto
```bash
# Desenvolvimento local: sobe emulador Firestore/Auth, popula com dados de
# teste se estiver vazio (seed) e inicia o app
npm run dev
# Acesse http://localhost:3000

# Só o app, contra o Firebase configurado no .env (sem emulador)
npm run dev:cloud
```

### Scripts mantidos no repositório
Scripts de migração, ajuste pontual e diagnóstico foram removidos: eram de ação única. Continuam só os reutilizáveis:

| Script | Para quê |
|---|---|
| `scripts/seed-emulator-full.mjs` | Popular o Firebase emulador com dados de teste |
| `scripts/dev-with-emulator.mjs` | `npm run dev`: emulador + seed + app |
| `scripts/build-firestore-rules.mjs` | Gerar `firestore.generated.rules` com o e-mail master |
| `scripts/contracts-check.ts` | Conferir contratos (`npm run contracts:check`) |
| `scripts/i18n-check.mjs` | Conferir traduções (`npm run i18n:check`) |
| `scripts/check-firebase-project.mjs` | Conferir o projeto Firebase (`npm run firebase:check`) |
| `scripts/check-google-services.mjs` | Validar o `google-services.json` do build Android (pacote, cliente OAuth web e SHA-1) antes de gerar o APK |
| `scripts/setup.ts` | Setup do ambiente (`npm run setup`) |
| `scripts/manager-server.mjs` + `scripts/manager-ui.html` + `install.bat` | Instalador visual self-hosted |

---

## 🔥 Firebase & Infraestrutura

Toda a infraestrutura do projeto foi desenhada sob uma política **Zero Trust** utilizando regras de segurança rígidas no Firestore:
- **Zero Trust Rules:** Validações finas baseadas no privilégio do usuário logado diretamente no `firestore.rules`.
- **Master Admin:** Cada instalação tem um único ADMIN: o e-mail master configurado por quem instala (veja [Primeiro acesso: o e-mail master](#primeiro-acesso-o-e-mail-master)). Nenhuma tela do app cria um ADMIN, designa ou remove esse acesso.

### Primeiro acesso: o e-mail master

O **único ADMIN** é a conta cujo e-mail está em `NEXT_PUBLIC_MASTER_EMAIL`. Não há o que gravar no banco: um `role: "ADMIN"` em `users/{uid}` de qualquer outra conta não vale nada.

A conta precisa ter o **e-mail verificado** (o login com Google já atende). O valor fica visível no bundle publicado do app, como toda variável `NEXT_PUBLIC_*`.

**Instalação**
1. Crie o projeto no Firebase, ative o **Authentication** (provedor Google) e crie o banco **Firestore** com o ID `default`.
2. Copie `.env.example` para `.env`, preencha a configuração do seu projeto (`NEXT_PUBLIC_FIREBASE_*`) e coloque o seu e-mail em `NEXT_PUBLIC_MASTER_EMAIL`.
3. Publique as regras: `npx firebase-tools deploy --only firestore:rules --project <seu-projeto>`.
4. Publique ou rode o app e entre com a conta master.

**Como o e-mail chega às regras**

As regras do Firestore não leem variáveis de ambiente. O `firestore.rules` versionado tem só um marcador; `scripts/build-firestore-rules.mjs` gera `firestore.generated.rules` (fora do git) com o seu e-mail, e é esse arquivo que o `firebase.json` publica. O `firebase deploy` roda o script sozinho e **falha** se a variável estiver ausente ou inválida. Para só gerar e conferir: `npm run rules:build`. Não publique o `firestore.rules` pelo Console: com o marcador, ninguém é ADMIN.

**Deploy pelo GitHub Actions**

Defina a **variável** `MASTER_EMAIL` (Settings → Secrets and variables → Actions → *Variables*). Não precisa ser secret: o e-mail master já é público no bundle do app. Com a variável vazia, os workflows de deploy e os do Android param antes de publicar ou gerar qualquer coisa.

**Trocar o master:** altere o valor configurado e publique de novo as **regras e o app**. O e-mail anterior perde o privilégio; no app Android, é preciso gerar e instalar um novo APK.

> **Instalações que designavam o ADMIN pelo campo `role`:** configure o e-mail master antes de publicar esta versão. Perfis com `role: "ADMIN"` de outras contas passam a valer como PUBLICADOR; o app não altera esse campo, então corrija-o no Console do Firebase.

### Login Google: authDomain no mesmo domínio

Servido pelo Firebase Hosting em `<projeto>.web.app` (ou `.firebaseapp.com`), o app usa o **próprio domínio** como `authDomain`: o helper de login (`/__/auth/handler`) roda no mesmo site e o navegador não particiona o `sessionStorage` dele. Com `authDomain` em outro site, o login Google quebra no celular/PWA com "Unable to process request due to missing initial state". Não custa nada e funciona no Spark.

Pré-requisitos uma única vez no Console do seu projeto:
1. **Authentication → Settings → Authorized domains**: inclua o domínio que serve o app (ex.: `seu-projeto.web.app`).
2. **Google Cloud → APIs e serviços → Credenciais → cliente OAuth do provedor Google → URIs de redirecionamento autorizados**: inclua `https://seu-projeto.web.app/__/auth/handler` (e o `.firebaseapp.com`, se for usar os dois).

Domínio personalizado: coloque-o em `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` e autorize `https://<seu-dominio>/__/auth/handler` do mesmo jeito. No PWA instalado o login usa redirect na mesma janela; no navegador, popup com fallback para redirect.

### Avatar da conta Google

O projeto precisa funcionar inteiro no plano **Spark** (gratuito, sem cartão), para qualquer congregação instalar sozinha. Bucket novo do Firebase Storage exige o plano Blaze, então **o app não usa Storage nem upload de foto**: o avatar é o da conta Google (`photoURL` do Firebase Auth), sincronizado em `users.photoURL` para os outros membros verem. Sem foto no Google, o app mostra as iniciais do nome.

### Deploy: só pelo GitHub Actions
Neste repositório, deploy é só pelo GitHub Actions, nunca direto da máquina:
- Push na `desenvolvimento` → `development.yml` → desenvolvimento isolado `campobrancodesenvolvimento.web.app` (segundo site de Hosting no projeto `campobrancodev`, Auth/Firestore do banco dev — pode quebrar e apagar dado) + APK `Campo Branco Dev` (`com.campobranco.app.dev`, ícone azul, só artefato). Pré-requisito do APK: registrar `com.campobranco.app.dev` no Firebase `campobrancodev` com o SHA-1 da chave única e guardar o `google-services.json` em base64 no secret `GOOGLE_SERVICES_JSON_DESENVOLVIMENTO_B64`.
- Push na `dev` → `staging.yml` → canário `campobrancodev.web.app`: o Hosting mora no projeto `campobrancodev`, mas Auth/Firestore são os de **produção** (`campo-branco`) — canário é pré-produção com dados reais (decisão de 2027-01-01). Regras do Firestore do push na `dev` vão só para o projeto dev; regra nova chega à produção (e ao canário) via `main`. Pré-requisitos no Console: `campobrancodev.web.app` nos domínios autorizados do Firebase Auth de produção e o app Android canário (`com.campobranco.app.canary`, SHA-1 da chave única) registrado no projeto de produção para o login Google do APK canário.
- Push na `main` → `production.yml` → produção `campobranco.web.app` (projeto `campo-branco`), com regras do Firestore.

Quem instala a própria cópia (self-hosted) publica no próprio projeto Firebase, seguindo o passo a passo acima; o instalador visual publica só no projeto de quem instala e recusa os projetos do mantenedor (`campo-branco`, `campobrancodev`).

---

## 🧪 Testes e Qualidade (QA)

| Comando | Descrição |
|---------|-----------|
| `npm run lint` | Executa a validação de sintaxe e regras de estilo do código (ESLint). |
| `npm run test:unit` | Executa testes unitários isolados com Jest (regras de domínio e RBAC). |
| `npm run test:integration` | Executa testes de integração diretamente contra o emulador local do Firebase. |
| `npm run test:e2e` | Executa testes End-to-End simulando o comportamento real do usuário com Playwright. |
| `npm run test:all` | Roda sequencialmente o Lint, Testes Unitários e E2E. |

### Rodando Emuladores Localmente
Para rodar os testes de integração ou testar a aplicação localmente sem poluir o ambiente de produção:
```bash
# Inicia o emulador do Firestore e Auth locais
npm run emulator
```

---

## 🤝 Contribuição e Suporte

Contribuições são muito bem-vindas! Se você deseja ajudar na evolução da plataforma, por favor leia o nosso guia de contribuição detalhado em [CONTRIBUTING.md](CONTRIBUTING.md).

Desenvolvido por **Paulo Jacomelli**.
- Contato: abra uma issue no repositório.

O `"private": true` do `package.json` não fecha o código: é um app, não uma biblioteca npm, e o campo só impede publicação acidental no npm. Fork, uso e redistribuição seguem a licença MIT.

## 📄 Licença e legal
Este projeto está licenciado sob a licença MIT. Privacidade, responsabilidades e limites — sem declaração de conformidade legal revisada — em [LEGAL.md](LEGAL.md).

