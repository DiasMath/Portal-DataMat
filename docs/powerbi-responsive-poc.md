# Power BI responsivo: prévia da Home e FIN | Overview

A prévia fica isolada em `/dashboard/[companyId]/[dashboardId]/responsive-preview`. A rota normal do relatório permanece intacta. O Portal usa a incorporação autenticada existente: Firebase autentica o usuário no Portal e o backend emite um token Embed para o Power BI. A prévia consulta as páginas e os visuais com a API JavaScript oficial.

## Como funciona

- A Home e a FIN | Overview permanecem como foram publicadas no Power BI: mesmo fundo, visuais, posições, filtros e navegação. Nenhum visual é movido individualmente.
- Um `ResizeObserver` mede a área real disponível. O iframe recebe diretamente essa largura, deixando o Power BI ajustar a página publicada à largura da janela. A altura usa as dimensões de cada página informadas pela API, com 40 px para a faixa de avaliação. Só a altura restante é esticada via `scaleY()`. A navbar compacta cobre a faixa de avaliação, como na rota atual.
- O painel de filtros nativo da incorporação fica oculto para não criar uma faixa branca lateral. O filtro de período desenhado dentro do próprio relatório continua acessível.
- Os controles da prévia permitem alternar entre o relatório esticado e o original, ir à Home e voltar à Overview. A navegação entre páginas mantém o mesmo embed e o estado dos filtros. Só a troca entre os modos esticado e original recria o embed.
- `src/lib/powerbi-profiles/fin-overview.json` registra a identidade e as dimensões de referência da Overview. As dimensões das demais páginas vêm de `getPages().defaultSize`, sem catalogar cada visual.

## Teste no navegador

| Janela e área disponível | Ajuste do Power BI / vertical | Resultado |
| --- | ---: | --- |
| 1024 × 768 px | 0,53× / 1,48× | Relatório completo, sem faixa lateral nem rolagem da página; textos menores. |
| 1366 × 768 px | 0,71× / 1,13× | Relatório completo, sem faixa lateral nem rolagem da página. |
| 1920 × 1080 px | 1,00× / 1,15× | Relatório completo, sem faixa lateral nem rolagem da página. |

Nas três larguras, a página e o iframe ocuparam a largura da janela sem rolagem do documento. Um clique no gráfico alterou os outros indicadores e gerou o evento de seleção. Em 1366 × 768, o painel de filtros abriu, o ano foi alterado e restaurado, e o painel fechou. Após adicionar a escala por página, a Home e a FIN | Overview preencheram a janela em 1366 × 768; a navegação entre elas e para outra página do relatório funcionou sem recriar o embed. A navbar cobriu a faixa cinza de avaliação nas capturas.

Capturas com dados reais ficaram fora do Git em `outputs/powerbi-responsive-poc-notebook-compacto.jpg`, `outputs/powerbi-responsive-poc-notebook.jpg` e `outputs/powerbi-responsive-poc-monitor.jpg`.

### Como conferir no DevTools

No Brave, a barra de emulação usa **DPR 2 por padrão**. Com ela ligada e largura de 827 px, medimos no console do documento principal um iframe de **827 px**, enquanto o documento do Power BI dentro dele recebeu apenas **414 px** de viewport CSS. O relatório ocupou exatamente meia tela. Ao escolher **DPR 1**, passou a preencher a largura imediatamente. Fora da emulação, medimos o Power BI com **867 px** dentro de um iframe de **867 px**. Também conferimos a prévia com a barra ajustada para **1366 × 768 e DPR 1**: o relatório preencheu a largura disponível.

Para reproduzir corretamente: abra o DevTools, ative a barra de dispositivos, clique no menu `⋮` dessa barra, escolha **Add device pixel ratio** e selecione **1**. Depois defina **1366 × 768**. O campo **Zoom 100%** muda apenas a exibição da prévia no DevTools; ele não substitui o DPR. Confirme também com uma janela real do navegador e a emulação desligada. A hipótese anterior de que `Fit to window` ou a antiga transformação horizontal causava a meia largura estava incorreta: a medição identificou a emulação em DPR 2 como causa nesse teste.

O aviso `[Violation] Permissions policy violation: unload is not allowed in this document` vem do script do Power BI dentro do iframe, que tenta usar o evento `unload` e é bloqueado pela política do navegador. O relatório continuou carregando e aceitando interações; esse aviso não explica a meia largura.

## Verificação antes do deploy

- `npm run build`, `npm run type-check` e `npm run test:security` passaram.
- O lint dos arquivos alterados passou sem avisos. O lint geral terminou com 139 avisos em outras áreas e nenhum erro.
- A API que entrega o Embed Token já exige sessão e permissão para o dashboard e emite token de visualização com resposta `private, no-store`. A prévia usa essa mesma API; nenhum segredo foi adicionado aos arquivos da prévia.
- `npm run test:firestore-rules` não pôde rodar: o emulador Firestore não estava ativo na porta 8080 e a tentativa de iniciá-lo não concluiu neste ambiente. As regras do Firestore não foram alteradas por esta prova de conceito.
- A rota principal do dashboard permanece intacta. Esta prévia pode ser publicada e validada sem torná-la a rota padrão.

## Limites para decidir o uso

1. O Power BI ajusta a largura e o Portal estica a altura. Em janelas com proporção diferente da página original, fontes, círculos e gráficos ficam deformados. O proprietário do relatório aceitou esse efeito para preencher a tela sem rearranjo ou rolagem. A prévia foi conferida no Brave local; a rota publicada ainda precisa de conferência antes de substituir a atual.
2. Essa técnica escala pixels do relatório; ela não cria um layout responsivo interno no Power BI nem aumenta a legibilidade dos textos no notebook. Alterar o tamanho de fonte ou a composição exigiria editar o relatório ou reposicionar visuais.
3. A incorporação existente usa **app owns data** com token Embed e identidade de serviço. O licenciamento é gerido fora desta prova de conceito e não foi alterado. O aviso de avaliação gratuita ainda apareceu no teste local; verificar a configuração efetiva da incorporação no ambiente publicado.

Referências: [Power BI: incorporação para sua organização](https://learn.microsoft.com/en-us/power-bi/developer/embedded/embed-organization-app) e [passagem para produção](https://learn.microsoft.com/en-us/power-bi/developer/embedded/move-to-production).
