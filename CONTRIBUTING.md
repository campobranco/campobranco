# Contribuindo para o Campo Branco

Obrigado por considerar contribuir para o Campo Branco! O projeto utiliza uma arquitetura pensada para ser robusta no backend, resiliente a concorrência e livre de falhas de consistência lógica.

## 🚀 Como começar em 5 minutos

1. Faça o Fork e clone o projeto.
2. Certifique-se de ter o **Java JDK 21+** instalado.
3. Roda o setup automatizado para instalar dependências e testar seu ambiente local:
   ```bash
   npm run setup
   ```
4. Inicie o desenvolvimento local (emulador Firestore/Auth populado com dados de teste + app):
   ```bash
   npm run dev
   ```
   Deploy é só pelo GitHub Actions (`dev` → canário, `main` → produção); não faça deploy direto.

---

## 🧱 Arquitetura e Regras de Segurança

Para manter o projeto sustentável a longo prazo e compatível com múltiplos contribuidores simultâneos, seguimos regras estritas travadas por design:

```
[ UI Componentes ]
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

### 🚫 Regras importantes:
* **UI não acessa escritas no Firestore diretamente**: Não utilize `updateDoc`, `deleteDoc` ou `setDoc` dentro de componentes React. Toda mutação deve ser importada e executada a partir de `lib/contracts/mutations/`.
* **Queries (Leituras) são livres**: A UI pode e deve assinar dados em tempo real ou ler o banco diretamente usando `onSnapshot` ou `getDocs`.
* **Regras de Domínio Puras**: Lógicas puras de negócio (ex: "se o território pode ser designado") devem morar isoladas em `lib/domain/` sem dependência de APIs externas ou do Firestore, facilitando cobertura de testes de regressão simples com Jest.

---

## 🧪 Testes e Emuladores

* **Roda testes unitários**: `npm run test:unit`
* **Roda emulador de banco**: `npm run emulator`
* **Roda testes de integração no emulador**: `npm run test:integration`
* **Roda testes E2E com Playwright**: `npm run test:e2e`

---

## ⚠️ Antes de enviar seu Pull Request

1. Rode a verificação local: `npm run lint`, `npm run test:unit` e, se mexeu em texto, `npm run i18n:check`. (`npm run setup` é instalação de ambiente, não verificação.)
2. Mexeu em regras ou permissões: rode os testes de integração no emulador (`npm run test:integration`) cobrindo quem pode **e quem não pode**.
3. Correção de bug vem com teste que falha no comportamento antigo.
4. Não envie mock data estático para mascarar comportamentos que deveriam passar por transações reais no Firestore.
5. Preencha o template do pull request.

---

## 🌿 Fluxo de contribuição

1. **Issue primeiro** para bug e recurso (templates em `.github/ISSUE_TEMPLATE/`). Vulnerabilidade nunca em issue pública: [SECURITY.md](SECURITY.md).
2. **Fork + branch** a partir da `dev`: `fix/<assunto>`, `feat/<assunto>` ou `docs/<assunto>`. Uma mudança por pull request.
3. **Commits** no padrão do histórico: `tipo(escopo): descrição curta` (`fix(link): ...`, `docs(readme): ...`). Cada versão publicada na `dev` sobe o patch em `package.json`, ganha entrada no [CHANGELOG.md](CHANGELOG.md) e tag `vX.Y.Z` — o mantenedor confirma o número na revisão.
4. **Pull request para a `dev`**, nunca direto para a `main`. A `main` é produção e só o mantenedor publica, pelo GitHub Actions.
5. **CI**: staging (build + canário), Playwright e Android canary rodam no push. Pull request com CI vermelho não é revisado até ficar verde ou o vermelho ser explicado como pré-existente, com evidência.
6. **Revisão**: o mantenedor revisa o diff inteiro e pode pedir correção em vez de corrigir por você. Aprovação de revisão não é autorização de deploy.

## 📏 Regras que o CI não pega

- **Spark sempre**: nenhum recurso pode exigir Blaze, cartão ou Firebase Storage. Avatar é o da conta Google.
- **Termos por extenso** onde há espaço: *servo de territórios* e *superintendente de serviço* são papéis diferentes; abreviar só em espaço curto/anotação.
- **Cores do menu de membro**: designar privilégio é verde, remover privilégio é laranja, remover da congregação é vermelho.
- **Segredo nunca no diff**: nada de `.env`, chave, token ou dado real de congregação/morador. Reproduza no emulador com seed.
- **Sem fallback silencioso**: erro de permissão, de rede ou de dado inválido aparece para o usuário; não esconda com valor padrão.

## 🤝 Governança e suporte

Projeto open-source (MIT) mantido por Paulo Jacomelli, iniciativa independente, sem vínculo oficial com a organização religiosa. Suporte é por issue, sem prazo garantido; pedido de recurso entra como issue e só vira compromisso quando o mantenedor disser. Conduta esperada: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Para instalar a própria cópia: [SELF_HOSTED.md](SELF_HOSTED.md).
