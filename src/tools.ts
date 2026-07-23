import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TinyRequester } from "./tiny-client";

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

const ok = (data: unknown): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
});

const fail = (e: unknown): ToolResult => ({
  content: [{ type: "text", text: `Erro: ${e instanceof Error ? e.message : String(e)}` }],
  isError: true,
});

/**
 * Registro de recursos da API v3 do Tiny ERP.
 * chave (usada no enum `recurso`) -> { path (base p/ POST e /{id}), listPath (GET lista), rótulo }.
 * Quando `listPath` é omitido, a listagem usa o próprio `path`.
 * Paths conferidos contra o swagger oficial (public-api/v3).
 */
type ResourceDef = { path: string; listPath?: string; label: string };

const RESOURCES = {
  produtos: { path: "produtos", label: "Produtos" },
  servicos: { path: "servicos", label: "Serviços" },
  contatos: { path: "contatos", label: "Contatos (clientes/fornecedores)" },
  pedidos: { path: "pedidos", label: "Pedidos de venda" },
  notas: { path: "notas", label: "Notas fiscais" },
  "ordem-compra": { path: "ordem-compra", label: "Ordens de compra" },
  "ordem-servico": { path: "ordem-servico", label: "Ordens de serviço" },
  "contas-pagar": { path: "contas-pagar", label: "Contas a pagar" },
  "contas-receber": { path: "contas-receber", label: "Contas a receber" },
  // A listagem de categorias fica em /categorias/todas; detalhe/criar/editar em /categorias[/{id}].
  categorias: { path: "categorias", listPath: "categorias/todas", label: "Categorias de produtos" },
  "categorias-receita-despesa": {
    path: "categorias-receita-despesa",
    label: "Categorias de receita/despesa (somente listagem)",
  },
  marcas: { path: "marcas", label: "Marcas" },
  "listas-precos": { path: "listas-precos", label: "Listas de preços" },
  depositos: { path: "depositos", label: "Depósitos" },
  "formas-envio": { path: "formas-envio", label: "Formas de envio" },
  "formas-pagamento": { path: "formas-pagamento", label: "Formas de pagamento" },
  "formas-recebimento": { path: "formas-recebimento", label: "Formas de recebimento" },
  intermediadores: { path: "intermediadores", label: "Intermediadores" },
  tags: { path: "tags", label: "Tags" },
  "grupos-tags": { path: "grupos-tags", label: "Grupos de tags (somente listagem)" },
  vendedores: { path: "vendedores", label: "Vendedores (somente listagem)" },
  usuarios: { path: "usuarios", label: "Usuários (somente listagem)" },
  expedicao: { path: "expedicao", label: "Expedição" },
  separacao: { path: "separacao", label: "Separação (somente listagem)" },
  "crm-assuntos": { path: "crm/assuntos", label: "CRM - Assuntos" },
  "crm-estagios": { path: "crm/estagios", label: "CRM - Estágios" },
} as const satisfies Record<string, ResourceDef>;

type ResourceKey = keyof typeof RESOURCES;
const RESOURCE_KEYS = Object.keys(RESOURCES) as [ResourceKey, ...ResourceKey[]];
const RESOURCE_DOC = RESOURCE_KEYS.map((k) => `${k} = ${RESOURCES[k].label}`).join("; ");

const basePathFor = (recurso: ResourceKey): string => `/${RESOURCES[recurso].path}`;
const listPathFor = (recurso: ResourceKey): string => {
  const def = RESOURCES[recurso] as ResourceDef;
  return `/${def.listPath ?? def.path}`;
};

const recursoSchema = z
  .enum(RESOURCE_KEYS)
  .describe(`Recurso da API v3 do Tiny. Opções: ${RESOURCE_DOC}`);

const idSchema = z.union([z.number().int(), z.string()]).describe("ID do registro");

const filtrosSchema = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .optional()
  .describe(
    "Filtros adicionais de query string, conforme o recurso. " +
      'Ex: {"nome":"cadeira","situacao":"A","dataInicial":"2024-01-01","dataFinal":"2024-12-31","cpfCnpj":"..."}',
  );

const dadosSchema = z
  .record(z.string(), z.any())
  .describe("Objeto JSON com os campos do registro, conforme a documentação do recurso.");

/**
 * Registra as tools do MCP. `request` executa chamadas à API do Tiny já
 * autenticadas com o access_token do tenant da requisição atual.
 *
 * Estratégia: 5 tools genéricas tipadas (CRUD) parametrizadas por `recurso`
 * (cobre os principais módulos do Tiny sem explodir a contagem de tools) + uma
 * escotilha `tiny_request` para sub-rotas e endpoints especiais (marcadores,
 * lancar-contas, emitir, gerar-nota-fiscal, /info, /contatos/tipos, etc.).
 *
 * `options.readOnly` (padrão true): quando ligado, NÃO registra as tools de
 * escrita (criar/atualizar/excluir) e o `tiny_request` só aceita GET.
 */
export function registerTools(
  server: McpServer,
  request: TinyRequester,
  options: { readOnly?: boolean } = {},
): void {
  const readOnly = options.readOnly ?? true;

  server.registerTool(
    "tiny_listar",
    {
      title: "Listar registros de um recurso",
      description:
        "Lista (paginado) registros de qualquer recurso da API v3 do Tiny. " +
        "Paginação por limit/offset. Para sub-recursos ou endpoints especiais, use tiny_request.",
      inputSchema: {
        recurso: recursoSchema,
        limit: z.number().int().min(1).max(100).optional().describe("Itens por página (padrão/máx. do Tiny)"),
        offset: z.number().int().min(0).optional().describe("Deslocamento (nº de itens a pular)"),
        filtros: filtrosSchema,
      },
    },
    async ({ recurso, limit, offset, filtros }) => {
      try {
        return ok(
          await request("GET", listPathFor(recurso), {
            query: { limit, offset, ...(filtros ?? {}) },
          }),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "tiny_obter",
    {
      title: "Obter um registro por ID",
      description: "Retorna os detalhes de um registro de um recurso, pelo seu ID.",
      inputSchema: { recurso: recursoSchema, id: idSchema },
    },
    async ({ recurso, id }) => {
      try {
        return ok(await request("GET", `${basePathFor(recurso)}/${id}`));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---- Tools de escrita (apenas fora do modo somente-leitura) -------------
  if (!readOnly) {
    server.registerTool(
      "tiny_criar",
      {
        title: "Criar um registro",
        description: "Cria um novo registro (POST) no recurso informado.",
        inputSchema: { recurso: recursoSchema, dados: dadosSchema },
      },
      async ({ recurso, dados }) => {
        try {
          return ok(await request("POST", basePathFor(recurso), { body: dados }));
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "tiny_atualizar",
      {
        title: "Atualizar um registro",
        description:
          "Atualiza um registro existente. Usa PUT (substituição) por padrão; " +
          "informe parcial=true para PATCH (atualização parcial).",
        inputSchema: {
          recurso: recursoSchema,
          id: idSchema,
          dados: dadosSchema,
          parcial: z.boolean().optional().describe("true = PATCH (parcial); padrão = PUT"),
        },
      },
      async ({ recurso, id, dados, parcial }) => {
        try {
          return ok(
            await request(parcial ? "PATCH" : "PUT", `${basePathFor(recurso)}/${id}`, {
              body: dados,
            }),
          );
        } catch (e) {
          return fail(e);
        }
      },
    );

    server.registerTool(
      "tiny_excluir",
      {
        title: "Excluir um registro",
        description: "Remove (DELETE) um registro do recurso, pelo seu ID.",
        inputSchema: { recurso: recursoSchema, id: idSchema },
      },
      async ({ recurso, id }) => {
        try {
          return ok(await request("DELETE", `${basePathFor(recurso)}/${id}`));
        } catch (e) {
          return fail(e);
        }
      },
    );
  } // fim das tools de escrita

  // ---- Escotilha genérica -------------------------------------------------
  server.registerTool(
    "tiny_request",
    {
      title: "Requisição genérica à API do Tiny",
      description:
        "Faz uma requisição arbitrária à API v3 do Tiny. Use para sub-rotas e endpoints " +
        "especiais não cobertos pelas tools CRUD — ex: '/info', '/contatos/tipos', " +
        "'/contatos/{id}/pessoas', '/pedidos/{id}/gerar-nota-fiscal', '/notas/{id}/emitir', " +
        "'/produtos/{id}/estoque', '/estoque/{idProduto}', '/pedidos/{id}/marcadores'. " +
        "O 'caminho' é relativo a https://api.tiny.com.br/public-api/v3 e deve começar com '/'.",
      inputSchema: {
        metodo: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
        caminho: z.string().describe("Ex: '/info', '/pedidos/123/marcadores', '/estoque/456'"),
        query: z
          .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
          .optional()
          .describe("Parâmetros de query string"),
        corpo: z.any().optional().describe("Corpo JSON para POST/PUT/PATCH"),
      },
    },
    async ({ metodo, caminho, query, corpo }) => {
      if (readOnly && metodo !== "GET") {
        return fail(
          "Modo somente-leitura ativo: apenas GET é permitido. Para habilitar escrita, " +
            "envie o header X-Tiny-Allow-Write: true (e o Worker não pode estar com FORCE_READ_ONLY).",
        );
      }
      try {
        return ok(await request(metodo, caminho, { query, body: corpo }));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
