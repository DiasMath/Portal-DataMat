# Exibição dos dashboards Power BI

A rota `/dashboard/[companyId]/[dashboardId]` incorpora todos os relatórios com a mesma implementação. O cadastro do dashboard define o modo de exibição, a cor de fundo e a largura das duas faixas laterais. A autenticação Firebase e a emissão do token Embed continuam no backend.

## Ajuste e aparência

- **Tamanho original do Power BI** é o padrão para novos dashboards e registros sem modo salvo. Mantém `FitToWidth` sem ajuste vertical em todas as páginas do dashboard.
- **Preencher a tela** é opcional. Páginas comuns usam `FitToWidth` do Power BI e recebem um ajuste vertical no contêiner para ocupar a altura da janela. Páginas publicadas com proporção mais alta que 4:3 mantêm apenas o ajuste à largura e a rolagem vertical do Power BI. A proporção publicada é o critério disponível para identificá-las, pois o iframe não expõe a própria rolagem ao Portal. Dashboards já configurados explicitamente para preencher mantêm essa escolha.
- O mesmo tom escolhido no cadastro preenche o entorno e as duas faixas laterais, com largura de 0 a 48 px em cada lado (12 px por padrão). A cor padrão é `#071b3a`. A escolha de cor no Portal não altera os gráficos nem o fundo salvo dentro da página Power BI.
- O painel nativo de filtros fica visível, porém recolhido, à direita. Os filtros e a navegação interna continuam sob controle do Power BI.
- O preenchimento vertical pode alongar fontes, círculos e gráficos quando a proporção da página difere da janela. As faixas laterais melhoram a composição visual, mas não corrigem essa distorção. Para preservar proporções, selecionar **Tamanho original do Power BI**.

## Conferência visual

Conferir no navegador com um dashboard real: página comum sem faixas claras acima ou abaixo, página alta com rolagem, navegação entre elas, painel de filtros inicialmente recolhido, troca de período e legibilidade dos rótulos em notebook e monitor. Ao expandir os filtros, o Power BI pode mudar a largura interna do relatório sem expor essa medida ao Portal.

O DevTools do Brave pode emular DPR 2 por padrão e produzir um iframe Power BI com metade da largura CSS; para comparar janelas, usar DPR 1 ou uma janela real. O aviso `[Violation] Permissions policy violation: unload is not allowed in this document` é emitido pelo script dentro do iframe Power BI e não impediu interações em verificações anteriores.

Referência: [configuração do painel de filtros na incorporação](https://learn.microsoft.com/en-us/javascript/api/overview/powerbi/configure-report-settings).
