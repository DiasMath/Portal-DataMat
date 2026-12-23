# Normalização do snapshot de logs

`normalizePipelineSnapshot` recebe JSON da ponte Python (`schemaVersion: 1`, `source: tenant_log`) e cria uma projeção segura para a UI. Não lê arquivos, não consulta Firestore e não publica dados.

| Parser Python | Portal |
| --- | --- |
| `runs[].status = observed` | `unknown`: um limite de run observado não confirma sucesso do ETL. |
| `runs[].status = unconfirmed` | `unknown`, com evidência ambígua: término/resultado não confirmado. |
| `runs[].status = failed` | `failed`, conforme falha registrada no log. |
| `runs[].status = running` | `unknown`: linha de início sem evidência independente não comprova processo ainda ativo. |
| `jobs[].status = running` | `unknown`, com evidência ambígua até a ponte confirmar o processo. |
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

`GET /api/pipelines/overview` exige sessão `master_admin`. Sem ponte configurada, retorna `mode: demo, simulated: true`; com snapshot recente (menos de cinco minutos), `mode: live`; caso contrário, `mode: unavailable` e ponte offline. O estado `observed` do log permanece `unknown` na UI até haver reconciliação com resultado agregado. `observer.py` faz uma leitura única; `monitor.py` já implementa observação contínua com cursor persistido, recuperação de rotação e heartbeat, mas ainda não foi instalado como serviço na máquina da carga.

A gravação usa transação: se o POST chegar com run mais antiga, ou com o mesmo início e menos linhas lidas, mantém o último run armazenado e atualiza apenas o heartbeat. `linesRead` não é contador global entre rotações; essa regra é apenas uma proteção contra snapshots atrasados da mesma execução.

## Rascunhos de flows (sem execução)

Além do flow, `GET/POST /api/pipelines/config-drafts` e `GET/PUT/DELETE /api/pipelines/config-drafts/[id]` mantêm rascunhos versionados de tenant, fonte, job e mapping por tenant habilitado em `PIPELINE_DRAFT_TENANTS` (ou `DEMO_ISOLADA`). As escritas exigem `master_admin`, mesma origem e, em PUT/DELETE, `If-Match: "rev-N"`. Cada tenant tem quota de 200 itens. O schema aceita somente nomes, referências lógicas, fuso IANA e pares de campos; URL, caminho, código, SQL e valores de credenciais não pertencem a esses documentos. Auditoria registra somente IDs, tipo e revisão. Esses rascunhos não criam cliente real, conexão, job agendado ou arquivo no `_PY`. Testes: `scripts/test-pipeline-config-draft.mjs` e `scripts/test-pipeline-config-draft-http-emulator.mjs`.

`GET /api/pipelines/flows?tenantId=DEMO_ISOLADA` lista até 50 rascunhos do tenant. `POST /api/pipelines/flows` cria um rascunho e devolve `{flow}` com `ETag: "rev-1"`. `GET /api/pipelines/flows/[flowId]?tenantId=...` devolve `{flow}` e a ETag atual. `PUT` no mesmo caminho exige `If-Match: "rev-N"`; a transação compara a revisão e devolve 409 + `currentRevision` se outro editor salvou primeiro, ou 428 quando o cabeçalho está ausente. Todas as rotas exigem sessão `master_admin`, têm `Cache-Control: private, no-store` e usam Firestore Admin. As regras do cliente terminam em negação geral para `pipelineFlowDrafts`.

Os documentos ficam em `pipelineFlowDrafts/<tenantId>/flows/<flowId>`, com `schemaVersion: 1`, revisão, horários ISO e autoria. Um audit log registra criação e atualização sem copiar a configuração. O tenant `DEMO_ISOLADA` é o único aceito por padrão; `PIPELINE_DRAFT_TENANTS` pode acrescentar tenants de ensaio de modo explícito, sem alterar `PIPELINE_AGENT_TENANTS`. `GET /api/pipelines/flows/tenants` lista apenas esses tenants ao `master_admin`, para o editor trocar de contexto sem aceitar IDs arbitrários. Este armazenamento **não** altera arquivos do `_PY`, agenda jobs nem executa cargas.

O corpo HTTP é limitado a 256 KiB; o schema aceita até 100 nós, 200 ligações e 80 pares por mapping. Configuração aceita apenas campos conhecidos de agenda, fonte, job, mapping, STG, DW, gateway e aviso; valores são referências internas curtas, sem URL, query string ou campos de segredo. O grafo rejeita IDs duplicados, ligações órfãs e ciclos. Agenda aceita apenas `manual` ou `daily`, horário `HH:mm` e fuso IANA válido. Testes: `node --experimental-strip-types --test scripts/test-pipeline-flow-draft.mjs` e `node scripts/test-proxy.mjs`.

## Histórico observado

Cada snapshot aceito pode atualizar até 50 runs recentes, já normalizadas, em `pipelineAgentSnapshots/<tenantId>/runs/<runId>`. O documento pai mantém um digest da projeção: um heartbeat com o mesmo conteúdo atualiza apenas o pai, sem ler as 50 runs nem executar a consulta de retenção. O histórico retém as 200 runs mais recentes por tenant; documentos excedentes são excluídos após ingestão de conteúdo novo. Uma limpeza que falhar fica pendente para a próxima chamada. O ID `log-<sha256>` deriva de tenant e instante de início e serve **somente para leitura**; não identifica uma execução comandável do `_PY`. Se duas runs tiverem o mesmo instante de início, ambas ficam fora do histórico porque a origem ainda não fornece uma identidade confiável. O overview devolve `ambiguousRunCount` como quantidade de **horários de início distintos** que ficaram ambíguos, inclusive quando o histórico está vazio. A última run no documento pai usa o mesmo ID; evidência nova não regride `failed` ou uma run concluída para `unknown`.

Se uma run já foi guardada e um snapshot posterior revela outro início no mesmo instante, o documento histórico recebe `ambiguous: true`. A evidência anterior, inclusive uma verificação do ExecutionLogger, permanece guardada para auditoria; a lista e o detalhe deixam de apresentar a run como inequívoca, o overview retira essa run de `lastRun` e a rota de reconciliação recusa novos vínculos. A quarentena é estável entre heartbeats e novas leituras do log; não há promoção automática de volta para uma identidade única.

`GET /api/pipelines/runs?tenantId=...&limit=20&cursor=...` devolve `{tenantId,runs,nextCursor}` com paginação de até 50 itens. `GET /api/pipelines/runs/[runId]?tenantId=...` devolve `{run}` com jobs e etapas saneadas. As duas rotas exigem `master_admin`, validam o tenant contra `PIPELINE_AGENT_TENANTS` e não usam cache. Uma linha de início no log não prova que a carga esteja em andamento; runs observadas ou não confirmadas continuam com estado `unknown` até uma confirmação independente. Testes: `node --experimental-strip-types --test scripts/test-pipeline-run-history.mjs`; `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/test-pipeline-run-history-emulator.mjs` valida paginação e retenção em ambiente local isolado.

## Fila de comandos sintéticos

A tela `/pipelines/manual` e `POST /api/pipelines/commands` ficam desabilitados sem `PIPELINE_COMMANDS_MODE=synthetic`. O acesso humano exige sessão `master_admin`; escrita exige mesma origem, JSON fechado, tenant em `PIPELINE_COMMAND_TENANTS`, `Idempotency-Key` e chave de agente por tenant em `PIPELINE_COMMAND_AGENT_KEYS`. `PIPELINE_COMMAND_ALLOWED_JOBS` limita jobs nomeados. O servidor não recebe caminho de script, comando de shell, URL ou credencial por formulário.

A fila usa `pipelineCommandQueues/<tenantId>` com um comando ativo por tenant, lease do agente, auditoria e transições fechadas. `queued` expirado libera o slot; `claimed`/`started` com resultado incerto ficam bloqueados para revisão. `rejected` encerra somente uma recusa anterior à execução. `finished` com `synthetic_exit_0` indica que **um processo falso de teste** terminou; nunca confirma ETL, STG, DW ou refresh Power BI.

O agente local `queue_bridge.py --once` aceita apenas projeto Python sintético marcado fora do `_PY`, com ledger SQLite local, allowlist e marcador de janela noturna. A execução real é bloqueada em código. A tela mostra impacto futuro de cada modo, histórico recente, estado incerto e confirmação personalizada antes do POST. Não há serviço de fila instalado, execução periódica ou publicação de configurações no `_PY`.

Testes: `node --experimental-strip-types scripts/test-pipeline-command-protocol.mjs`, `node scripts/test-proxy.mjs` e, dentro de `tools/pipelines-agent`, `python -m unittest discover -s tests -v`. `scripts/test-pipeline-command-http-emulator.mjs` exercita autenticação por tenant, claim, lease, estados e expiração contra Next e Firestore Emulator locais nas portas 3499/8092. Para este último, defina `FIRESTORE_EMULATOR_HOST=127.0.0.1:8092`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID` e as variáveis sintéticas acima, e inicie os dois serviços no mesmo ambiente isolado.

## Inventário local sanitizado

`GET /api/pipelines/coverage?tenantId=...` cruza os nomes de jobs do inventário com o último run observado no snapshot, somente para tenants presentes tanto em `PIPELINE_INVENTORY_TENANTS` quanto em `PIPELINE_AGENT_TENANTS`. A rota exige `master_admin` e devolve `unknown`, `no_snapshot`, `available` ou `ambiguous`, contagens e nomes **apenas dos jobs catalogados**. Jobs vistos no log mas ausentes do catálogo entram apenas em `unlistedObserved`, sem expor seus nomes. `not_observed` significa somente ausência naquele snapshot, não falha do ETL; quando não há run inequívoca, os jobs ficam `unknown`. Nenhum horário de início do log é usado para afirmar recência. Testes: `scripts/test-pipeline-coverage.mjs` e o caso de cobertura em `scripts/test-pipeline-inventory-http-emulator.mjs` com `PIPELINE_AGENT_TENANTS` configurado no Emulator.

`GET /api/pipelines/health` lista a interseção dessas allowlists para `master_admin`; com `?tenantId=...`, devolve heartbeat, frescor da última run, estado ETL confirmado pelo ExecutionLogger quando houver, cobertura de durações por job/etapa e até cinco jobs lentos do catálogo. O heartbeat usa `receivedAt` gravado pelo Portal (fresco abaixo de cinco minutos). O frescor da run usa limite indicativo de 36 horas **somente** quando `startedAt` contém `Z` ou offset; os snapshots atuais do `_PY` não fornecem offset, logo esse indicador será `unknown` até existir uma origem inequívoca. Não é um diagnóstico de falha da agenda ou do ETL. Teste puro: `node --experimental-strip-types --loader ./scripts/resolve-ts-loader.mjs scripts/test-pipeline-health.mjs`.

`POST /api/pipelines/agent/inventory?tenantId=...` aceita somente `source: local_inventory_readonly`, chave Bearer dedicada por tenant em `PIPELINE_INVENTORY_AGENT_KEYS` (JSON) e tenant na allowlist `PIPELINE_INVENTORY_TENANTS`. Sem essas variáveis, a ponte não recebe inventário. O body tem limite de 128 KiB e schema fechado: até 200 jobs, 200 mappings e 200 nomes de campos por mapping; caminhos, URLs, código Python, SQL, valores de configuração e credenciais são recusados. A transação ignora replay idêntico e recusa captura mais antiga ou conflitante. Os metadados saneados ficam em `pipelineInventories/<tenantId>`; nenhuma configuração do `_PY` é alterada.

`GET /api/pipelines/inventory` exige `master_admin` e lista os tenants permitidos para preencher o seletor da tela; com `?tenantId=...`, aplica a mesma allowlist e devolve `available`, `stale` após 24 horas, ou `unavailable`, com horário de captura e listas de jobs/mappings. A leitura é `no-store`; a regra geral do Firestore impede acesso direto do navegador. Testes: `scripts/test-pipeline-inventory.mjs` e `scripts/test-pipeline-inventory-http-emulator.mjs` com Auth e Firestore Emulators locais.

## Simulação isolada do canvas

`POST /api/pipelines/demo/runs` executa apenas o grafo sintético de um rascunho salvo em `DEMO_ISOLADA`. Exige sessão `master_admin`, mesma origem, JSON de até 4 KiB, `Idempotency-Key` UUID e cenário fechado. O motor não chama `_PY`, banco, Power BI nem Telegram. Ele valida direção e conexão entre nós, produz tempos e contagens determinísticos por revisão do flow e deixa falhas e nós ignorados explícitos. `GET /api/pipelines/demo/runs?tenantId=DEMO_ISOLADA&flowId=<id>&limit=50` filtra o flow no Firestore antes do limite; a rota de detalhe lê apenas a coleção de simulações, separada das execuções reais.

O histórico retém as 200 simulações mais recentes. A repetição segura da mesma `Idempotency-Key` vale **enquanto o documento daquela execução estiver retido**; após a exclusão por retenção, a mesma chave pode criar nova simulação. O cliente deve gerar uma chave nova para cada intenção de execução e nunca usá-la como identidade permanente. Testes: `node --experimental-strip-types scripts/test-pipeline-demo-simulation.mjs` e, com Auth/Firestore Emulators locais, `scripts/test-pipeline-demo-http-emulator.mjs`.

## Reconciliação ETL e gateway

`POST /api/pipelines/agent/reconciliation?tenantId=...` recebe somente o resultado saneado do adaptador MySQL de leitura (`source: execution_logger_readonly`, `match: matched`). A rota exige chave Bearer exclusiva do tenant em `PIPELINE_RECONCILE_AGENT_KEYS`, allowlist `PIPELINE_RECONCILE_TENANTS` e fuso IANA configurado por tenant em `PIPELINE_RECONCILE_TIMEZONES`. A chave não pode ser a `PIPELINE_AGENT_KEY` usada nos snapshots. As três variáveis não têm valor padrão; sem configuração, não há promoção de estados.

O corpo é limitado a 4 KiB e aceita apenas campos conhecidos. O Portal exige `executionId` positivo, horário local do log e do banco na mesma janela de 180 segundos, fuso esperado, uma run observada já gravada com início inequívoco e um único vínculo por `executionId`. A origem `sqlite_fixture`, pareamento desconhecido, horário ambíguo ou término incoerente são rejeitados. O registro confirmado fica em `run.verification`, mantendo ETL e gateway separados, sem mensagem bruta do banco. `run.status` vira `success` ou `failed` apenas para ETL terminal confirmado; `partial` e `unknown` permanecem explicitados na verificação. Falha observada no log não pode virar sucesso apenas por pareamento temporal. Snapshots posteriores não removem a verificação.

Testes puros: `node --experimental-strip-types --test scripts/test-pipeline-reconciliation.mjs`. O teste `scripts/test-pipeline-reconciliation-http-emulator.mjs` exige Next local na porta 3499, Firestore Emulator em 8092, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8092` e `NEXT_PUBLIC_FIREBASE_PROJECT_ID` igual em ambos, além das variáveis de chave e tenant de ensaio. O teste cobre rejeições, replay e heartbeat posterior sem regressão. Nenhum adaptador é instalado automaticamente nem consulta a base real sem configuração opt-in.
