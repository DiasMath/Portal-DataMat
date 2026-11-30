# Live API SQL no Portal

O Workbench existente agora mostra fontes API REST em uma seção própria da
barra lateral. A importação OpenAPI, a execução SQL e o acompanhamento de
progresso passam por `/api/sql/live/*`, que valida a permissão master admin
e encaminha ao FastAPI configurado no servidor. O navegador não recebe a chave interna nem
credenciais da API externa. As conexões MySQL mantêm as rotas e executor
anteriores.

Configure `.env.local` com `LIVE_API_URL=http://127.0.0.1:8002` e
`LIVE_API_INTERNAL_KEY` igual ao valor de `_PY/.env.live`. Inicie com
`npm run dev`, a partir da raiz do Portal. O backend deve estar
iniciado em `127.0.0.1:8002` com um worker. No checkout local com alterações
em `package.json` e `package-lock.json`, preserve o `node_modules` existente;
não rode `npm ci` antes de revisar essas alterações.

As instruções completas de importação, orçamento, sintaxe SQL, credenciais,
testes e encerramento estão em `../_PY/docs/live-api-sql.md` nos checkouts
irmãos usados nesta implementação.

## Produção

O Portal é publicado pela Vercel. Configure `LIVE_API_URL` e
`LIVE_API_INTERNAL_KEY` nas variáveis **Production** do projeto na Vercel e
faça um novo deploy. A URL deve ser HTTPS e apontar para o FastAPI publicado;
`127.0.0.1` só funciona no desenvolvimento local. Configure a mesma chave
interna no FastAPI de produção.
O FastAPI deve estar ativo antes de usar as fontes REST no Workbench. O
catálogo `.live_api` e os tokens OAuth do tenant são locais e não acompanham o
Git; importe uma API pública novamente no ambiente de produção para validar a
ponte.
O procedimento de publicação do serviço Python está em
`_PY/docs/deploy-live-api-render.md`.

No plano gratuito da Render, a primeira chamada após inatividade pode demorar
cerca de um minuto. O Portal aguarda esse início. Como a Render apaga os
arquivos temporários ao suspender ou reiniciar o serviço, conexões importadas e
coletas precisam ser recriadas. OAuth de tenant não fica disponível de forma
estável nessa configuração de teste.
