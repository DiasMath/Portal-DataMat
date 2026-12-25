# Cabeçalho de planilha Google nativa no Drive

O formulário de fonte `google_drive` pode ler explicitamente somente a primeira linha de uma planilha Google nativa, sem executar ETL ou consultar linhas de dados. O navegador envia apenas `tenantId` e `sourceName` à rota `/api/pipelines/local-drive-source`; ID do arquivo, faixa e credencial ficam em uma allowlist local, fora do Git. A rota exige `master_admin`, mesma origem, host localhost, opt-in, corpo limitado e uma leitura por cliente de cada vez. Em produção, a capacidade fica desabilitada.

Configure `PIPELINE_LOCAL_DRIVE_HEADER_ENABLED=yes`, `PIPELINE_LOCAL_PREVIEW_ROOT` apontando para a cópia local do `_PY` e `PIPELINE_LOCAL_DRIVE_HEADER_ALLOWLIST` no ambiente local ignorado pelo Git. Exemplo de formato com identificadores fictícios:

```json
{
  "CLIENTE_DEMO": {
    "Fonte Exemplo": {
      "connectionRef": "Google",
      "objectRef": "Planilha Exemplo",
      "googleFileRef": "arquivo_exemplo",
      "spreadsheetId": "ID_DA_PLANILHA_NATIVA",
      "sheetRange": "Dados!A:D",
      "credentialRef": ".secrets/google_credentials.json"
    }
  }
}
```

A conta de serviço local em `_PY/.secrets/google_credentials.json` precisa ter acesso à planilha. Ela é separada do OAuth `drive.appdata` usado pelo SQL Workbench. O worker usa `drive.metadata.readonly` para pedir apenas `id,mimeType`, rejeita arquivos que não sejam `application/vnd.google-apps.spreadsheet` e usa `spreadsheets.readonly` para consultar somente a linha 1 de no máximo 50 colunas. Não faz download binário, exportação, escrita no Drive, STG ou DW. Falhas devolvem mensagens sanitizadas, sem expor ID, token ou resposta bruta.

Uma leitura bem-sucedida retorna `drive_header`, `complete:false` e apenas nomes de campos. A validação geral usa esses nomes como observação parcial por até 15 minutos somente quando houver um único rascunho salvo que corresponda exatamente a cliente, fonte e aliases da allowlist. O cache também é vinculado a ID/revisão/configuração do rascunho, raiz, entrada autorizada e versão local do arquivo de credencial. Editar qualquer vínculo ou reler com falha elimina a evidência usada na validação, inclusive após perda de acesso ao arquivo. Um cabeçalho observado não comprova linhas de dados, mapping completo ou execução do job.

Verificações locais: `node --experimental-strip-types --loader ./scripts/resolve-ts-loader.mjs --test scripts/test-pipeline-local-drive-source.mjs` e `python -m unittest discover -s tools/pipelines-agent/tests -p 'test_local_drive_header.py'`. Esses testes usam respostas falsas e arquivos temporários. Não há fonte Drive allowlisted para LOJAJUNTOS neste ambiente; nenhuma leitura Google real foi feita.
