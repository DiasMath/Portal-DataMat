# Verificação local efêmera de tabelas STG

O botão do Catálogo consulta somente `information_schema` pela conta MySQL RO. A leitura é explícita, limitada às tabelas STG dos jobs do inventário observado do mesmo cliente. Não lê registros de negócio, não executa o `_PY`, não grava no banco e não envia o snapshot ao Firestore.

Esta função exige `NODE_ENV=development`, Portal em loopback, sessão `master_admin`, mesma origem e opt-in local. Configuração em `.env.local` ignorado pelo Git:

```dotenv
PIPELINE_LOCAL_STG_SCHEMA_ENABLED=yes
PIPELINE_LOCAL_STG_SCHEMAS={"LOJAJUNTOS":"LOJAJUNTOS_STG"}
```

Também são necessários `PIPELINE_LOCAL_PREVIEW_ROOT` e `PIPELINE_SQL_SOURCE_RO_HOST`, `PIPELINE_SQL_SOURCE_RO_PORT`, `PIPELINE_SQL_SOURCE_RO_USER`, `PIPELINE_SQL_SOURCE_RO_PASSWORD` (e CA TLS para host remoto). A chave de schema é um mapa explícito por tenant; o navegador envia apenas o tenant. Não cole senhas na documentação nem configure esses valores no deploy de produção.

O POST valida o inventário salvo, extrai apenas os nomes `stgTable`, recusa nomes inválidos e passa cada `schema.table` exato ao worker `mysql_schema.py`. O worker usa transação somente leitura, limites de 200 tabelas, 3.000 colunas, 128 KiB de resposta e consultas parametrizadas. O Portal impõe 20 segundos, valida novamente o snapshot e guarda em memória por no máximo 15 minutos. Mudanças de inventário, schema mapeado ou credencial tornam a observação anterior inutilizável. Um reinício/HMR pode perder o cache.

A validação de rascunhos usa esse snapshot local apenas enquanto ele está válido. `databaseVerified` continua `false`: a presença de tabelas e colunas não comprova valores, transformações, escrita ou resultado da carga. Se uma tabela do inventário não existir, o worker rejeita o lote inteiro; a UI informa falha sem apresentar observação parcial como sucesso.
