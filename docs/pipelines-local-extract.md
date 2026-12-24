# Leitura local de jobs API

Esta rota é uma amostra operacional de leitura. Ela **não executa carga integral**, não escreve em STG/DW, não roda procedures, não exporta arquivos e não atualiza o Power BI. Usa o worker API existente (`local_api_preview.py`) com no máximo 20 linhas e 25 requisições por job. O modo `preflight` faz apenas um teste de conectividade GET; não comprova o mapping. O modo `run` extrai e transforma a amostra em memória, com banco sentinela que bloqueia acesso.

Disponível somente em `NODE_ENV=development`, em `localhost`, para `master_admin`, quando `PIPELINE_LOCAL_PREVIEW_ENABLED=yes` e as allowlists `PIPELINE_LOCAL_PREVIEW_TENANTS`, `PIPELINE_LOCAL_PREVIEW_ALLOWED_JOBS`, `PIPELINE_PREVIEW_ALLOWED_HOSTS` e `PIPELINE_LOCAL_PREVIEW_ROOT` estiverem configuradas. O POST exige mesma origem. O worker lê a configuração existente no `_PY`, sem modificá-la.

Inicie a prévia com `npm run dev:pipelines`, que restringe o servidor a `127.0.0.1:3200`. A verificação do nome do host na rota, sozinha, não substitui essa restrição de rede.

## Contrato

- `GET /api/pipelines/local-extract?tenantId=T`: capability `{enabled, allowedJobs, localOnly, maxRows:20, coverage:"api_sample_only"}`.
- `POST /api/pipelines/local-extract`: `{tenantId, target:{type:"job",jobName}|{type:"flow",flowId}, operation:"preflight"|"run", rows:1..20}`. Retorna `202 {runId,state,coverage}`.
- `GET /api/pipelines/local-extract/{runId}?tenantId=T`: estado e eventos por job, sem valores de células. `job_finished` inclui contagem de linhas, tempos medidos e pré-validação de campos quando observada.
- `POST /api/pipelines/local-extract/{runId}` com `{tenantId}`: solicita cancelamento; o estado só passa a `cancelled` depois de o worker terminar.

Os eventos têm `seq`, `at`, `type`, `jobName?`, `rowCount?`, `timingsMs?`, `sourcePrevalidation?` e `errorCode?`. A interface deve calcular apenas o tempo decorrido desde `job_started`; os tempos de extração/mapping chegam após `job_finished`. Não há percentual estimado.

Flows são rascunhos persistidos no Portal. A rota planeja até 30 jobs de fontes API com `jobRef` autorizado e inspeciona todos antes do primeiro GET. Etapas STG, DW, gateway e alertas constam em `skippedSteps` e não são executadas. Jobs `parent_sync`, Google Sheets, arquivos e banco são recusados com 422 antes de iniciar o flow. Na inspeção local de LOJAJUNTOS, 23 dos 26 jobs são compatíveis; dois usam `parent_sync` e um usa Google Sheets. Por isso o flow completo desse tenant permanece bloqueado nesta versão.

O diário `.local-pipeline-extract/runs.json` é local e ignorado pelo Git. Guarda somente metadados, estados e eventos; não guarda linhas de dados, tokens ou saída bruta do worker. Após reinício do processo, uma leitura que estava ativa fica `unknown`, sem repetição automática. O limite é de 50 leituras e 96 eventos por leitura, suficiente para registrar início e fim dos 30 jobs permitidos. A API é para o Portal local e não deve ser habilitada na Vercel.
