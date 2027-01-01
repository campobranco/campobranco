## O que muda

<!-- Uma frase por mudança. Se corrige bug, a causa raiz. -->

## Como foi verificado

- [ ] `npm run lint`
- [ ] `npm run test:unit`
- [ ] `npm run i18n:check` (se mexeu em texto)
- [ ] Teste de integração no emulador (se mexeu em regras/permissões)
- [ ] Teste que falha no comportamento antigo (correção de bug)

## Regras do projeto

- [ ] UI não escreve direto no Firestore; mutação passa por `lib/contracts/mutations/`
- [ ] Termos por extenso onde há espaço: servo de territórios, superintendente de serviço
- [ ] Funciona no Spark, sem Storage e sem recurso pago
- [ ] Sem segredo, `.env` ou dado real de congregação no diff
- [ ] CHANGELOG e versão atualizados (mantenedor confirma o número)
