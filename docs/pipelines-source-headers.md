# Cabeçalhos de fontes arquivo e Google

`tools/pipelines-agent/source_header_probe.py` oferece leitores limitados de nomes de campos para a pré-validação de mappings. O leitor CSV/TXT está ligado à rota local `/api/pipelines/local-file-source` e ao formulário de fonte Arquivo. Não executa jobs nem lê valores de registros.

- CSV/TXT: lê no máximo 64 KiB da primeira linha física de um arquivo dentro de uma raiz explicitamente autorizada. Aceita UTF-8 com ou sem BOM e delimitador configurado; rejeita symlinks, saída da raiz, extensão diferente, nomes repetidos e cabeçalho inválido. Um CSV de uma linha sem quebra de linha final é aceito.
- Sheets: reduz a faixa configurada de colunas para a linha 1 antes de chamar um leitor injetado. Não aceita faixa que inclua linhas de dados.
- Drive: consulta metadados por um leitor injetado. Apenas planilhas Google nativas seguem para leitura do cabeçalho via Sheets; arquivos binários, inclusive XLSX, ficam sem observação.

Os nomes podem ter espaços e acentos, como `Data Emissão`; são normalizados no contrato `SourceObservation` do Portal como evidência parcial (`complete: false`). Um cabeçalho presente não confirma que toda linha da origem tenha um valor para cada campo.

Testes com arquivos temporários e APIs falsas: `python -m unittest discover -s tools/pipelines-agent/tests -p 'test_source_header_probe.py' -v`. Nenhum arquivo de cliente, token Google ou API externa foi acessado nestes testes.

O CSV/TXT real exige opt-in e uma allowlist local por tenant, nome da fonte, aliases de conexão/objeto/arquivo, caminho relativo e delimitador. A rota exige sessão `master_admin`, mesma origem, host local, corpo de até 4 KiB e retorno limitado. O browser nunca fornece um caminho. Veja `tools/pipelines-agent/LOCAL_FILE_HEADER.md` para a configuração exata. Nesta rodada a UI mostrou o leitor desabilitado, como esperado sem allowlist configurada.

O job **Carga STG File Metas Vendedor** da LOJAJUNTOS é, no código original, do tipo `google_sheets`; o CSV informado nele é o destino local da extração. Este leitor de arquivo não deve tratar esse CSV como prova da origem da planilha. O leitor Google autenticado somente leitura foi ligado ao formulário de fonte Google Sheets e validado com o cabeçalho real; veja `docs/pipelines-local-sheets-header.md`. Ainda falta vincular essa observação à validação geral dos mappings. Drive binário segue sem suporte.
