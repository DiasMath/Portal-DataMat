# Login do Portal DataMat

## Referências e contexto

- [Site DataMat, página inicial](https://datamat.com.br/) e [Dados & BI](https://datamat.com.br/dados-bi): páginas inspecionadas visualmente em 02/12/2026, em tela desktop. O código local de `D:\DATAMAT\DataMat-Site` confirmou os valores abaixo.
- [Tela de cadastro da Rive](https://screenrove.com/login-pages/rive-signup): referência de composição escolhida pelo usuário. A cena animada ocupa o painel de marca e o formulário fica limpo no painel escuro. A composição, o símbolo e as cores do Portal são da DataMat.

## Sistema visual observado no site

| Papel | Valor encontrado no código do site |
| --- | --- |
| Âmbar da marca | `#FFB03F` |
| Fundo do hero | `#171719` |
| Grafite de painéis | `#242326` |
| Texto principal | `#F5F0E7` |
| Texto secundário | `#B9B6B1` |
| Tipografia | DM Sans |

O hero da página inicial combina mensagem grande à esquerda com símbolo vertical, órbitas, pontos de luz e brilho âmbar à direita. O topo de Dados & BI usa um símbolo muito grande, quase branco, com opacidade de `0.05` e desfoque de `1.5px` atrás do conteúdo. As páginas mantêm texto legível sobre fundos escuros e usam o âmbar como destaque, não como fundo dominante.

## Aplicação no login

- Tela inteira, com cerca de 60% para a marca e 40% para o formulário em desktop; áreas empilhadas em telas estreitas.
- Logo horizontal grande e sem rotação. O símbolo laranja central também fica em pé.
- O painel esquerdo reutiliza a distribuição e os tempos das três órbitas do hero do site: 2, 2 e 3 pontos, com voltas de aproximadamente 26, 42 e 64 segundos. Os diâmetros de 56%, 77% e 98% mantêm espaços iguais entre as linhas. Os pontos têm 8, 8 e 6 pixels.
- O `canvas` do site desenha estrelas que se deslocam e piscam, duas nebulosas suaves e estrelas cadentes a cada 2 a 4 segundos. A densidade das estrelas foi reduzida para 55% porque o painel do login é menor. A textura pontilhada fica discreta sobre o céu.
- O símbolo central usa as mesmas três formas SVG do site. Ele pulsa continuamente; as barras se preenchem na entrada e, a cada card, esvaziam juntas e voltam uma a uma. Há um pulso mais forte quando a solução retorna à órbita.
- Quatro cards circulam nas órbitas por volta de 600 segundos. Cada problema viaja até o símbolo e retorna como solução, acompanhado por uma linha de status digitada. O céu e as animações pausam quando a aba ou a cena deixam de estar visíveis.
- A legenda “Do dado à decisão.” começa com um traço âmbar vertical. O tempo com a marca completamente preenchida entre os cards foi reduzido para o ciclo recomeçar mais cedo.
- Os dois painéis ficam em dark mode: hero `#171719` e formulário em grafite `#242326`. O logo horizontal original tem letras claras sobre o fundo escuro.
- A verificação de sessão e o redirecionamento mostram somente o símbolo DataMat animado, com rótulo acessível. O `BrandLoadingGate` aguarda as três barras terminarem o preenchimento antes de revelar o conteúdo ou navegar, inclusive em rotas protegidas e no relatório incorporado. Listas de empresas, dashboards e recursos, tabelas administrativas e cards de estatísticas e atividade usam skeletons com a forma do conteúdo; o iframe do Power BI usa a marca, sem simular dados do relatório.
- A recuperação de senha troca os campos do painel direito sem navegar para outra página; o e-mail é reutilizado e o envio do link mostra a confirmação no mesmo lugar.
- Até 1023 px, a cena animada é ocultada para deixar o formulário acessível sem rolagem decorativa nem cards comprimidos. Em notebooks baixos, o tamanho da cena é limitado pela altura da janela.
- Os campos mantêm uma borda neutra e visível ao receber foco, sem brilho externo. Dois traços SVG arredondados por campo desenham a borda âmbar a partir do topo esquerdo e a removem no mesmo sentido ao desfocar, sem emendas ou ponto inicial aparente. As animações da marca permanecem ativas independentemente da preferência de movimento do dispositivo. Botões e links exibem contorno visível ao navegar por teclado. A borda normal dos campos mantém contraste de 3,6:1 com o fundo.
- A marca cinza gigante e desfocada usada no topo de Dados & BI foi testada no login e removida por preferência visual. O formulário conserva os campos e o fluxo de autenticação existentes.

O login conserva as cores e a tipografia do site. Fontes consultadas: `DataMat-Site/src/pages/HomeHero.tsx`, `src/pages/hero/sky.ts`, `src/content/hero.ts`, `src/components/DatamatSymbol.tsx` e `src/styles/pages/home-hero.css`. A adaptação visual está em `src/components/login/LoginHero.tsx`, `loginSky.ts`, `symbolBars.ts` e `src/app/portal-brand.css`.
