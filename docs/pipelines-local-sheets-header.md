# Cabeçalho local do Google Sheets

O leitor local consulta somente a **primeira linha** de uma planilha Google explicitamente autorizada. O job e a autenticação são lidos como sintaxe do `jobs.py`; esse arquivo não é importado nem executado. O adaptador normal do `_PY` não é chamado, pois ele pode ler a faixa inteira e exportar CSV.

Para LOJAJUNTOS, o job de Metas Vendedor usa uma service account referenciada por `.secrets/google_credentials.json` e a faixa `MetaVendedor!A:D`. O leitor deriva apenas `MetaVendedor!A1:D1`. A [API oficial `spreadsheets.values.get`](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/get) aceita faixa A1 e o escopo `spreadsheets.readonly`; o worker usa apenas esse escopo, o host fixo `sheets.googleapis.com` e o token URI fixo `oauth2.googleapis.com`. Usa [`valueRenderOption=FORMULA`](https://developers.google.com/workspace/sheets/api/reference/rest/v4/ValueRenderOption) para não calcular fórmulas no cabeçalho e rejeita qualquer célula de cabeçalho que seja fórmula.

O recurso só é habilitado em `NODE_ENV=development`, localhost, para `master_admin`, com `PIPELINE_LOCAL_SHEETS_ENABLED=yes` e `PIPELINE_LOCAL_PREVIEW_ROOT` apontando para o checkout local. A variável `PIPELINE_LOCAL_SHEETS_ALLOWLIST` vincula tenant, nome da fonte, job, ID da planilha, faixa e referência da credencial. Seu valor deve ficar somente no ambiente local, sem entrar no Git:

```json
{"LOJAJUNTOS":{"Fonte Carga STG File Metas Vendedor":{"jobName":"Carga STG File Metas Vendedor","spreadsheetId":"ID_EXATO_DO_JOB","sheetRange":"MetaVendedor!A:D","credentialRef":".secrets/google_credentials.json"}}}
```

O worker compara os quatro valores com o job estático antes de ler a credencial. A credencial deve estar no diretório `.secrets` do checkout, sem symlink; seu `token_uri` deve ser o oficial. A resposta não contém ID da planilha, caminho da credencial, token ou valores de dados. Ela contém apenas campos do cabeçalho, campos do mapping ausentes e horário da observação. Uma observação de cabeçalho tem `complete:false` e não prova que linhas posteriores são válidas.

## API local

- `GET /api/pipelines/local-sheets-source?tenantId=T`: `{enabled, sourceNames, localOnly:true}`.
- `POST /api/pipelines/local-sheets-source`: `{tenantId,sourceName}`. Exige mesma origem e devolve `{schemaVersion,tenantId,sourceName,sourceType:"google_sheets",evidence:"sheets_header",capturedAt,fields,missingSource,mappingState,complete:false}`.

Em 24/12/2026, a chamada real à planilha LOJAJUNTOS leu apenas o cabeçalho `Carimbo de data/hora`, `Data`, `Vendedor`, `Meta`. Os três campos do mapping local foram encontrados; a barra em `data/hora` exigiu ampliar a validação de nomes de coluna. O mesmo resultado apareceu no formulário autenticado do Portal local, que foi fechado sem salvar. Os testes falsos verificam que a faixa solicitada é apenas `A1:D1`, que uma segunda linha é recusada e que mudanças no ID/faixa/credencial falham antes da rede. A observação não confirma valores, tipos ou todas as linhas e ainda não alimenta a validação geral dos rascunhos.
