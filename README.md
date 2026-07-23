# MCP Tiny

Servidor **MCP remoto** para a [API v3 do Tiny ERP](https://erp.tiny.com.br/public-api/v3/swagger/index.html), rodando em **Cloudflare Workers**. Ferramenta de **desenvolvimento/debug**: o time aponta o MCP para a conta de **qualquer cliente** (passando o `access_token` daquele cliente) e trabalha com dados reais — pedidos, notas, estoque, particularidades — sem o cliente precisar reautenticar nada.

- **Transporte:** Streamable HTTP (`/mcp`)
- **Auth do chamador:** service token compartilhado (`Authorization: Bearer …`)
- **Token do cliente:** header `X-Tiny-Access-Token` (pass-through, **somente leitura** — o MCP nunca renova)
- **Stateless:** sem Durable Objects, sem KV, sem credenciais do Tiny no Worker

> **Produção:** `https://mcp-tiny.bconnector.com.br` — endpoint MCP em `…/mcp`.

## Modelo de auth

A API v3 do Tiny é **OAuth 2.0** (Bearer token). Cada app de vocês já guarda e renova o token
de cada cliente. O MCP **não gerencia token nenhum**: o chamador envia um `access_token` válido
e o MCP só o repassa para a API do Tiny. É o **mesmo modelo do MCP Bling**.

```
você (Claude Code) ──(Bearer SERVICE_TOKEN + X-Tiny-Access-Token)──► MCP Worker ──► API Tiny do cliente
```

O MCP é **read-through**: recebe um `access_token` já válido e nunca renova. Quem renova continua
sendo o app dono do token (assim não invalidamos o token que o app usa em produção).

## Endpoints

| Método | Rota | Auth | Descrição |
|---|---|---|---|
| GET | `/` | — | Landing/health |
| POST | `/mcp` | `Bearer SERVICE_TOKEN` + `X-Tiny-Access-Token` | Endpoint MCP (Streamable HTTP) |

## Arquivos

| Arquivo | Papel |
|---|---|
| `src/index.ts` | Worker: valida o service token e monta o handler MCP por requisição |
| `src/tools.ts` | Tools MCP (CRUD genérico por `recurso` + escotilha) |
| `src/tiny-client.ts` | `createRequester(accessToken)` — chamadas à API com o token recebido |

## Setup

```bash
npm install
npx wrangler secret put SERVICE_TOKEN   # token compartilhado entre quem usa o MCP
npm run deploy
```

Para dev local: copie `.dev.vars.example` para `.dev.vars` e preencha o `SERVICE_TOKEN`.

## Uso (Claude Code / VS Code)

Pegue o **`access_token` vivo** do cliente-alvo (aquele que o app daquele cliente já usa) e configure:

```json
{
  "mcpServers": {
    "tiny": {
      "type": "http",
      "url": "https://mcp-tiny.bconnector.com.br/mcp",
      "headers": {
        "Authorization": "Bearer ${TINY_SERVICE_TOKEN}",
        "X-Tiny-Access-Token": "${TINY_ACCESS_TOKEN}"
      }
    }
  }
}
```

> Use `${...}` para o Claude Code expandir variáveis de ambiente — assim você **não commita
> segredo**. Defina `TINY_SERVICE_TOKEN` (o service token) e `TINY_ACCESS_TOKEN` (o token do
> cliente do momento) no ambiente. Quando o `access_token` expirar, atualize a env var com um
> novo (pego do app daquele cliente) e reconecte (`/mcp`).

**Testar no Inspector:** `npx @modelcontextprotocol/inspector` → Transport `Streamable HTTP`,
URL `…/mcp`, e em Headers adicione `Authorization: Bearer <SERVICE_TOKEN>` e
`X-Tiny-Access-Token: <token>`.

## Tools disponíveis

São **6 tools**: 5 genéricas tipadas (CRUD) parametrizadas pelo `recurso`, + uma escotilha.

| Tool | Descrição |
|---|---|
| `tiny_listar` | Lista (paginado por `limit`/`offset`) registros de um recurso, com `filtros` de query |
| `tiny_obter` | Detalhe de um registro por ID |
| `tiny_criar` | Cria um registro (POST) |
| `tiny_atualizar` | Atualiza um registro (PUT, ou PATCH com `parcial=true`) |
| `tiny_excluir` | Remove um registro (DELETE) |
| `tiny_request` | **Escotilha**: sub-rotas/endpoints especiais (`/info`, `/pedidos/{id}/marcadores`, `/notas/{id}/emitir`, etc.) |

O parâmetro **`recurso`** é um enum que cobre os principais módulos do Tiny (produtos, servicos,
contatos, pedidos, notas, ordem-compra, ordem-servico, contas-pagar, contas-receber, categorias,
categorias-receita-despesa, marcas, listas-precos, depositos, formas-envio, formas-pagamento,
formas-recebimento, intermediadores, tags, grupos-tags, vendedores, usuarios, expedicao, separacao,
crm-assuntos, crm-estagios). O mapa recurso→path está em `src/tools.ts`.

> **Nota sobre `categorias`:** no Tiny a listagem fica em `/categorias/todas` (o mapa já trata isso).
> Recursos como `vendedores`, `usuarios`, `grupos-tags`, `separacao` e `categorias-receita-despesa`
> só têm listagem. Para sub-rotas específicas de cada módulo, use `tiny_request`.

## Modo somente-leitura (padrão)

Você opera sobre a conta de **produção** do cliente, então o MCP é **somente-leitura por padrão**:
expõe apenas `tiny_listar`, `tiny_obter` e `tiny_request` (limitado a GET). As tools de escrita
nem aparecem.

Para habilitar escrita (`tiny_criar`/`tiny_atualizar`/`tiny_excluir` e métodos não-GET no
`tiny_request`), envie o header na conexão:

```
X-Tiny-Allow-Write: true
```

**Kill-switch global:** defina o secret/var `FORCE_READ_ONLY=true` no Worker para travar tudo em
somente-leitura, ignorando o header (`npx wrangler secret put FORCE_READ_ONLY`).

> Mesmo com escrita habilitada: `tiny_criar`/`tiny_atualizar`/`tiny_excluir` **alteram dados
> reais** do cliente. Use com cuidado.
