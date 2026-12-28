# Leitura local de jobs API

Esta rota é uma amostra operacional de leitura. Ela **não executa carga integral**, não escreve em STG/DW, não roda procedures, não exporta arquivos e não atualiza o Power BI. Usa o worker API existente (`local_api_preview.py`) com no máximo 20 linhas e 25 requisições por job. O modo `preflight` faz apenas um teste de conectividade GET; não comprova o mapping. O modo `run` extrai e transforma a amostra em memória, com banco sentinela que bloqueia acesso.

Disponível somente em `NODE_ENV=development`, em `localhost`, para `master_admin`, quando `PIPELINE_LOCAL_PREVIEW_ENABLED=yes` e as allowlists `PIPELINE_LOCAL_PREVIEW_TENANTS`, `PIPELINE_LOCAL_PREVIEW_ALLOWED_JOBS`, `PIPELINE_PREVIEW_ALLOWED_HOSTS` e `PIPELINE_LOCAL_PREVIEW_ROOT` estiverem configuradas. O POST exige mesma origem. O worker lê a configuração existente no `_PY`, sem modificá-la.

Inicie a prévia com `npm run dev:pipelines`, que restringe o servidor a `127.0.0.1:3200`. A verificação do nome do host na rota, sozinha, não substitui essa restrição de rede.

## Contrato

- `GET /api/pipelines/local-extract?tenantId=T`: capability `{enabled, allowedJobs, localOnly, maxRows:20, coverage:"api_sample_only"}`.
- `GET /api/pipelines/local-extract?tenantId=T&flowId=F`: plano estático `{enabled,jobs,skippedSteps,localOnly,coverage}`; faz inspeção local dos jobs elegíveis, sem GET na API de origem. A interface apresenta esse resumo antes de testar a conexão.
- `POST /api/pipelines/local-extract`: `{tenantId, target:{type:"job",jobName}|{type:"flow",flowId}, operation:"preflight"|"run", rows:1..20}`. Retorna `202 {runId,state,coverage}`.
- `GET /api/pipelines/local-extract/{runId}?tenantId=T`: estado e eventos por job, sem valores de células. `job_finished` inclui contagem de linhas, tempos medidos e pré-validação de campos quando observada.
- `POST /api/pipelines/local-extract/{runId}` com `{tenantId}`: solicita cancelamento; o estado só passa a `cancelled` depois de o worker terminar.

Os eventos têm `seq`, `at`, `type`, `jobName?`, `rowCount?`, `timingsMs?`, `sourcePrevalidation?` e `errorCode?`. A interface deve calcular apenas o tempo decorrido desde `job_started`; os tempos de extração/mapping chegam após `job_finished`. Não há percentual estimado.

Flows são rascunhos persistidos no Portal. A rota planeja até 30 nós de job. Resolve `jobRef` explícito ou o nome **exato e único** do nó, sempre limitado à allowlist local. Só planeja nós ligados a uma fonte API. Jobs sem vínculo permitido, de origem não API ou de modos incompatíveis aparecem em `skippedSteps`; nenhum deles é executado. Se não restar job elegível, a rota responde 422. A inspeção estática verifica todos os jobs **planejados** antes do primeiro GET e recusa o plano se algum for incompatível. STG, DW, gateway e alertas também aparecem em `skippedSteps` e não são executados. O número de jobs aptos depende da allowlist e do rascunho atual, e aparece no plano antes da leitura. Mesmo quando todos os jobs API planejados terminam, o estado terminal é `partial` se houver `skippedSteps`; um job isolado concluído permanece `succeeded`. Orçamento esgotado com jobs pendentes continua `failed` com `BUDGET_EXCEEDED`. Registros antigos de flows concluídos com etapas ignoradas também são apresentados como `partial` ao carregar o diário.

O worker preserva códigos sanitizados de HTTP mesmo quando o `_PY` encapsula a falha de extração: 401, 403, 404, 429, outros 4xx, 5xx e falha de rede. Não envia corpo da resposta ou credencial ao Portal. Um GET de teste seguido imediatamente de amostra pode alcançar o limite da API; nesse caso o código `UPSTREAM_RATE_LIMITED` orienta aguardar antes de repetir. A prévia não repete automaticamente essa chamada.

O teste de conexão é opcional: `run` verifica conexão e mapping numa única leitura limitada. Para um flow, a interface mostra o plano estático antes de habilitar a amostra. O teste separado de conexões do flow pede confirmação e informa quantos GETs serão feitos para não surpreender com consumo de cota.

Cada worker de job recebe um teto de 25 GETs. Uma execução manual de flow compartilha um orçamento de 75 GETs entre seus jobs API, inclusive `parent_sync`; o runner passa ao próximo worker apenas a quota restante. O worker informa `requestsUsed`, validado pelo Portal e registrado por job concluído. Quando a quota acaba com jobs pendentes, o runner não inicia o próximo job e encerra a leitura como falha `BUDGET_EXCEEDED`, preservando os eventos concluídos. Um job isolado continua limitado a 25 GETs. Probe e amostra são execuções separadas e cada uma pode consumir sua própria cota; a UI informa isso antes da confirmação. Em caso de falha dentro de um job, não há contagem confiável daquele job no diário, por isso a UI apresenta apenas o subtotal confirmado dos jobs concluídos.

A grade de prévia avisa se alguma célula amostrada contém o caractere de substituição `�`, que pode indicar perda de codificação na origem ou no processamento. A prévia não reescreve esses valores; a origem deve ser conferida antes de carregar dados no banco.

O diário `.local-pipeline-extract/runs.json` é local e ignorado pelo Git. Guarda somente metadados, estados e eventos; não guarda linhas de dados, tokens ou saída bruta do worker. Após reinício do processo, uma leitura que estava ativa fica `unknown`, sem repetição automática. O limite é de 50 leituras e 96 eventos por leitura, suficiente para registrar início e fim dos 30 jobs permitidos. A API é para o Portal local e não deve ser habilitada na Vercel.
