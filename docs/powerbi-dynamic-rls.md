# Filtros de dados por usuário no Power BI

O Portal pode enviar uma função RLS fixa publicada no Power BI ou a função dinâmica `PortalAcesso`. Com `PortalAcesso`, ele envia Turnos e CDs na identidade efetiva. Os valores de cada dimensão são unidos entre si; Turno e CD se cruzam. Exemplo: `Manhã` e `CD Sudeste` retornam somente registros da manhã no CD Sudeste.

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

O botão **Guia de RLS** em **Administração > Usuários** explica o fluxo em etapas. O cadastro do dashboard guarda apenas o `ReportId`, a empresa e as configurações de exibição; a lista de funções RLS é lida do modelo semântico publicado pelo botão **Atualizar funções do Power BI**. A leitura usa o scanner de metadados e, quando os nomes das funções não aparecem nele, a definição TMDL pela API Fabric. Se nenhuma leitura for conclusiva, a restrição anterior é preservada.

1. Faça uma cópia do modelo e do relatório no Power BI. Publique nela a função `PortalAcesso` ou as funções fixas. Cadastre o `ReportId` da cópia no Portal como **dashboard inativo**. O dashboard novo fica pendente de sincronização e não abre até o Portal confirmar suas funções.
2. Em **Administração > Usuários**, clique em **Atualizar funções do Power BI**. Abra apenas uma conta de teste, conceda acesso ao dashboard da cópia e escolha uma das funções encontradas. `PortalAcesso` mostra os campos **Turnos** e **CDs**; também é possível escolher uma função fixa ou **Sem acesso aos dados**.
3. Para `PortalAcesso`, informe os valores exatamente como aparecem nas colunas do modelo, separados por vírgula. Mais de um turno amplia os turnos permitidos; mais de um CD amplia os CDs permitidos. Turno e CD são aplicados juntos: `Manhã` com `CD Sudeste` retorna somente a interseção dos dois. Use `*` sozinho para liberar todos os valores de um campo.
4. Salve e reabra a conta de teste para confirmar a atribuição. Ative **somente o dashboard da cópia** para testar acesso total, limitado e sem função, inclusive após atualizar a página. Desative a cópia ao terminar. Só depois de validar e configurar os usuários reais substitua o relatório em uso. Para acesso total pela função dinâmica, use `*` em Turnos e CDs; para bloquear o relatório, selecione **Sem acesso aos dados**.

**Estado verificado em 21/12/2026, antes da implantação:** os quatro dashboards cadastrados não têm funções RLS ativas no Portal e nenhum dos seis usuários possui atribuição RLS. Assim, seus acessos atuais não são alterados por este teste. Quando RLS for publicada em um modelo de um dashboard ativo, uma conta sem função atribuída poderá perder o acesso a esse relatório. Prepare e valide uma cópia antes de trocar o relatório em uso.

O Portal atribui **uma função RLS por usuário e relatório**. A combinação de Turno e CD ocorre dentro de `PortalAcesso`, através de `CUSTOMDATA()`. Atribuir duas funções RLS distintas ao mesmo token não cria uma interseção; no Power BI, as permissões das funções se somam. Por isso, outros relatórios e dimensões exigem adaptar a função dinâmica no modelo semântico antes de usá-la no Portal.

## Validação da leitura automática (21/12/2026)

Na prévia da branch `feat/rls-user-first`, a cópia publicada `PBI_DASH_DEMO_KN_RLS_TESTE` foi cadastrada temporariamente no Portal como dashboard inativo. A sincronização leu do modelo semântico as funções `TodosOsDados`, `SomenteCDSudeste` e `PortalAcesso`. As três apareceram no seletor do cadastro de usuário; ao selecionar `PortalAcesso`, os campos **Turnos** e **CDs** apareceram. A edição foi fechada sem salvar, portanto nenhuma permissão de usuário foi alterada. O dashboard temporário foi removido após confirmar que não havia atribuições; a exclusão foi registrada na auditoria.

O sincronizador ainda mostrou um aviso referente a outro dashboard chamado `teste`. Uma consulta somente de leitura confirmou que o relatório existe, mas o modelo semântico referenciado por ele não consta na lista do workspace e a consulta direta ao modelo respondeu `404`. A configuração anterior do dashboard foi preservada. Os testes automatizados de acesso RLS, filtros combinados, metadados e negações passaram. A persistência da nova interface foi validada com emuladores no ensaio abaixo; os testes anteriores de dados reais também estão descritos abaixo.

## Validação da gravação pela interface (21/12/2026)

O Portal foi aberto em `localhost:3107` com Firebase Auth e Firestore emulados no projeto fictício `demo-datamat-rls-ui`. Foram criados apenas no emulador um master admin, um usuário comum e um dashboard inativo com as três funções RLS da cópia.

Pela interface de **Administração > Usuários**, a função `PortalAcesso` foi salva com `Manhã, Tarde` e `CD Sudeste`. Ao reabrir o usuário, o seletor e os dois campos mantiveram os valores; a leitura direta do Firestore emulado confirmou `turnos: ["Manhã", "Tarde"]` e `unidades: ["CD Sudeste"]`. Em seguida, a função foi trocada para `SomenteCDSudeste`: o valor persistiu e os filtros dinâmicos anteriores foram removidos. Por fim, **Sem acesso aos dados** foi salvo e reaberto; não restou função nem filtro para o dashboard. Nenhuma conta ou dashboard do Firebase real foi alterado. O código e os arquivos temporários de conexão aos emuladores foram removidos após o ensaio.

O arquivo de prova de conceito está em `outputs/powerbi-rls-poc/PBI_DASH_DEMO_KN_RLS_TESTE.pbip`, fora do repositório do Portal. A função foi publicada apenas no modelo semântico da cópia de teste; o relatório original não foi alterado.

## Validação da cópia publicada

O relatório incorporado foi testado com tokens reais. Na página Overview, o indicador **Pacotes expedidos** retornou 180.647 com acesso total, 75.495 com apenas Manhã, 112.243 com apenas CD Sudeste e 46.669 com Manhã + CD Sudeste. Um turno inexistente não retornou valor. As quatro páginas continuaram acessíveis; RLS restringe dados, não páginas.

O Portal local, usando Firebase Auth e Firestore emulados, salvou o modo dinâmico e os filtros por usuário. Sem filtros, o dashboard saiu do catálogo e a rota de incorporação respondeu `403`; com Manhã + CD Sudeste, ambos responderam normalmente; ao retirar os filtros na mesma sessão, a rota voltou a responder `403`.

## Para habilitar em outro relatório

1. Crie a função `PortalAcesso` no **modelo semântico** desse relatório, adaptando as tabelas, colunas e relações. Confirme que as duas dimensões filtram todos os fatos que precisam de proteção.
2. Publique o modelo e o relatório no workspace usado pela empresa. Teste a função com tokens reais para acesso total, acesso limitado e acesso sem correspondência.
3. Cadastre o `ReportId` no Portal, atualize as funções em **Administração > Usuários** e selecione `PortalAcesso` no usuário. Atribua ambos os valores a cada usuário autorizado.
4. Verifique o resultado em todas as páginas e nos principais visuais com contas de acesso total e limitado. A mudança de configuração em produção deve vir depois da publicação e dos testes do modelo.
