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

O botão **Guia de RLS**, disponível em **Administração > Dashboards** e **Administração > Usuários** para o master admin, abre uma demonstração em etapas. **Próximo** destaca o campo correspondente, mostra os modos sem RLS, funções fixas e filtros dinâmicos, e leva automaticamente ao cadastro de usuários. **Pular** encerra o guia. A demonstração não salva dashboards nem usuários.

1. Em **Administração > Dashboards**, escolha **Filtros por usuário (Turno e CD)** no dashboard que usa o modelo preparado.
2. Em **Administração > Usuários**, informe os Turnos e CDs permitidos para cada dashboard. Separe mais de um valor com vírgula. O valor precisa corresponder exatamente ao da coluna no modelo.
3. Use `*` sozinho em uma dimensão para permitir todos os valores dela. Para acesso total, use `*` em Turnos e `*` em CDs.
4. Se faltar qualquer uma das duas dimensões, o Portal não gera token para esse dashboard. A opção antiga de funções fixas continua disponível para modelos já publicados.

O arquivo de prova de conceito está em `outputs/powerbi-rls-poc/PBI_DASH_DEMO_KN_RLS_TESTE.pbip`, fora do repositório do Portal. A função foi publicada apenas no modelo semântico da cópia de teste; o relatório original não foi alterado.

## Validação da cópia publicada

O relatório incorporado foi testado com tokens reais. Na página Overview, o indicador **Pacotes expedidos** retornou 180.647 com acesso total, 75.495 com apenas Manhã, 112.243 com apenas CD Sudeste e 46.669 com Manhã + CD Sudeste. Um turno inexistente não retornou valor. As quatro páginas continuaram acessíveis; RLS restringe dados, não páginas.

O Portal local, usando Firebase Auth e Firestore emulados, salvou o modo dinâmico e os filtros por usuário. Sem filtros, o dashboard saiu do catálogo e a rota de incorporação respondeu `403`; com Manhã + CD Sudeste, ambos responderam normalmente; ao retirar os filtros na mesma sessão, a rota voltou a responder `403`.

## Para habilitar em outro relatório

1. Crie a função `PortalAcesso` no **modelo semântico** desse relatório, adaptando as tabelas, colunas e relações. Confirme que as duas dimensões filtram todos os fatos que precisam de proteção.
2. Publique o modelo e o relatório no workspace usado pela empresa. Teste a função com tokens reais para acesso total, acesso limitado e acesso sem correspondência.
3. Cadastre o `ReportId` no Portal e só então selecione **Filtros por usuário (Turno e CD)**. Atribua ambos os valores a cada usuário autorizado.
4. Verifique o resultado em todas as páginas e nos principais visuais com contas de acesso total e limitado. A mudança de configuração em produção deve vir depois da publicação e dos testes do modelo.
