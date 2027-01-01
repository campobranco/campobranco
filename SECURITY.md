# Segurança

## Reportar uma vulnerabilidade

**Não abra issue pública.** Use o canal privado do GitHub: aba **Security → Report a vulnerability** neste repositório. Se esse canal não estiver disponível para você, abra uma issue pedindo contato privado, sem descrever a vulnerabilidade.

Inclua: onde está o problema, como reproduzir (papel do usuário e tela), impacto e, se tiver, sugestão de correção. Não inclua dados reais de moradores ou membros, nem segredos de uma instalação.

## Escopo

- Regras do Firestore e permissões por papel (superintendente de circuito, ancião, superintendente de serviço, servo de territórios, publicador, permissão granular).
- Links compartilhados e convites: acesso além do cartão/congregação do link é vulnerabilidade.
- Login, e-mail master e instalador visual local.

Fora de escopo: dados que o próprio usuário autorizado já pode ver pela tela, e instalações self-hosted mal configuradas pelo dono (regras cruas publicadas pelo Console, `.env` vazado) — nesses casos o guia [SELF_HOSTED.md](SELF_HOSTED.md) é a referência.

## O que esperar

Projeto mantido por uma pessoa, sem SLA. A correção sai em versão nova na `dev` e chega à produção quando o mantenedor publicar; quem tem instalação própria precisa atualizar (ver [SELF_HOSTED.md](SELF_HOSTED.md#7-atualizar-uma-instalação-existente)). Crédito ao relator na release, se ele quiser.
