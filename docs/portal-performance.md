# Desempenho do Portal

Esta é a lista essencial para login, administração, catálogo de dashboards/recursos, incorporação Power BI, SQL Workbench e Pipelines. Ela usa como referência os 30 tópicos de desempenho levantados para o Portal. CRM e Studio têm perfis de carga próprios e ficam fora desta rodada.

| Tópicos | Situação no Portal |
| --- | --- |
| 1 · Skeletons | Páginas de catálogo, tabelas administrativas e relatórios exibem carregamento no lugar do conteúdo. |
| 3 · Chamadas duplicadas | Listas do catálogo são deduplicadas e reutilizadas por 15 s, com chave que inclui usuário e permissões; o cache é limpo no logout. |
| 5 · Paginação | Listagens administrativas usam páginas de 20 registros. Filtros combinados ainda carregam a coleção inteira para busca local; rever caso o volume de cadastros cresça. |
| 8 e 16 · N+1 e paralelismo | Atividade recente lê somente os registros referenciados. Catálogo e incorporação paralelizam consultas independentes quando a autorização permite. |
| 11 · Dependências | `@tanstack/react-table` foi removida porque não era importada pelo código executável. |
| 12 · Limites de tempo | Consultas do Power BI para detalhes e token têm prazo de 20 s por chamada; a interface cancela a requisição quando sai da tela e informa a demora após 55 s. A sincronização de RLS já tinha limites próprios. |
| 15, 21 e 22 · Carregamento sob demanda | Imagens de logos usam `next/image`; o Power BI e os editores Monaco carregam em módulos específicos. |
| 17 · Índices | As consultas atuais do Firestore usam filtros ou ordenações de um campo, atendidos pelos índices automáticos. Criar índice composto somente quando houver uma consulta que o exija. |
| 19 · Região das funções | Firestore `(default)` está em `southamerica-east1` (São Paulo). As funções estavam em `iad1` (Washington); a branch de prévia define `gru1` em `vercel.json`. A configuração foi validada na prévia; a comparação de tempos foi dispensada nesta rodada. |
| 23 · Listas longas | Grids extensos do Workbench, Studio e CRM usam virtualização. |
| 26 · Renderizações | O contexto de autenticação mantém função de login e valor compartilhado estáveis entre alterações internas que não afetam consumidores. |
| 26 · Autorização concorrente | Requisições simultâneas compartilham apenas a verificação do mesmo cookie e a leitura do mesmo perfil em andamento. O perfil não é armazenado após a leitura: mudanças de permissão continuam valendo na próxima requisição. |
| 29 · Fontes | `next/font` serve os arquivos pelo próprio Portal. O preload global das cinco famílias secundárias foi removido; DM Sans continua sendo a fonte principal da identidade visual. |
| 6, 9 e 27 · CDN, compressão e estáticos | O deploy Next.js na Vercel entrega os arquivos estáticos; não há CDN ou compressão adicional para configurar no código desta etapa. |
| 30 · Monitoramento | `?perf=1` fornece medição manual de incorporação; monitoramento agregado de usuários reais depende de escolher uma ferramenta e uma política de retenção. |

## SQL Workbench

- A edição SQL atualiza a aba a cada tecla, mas agora grava todas as abas e o histórico no `localStorage` após 400 ms sem mudanças. Uma saída da página ou ocultação da aba grava imediatamente o estado mais recente.
- A árvore de fontes API agrupa endpoints e indexa datasets/tabelas filhas apenas quando a lista muda. Antes ela repetia agrupamentos, buscas e filtros a cada renderização, inclusive enquanto o usuário digitava.
- Abrir um GET ou seus parâmetros usa os metadados completos recebidos na lista de fontes. Se a lista veio de uma versão antiga sem os campos necessários, a consulta individual continua como fallback.
- A busca local na grade aguarda 180 ms de pausa na digitação antes de filtrar até 5.000 linhas. A tabela já usa virtualização.
- Coletas Live SQL continuam no servidor quando a aba sai de foco. O navegador reduz a frequência de consultas de progresso em segundo plano e interrompe esse acompanhamento ao sair do Workbench. A execução no backend não é cancelada por essa interrupção.

Essas mudanças eliminam trabalho repetido no navegador e chamadas extras. Na prévia autenticada, o Workbench abriu sem erro de console; o Monaco aceitou `SELECT 1;` e a consulta reapareceu ao abrir o Workbench em outra aba. Em produção, a fonte pública JSONPlaceholder abriu `GET /users`, executou `SELECT * FROM users;` e exibiu 10 linhas; a busca por `Leanne` reduziu a grade à linha correspondente. A aba de consulta criada para o teste foi descartada. A abertura de GETs com o código novo ainda não pôde ser exercitada na prévia: `/api/sql/live/sources` informou que `LIVE_API_INTERNAL_KEY` não está configurada nesse ambiente. O carregamento inicial de muitas fontes OpenAPI pode continuar limitado pelo tamanho dos metadados e pelo despertar da instância Render. A comparação de tempos antes e depois foi dispensada pelo proprietário do projeto nesta rodada.

## Pipelines em localhost

- No flow operacional, o cronômetro da leitura local atualiza somente a faixa de progresso. O canvas React Flow deixa de renderizar uma vez por segundo por causa desse relógio.
- O inventário e os detalhes usados pelos formulários de edição são consultados somente ao entrar no modo de edição; a observação do flow continua atualizando no modo operacional.
- O cálculo dos estados locais dos jobs percorre os nomes e eventos uma vez por coleção, em vez de filtrar e ordenar os eventos para cada nó.
- A saúde operacional consulta diretamente o cliente selecionado, eliminando a chamada prévia que apenas listava clientes habilitados. Erros de autorização continuam visíveis; cliente não habilitado recebe mensagem específica.
- Em todas as rotas protegidas que usam `validateSession`, chamadas concorrentes da mesma instância compartilham a validação pendente do cookie e a leitura pendente do perfil no Firestore. Não há cache duradouro de perfil nem mudança no prazo de revogação de permissões.

Essas mudanças reduzem requisições e trabalho de renderização, sem afirmar uma aceleração numérica: não houve medição controlada antes/depois. O fluxo LOJAJUNTOS e a saúde operacional foram abertos no Portal local autenticado; o fluxo exibiu 31 etapas e 54 ligações. O teste de autorização concorrente, a suíte de segurança, a verificação de tipos, o lint dos arquivos alterados e os 29 testes unitários de Pipelines passaram. O lint geral passou após adequar o fixture CommonJS; permanecem 122 avisos preexistentes em outros módulos. A ponte local, o agendamento do Windows e o repositório `_PY` não foram alterados. O Portal foi integrado à branch `prod` e publicado na Vercel; a configuração de tenants do Pipelines em produção continua limitada à demonstração enquanto a operação real fica em localhost.

Os tópicos 4, 7, 10, 13, 14, 18, 20, 24, 25 e 28 não justificam uma mudança geral agora: a busca por texto é local, não há tarefa de IA no caminho do relatório, Redis/fila/balanceamento acrescentariam infraestrutura, e as leituras principais são Firestore ou Power BI. O Next.js já pré-renderiza páginas elegíveis. A necessidade de observabilidade externa deve ser revista com medições reais antes de alterar serviços.

## Medição e limite atual

Use `?perf=1` na URL do relatório para ver, no console, `Server-Timing` da API de incorporação e os tempos até `loaded` e `rendered` do Power BI. Esses dados também ficam nos atributos `data-perf-server-timing` e `data-perf-first-rendered-ms` do elemento principal da página, sem expor o token. Nas medições da prévia anteriores a esta rodada, a primeira renderização levou aproximadamente 4,8–5,2 s com relatório frio e 3,5–3,8 s aquecido. Esses números incluem tempo da Microsoft e variam com rede, cache e relatório. Em uma amostra comparativa de abertura completa, produção levou cerca de 9 s e a prévia em `iad1` cerca de 7,9 s; outra abertura em produção passou de 24 s. Ainda não há evidência de ganho de 10× nem comparação controlada suficiente para afirmar a vantagem da região `gru1`.

Na prévia em `gru1`, a API de incorporação levou 1.935 ms em uma chamada fria (1.393 ms na autorização) e 516/472 ms em duas chamadas aquecidas. A referência aquecida anterior em `iad1` era de aproximadamente 670 ms. O primeiro `rendered` observado levou 9.989/6.730 ms; em outra recarga o evento não chegou e o fallback retirou o carregador. A proximidade com o Firestore parece reduzir parte da espera do backend, mas a variação do Power BI domina a abertura completa. Não usar essas poucas amostras como garantia de latência.
