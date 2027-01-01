# Legal, privacidade e responsabilidades

> **Este documento não é parecer jurídico e não declara conformidade com a LGPD ou com qualquer outra lei.** Ele descreve, de forma transparente, quais dados o software trata, quem decide sobre eles e onde estão os limites conhecidos, para que cada congregação e cada instalação avaliem com os próprios responsáveis — e, se necessário, com profissional do direito — antes de colocar dados reais. Textos anteriores deste repositório que sugeriam "compliance LGPD" foram removidos por não terem revisão jurídica que os sustentasse.

## Natureza do projeto

- Software open-source sob licença **MIT** ([LICENSE](LICENSE)), iniciativa **independente**, sem vínculo oficial com a organização religiosa das Testemunhas de Jeová.
- A licença MIT entrega o software "como está", sem garantia. Quem instala e opera uma cópia responde pela operação dela.
- Atribuição de mapas: © contribuidores do [OpenStreetMap](https://www.openstreetmap.org/copyright) e © [CARTO](https://carto.com/attributions) quando os tiles CARTO estão ativos. Licenças de terceiros usadas no app estão na página `/legal/open-source` do próprio app.

## Quem decide sobre os dados

- **Instalação pública do mantenedor**: o mantenedor opera a infraestrutura; cada congregação decide quais territórios, endereços e pessoas cadastra e quem tem acesso.
- **Instalação própria (self-hosted)**: quem instala é o responsável pela instalação inteira — projeto Firebase, contas com acesso, regras publicadas, backup e atendimento a pedidos sobre os dados. O mantenedor do software não tem acesso a essa instalação nem aos dados dela.
- Na linguagem da LGPD, a congregação tende a ser a **controladora** dos dados da sua atividade e o software, uma ferramenta; mas essa classificação depende do caso concreto e **não foi revisada juridicamente** neste projeto. Não trate este parágrafo como enquadramento fechado.

## Quais dados o software trata

- **Contas de usuários**: nome, e-mail e foto da conta Google (avatar), papel/privilégio, congregação e circuito vinculados, permissões granulares.
- **Territórios**: cidades, mapas/cartões, endereços, residentes (número ou casal), marcações como "não visitar", "estudante" e "revisitando" (com nome de quem revisita), visitas e histórico de designações/devoluções.
- **Operação**: convites, notificações, registros de auditoria, relatórios e registro anual.
- **Erros**: se o Sentry estiver ligado na instalação, relatórios de erro técnicos podem ser enviados a ele.

### O ponto sensível: moradores

Endereços e marcações dizem respeito a **moradores que nunca usaram o app** e podem não saber que estão cadastrados. É o tratamento mais delicado do sistema. Quem cadastra deve ter base legítima para isso na sua realidade, cadastrar o mínimo necessário, não registrar dado sensível desnecessário (saúde, religião da pessoa, rotina) e ter um caminho para corrigir ou apagar um endereço quando o morador pedir. O software oferece edição e exclusão de endereços e marcações; ele **não** decide por você se o cadastro é lícito.

## Serviços de terceiros

Conforme a instalação, dados podem passar por:

| Serviço | Para quê | Observação |
|---|---|---|
| Google Firebase (Auth, Firestore, Hosting) | Login, banco e hospedagem | Projeto de quem instala; pode envolver transferência internacional |
| Google (conta) | Identidade e avatar | Nome, e-mail e foto vêm da conta do usuário |
| OpenStreetMap / CARTO | Tiles de mapa | O navegador busca os tiles; a área visualizada é conhecida pelo provedor |
| Sentry (opcional) | Relatórios de erro | Só se a instalação configurar |
| GitHub | Código, issues e deploy por Actions | Não é lugar de dado de congregação: nunca poste dado real em issue |

## Direitos, retenção e exclusão — estado atual

- **Correção e exclusão dentro do app**: endereços, marcações, visitas, membros e congregações têm fluxos de edição/exclusão conforme o papel. Excluir congregação e cartão segue as regras de permissão documentadas.
- **O que não existe hoje**: exportação completa de um clique de todos os dados de uma pessoa ou congregação, prazo automático de retenção/expiração de histórico, e canal formal de encarregado (DPO) do projeto. Pedidos sobre dados devem ir a quem opera a instalação (congregação/instalador), que usa os fluxos do app e, se precisar, o Console do Firebase do próprio projeto.
- **Backup**: no plano Spark não há backup automático gerenciado; a retenção prática depende do que o operador exportar e guardar (ver [SELF_HOSTED.md](SELF_HOSTED.md#8-limites-do-spark-backup-e-saída-dos-dados)).
- **Links compartilhados** expõem o cartão a quem tiver o link, dentro da validade configurada. Trate link como credencial: não publique em lugar aberto e regenere se vazar.

## Páginas legais dentro do app

O app traz páginas em `/legal/*`: sobre, contato, privacidade, termos, uso de dados, compromisso do usuário e open-source/licenças. Elas descrevem a instalação em uso; em caso de divergência entre elas e este documento, vale o comportamento real do software e a responsabilidade de quem opera a instalação — e a divergência deve ser reportada como bug de documentação.

## Antes de adotar

1. A congregação sabe quem responde pelos dados e quem tem acesso de administrador?
2. Há critério para o que pode ser anotado sobre um morador, e caminho para apagar a pedido dele?
3. Quem opera a instalação sabe exportar, fazer backup e restaurar?
4. Se a resposta a alguma pergunta é "não", resolva isso antes de migrar o papel para o app — ou busque orientação jurídica própria. Este projeto não substitui essa avaliação.
