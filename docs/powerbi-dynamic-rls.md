# Filtros de dados por usuário no Power BI

O Portal envia uma única função RLS, `PortalAcesso`, e uma identidade efetiva com os Turnos e CDs permitidos. Os valores de cada dimensão são unidos entre si; Turno e CD se cruzam. Exemplo: `Manhã` e `CD Sudeste` retornam somente registros da manhã no CD Sudeste.

## Preparação do modelo

No relatório de teste da logística, crie a função `PortalAcesso` com estes filtros nas dimensões relacionadas aos fatos:

```DAX
-- Tabela Turnos
FIND("|T:*|", CUSTOMDATA(), 1, 0) > 0
    || FIND("|T:" & Turnos[Turno] & "|", CUSTOMDATA(), 1, 0) > 0

-- Tabela Unidades
FIND("|U:*|", CUSTOMDATA(), 1, 0) > 0
    || FIND("|U:" & Unidades[Unidade] & "|", CUSTOMDATA(), 1, 0) > 0
```

`FIND` compara o texto literalmente. As duas dimensões precisam filtrar todos os fatos sensíveis. Para outro relatório, adapte os nomes das tabelas e colunas, confirme as relações e publique o modelo antes de ativar a opção dinâmica no Portal. Não use a mesma função se o modelo tiver apenas uma das dimensões.

## Configuração no Portal

1. Em **Administração > Dashboards**, escolha **Filtros por usuário (Turno e CD)** no dashboard que usa o modelo preparado.
2. Em **Administração > Usuários**, informe os Turnos e CDs permitidos para cada dashboard. Separe mais de um valor com vírgula. O valor precisa corresponder exatamente ao da coluna no modelo.
3. Use `*` sozinho em uma dimensão para permitir todos os valores dela. Para acesso total, use `*` em Turnos e `*` em CDs.
4. Se faltar qualquer uma das duas dimensões, o Portal não gera token para esse dashboard. A opção antiga de funções fixas continua disponível para modelos já publicados.

O arquivo de prova de conceito está em `outputs/powerbi-rls-poc/PBI_DASH_DEMO_KN_RLS_TESTE.pbip`, fora do repositório do Portal. A função foi adicionada apenas à cópia. Antes de usar em produção, confirme o comportamento com tokens de incorporação reais para pelo menos um usuário com acesso total e outro com Turno e CD limitados.
