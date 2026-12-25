# Leitura local de cabeçalho CSV/TXT

Esta etapa observa somente os nomes na primeira linha de um arquivo CSV ou TXT autorizado. Não executa job, não grava STG ou DW, não consulta Google e não lê linhas de dados. O resultado é uma observação parcial (`complete: false`); a presença de um cabeçalho não comprova valores nas linhas seguintes.

`GET /api/pipelines/local-file-source?tenantId=...` responde `{enabled,localOnly:true}`. `POST /api/pipelines/local-file-source` recebe o rascunho normalizado `{tenantId,kind:"source",name,config}` com `config.type="file"` e devolve `{observation}`. O corpo não aceita caminho de arquivo. As duas rotas exigem sessão `master_admin`. POST exige mesma origem. A rota só funciona em desenvolvimento local, com limite de 4 KiB no corpo, 10 segundos para o worker e 16 KiB na saída.

Para habilitar explicitamente no Portal local, configure `PIPELINE_LOCAL_FILE_HEADER_ENABLED=yes`, `PIPELINE_LOCAL_FILE_ROOT` como diretório absoluto, `PIPELINE_LOCAL_FILE_PYTHON` como interpretador Python absoluto e `PIPELINE_LOCAL_FILE_SOURCES` como JSON com até 50 entradas. Cada entrada deve conter exatamente `tenantId`, `sourceName`, `connectionRef`, `objectRef`, `fileRef`, `relativePath` e `delimiter`. Exemplo sintético:

```json
[{"tenantId":"TEST","sourceName":"Metas CSV","connectionRef":"Arquivo local","objectRef":"Metas","fileRef":"metas","relativePath":"tenant/metas.csv","delimiter":";"}]
```

O servidor compara todos os aliases do rascunho com a entrada autorizada antes de abrir o arquivo. O worker rejeita caminhos fora da raiz, symlinks, extensões diferentes de CSV/TXT e cabeçalhos grandes ou malformados. A rota devolve somente nomes de campos, tipo de fonte, tenant, nome da fonte, evidência e horário; nunca devolve o caminho do arquivo ou linhas de dados. Nenhuma variável deve apontar para `_PY` sem uma decisão explícita de configuração local.

Testes: `python -m unittest discover -s tools/pipelines-agent/tests -p test_source_header_probe.py -q` e `node --experimental-strip-types --loader ./scripts/resolve-ts-loader.mjs scripts/test-pipeline-local-file-source.mjs`.
