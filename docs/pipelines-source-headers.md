# Cabeçalhos de fontes arquivo e Google

`tools/pipelines-agent/source_header_probe.py` oferece leitores limitados de nomes de campos para a pré-validação de mappings. É uma biblioteca local, ainda sem rota nem botão no Portal. Não executa jobs nem lê valores de registros.

- CSV/TXT: lê no máximo 64 KiB da primeira linha física de um arquivo dentro de uma raiz explicitamente autorizada. Aceita UTF-8 com ou sem BOM e delimitador configurado; rejeita symlinks, saída da raiz, extensão diferente, nomes repetidos e cabeçalho inválido. Um CSV de uma linha sem quebra de linha final é aceito.
- Sheets: reduz a faixa configurada de colunas para a linha 1 antes de chamar um leitor injetado. Não aceita faixa que inclua linhas de dados.
- Drive: consulta metadados por um leitor injetado. Apenas planilhas Google nativas seguem para leitura do cabeçalho via Sheets; arquivos binários, inclusive XLSX, ficam sem observação.

Os nomes podem ter espaços e acentos, como `Data Emissão`; são normalizados no contrato `SourceObservation` do Portal como evidência parcial (`complete: false`). Um cabeçalho presente não confirma que toda linha da origem tenha um valor para cada campo.

Testes com arquivos temporários e APIs falsas: `python -m unittest discover -s tools/pipelines-agent/tests -p 'test_source_header_probe.py' -v`. Nenhum arquivo de cliente, token Google ou API externa foi acessado nestes testes.

Para uso real, ainda faltam um vínculo explícito entre alias da fonte e arquivo/ID permitido, um leitor autenticado somente leitura do Google e uma rota local com autenticação, limites e armazenamento apenas dos nomes observados.
