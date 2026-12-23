# Protótipo de leitura dos logs de Pipelines

Este diretório fica no repositório do Portal e é externo a D:\DATAMAT\_PY. O parser lê logs existentes e cria um snapshot JSON com campos permitidos; não modifica o executor, o Agendador, os logs ou os arquivos de configuração. Snapshots gerados a partir de logs reais contêm nomes de jobs e métricas internas. Por isso os arquivos `snapshot.json` e `sample_snapshot.json` são ignorados pelo Git e não devem ser publicados.

## Rodar

    python -m unittest discover -s tests -v
    python log_parser.py --log 'D:\DATAMAT\_PY\logs\LOJAJUNTOS.log' --tenant LOJAJUNTOS --out sample_snapshot.json --last 1

    python observer.py --log 'D:\DATAMAT\_PY\logs\LOJAJUNTOS.log' --tenant LOJAJUNTOS

Para testar envio contra um Portal local, use `--send --allow-local-http` somente com `PIPELINE_AGENT_URL=http://127.0.0.1:<porta>/api/pipelines/agent/snapshot`. A exceção HTTP aceita apenas loopback e exige a opção explícita; destinos externos continuam exigindo HTTPS.

observer.py é uma execução única. Por padrão ele apenas grava snapshot.json fora de _PY, de forma atômica. Para enviar ao Portal, configure PIPELINE_AGENT_URL com URL HTTPS terminada em /api/pipelines/agent/snapshot e PIPELINE_AGENT_KEY com segredo de pelo menos 32 caracteres nas variáveis de ambiente **deste agente**; execute a mesma CLI com --send. No Portal, configure PIPELINE_AGENT_TENANTS e PIPELINE_AGENT_KEYS como JSON de chaves por tenant; a chave local do agente deve ser a entrada do seu tenant. O servidor aceita a variável antiga PIPELINE_AGENT_KEY apenas quando há um único tenant permitido e PIPELINE_AGENT_KEYS está ausente. O segredo não é parâmetro de CLI, não aparece no console e não deve ser guardado no repositório. Para observação contínua existe `monitor.py`, descrito abaixo; nenhum dos dois foi instalado como serviço ou tarefa periódica na máquina da carga.

Em teste local, o observador enviou o snapshot do log preexistente ao Portal em loopback. O Portal gravou 26 jobs saneados no Firestore Emulator. O mesmo teste confirmou HTTP 401 sem sessão na visão geral e HTTP 401 para chave de agente inválida. O armazenamento de produção não foi usado. O script de leitura `scripts/verify-pipeline-emulator.mjs` exige explicitamente um emulador em loopback.

## Contrato do snapshot

runs[].jobs[] tem name, startedAt, finishedAt, status, durationSeconds, durationBasis, extractionSeconds, contagens, attempts, confidence e stages[]. Um estágio tem início, fim, duração e base:

- measured: cronômetro emitido pelo _PY para extração ou total.
- log_timestamps: intervalo entre marcos de log. Esse valor não é um cronômetro próprio da etapa.
- failure_logged: duração informada na falha final.

O snapshot completo usa schemaVersion: 1. O parser reconhece início, extração, normalização, mapping, validação, carga e resultado de jobs. A função read_incremental mantém um cursor por arquivo; o chamador precisa manter a instância do parser ou persistir seu estado entre reinícios. Ela verifica identidade, hash de todo o trecho já consumido e truncamento. Se detectar substituição ou rotação, lança LogResetError **sem consumir novas linhas**. O `monitor.py` já reconcilia segmentos rotativos e persiste o cursor fora do `_PY`; uma lacuna ou truncamento sem segmento correspondente interrompe a leitura para revisão manual. A leitura completa para conferir o hash ainda precisa ser medida na máquina de operação antes de definir a frequência de polling. Uma nova run deixa a anterior sem resumo como unconfirmed, sem inventar horário de conclusão.

## Integração com o Portal

Este JSON é o formato de observação do parser, **não** o modelo TypeScript de apresentação. A ingestão do Portal já o normaliza antes de renderizar:

| Parser | Modelo de apresentação |
| --- | --- |
| job status succeeded | success |
| run status observed | sucesso só após reconciliação com ExecutionLogger; antes, observado no log |
| run status unconfirmed | resultado não confirmado |
| durationSeconds | totalSeconds |
| startedAt/finishedAt | timestamps do modelo da UI |
| sem IDs | IDs persistidos/atribuídos pela ingestão, nunca pela posição no array |

Não ligar sample_snapshot.json diretamente à UI. O normalizador do Portal verifica versão do contrato, tenant, limites de tamanho, estrutura e estados; a rota de ingestão valida a permissão do agente. O histórico omite runs com início duplicado e preserva a origem de cada duração. Os status do parser não substituem confirmação de banco/processo.

## Resultado medido no log atual

Na última execução do arquivo local (22/12/2026), o parser encontrou 26 jobs, 26 tempos totais, 26 tempos de extração, 26 intervalos de carga e 25 intervalos de normalização. O estágio faltante pode ser um caminho de normalização diferente; não deve ser mostrado como zero. Cinco testes com dados fictícios cobrem extração medida versus intervalo derivado, leitura incremental de linha incompleta sem duplicação, falha com duração, run anterior incompleta e recusa de truncamento/substituição.

O trabalho seguinte é correlacionar cada run noturna com o ExecutionLogger, validar jobs em paralelo, persistir cursor/estado com recuperação após reinício e acompanhar rotação de log. Até essa validação, o snapshot é fonte para protótipo visual, não telemetria operacional confirmada.

## Monitor local contínuo (sem executar carga)

`monitor.py` observa o log existente sem invocar `core/main.py` e sem escrever no `_PY`. Ele lê até oito segmentos numerados mais recentes (`LOJAJUNTOS.log.1`, `.2`, etc.) antes do arquivo ativo, preserva o estado sanitizado do parser e o cursor em `monitor_state.json` fora do `_PY`, e retoma após reinício. Uma lacuna na sequência de segmentos bloqueia a reconstrução. Quando o log ativo gira, procura o segmento anterior pelo hash do trecho já consumido, lê a cauda ainda não processada e prossegue no novo arquivo. Truncamento sem arquivo rotacionado correspondente interrompe o monitor; isso exige reconciliação manual, em vez de marcar um resultado inventado.

Exemplo local, somente leitura e snapshot:

    python monitor.py --log 'D:\DATAMAT\_PY\logs\LOJAJUNTOS.log' --tenant LOJAJUNTOS --state '.\monitor_state.json' --out '.\snapshot.json'

Para enviar ao Portal, configure `PIPELINE_AGENT_URL` e `PIPELINE_AGENT_KEY` no ambiente da máquina e acrescente `--send`. Essa é a chave **do agente local**; no Portal, ela deve corresponder à entrada deste tenant em `PIPELINE_AGENT_KEYS`. HTTP exige `--allow-local-http` e URL de loopback; outros destinos exigem HTTPS. O monitor consulta o arquivo a cada 30 segundos e envia imediatamente quando a run muda; sem mudança, envia heartbeat a cada 120 segundos para atualizar a presença da ponte. Uma falha de rede não avança o horário de último envio, então a próxima leitura tenta novamente. Os arquivos de estado e snapshot contêm nomes de jobs e métricas internas e são ignorados pelo Git. Use caminhos fora do `_PY` para ambos.

O heartbeat comprova apenas que a ponte está ativa, **não** que ETL, procedures ou refresh Power BI terminaram bem. `runs[].status = observed` continua `unknown` no Portal até a reconciliação separada com `tbInfra_LogCargaExecucao`/ExecutionLogger. O adaptador MySQL de leitura limitada e a rota de ingestão dessa evidência já existem, mas são opt-in; ainda não houve conexão com MySQL real nem instalação na máquina da carga. Se houver divergência, mantenha o estado sem confirmação ou sinalize a inconsistência, sem assumir sucesso pelo último log ou código de saída zero.

No modo `monitor.py --once`, falha de leitura ou envio retorna código `2` ao Agendador. Código zero indica apenas que a rodada de observação terminou, não que o ETL foi bem-sucedido. No modo contínuo, falha transitória preserva cursor e tenta novamente no próximo poll.

### Tarefa Agendada: plano sem instalação

`scheduled_monitor.py` é um wrapper de uma única rodada para o `monitor.py --once`, sem executar o ETL. Ele exige log existente **dentro de `SourceRoot/logs` após resolver links**, tenant válido (até 64 caracteres, começando por letra ou número) e caminhos absolutos distintos para cursor, snapshot, trava e status **fora do checkout `_PY`**. Usa trava não bloqueante de arquivo para impedir duas instâncias; o planejador Windows também define `MultipleInstances=IgnoreNew`. O status local contém somente tenant, horário, categoria e código (`0` observação concluída, `2` falha/incerto, `3` ocupado), sem linhas de log, URL ou chave. Saídas do subprocesso são descartadas. Uma falha do wrapper não confirma falha da carga.

`Plan-MonitorTask.ps1` somente valida caminhos e imprime um plano JSON; não chama `Register-ScheduledTask`, `schtasks` nem inicia processo. Exemplo em ambiente de teste, com caminhos próprios:

    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Plan-MonitorTask.ps1 -PythonExe C:\Python313\python.exe -SourceRoot D:\DATAMAT\_PY -LogPath D:\DATAMAT\_PY\logs\LOJAJUNTOS.log -Tenant LOJAJUNTOS -StatePath C:\datamat-agent\cursor.json -OutputPath C:\datamat-agent\snapshot.json -LockPath C:\datamat-agent\monitor.lock -StatusPath C:\datamat-agent\status.json -EveryMinutes 5

Para um envio futuro, `-Send` inclui apenas a flag `--send` no plano. `PIPELINE_AGENT_URL` e `PIPELINE_AGENT_KEY` devem estar previamente disponíveis no ambiente protegido da conta da tarefa; o planejador não grava credenciais em XML, linha de comando, arquivo ou variáveis persistentes. Sem esses valores, o wrapper bloqueia o envio. Antes de instalar uma tarefa real, revisar conta dedicada, ACL da pasta de estado, disponibilidade do ambiente secreto, intervalo e política de execução. **Nenhuma tarefa foi criada ou iniciada nesta etapa.** Testes usam log sintético temporário e exercitam o plano PowerShell sem registrar tarefa.

Teste: `python -m unittest discover -s tests -v` cobre rotação atravessando arquivo, retomada por cursor persistido, heartbeat, tentativa de envio após falha e interrupção em truncamento sem segmento. Leitura real em 22/12/2026: dois segmentos, 99.928 linhas, 9,02 s para reconstrução inicial e 0,05–0,07 s por poll sem novas linhas; a run das 19h ainda aparecia em andamento no log às 21h06. Esses testes não enviaram dados a produção nem executaram carga.

### Diagnóstico local sem rede

Antes de ativar o monitor em outra máquina, `diagnose.py` verifica tenant, fuso IANA, presença e leitura dos segmentos, restauração da estrutura real do parser, identidade do arquivo e hash do trecho consumido sem mostrar linhas de log. Estado truncado ou link simbólico é bloqueado antes de seguir o caminho. Com `--check-send`, confere apenas o formato de `PIPELINE_AGENT_URL` e `PIPELINE_AGENT_KEY` do ambiente; não abre conexão. HTTP só é considerado válido para loopback com `--allow-local-http`. Exemplo:

    python diagnose.py --log 'D:\DATAMAT\_PY\logs\LOJAJUNTOS.log' --tenant LOJAJUNTOS --state 'C:\datamat-agent\monitor_state.json' --time-zone America/Sao_Paulo --check-send

A saída é uma única linha JSON saneada, sem URL, chave, caminho ou conteúdo do log. Códigos de saída: `0` pronto, `1` cursor ainda não inicializado ou rotação pendente, `2` bloqueado por configuração/arquivo/cursor inválido. O diagnóstico é opt-in e somente leitura: não cria cursor, não instala serviço, não envia snapshot e não conecta ao banco. Uma checagem pronta confirma apenas a configuração local naquele instante, não o êxito da carga.

## Planejamento de carga manual, sem execução

`command_plan.py` monta apenas um vetor de argumentos para o `core/main.py` já existente: `validate`, `preview`, `export_excel`, `job_stg`, `procedures_only` e `flow_full`. Ele exige tenant e job vindos de allowlists confiáveis, rejeita combinações de flags e limita preview/export a 1–100.000 linhas. Não recebe caminho de script, interpretador, shell nem flags livres. `writes_database` indica gravação de tabelas de negócio; preview/export não devem gravar STG/DW, mas `may_write_operational_log` explicita que podem escrever erros ou estado no DW/ExecutionLogger. Isso permite testar os formulários e a aprovação de cada modo antes de criar qualquer mecanismo que execute o `_PY`. O executor futuro ainda terá de validar versão publicada, permissões, máquina local, concorrência e confirmação de resultado via ExecutionLogger; código de saída zero não basta. `--update-pbi` fica fora do plano porque altera `Model.bim` e não é refresh do gateway.

### Modos reais encontrados no executor (leitura estática, sem rodar `_PY`)

| Modo do formulário | Argumentos fixos após tenant | Efeito observado no código | Validação necessária antes de habilitar execução real |
| --- | --- | --- | --- |
| Validar | `--validate` | `TenantValidator.run_all()` verifica configuração, auth, banco e alcance de API; encerra sem chamar carga. | Não tratar como simulação offline: pode abrir conexões e chamar API. Exigir tenant explícito. |
| Prévia de um job | `-j <job> -p -l <linhas>` | Extração/transformação e impressão de amostra; sem INSERT de negócio. | Job da allowlist; 1–100.000 linhas no plano; saída pode conter dados e não deve ir a log/Portal bruto. |
| Exportar Excel | `-j <job> -e -l <linhas>` | Extrai e salva `.xlsx` em `tenants/<tenant>/data` dentro do checkout do executor; sem INSERT de negócio. | Exige política de arquivo e retenção; **escreve no `_PY`**, portanto bloqueado nesta fase. |
| Job isolado STG | `-j <job>` | Executa extract/transform/load para o job; omite procedures e refresh automático. | Job da allowlist, validação e reconciliação; não inferir sucesso de código de saída zero. |
| Apenas procedures DW | `-po` | Pula jobs STG e executa os grupos de procedures configurados. | Confirmação de escopo e gates de escrita/concorrência. |
| Fluxo completo | sem flag adicional | Executa jobs STG e depois procedures DW; carga manual completa registra ExecutionLogger e pede refresh Power BI se status `OK`. | Exige exclusão forte do agendamento noturno e reconciliação ETL/gateway antes de habilitar. |

Fonte: `D:\DATAMAT\_PY\core\main.py` linhas 1097–1104 (CLI), 425–435 (prévia/export), 989–1005 (procedures), 1030–1088 (refresh só no manual completo); `core/datamat.py` linhas 684–692 (arquivo Excel); `core/master_nightly.py` linhas 78–199 (validação, ExecutionLogger e refresh noturno). A flag `-l` tem padrão 10 no argparse; o executor não valida teto por si, então o limite 100.000 é uma guarda do plano do agente, não uma garantia universal de paginação/volume. Não há flag geral `--dry-run` no `core/main.py`; `--update-pbi` edita artefato Power BI e não representa refresh do gateway. Todas as modalidades reais continuam bloqueadas pelo runner sintético atual.

## Runner sintético fechado

`local_runner.py` exercita o ciclo de comando com um `core/main.py` falso em uma pasta de teste marcada por `.datamat-synthetic-runner` contendo `DATAMAT_SYNTHETIC_ONLY`. O runner **recusa o checkout `_PY` real e qualquer chamada com `synthetic=False`**. Ele fixa o executável Python, o diretório de trabalho e o script; usa `subprocess` sem shell, ambiente mínimo e descarta stdout/stderr integralmente. Assim nenhuma linha de dados, credencial ou traceback do subprocesso entra no ledger ou em resposta da aplicação.

O ledger SQLite precisa ficar fora da pasta sintética e do `_PY`. `command_id` é único e vinculado ao hash do pedido; repetir o mesmo ID não executa de novo, e reutilizá-lo com outros parâmetros falha. O comando expira em até 15 minutos. Estados: `accepted`, `started`, `finished` e `unknown`. Reinício durante `accepted`/`started`, timeout ou lançamento incerto levam a `unknown` e bloqueiam novos comandos até reconciliação manual. `finished` no teste sintético registra apenas código de saída, **não sucesso do ETL**.

Antes de iniciar, o runner exige observador confiável do processo nightly, janela agendada configurada e ausência de comando não resolvido. Se a observação falha ou a janela está ativa, ele bloqueia. Essa checagem ainda não fornece exclusão forte com o Agendador do Windows; por isso a execução real permanece desabilitada, inclusive `flow_full`. O ledger não deve ser colocado diretamente em pasta sincronizada pelo Drive enquanto o processo roda; faça backup consistente quando parado.

Os testes usam somente um script falso e diretórios temporários. Cobrem idempotência, conflitos de ID, expiração, bloqueios de janela/processo, stdout/stderr descartados, timeout, reinício com comando em voo e recusa de execução real. Comando: `python -m unittest discover -s tests -v`. Nenhum teste executa o `_PY`.

## Reconciliação read-only com ExecutionLogger

`reconcile.py` correlaciona a última run sanitizada do log com linhas de `tbInfra_LogCargaExecucao`. A tabela do `_PY` tem `IdLogExecucao`, `IdCliente`, `DataInicio`, `DataFim`, `StatusExecucao` e `StatusGateway`; a leitura ignora `MensagemRetorno` para não vazar texto de erro ou credenciais. O pareamento exige o mesmo tenant e início dentro de 180 segundos. Zero ou mais de uma linha candidata resulta em `unknown`; nunca escolhe uma linha por proximidade quando há ambiguidade. Horários de log e banco são locais e sem fuso explícito; o adaptador MySQL exige fuso IANA configurado e recusa horários locais ambíguos ou inexistentes. Timestamps com offset na origem continuam fora deste contrato.

O resultado separa `etl.status` (`success`, `failed`, `partial`, `unknown`) de `gateway.status` (`success`, `failed`, `not_configured`, `unknown`) e traz `executionId` somente quando a identidade é inequívoca. `RUNNING` no banco ou estado terminal sem `DataFim` não confirma sucesso. `StatusGateway=OK` é evidência distinta de `StatusExecucao=OK`; o resultado também sinaliza inconsistência se ETL falhou e gateway consta OK. A função pura `reconcile_snapshot(snapshot, rows)` recebe linhas saneadas da fixture SQLite ou do adaptador MySQL opt-in descrito abaixo.

A CLI de `reconcile.py` aceita **somente fixture SQLite indicada explicitamente**; não lê configuração de banco do `_PY` nem envia essa evidência ao Portal:

    python reconcile.py --snapshot '.\snapshot.json' --fixture-sqlite '.\execution_fixture.sqlite' --tenant LOJAJUNTOS --out '.\reconciled.json'

`observer.py` e `monitor.py` aceitam opcionalmente `--reconcile-fixture-sqlite` junto com `--reconcile-out`. Os dois argumentos devem aparecer juntos. O monitor também aceita `--once` para uma leitura única pelo Agendador. Sem fixture, continuam log-only; mesmo com fixture, `--send` transmite apenas o snapshot de log normalizado, nunca o resultado de teste do SQLite. A reconciliação de teste fica em arquivo separado com `source: "sqlite_fixture"`.

Exemplo do contrato de saída da fixture; a rota TypeScript aceita apenas a fonte MySQL autenticada, nunca `sqlite_fixture`:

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

`source: "sqlite_fixture"` jamais atualiza status real no Portal. O adaptador MySQL opt-in emite `execution_logger_readonly` após validar fuso, tenant e `IdLogExecucao`; o envio usa chave própria do tenant e requer `match: "matched"`. `match: "unknown"` devolve `executionId: null`, motivo e estados `unknown`, sem escolher entre candidatos ambíguos, e não é enviado à rota.

O adaptador SQLite abre a fixture em `mode=ro`, seleciona apenas seis colunas necessárias e limita candidatos. O JSON de saída é atômico e deve ficar fora do `_PY`. Testes por fixture cobrem sucesso, parcial, andamento, ausência de fim, ambiguidade, tenant alheio, janela de tempo, fuso, ETL OK com gateway ERROR e as CLIs integradas sem texto sensível. A integração real ainda exige conta de banco somente leitura, localização da tabela por tenant, fuso definido e teste de correspondência com execuções manuais/automáticas antes de alterar o status no Portal.

### Adaptador MySQL opt-in

`mysql_reconcile.py` prepara a leitura real sem abrir conexão no import ou por padrão. A CLI exige `--connect`, snapshot e tenant explícitos, zona IANA declarada e as variáveis `PIPELINE_RO_MYSQL_HOST`, `PIPELINE_RO_MYSQL_PORT`, `PIPELINE_RO_MYSQL_DATABASE`, `PIPELINE_RO_MYSQL_USER`, `PIPELINE_RO_MYSQL_PASSWORD` (opcionalmente `PIPELINE_RO_MYSQL_SSL_CA`). Use uma conta MySQL **exclusiva, com somente SELECT** na tabela de execução e sem permissão de escrita. Não reutilize a conta do ETL. Para host remoto, o driver exige verificação TLS de certificado e identidade; loopback é aceito sem TLS para teste local. Instale a dependência fixada em `requirements.txt` no ambiente do agente quando for validar a conexão.

A consulta fixa seleciona apenas `IdLogExecucao`, `IdCliente`, `DataInicio`, `DataFim`, `StatusExecucao` e `StatusGateway`, filtrando tenant e início em ±180 segundos com parâmetros, limite 21, transação `READ ONLY`, rollback e fechamento. O nome do banco admite só identificador SQL simples; nome da tabela e colunas não são configuráveis. Mais de 20 candidatos, horário inválido, origem duplicada ou pareamento ambíguo falham sem confirmar sucesso. Não lê `MensagemRetorno`, arquivos de configuração do `_PY` nem o conteúdo dos jobs.

Como `DataInicio`/`DataFim` e o log não guardam offset, a zona IANA precisa corresponder ao horário local usado pelas duas fontes. O adaptador verifica ida e volta por UTC nos dois valores possíveis de `fold`: horas inexistentes na entrada do horário de verão e horas repetidas na saída resultam em `unknown`, sem confirmação de ETL ou gateway. Essa checagem vale para o início da run e os horários da linha MySQL pareada.

Exemplo para **validação futura**, após criar a conta de leitura e conferir que log e banco usam o mesmo horário local (não executar sem essa preparação):

    python mysql_reconcile.py --connect --snapshot C:\temp\snapshot.json --tenant LOJAJUNTOS --time-zone America/Sao_Paulo --out C:\temp\reconciled.json

O resultado real usa `source: "execution_logger_readonly"`, `timeZone` e `windowSeconds`. A fonte `sqlite_fixture` permanece exclusivamente de teste; nenhum resultado é enviado ao Portal automaticamente. O backend aceita somente `match: "matched"` com `executionId` inequívoco e vincula ao run de mesmo tenant/início. Compare manualmente execuções noturnas e manuais antes de habilitar ingestão automática. Os testes do adaptador usam driver falso e nunca abrem MySQL.

O adaptador usa somente a tabela padrão `tbInfra_LogCargaExecucao` no banco DW informado. O `_PY` permite sobrescrever o nome da tabela via `ETL_EXECUTION_LOG_TABLE`; essa variante ainda não é suportada aqui e deve ser conferida antes de conectar.

`reconciliation_watch.py` repete essa leitura quando há um snapshot observado pelo monitor. Ele exige `--connect`, paths absolutos para `--snapshot`, `--state` e `--out` fora do `_PY`, tenant e fuso explícitos. O padrão executa uma única passagem; `--watch --interval 60` mantém a leitura periódica. Resultados sem pareamento único ficam apenas no arquivo local. Com `--send --endpoint ...`, somente resultados pareados são enviados; o estado local evita repetir um resultado idêntico e permite reenviar quando ETL ou gateway evoluem de `unknown` para um estado confirmado. Falha de envio não marca o resultado como enviado. O endpoint também é idempotente. A chave dedicada vem de `PIPELINE_RECONCILE_AGENT_KEY`, e a conexão usa as variáveis `PIPELINE_RO_MYSQL_*` citadas acima.

    python reconciliation_watch.py --connect --snapshot C:\temp\snapshot.json --state C:\temp\reconciler.state.json --out C:\temp\reconciled.json --tenant LOJAJUNTOS --time-zone America/Sao_Paulo --watch --interval 60 --send --endpoint https://<portal>/api/pipelines/agent/reconciliation

O observador não inicia nem agenda cargas. A conta de leitura deve receber `SELECT` apenas nos schemas de negócio atuais; novos schemas precisam de concessão explícita. Para MySQL remoto, configure CA e verificação TLS. Um túnel em loopback pode usar a porta local configurada. Não exponha senha ou chave em argumentos ou logs.

Para enviar um resultado **já pareado** ao Portal, acrescente `--send --endpoint https://<portal>/api/pipelines/agent/reconciliation` e configure `PIPELINE_RECONCILE_AGENT_KEY` no ambiente da máquina, com a chave dedicada àquele tenant. O Portal requer allowlist de tenant, chave própria e o mesmo fuso em `PIPELINE_RECONCILE_TIMEZONES`. O envio é opt-in, só para `source: execution_logger_readonly` e `match: matched`; `sqlite_fixture` e `unknown` são recusados antes da rede. HTTP exige `--allow-local-http` e loopback explícito; redirecionamentos são bloqueados. A resposta HTTP não é registrada, e a chave não aparece na CLI ou no arquivo de resultado. Se o envio falhar, o resultado saneado já foi salvo em `--out` para revisão local; não há retry automático nesta etapa.

## Leitura somente de esquema MySQL

`mysql_schema.py` é uma ferramenta local separada. Ela consulta exclusivamente `information_schema.COLUMNS` e `information_schema.TABLES` para **tabelas base explicitamente permitidas**; não faz `SELECT` nas tabelas de negócio, não lê linhas, comentários, credenciais do `_PY` nem executa qualquer código dele. A conexão exige `--connect`, transação `READ ONLY`, rollback e uma conta MySQL dedicada somente à leitura. Por padrão, o JSON sai somente no stdout local; nenhum envio ocorre sem `--send`.

Configure `PIPELINE_RO_MYSQL_HOST`, `PIPELINE_RO_MYSQL_USER` e `PIPELINE_RO_MYSQL_PASSWORD` apenas no ambiente local; `PIPELINE_RO_MYSQL_PORT` usa 3306 se ausente. Em host remoto, `PIPELINE_RO_MYSQL_SSL_CA` é obrigatório e o driver verifica certificado e identidade. Instale a dependência do agente com `python -m pip install -r requirements.txt` em um ambiente virtual; ela está fixada em `PyMySQL==1.1.1`. Nunca coloque senha ou chave na linha de comando nem no inventário JSON. Exemplos de tabelas permitidas:

    python mysql_schema.py --tenant LOJAJUNTOS --allow stg_lojajuntos.Pedidos --allow stg_lojajuntos.Produtos --connect

Para derivar os nomes das tabelas STG do inventário estático já gerado por `inventory.py`, indique o schema explicitamente. O leitor usa apenas `jobs[].table`, exige tenant correspondente e rejeita jobs indisponíveis; não interpreta `jobs.py` outra vez:

    python mysql_schema.py --tenant LOJAJUNTOS --inventory C:\temp\inventory.json --inventory-schema stg_lojajuntos --connect

O payload é `schemaVersion:1`, `source:mysql_information_schema_readonly`, `tenantId`, `capturedAt` e `tables[{schema,name,columns[{name,type,nullable,ordinal}]}]`. `type` vem de `DATA_TYPE`, sem valores de `ENUM`, comentários ou dados. Há limites de 20 schemas, 200 tabelas, 200 colunas por tabela, 3.000 colunas no total, inventário de 256 KiB e JSON de 128 KiB; tabela permitida ausente ou acima do limite causa erro, sem resultado parcial. Tipos de coluna fora da lista aceita pelo Portal e ordinais com lacunas também são rejeitados. Os testes usam driver falso e nunca conectam o MySQL real.

O envio opcional fica em `schema_sender.py`. Configure a chave dedicada `PIPELINE_SCHEMA_AGENT_KEY` somente no ambiente local e use `--send --endpoint https://<portal>/api/pipelines/agent/schema`; no Portal, o tenant precisa estar em `PIPELINE_SCHEMA_TENANTS` e sua chave em `PIPELINE_SCHEMA_AGENT_KEYS`. O endpoint deve ser exato, HTTPS é obrigatório e redirecionamentos são bloqueados. HTTP só é aceito para `localhost`, `127.0.0.1` ou `::1` com `--allow-local-http` explícito. A resposta é limitada a 16 KiB e precisa confirmar tenant e contagens. O console mostra apenas confirmação e contagens, nunca a chave nem o payload completo no modo de envio. Exemplo para uma futura ativação, após validar a conta MySQL de leitura e as permissões do Portal:

    python mysql_schema.py --tenant LOJAJUNTOS --inventory C:\temp\inventory.json --inventory-schema stg_lojajuntos --connect --send --endpoint https://<portal>/api/pipelines/agent/schema

Os testes de transporte usam servidor falso em loopback; nenhum teste envia metadados ao Portal real ou conecta MySQL real.

## Ponte sintética de comandos

`queue_bridge.py` contém `QueueClient` e `poll_once(client, runner)`. Ele usa chave Bearer **por tenant**, `GET /api/pipelines/agent/commands?tenantId=...`, `POST /[id]/claim` e `POST /[id]/events` com lease obrigatório. O Portal deve habilitar a fila somente em `PIPELINE_COMMANDS_MODE=synthetic` e conferir a allowlist de tenant. O cliente aceita HTTPS com validação padrão de certificado; HTTP só em loopback com autorização explícita de teste. Redirecionamentos não são seguidos, respostas são limitadas a 32 KiB e nenhuma resposta bruta é registrada.

O fluxo é `poll → claim → started → processo sintético → finished/unknown`. `started` é confirmado pelo Portal **antes** de iniciar o subprocesso. Se essa confirmação falha, o ledger local passa a `unknown` e o script não roda. Repetir `commandId` consulta o ledger e não executa outra vez. Comando expirado ou gate/plano inválido antes de criar ledger não roda; o lease é encerrado como `rejected` com motivo fechado (`gate_closed` ou `invalid_plan`), liberando a fila no Portal. Tenant errado é recusado antes de claim. Se houver registro local iniciado ou incerto, a ponte envia `unknown/interrupted` e mantém o bloqueio. Eventos contêm apenas estado e outcome permitido, sem stdout/stderr, payload ou segredos. A ponte é biblioteca sem serviço instalado ou loop automático nesta fase; o runner continua recusando `synthetic=False` e o checkout `_PY` real.

A CLI faz exatamente um poll com `--once`; não instala daemon nem serviço. Exige caminhos absolutos fora de `_PY` para projeto sintético, ledger, allowlist e marcador de carga noturna. A allowlist deve ser um arquivo local confiável, JSON fechado com `{"tenantId":"TEST","jobs":["Pedidos"]}`, até 64 KiB e 1.000 jobs. A chave fica **somente** na variável de ambiente `PIPELINE_COMMAND_AGENT_KEY`; nunca passe a chave na linha de comando. Exemplo com servidor local de teste:

    python queue_bridge.py --once --tenant TEST --endpoint http://127.0.0.1:3200/api/pipelines/agent/commands --synthetic-project C:\temp\datamat-synthetic --ledger C:\temp\pipeline-ledger.sqlite --jobs-allowlist-file C:\temp\jobs.json --nightly-active-marker C:\temp\nightly.active --blocked-start 19:00 --blocked-end 22:00 --allow-local-http

O arquivo `nightly.active` existente bloqueia a execução sintética. **A ausência desse arquivo não prova que a carga real não esteja rodando**: nesta etapa ele é apenas um gate de teste, não exclusão forte com o Agendador do Windows. O modo real permanece bloqueado independentemente do marcador. Não use esta CLI na máquina de produção nem aponte para `_PY`.

## Inventário estático de jobs e mappings

`inventory.py` lê somente `tenants/<tenant>/pipelines/jobs.py` e `mappings.py` como AST. Não importa nem executa os arquivos e não abre `.env`, `.secrets` ou outros arquivos do tenant. Reconhece a lista `JOBS` de chamadas `Job(...)` e o dicionário `MAPPINGS` de `MappingSpec(...)`. Exporta apenas tenant, nome/tipo/map_id/tabela dos jobs, IDs dos mappings e nomes seguros de campos de destino. Expressões dinâmicas ou nomes sensíveis aparecem como indisponíveis, sem `eval` ou texto da expressão. Endpoint, URL, autenticação, parâmetros, valores, regras e campos de origem são excluídos.

    python inventory.py --py-root D:\DATAMAT\_PY --tenant LOJAJUNTOS --out C:\temp\inventory.json

`--out` é opcional e precisa ficar fora do `_PY`; a saída no console traz somente contagens. Há limite de 512 KiB por arquivo, 500 jobs/mappings e 500 campos por mapping; links simbólicos nos arquivos e no caminho do tenant são recusados. Nomes de jobs aceitam letras Unicode, inclusive acentos do português, números, espaço, `_`, `.` e `-`; caracteres de controle, URLs e termos sensíveis são recusados. A leitura real apenas estrutural encontrou 26 jobs e 27 mappings no tenant existente, todos com os metadados permitidos disponíveis. Isso não confirma que os jobs executem corretamente. Testes sintéticos verificam que código malicioso presente no arquivo não roda e que valores sensíveis não entram no JSON.

O envio é separado e **opt-in**: configure `PIPELINE_INVENTORY_AGENT_KEY` (chave dedicada deste tenant) no ambiente e acrescente `--send --endpoint https://<portal>/api/pipelines/agent/inventory`. O Portal precisa de `PIPELINE_INVENTORY_TENANTS` e `PIPELINE_INVENTORY_AGENT_KEYS` por tenant. HTTP só é aceito em loopback com `--allow-local-http`, e redirecionamentos são bloqueados. `inventory_sender.py` transforma o manifesto local para o contrato `local_inventory_readonly`, com IDs estáveis derivados de hash de nome; não envia código, endpoint, URL, valores, autenticação nem campos de origem. Se houver metadado dinâmico/indisponível, mais de 200 jobs/mappings, mais de 200 campos por mapping ou corpo acima de 128 KiB, o envio falha fechado sem truncar. A leitura estrutural atual gera 26 jobs, 27 mappings e cerca de 15 KiB para o contrato do Portal; nenhum dado foi enviado a produção. Testes de transporte usam servidor falso em loopback.

`catalog_observation.py` fornece uma comparação pura entre o inventário e o último snapshot de log do mesmo tenant. Retorna contagens de jobs observados, sem observação na última run, observados fora do catálogo e identidades ambíguas. A recência usa `now_local` explícito e uma janela configurável (padrão 36 horas); `unknown` não vira falha. Nomes desconhecidos vindos do log não aparecem no resultado, somente sua contagem; IDs do catálogo usam hash estável. Ausência de log, run antiga ou nome duplicado sinaliza falta de evidência para operação, **não** resultado da carga. Ainda não há envio dessa projeção ao Portal.

`operational_health.py` projeta saúde **da observação**, por tenant, a partir do inventário, último snapshot e `lastSentAt` do monitor. Com `now_utc` e fuso IANA explícitos, calcula idade da ponte e da run, cobertura de duração total e de cinco etapas (extração, normalização, mapping, validação e carga), além dos cinco jobs observados mais lentos por ID hash. Preserva a base de cada tempo (`measured` ou `log_timestamps`), não publica nomes fora do catálogo nem texto de log, e não transforma `running`/`observed` em sucesso ETL. Horário ambíguo de DST, heartbeat ausente e dados incompletos ficam `unknown`. É uma função pura, ainda sem envio ou tela própria; o frontend pode consumir seu contrato após revisão de ingestão e autorização.

A associação entre job observado e catálogo segue a mesma chave da cobertura do Portal: nome sem espaços nas pontas, Unicode NFKC e letras minúsculas. O `jobId` do resultado é sempre o hash do **nome do catálogo**, igual ao ID do inventário publicado; nomes desconhecidos de log permanecem só como contagem. `observedOutsideCatalog` conta ocorrências, como o Portal. O relógio da ponte local usa `lastSentAt`, enquanto o Portal usa o horário `receivedAt` do servidor; diferenças de relógio entre máquinas podem produzir estados de frescor distintos, portanto esta projeção local não substitui a visão do Portal.

Há também CLI offline, sem escrita, rede ou execução do `_PY`, para três arquivos JSON locais e absolutos: `python operational_health.py --inventory C:\datamat-agent\inventory.json --snapshot C:\datamat-agent\snapshot.json --state C:\datamat-agent\monitor_state.json --tenant LOJAJUNTOS --time-zone America/Sao_Paulo`. Ela imprime uma linha JSON saneada; código `0` significa ponte e última run recentes, `1` significa evidência antiga/incerta, `2` indica entrada/configuração inválida. **Nenhum código dessa CLI informa sucesso ou falha do ETL.** As entradas são limitadas a 2 MiB e links simbólicos de arquivo são recusados. O horário de início só aparece na saída se for uma data válida; texto bruto inválido não é refletido.

`tests/test_queue_bridge.py` usa servidor HTTP falso de loopback e projeto Python falso em pasta temporária. Cobre chave/lease, ordem dos eventos, repetição idempotente, tenant alheio, expiração, falha de confirmação antes do processo, redirecionamento bloqueado e CLI `--once` com marcador. Nenhum teste usa o serviço em produção.

## Worker de prévia local da API

`local_api_preview.py` lê apenas uma definição estática de job `type=api` e seu mapping no `_PY`, faz um probe GET ou devolve amostra JSON de DataFrame após a transformação. Use somente pelo endpoint local do Portal e com allowlist de tenant, job e host. Exige o Python do ambiente virtual do `_PY` para pandas/pandera. O comando nunca aceita URL ou credencial fornecida pelo browser; o worker não abre MySQL, não importa os arquivos de configuração do tenant e não persiste linhas. OAuth usa token válido já em cache e não faz refresh. Limites de requisição, resposta e tempo são aplicados antes de devolver dados. Teste com `python -m unittest tests.test_local_api_preview -v` usando respostas HTTP falsas.
