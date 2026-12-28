# Metadados de colunas da fonte SQL

O leitor `local_sql_source_metadata.py` consulta somente `information_schema.COLUMNS` para **uma tabela base explicitamente autorizada**. Reutiliza o leitor `mysql_schema.read_schema`, que usa parâmetros, transação `READ ONLY`, limites de tempo e de tamanho, rollback e fechamento da conexão. Não aceita SQL arbitrário, não consulta valores de linhas e não executa o `_PY`.

Entrada: um rascunho `source` do Portal com `type: "database"`, `connectionRef` e `objectRef: "schema.table"`. Fontes com `queryRef` são bloqueadas porque os campos de uma consulta livre exigem um contrato específico. A allowlist local `PIPELINE_SQL_SOURCE_ALLOWLIST` vincula exatamente tenant, nome da fonte, conexão e tabela. Exemplo sem credenciais:

```json
{"DEMO":{"Pedidos SQL":{"connectionRef":"OLTP_RO","table":"oltp.pedidos"}}}
```

O worker exige `--connect` e uma conta MySQL dedicada **somente leitura** via `PIPELINE_SQL_SOURCE_RO_HOST`, `PIPELINE_SQL_SOURCE_RO_PORT`, `PIPELINE_SQL_SOURCE_RO_USER`, `PIPELINE_SQL_SOURCE_RO_PASSWORD` e, fora de loopback, `PIPELINE_SQL_SOURCE_RO_SSL_CA`. O Portal também exige `NODE_ENV=development` e `PIPELINE_SQL_SOURCE_METADATA_ENABLED=yes` para configurar o leitor. Não há fallback para a conta de escrita do `_PY`.

A saída contém apenas nomes, tipos, nulabilidade e ordem das colunas, associados ao `connectionRef` e à tabela. O backend normaliza essa resposta como observação `sql_table_metadata`, com `complete:false`; metadados de tabela não provam o resultado de uma query nem que todas as linhas foram lidas.

O endpoint local `/api/pipelines/local-sql-source` exige sessão `master_admin`, mesma origem, host local e opt-in. No formulário de fonte do tipo Banco, o botão **Ler colunas** consulta a tabela autorizada e mostra os campos observados sem salvar o rascunho. A resposta não contém credenciais nem linhas. No ambiente atual, a UI mostra o leitor indisponível porque a conta RO e a allowlist não estão configuradas.

Após uma leitura explícita bem-sucedida, a validação geral pode usar **somente os nomes das colunas** como evidência `observed` por até 15 minutos. Isso exige uma única fonte salva com mesmo tenant, nome e configuração. O cache também vincula ID, revisão, configuração, allowlist e identidade da conta de leitura; edição do rascunho ou rotação da credencial invalida a evidência. O GET de validação não consulta o MySQL. Leitura mal-sucedida ou de formulário ainda não salvo não apaga a observação válida da versão salva. Há uma trava por cliente: a segunda leitura SQL simultânea recebe 409.

Nesta rodada **nenhuma conexão OLTP real foi aberta**. Não há conta SQL somente leitura autorizada nem job `db` no tenant LOJAJUNTOS; os testes usaram um conector fake e verificaram a consulta parametrizada, o rollback e a projeção da observação no mapping. O inventário `pipelineSchemas` existente é de STG/DW e não identifica a conexão OLTP, portanto não foi tratado como metadado da fonte. O formulário local foi conferido no navegador autenticado: sem conta RO, o botão permanece desabilitado e não salva nada.
