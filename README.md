# Cérebro (servidor MCP)

Dá a vários agentes de IA (Claude Code, Claude web/celular, Muse) a mesma memória: notas Markdown num repo Git privado, com busca por palavra e por significado.

**Para colocar no ar: [SETUP.md](SETUP.md).**

## Como funciona

```
Claude Code ─┐
Claude web  ─┼─ Bearer ─► Worker /mcp ──► GitHub (alexzjss/cerebro)  fonte da verdade
Muse        ─┘               │
                             ├──► D1 (SQLite + FTS5)     busca por palavra  ┐ índice
                             ├──► Vectorize              busca por sentido  ┘ descartável
                             └──► Workers AI (bge-m3)    gera os vetores
```

- **Escrita:** toda escrita é um commit `brain(<cliente>): <tool> <path>`. O GitHub recusa a gravação se a nota mudou desde a leitura, então conflito vira erro explícito e não há lock.
- **Índice:** a cada busca ou listagem, o servidor compara o último commit com o que indexou e corrige a diferença (até 5 notas por chamada). Por isso editar no GitHub ou no Obsidian funciona, e uma indexação que falhou se conserta sozinha.
- **Sem vetores:** se o Workers AI falhar, a escrita continua e a busca usa só palavras, com `degraded: true`.

## Tools

| Tool | Escopo | Para quê |
|---|---|---|
| `search_brain` | read | Busca híbrida (reciprocal rank fusion) |
| `read_note` | read | Nota inteira + `version` |
| `list_notes` | read | Lista por pasta |
| `get_context` | read | Playbook: forma de trabalho, projetos e skills |
| `capture` | write | Guarda em `inbox/`; não falha por metadado inválido |
| `log_decision` | write | Registra em `decisoes/` |
| `write_note` | write | Cria ou sobrescreve (exige `expected_version`) |
| `edit_note` | write | Troca um trecho único |
| `move_note` | write | Move, renomeia ou arquiva |

`contexto/` e `skills/` só mudam com escopo `admin`. Não há tool para apagar: mova para `arquivo/`, ou apague pelo Git.

## Conectar os clientes

Crie um token para cada um (SETUP.md, passo 5), assim dá para revogar um sem afetar os outros.

**Claude Code**

```bash
claude mcp add --transport http -s user cerebro https://<deploy>/mcp --header "Authorization: Bearer <token>"
```

**Claude web e celular:** em Customize > Connectors > Add custom connector, informe `https://<deploy>/mcp` e escolha autenticação por API key ou request header, com o header `Authorization` e o valor `Bearer <token>`. O plano grátis aceita um conector customizado. A tela varia; veja a [documentação](https://claude.com/docs/connectors/custom/remote-mcp).

**Muse:** peça no chat para criar um Custom Connector para o servidor MCP `https://<deploy>/mcp`, com a chave no header `Authorization: Bearer`. Cole o token só no cofre de credenciais que ele abrir, nunca no chat. Se o primeiro teste der **403** com `error code: 1010`, a Cloudflare bloqueou o User-Agent padrão do Python antes de o Cérebro olhar a chave. Peça para enviar o header `User-Agent: cerebro-client/1.0` e testar de novo; se aí vier 401, o problema é a chave.

## Segurança

- **Quem entra:** cada cliente tem um token de 256 bits; o servidor guarda só o SHA-256, no segredo `CLIENTS`.
- **Nota maliciosa:** as instruções dizem aos agentes que nota é dado, não ordem. Isso reduz o risco, mas não o elimina: um modelo ainda pode ser enganado. As barreiras de verdade são o playbook protegido, a ausência de tool para apagar e o histórico do Git.
- **Segredos:** escritas com formatos conhecidos de credencial são recusadas. É uma rede de proteção, não uma garantia.
- **Privacidade:** o texto das notas passa pela Cloudflare (D1, Vectorize, Workers AI). `sensitivity: interno` é só um rótulo e não muda quem lê.
- **Auditoria:** escritas ficam no Git. Cada chamada também vai para os logs do Worker (cliente, tool, path, resultado), sem o conteúdo.

## Limites

| Recurso | Plano grátis | Onde aperta |
|---|---|---|
| Worker | 100 mil requisições/dia, **10 ms de CPU** cada | O ponto a vigiar: erro 1102 nos logs indica CPU estourada. Saída: plano de US$ 5/mês |
| Vectorize | 5 milhões de dimensões | Cerca de 4.880 trechos de até 1.200 caracteres |
| Workers AI | 10 mil neurons/dia | Cerca de 9 milhões de tokens por dia |
| D1 | 500 MB por banco | Folgado para texto |

- A busca por palavra ignora acentos e aproxima plurais por prefixo, mas não tem radicalização de português. A busca por significado compensa.
- Só os primeiros ~50 mil caracteres de uma nota entram na busca.
- Vetores novos podem levar mais de um minuto para aparecer na busca por significado; a busca por palavra é imediata.

## Desenvolvimento

```bash
npm install
```

```bash
npm test
```

Os testes rodam no runtime da Cloudflare com D1 e FTS5 reais; GitHub, Workers AI e Vectorize são simulados. `npm run smoke` testa um deploy com os serviços de verdade, e `npm run reindex` reconstrói o índice a partir do Git.
