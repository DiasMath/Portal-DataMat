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
