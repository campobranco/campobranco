# Campo Branco

[![Secured by GitGuard](https://img.shields.io/badge/Secured%20by-GitGuard-success?style=flat-square)](https://www.gitguard.com.br/paulojacomelli)

O **Campo Branco** é uma aplicação web moderna e progressiva (PWA) desenvolvida para digitalizar e otimizar a gestão de territórios, visitas e testemunho público para congregações locais. Focada em usabilidade, privacidade (LGPD), performance e resiliência lógica, a aplicação serve desde a administração central da congregação até o uso diário pelos publicadores no campo.

> 🚀 Construído com **Vibe Coding Google Antigravity**

---

> [!TIP]
> ### 🎉 Novidade: Acesso Antecipado no Android
>
> O aplicativo **Campo Branco** já está disponível em versão de **acesso antecipado** na Google Play Store. Interessados podem acessar e baixar diretamente pelo link abaixo:
>
> 👉 **[Participar no Android](https://play.google.com/store/apps/details?id=com.campobranco.app)**

---

### ⚠️ Aviso Importante

Este aplicativo é uma iniciativa **independente e open source**. Ele **não** é uma ferramenta oficial da organização religiosa das Testemunhas de Jeová, embora seja projetado especificamente para ser útil e compatível com as atividades locais das congregações.

---

## ✨ Funcionalidades Principais

### 🗺️ Gestão de Territórios
- **Mapas Interativos:** Visualização clara de territórios com indicadores de status integrados com Leaflet/OpenStreetMap.
- **Cartões Digitais:** Compartilhamento seguro de territórios via links únicos (sem necessidade de login para visualização básica dos publicadores).
- **Geocodificação:** Integração com APIs de mapas para localização precisa.
- **Histórico:** Registro detalhado de designações, conclusões e devoluções.

### 🔒 Privacidade e Segurança (LGPD)
- **Compliance LGPD:** Estrutura desenvolvida com foco na Lei Geral de Proteção de Dados.
- **Definição de Papéis:** Clara distinção de responsabilidade legal entre o Operador (o software/administrador) e o Controlador (a congregação local).
- **Minimização de Dados:** Coleta e tratamento estrito apenas das informações necessárias para as atividades pastorais.

### 👥 Controle de Acesso por Privilégio (RBAC)
Lógica de permissões modularizada e testável puramente via [rbac.ts](file:///C:/Users/design/Desktop/dev/campobranco/lib/rbac.ts):
- **Admin:** Gestão global do sistema e de congregações.
- **Anciãos:** Cuidam da congregação e servem nela: territórios, membros e campanhas.
- **Servos:** Executam o serviço: manutenção e distribuição de territórios.
- **Publicadores:** Acesso restrito aos seus próprios territórios.

### 📱 Experiência Mobile (PWA)
- **Instalável:** Funciona como app nativo em Android e iOS.
- **Offline First:** Funcionalidades essenciais disponíveis mesmo sem conexão ativa à internet.
- **Dark Mode:** Tema escuro nativo e fluido.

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
2. **Camada de Domínio Pura:** As lógicas puras de negócio (como transições de estado de territórios ou regras de concorrência) residem isoladas em [territoryRules.ts](file:///C:/Users/design/Desktop/dev/campobranco/lib/domain/territoryRules.ts), desacopladas do Firebase e testadas via Jest.
3. **Padrão Híbrido de Banco de Dados:** Coleções usam `snake_case` e os atributos/campos usam estritamente `camelCase` (migração concluída na v0.8.31-beta).
4. **Desnormalização no Cliente:** Contadores de estatísticas de territórios e endereços são computados transacionalmente por bairro via `FieldValue.increment()` para eliminar queries custosas na tela inicial.

---

## 🚀 Tecnologias

- **Frontend:** [Next.js 15](https://nextjs.org/) (App Router), React 19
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
# Servidor local de desenvolvimento
npm run dev
# Acesse http://localhost:3000
```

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

Defina a **variável** `MASTER_EMAIL` (Settings → Secrets and variables → Actions → *Variables*). Não precisa ser secret: o e-mail master já é público no bundle do app. Com a variável vazia, os workflows de deploy e os do Android param antes de publicar ou gerar qualquer coisa. O Firebase App Hosting não lê variáveis do GitHub: lá o `apphosting.yaml` usa o valor `MASTER_EMAIL` do Secret Manager do projeto.

**Trocar o master:** altere o valor configurado e publique de novo as **regras e o app**. O e-mail anterior perde o privilégio; no app Android, é preciso gerar e instalar um novo APK.

> **Instalações que designavam o ADMIN pelo campo `role`:** configure o e-mail master antes de publicar esta versão. Perfis com `role: "ADMIN"` de outras contas passam a valer como PUBLICADOR; o app não altera esse campo, então corrija-o no Console do Firebase.

### Regras do Storage

O `storage.rules` segue o mesmo desenho: escrita em `/public/**` só para o e-mail master verificado, com o mesmo marcador e o mesmo script, que gera `storage.generated.rules` (fora do git).

**Elas não entram no `firebase deploy` comum.** No canário deste repositório, o workflow de staging publica as regras de Storage a cada push na `dev`, junto das do Firestore. Nas demais instalações, a publicação é um passo à parte, porque pode mudar o comportamento do app:

- o `storage.rules` cobre `avatars/{userId}` (foto de perfil gravada por `app/settings/page.tsx`: imagens raster até 5 MB, acesso somente do dono), `profiles/{userId}/**` (acesso somente do dono) e `public/**` (leitura aberta, escrita só do e-mail master verificado);
- o `firebase.json` não publica regras de Storage desde março de 2026, então o que está valendo no seu projeto pode ter sido escrito no Console.

Antes de publicar, compare o arquivo gerado com as regras atuais (Console → Storage → Rules) para não remover nenhuma exceção existente. Depois:

```bash
npx firebase-tools deploy --only storage --config firebase.storage.json --project <seu-projeto>
```

### Comandos de Deploy
- Fazer deploy de regras do Firestore e hospedagem (sem as do Storage): `firebase deploy`
- Fazer deploy apenas das regras do Firestore: `npm run deploy:rules`
- Fazer deploy apenas da hospedagem estática: `npm run deploy:hosting`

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

Contribuições são muito bem-vindas! Se você deseja ajudar na evolução da plataforma, por favor leia o nosso guia de contribuição detalhado em [CONTRIBUTING.md](file:///C:/Users/design/Desktop/dev/campobranco/CONTRIBUTING.md).

Desenvolvido por **Paulo Jacomelli**.
- Contato: abra uma issue no repositório.

## 📄 Licença
Este projeto está licenciado sob a licença MIT.

