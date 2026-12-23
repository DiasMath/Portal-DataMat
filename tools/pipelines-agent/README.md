# Protótipo de leitura dos logs de Pipelines

Este diretório fica no repositório do Portal e é externo a D:\DATAMAT\_PY. O parser lê logs existentes e cria um snapshot JSON com campos permitidos; não modifica o executor, o Agendador, os logs ou os arquivos de configuração. Snapshots gerados a partir de logs reais contêm nomes de jobs e métricas internas. Por isso os arquivos `snapshot.json` e `sample_snapshot.json` são ignorados pelo Git e não devem ser publicados.

## Rodar

    python -m unittest discover -s tests -v
    python log_parser.py --log 'D:\DATAMAT\_PY\logs\LOJAJUNTOS.log' --tenant LOJAJUNTOS --out sample_snapshot.json --last 1

    python observer.py --log 'D:\DATAMAT\_PY\logs\LOJAJUNTOS.log' --tenant LOJAJUNTOS

Para testar envio contra um Portal local, use `--send --allow-local-http` somente com `PIPELINE_AGENT_URL=http://127.0.0.1:<porta>/api/pipelines/agent/snapshot`. A exceção HTTP aceita apenas loopback e exige a opção explícita; destinos externos continuam exigindo HTTPS.

observer.py é uma execução única. Por padrão ele apenas grava snapshot.json fora de _PY, de forma atômica. Para enviar ao Portal, configurar PIPELINE_AGENT_URL com URL HTTPS terminada em /api/pipelines/agent/snapshot e PIPELINE_AGENT_KEY com segredo de pelo menos 32 caracteres nas variáveis de ambiente locais; executar a mesma CLI com --send. O endpoint do Portal também precisa ter PIPELINE_AGENT_KEY e PIPELINE_AGENT_TENANTS. O segredo não é parâmetro de CLI, não aparece no console e não deve ser guardado no repositório. Não há daemon ou tarefa periódica nesta etapa. Quando autorizado, o observador poderá ser invocado em intervalo controlado, por exemplo 60 segundos.

Em teste local, o observador enviou o snapshot do log preexistente ao Portal em loopback. O Portal gravou 26 jobs saneados no Firestore Emulator. O mesmo teste confirmou HTTP 401 sem sessão na visão geral e HTTP 401 para chave de agente inválida. O armazenamento de produção não foi usado. O script de leitura `scripts/verify-pipeline-emulator.mjs` exige explicitamente um emulador em loopback.

## Contrato do snapshot

runs[].jobs[] tem name, startedAt, finishedAt, status, durationSeconds, durationBasis, extractionSeconds, contagens, attempts, confidence e stages[]. Um estágio tem início, fim, duração e base:

- measured: cronômetro emitido pelo _PY para extração ou total.
- log_timestamps: intervalo entre marcos de log. Esse valor não é um cronômetro próprio da etapa.
- failure_logged: duração informada na falha final.

O snapshot completo usa schemaVersion: 1. O parser reconhece início, extração, normalização, mapping, validação, carga e resultado de jobs. A função read_incremental mantém um cursor por arquivo; o chamador precisa manter a instância do parser ou persistir seu estado entre reinícios. Ela verifica identidade, hash de todo o trecho já consumido e truncamento. Se detectar substituição ou rotação, lança LogResetError **sem consumir novas linhas**. Essa leitura completa para conferir o hash é apropriada ao protótipo, mas deve ser medida antes de definir a frequência de polling em produção. O chamador deverá reconciliar os segmentos rotativos antes de reiniciar a leitura; essa orquestração ainda não está implementada. Uma nova run deixa a anterior sem resumo como unconfirmed, sem inventar horário de conclusão.

## Integração com o Portal

Este JSON é o formato de observação do parser, **não** o modelo TypeScript de apresentação. A camada de ingestão do Portal precisa normalizá-lo antes de renderizar:

| Parser | Modelo de apresentação |
| --- | --- |
| job status succeeded | success |
| run status observed | sucesso só após reconciliação com ExecutionLogger; antes, observado no log |
| run status unconfirmed | resultado não confirmado |
| durationSeconds | totalSeconds |
| startedAt/finishedAt | timestamps do modelo da UI |
| sem IDs | IDs persistidos/atribuídos pela ingestão, nunca pela posição no array |

Não ligar sample_snapshot.json diretamente à UI. O normalizador deve verificar versão do contrato, tenant, duplicação, ordem, limites de tamanho e permissão; deve preservar a origem de cada duração. Os status do parser não substituem confirmação de banco/processo.

## Resultado medido no log atual

Na última execução do arquivo local (22/12/2026), o parser encontrou 26 jobs, 26 tempos totais, 26 tempos de extração, 26 intervalos de carga e 25 intervalos de normalização. O estágio faltante pode ser um caminho de normalização diferente; não deve ser mostrado como zero. Cinco testes com dados fictícios cobrem extração medida versus intervalo derivado, leitura incremental de linha incompleta sem duplicação, falha com duração, run anterior incompleta e recusa de truncamento/substituição.

O trabalho seguinte é correlacionar cada run noturna com o ExecutionLogger, validar jobs em paralelo, persistir cursor/estado com recuperação após reinício e acompanhar rotação de log. Até essa validação, o snapshot é fonte para protótipo visual, não telemetria operacional confirmada.

## Monitor local contínuo (sem executar carga)

`monitor.py` observa o log existente sem invocar `core/main.py` e sem escrever no `_PY`. Ele lê até oito segmentos numerados mais recentes (`LOJAJUNTOS.log.1`, `.2`, etc.) antes do arquivo ativo, preserva o estado sanitizado do parser e o cursor em `monitor_state.json` fora do `_PY`, e retoma após reinício. Uma lacuna na sequência de segmentos bloqueia a reconstrução. Quando o log ativo gira, procura o segmento anterior pelo hash do trecho já consumido, lê a cauda ainda não processada e prossegue no novo arquivo. Truncamento sem arquivo rotacionado correspondente interrompe o monitor; isso exige reconciliação manual, em vez de marcar um resultado inventado.

Exemplo local, somente leitura e snapshot:

    python monitor.py --log 'D:\DATAMAT\_PY\logs\LOJAJUNTOS.log' --tenant LOJAJUNTOS --state '.\monitor_state.json' --out '.\snapshot.json'

Para enviar ao Portal, configure `PIPELINE_AGENT_URL` e `PIPELINE_AGENT_KEY` no ambiente da máquina e acrescente `--send`. HTTP exige `--allow-local-http` e URL de loopback; outros destinos exigem HTTPS. O monitor consulta o arquivo a cada 30 segundos e envia imediatamente quando a run muda; sem mudança, envia heartbeat a cada 120 segundos para atualizar a presença da ponte. Uma falha de rede não avança o horário de último envio, então a próxima leitura tenta novamente. Os arquivos de estado e snapshot contêm nomes de jobs e métricas internas e são ignorados pelo Git. Use caminhos fora do `_PY` para ambos.

O heartbeat comprova apenas que a ponte está ativa, **não** que ETL, procedures ou refresh Power BI terminaram bem. `runs[].status = observed` continua `unknown` no Portal até cruzamento com `tbInfra_LogCargaExecucao`/ExecutionLogger e resultado do refresh. O código não contém credenciais de banco para essa consulta; o contrato de reconciliação ainda precisa de uma leitura limitada por tenant, run e janela de tempo com correspondência inequívoca. Se houver divergência, mantenha `unknown` e exponha a evidência, sem assumir sucesso pelo último log ou código de saída zero.

Teste: `python -m unittest discover -s tests -v` cobre rotação atravessando arquivo, retomada por cursor persistido, heartbeat, tentativa de envio após falha e interrupção em truncamento sem segmento. Leitura real em 22/12/2026: dois segmentos, 99.928 linhas, 9,02 s para reconstrução inicial e 0,05–0,07 s por poll sem novas linhas; a run das 19h ainda aparecia em andamento no log às 21h06. Esses testes não enviaram dados a produção nem executaram carga.

## Planejamento de carga manual, sem execução

`command_plan.py` monta apenas um vetor de argumentos para o `core/main.py` já existente: `validate`, `preview`, `export_excel`, `job_stg`, `procedures_only` e `flow_full`. Ele exige tenant e job vindos de allowlists confiáveis, rejeita combinações de flags e limita preview/export a 1–100.000 linhas. Não recebe caminho de script, interpretador, shell nem flags livres. `writes_database` indica gravação de tabelas de negócio; preview/export não devem gravar STG/DW, mas `may_write_operational_log` explicita que podem escrever erros ou estado no DW/ExecutionLogger. Isso permite testar os formulários e a aprovação de cada modo antes de criar qualquer mecanismo que execute o `_PY`. O executor futuro ainda terá de validar versão publicada, permissões, máquina local, concorrência e confirmação de resultado via ExecutionLogger; código de saída zero não basta. `--update-pbi` fica fora do plano porque altera `Model.bim` e não é refresh do gateway.

## Runner sintético fechado

`local_runner.py` exercita o ciclo de comando com um `core/main.py` falso em uma pasta de teste marcada por `.datamat-synthetic-runner` contendo `DATAMAT_SYNTHETIC_ONLY`. O runner **recusa o checkout `_PY` real e qualquer chamada com `synthetic=False`**. Ele fixa o executável Python, o diretório de trabalho e o script; usa `subprocess` sem shell, ambiente mínimo e descarta stdout/stderr integralmente. Assim nenhuma linha de dados, credencial ou traceback do subprocesso entra no ledger ou em resposta da aplicação.

O ledger SQLite precisa ficar fora da pasta sintética e do `_PY`. `command_id` é único e vinculado ao hash do pedido; repetir o mesmo ID não executa de novo, e reutilizá-lo com outros parâmetros falha. O comando expira em até 15 minutos. Estados: `accepted`, `started`, `finished` e `unknown`. Reinício durante `accepted`/`started`, timeout ou lançamento incerto levam a `unknown` e bloqueiam novos comandos até reconciliação manual. `finished` no teste sintético registra apenas código de saída, **não sucesso do ETL**.

Antes de iniciar, o runner exige observador confiável do processo nightly, janela agendada configurada e ausência de comando não resolvido. Se a observação falha ou a janela está ativa, ele bloqueia. Essa checagem ainda não fornece exclusão forte com o Agendador do Windows; por isso a execução real permanece desabilitada, inclusive `flow_full`. O ledger não deve ser colocado diretamente em pasta sincronizada pelo Drive enquanto o processo roda; faça backup consistente quando parado.

Os testes usam somente um script falso e diretórios temporários. Cobrem idempotência, conflitos de ID, expiração, bloqueios de janela/processo, stdout/stderr descartados, timeout, reinício com comando em voo e recusa de execução real. Comando: `python -m unittest discover -s tests -v`. Nenhum teste executa o `_PY`.

## Reconciliação read-only com ExecutionLogger

`reconcile.py` correlaciona a última run sanitizada do log com linhas de `tbInfra_LogCargaExecucao`. A tabela do `_PY` tem `IdLogExecucao`, `IdCliente`, `DataInicio`, `DataFim`, `StatusExecucao` e `StatusGateway`; a leitura ignora `MensagemRetorno` para não vazar texto de erro ou credenciais. O pareamento exige o mesmo tenant e início dentro de 180 segundos. Zero ou mais de uma linha candidata resulta em `unknown`; nunca escolhe uma linha por proximidade quando há ambiguidade. Horários de log e banco são locais e sem fuso explícito; timestamps com offset são recusados até haver contrato de fuso.

O resultado separa `etl.status` (`success`, `failed`, `partial`, `unknown`) de `gateway.status` (`success`, `failed`, `not_configured`, `unknown`) e traz `executionId` somente quando a identidade é inequívoca. `RUNNING` no banco ou estado terminal sem `DataFim` não confirma sucesso. `StatusGateway=OK` é evidência distinta de `StatusExecucao=OK`; o resultado também sinaliza inconsistência se ETL falhou e gateway consta OK. A função pura `reconcile_snapshot(snapshot, rows)` aceita linhas saneadas vindas de um futuro adaptador local MySQL de consulta somente leitura.

A CLI atual aceita **somente fixture SQLite indicada explicitamente**; não lê configuração de banco do `_PY` e não oferece URL de produção:

    python reconcile.py --snapshot '.\snapshot.json' --fixture-sqlite '.\execution_fixture.sqlite' --tenant LOJAJUNTOS --out '.\reconciled.json'

`observer.py` e `monitor.py` aceitam opcionalmente `--reconcile-fixture-sqlite` junto com `--reconcile-out`. Os dois argumentos devem aparecer juntos. O monitor também aceita `--once` para uma leitura única pelo Agendador. Sem fixture, continuam log-only; mesmo com fixture, `--send` transmite apenas o snapshot de log normalizado, nunca o resultado de teste do SQLite. A reconciliação de teste fica em arquivo separado com `source: "sqlite_fixture"`.

Contrato de saída para uma futura API TypeScript (nenhuma rota de produção o ingere hoje):

```json
{
  "schemaVersion": 1,
  "source": "sqlite_fixture",
  "tenantId": "LOJAJUNTOS",
  "runStartedAt": "2026-12-22T19:00:00.000",
  "match": "matched",
  "reason": null,
  "executionId": 123,
  "dbStartedAt": "2026-12-22T19:00:00",
  "dbFinishedAt": "2026-12-22T20:00:00",
  "etl": { "status": "success", "evidence": "execution_logger" },
  "gateway": { "status": "failed", "evidence": "execution_logger" },
  "inconsistent": false
}
```

`source: "sqlite_fixture"` jamais deve atualizar status real no Portal. O adaptador MySQL futuro, com usuário somente leitura e identidade autenticada do agente, poderá emitir uma fonte distinta (`execution_logger_readonly`) após validar fuso, tenant e `IdLogExecucao`. `match: "unknown"` devolve `executionId: null`, motivo e estados `unknown`, sem escolher entre candidatos ambíguos.

O adaptador SQLite abre a fixture em `mode=ro`, seleciona apenas seis colunas necessárias e limita candidatos. O JSON de saída é atômico e deve ficar fora do `_PY`. Testes por fixture cobrem sucesso, parcial, andamento, ausência de fim, ambiguidade, tenant alheio, janela de tempo, fuso, ETL OK com gateway ERROR e as CLIs integradas sem texto sensível. A integração real ainda exige conta de banco somente leitura, localização da tabela por tenant, fuso definido e teste de correspondência com execuções manuais/automáticas antes de alterar o status no Portal.

## Ponte sintética de comandos

`queue_bridge.py` contém `QueueClient` e `poll_once(client, runner)`. Ele usa chave Bearer **por tenant**, `GET /api/pipelines/agent/commands?tenantId=...`, `POST /[id]/claim` e `POST /[id]/events` com lease obrigatório. O Portal deve habilitar a fila somente em `PIPELINE_COMMANDS_MODE=synthetic` e conferir a allowlist de tenant. O cliente aceita HTTPS com validação padrão de certificado; HTTP só em loopback com autorização explícita de teste. Redirecionamentos não são seguidos, respostas são limitadas a 32 KiB e nenhuma resposta bruta é registrada.

O fluxo é `poll → claim → started → processo sintético → finished/unknown`. `started` é confirmado pelo Portal **antes** de iniciar o subprocesso. Se essa confirmação falha, o ledger local passa a `unknown` e o script não roda. Repetir `commandId` consulta o ledger e não executa outra vez. Comando expirado ou gate/plano inválido antes de criar ledger não roda; o lease é encerrado como `rejected` com motivo fechado (`gate_closed` ou `invalid_plan`), liberando a fila no Portal. Tenant errado é recusado antes de claim. Se houver registro local iniciado ou incerto, a ponte envia `unknown/interrupted` e mantém o bloqueio. Eventos contêm apenas estado e outcome permitido, sem stdout/stderr, payload ou segredos. A ponte é biblioteca sem serviço instalado ou loop automático nesta fase; o runner continua recusando `synthetic=False` e o checkout `_PY` real.

A CLI faz exatamente um poll com `--once`; não instala daemon nem serviço. Exige caminhos absolutos fora de `_PY` para projeto sintético, ledger, allowlist e marcador de carga noturna. A allowlist deve ser um arquivo local confiável, JSON fechado com `{"tenantId":"TEST","jobs":["Pedidos"]}`, até 64 KiB e 1.000 jobs. A chave fica **somente** na variável de ambiente `PIPELINE_COMMAND_AGENT_KEY`; nunca passe a chave na linha de comando. Exemplo com servidor local de teste:

    python queue_bridge.py --once --tenant TEST --endpoint http://127.0.0.1:3200/api/pipelines/agent/commands --synthetic-project C:\temp\datamat-synthetic --ledger C:\temp\pipeline-ledger.sqlite --jobs-allowlist-file C:\temp\jobs.json --nightly-active-marker C:\temp\nightly.active --blocked-start 19:00 --blocked-end 22:00 --allow-local-http

O arquivo `nightly.active` existente bloqueia a execução sintética. **A ausência desse arquivo não prova que a carga real não esteja rodando**: nesta etapa ele é apenas um gate de teste, não exclusão forte com o Agendador do Windows. O modo real permanece bloqueado independentemente do marcador. Não use esta CLI na máquina de produção nem aponte para `_PY`.

`tests/test_queue_bridge.py` usa servidor HTTP falso de loopback e projeto Python falso em pasta temporária. Cobre chave/lease, ordem dos eventos, repetição idempotente, tenant alheio, expiração, falha de confirmação antes do processo, redirecionamento bloqueado e CLI `--once` com marcador. Nenhum teste usa o serviço em produção.
