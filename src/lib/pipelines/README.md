# Normalização do snapshot de logs

`normalizePipelineSnapshot` recebe JSON da ponte Python (`schemaVersion: 1`, `source: tenant_log`) e cria uma projeção segura para a UI. Não lê arquivos, não consulta Firestore e não publica dados.

| Parser Python | Portal |
| --- | --- |
| `runs[].status = observed` | `unknown`: um limite de run observado não confirma sucesso do ETL. |
| `runs[].status = unconfirmed` | `unknown`, com evidência ambígua: término/resultado não confirmado. |
| `runs[].status = failed/running` | `failed/running`. |
| `jobs[].status = succeeded` + `confidence = log_observed` | `success`, com evidência `log_observed`; ainda não é confirmação pelo banco. |
| `jobs[].status = succeeded` + `confidence = ambiguous` | `unknown`; associação incerta não vira sucesso. |
| `durationSeconds` + `durationBasis = measured/failure_logged` | `totalSeconds` com `confidence = measured`. |
| `durationSeconds` + `durationBasis = log_timestamps` | `totalSeconds` com `confidence = derived`. |
| `extractionSeconds` | `extractSeconds`, sem arredondamento adicional. |
| `stages[].basis = measured/log_timestamps` | Mantida em `stages[]`, para distinguir cronômetro de intervalo entre logs. |

O parser não fornece IDs; o normalizador gera IDs locais determinísticos a partir de tenant, início da run e posição. Eles servem para renderização do snapshot e **não** devem ser usados como chave durável de comando, execução ou banco. Os horários do parser não têm fuso explícito; são preservados como emitidos. A ponte deverá acrescentar fuso e `runId` próprio quando os eventos operacionais forem persistidos.

O normalizador rejeita schema, tenant, datas, durações, contagens e estados inválidos; limita tamanho de arrays. Sua saída contém apenas campos permitidos, sem mensagens brutas, URLs ou parâmetros extraídos do log. Teste: `node --experimental-strip-types --test scripts/test-pipeline-snapshot.mjs`.

## Ingestão inicial

`POST /api/pipelines/agent/snapshot` está desabilitado sem `PIPELINE_AGENT_KEY` (mínimo 32 caracteres) e `PIPELINE_AGENT_TENANTS` (lista separada por vírgula). A ponte envia `Authorization: Bearer <chave>` e `Content-Type: application/json`, por HTTPS. O endpoint limita o corpo a 512 KiB, valida o JSON pelo normalizador e permite apenas tenants configurados. Guarda em `pipelineAgentSnapshots/<tenantId>` somente o último run normalizado, métricas e horário de recebimento; nenhum log bruto, URL de API, payload de linha ou credencial.

`GET /api/pipelines/overview` exige sessão `master_admin`. Sem ponte configurada, retorna `mode: demo, simulated: true`; com snapshot recente (menos de cinco minutos), `mode: live`; caso contrário, `mode: unavailable` e ponte offline. O estado `observed` do log permanece `unknown` na UI até haver reconciliação com resultado agregado. O observer externo é one-shot nesta fase; agendamento, rotação de chave e operação contínua ainda precisam de validação antes do uso em produção.

A gravação usa transação: se o POST chegar com run mais antiga, ou com o mesmo início e menos linhas lidas, mantém o último run armazenado e atualiza apenas o heartbeat. `linesRead` não é contador global entre rotações; essa regra é apenas uma proteção contra snapshots atrasados da mesma execução.
