# Exibição dos dashboards Power BI

A rota `/dashboard/[companyId]/[dashboardId]` incorpora todos os relatórios com a mesma implementação. O cadastro do dashboard define o modo de exibição, a cor de fundo e a largura das duas laterais. A rota `/responsive-preview` permanece como alias. A autenticação Firebase e a emissão do token Embed continuam no backend.

## Ajuste e aparência

- **Ajustar à tela sem deformar** é o padrão para dashboards novos e antigos sem configuração. Páginas comuns usam o layout original do relatório, ajustado proporcionalmente pelo Power BI. Os rótulos, círculos e gráficos mantêm suas proporções. Se a proporção da página for diferente da janela, pode restar espaço ao redor dela.
- **Tamanho original do Power BI** mantém `FitToWidth`. Páginas publicadas com proporção mais alta que 4:3 também usam o ajuste à largura e a rolagem vertical do próprio Power BI. Nesse caso, o layout customizado usa as dimensões publicadas da página e não altera os visuais. A API do embed não expõe a rolagem interna da página; a proporção publicada é o critério disponível para identificá-las. Páginas de desenho incomum precisam de conferência visual.
- O fundo externo da incorporação é transparente. O mesmo tom escolhido no cadastro preenche o entorno e as duas laterais, dando continuidade visual. A largura é única para ambos os lados (0 a 48 px, 12 px por padrão). A cor padrão é `#071b3a`. A seleção é manual; o Portal não lê pixels nem identifica automaticamente as cores de um iframe de outra origem.
- O painel nativo de filtros do Power BI fica visível, porém recolhido, à direita em todos os modos. Os filtros e a navegação interna do relatório continuam sob controle do Power BI. Trocar de página atualiza o ajuste sem recriar o relatório.
- O ajuste proporcional, a transparência e o painel de filtros usam opções oficiais do SDK. Não há `scaleY`, esticamento CSS nem tratamento especial para um relatório específico.

## Validação

Conferir no navegador com um dashboard real: página sem rolagem, página alta com rolagem, navegação entre elas, filtros do painel direito, troca de período, rótulos legíveis e continuidade da cor lateral em notebook e monitor. A largura das faixas deve ser igual dos dois lados. O DevTools do Brave pode emular DPR 2 por padrão e produzir um iframe Power BI com metade da largura CSS; para comparar janelas, usar DPR 1 ou uma janela real.

O aviso `[Violation] Permissions policy violation: unload is not allowed in this document` é emitido pelo script dentro do iframe Power BI. Em verificações anteriores, não impediu a renderização ou as interações.

Referências: [layout e escala do Power BI Embedded](https://learn.microsoft.com/en-us/javascript/api/overview/powerbi/custom-layout) e [fundo transparente e painel de filtros](https://learn.microsoft.com/en-us/javascript/api/overview/powerbi/configure-report-settings).
