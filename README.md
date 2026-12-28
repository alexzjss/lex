<p align="center">
  <img src="docs/banner.svg" alt="Cérebro: uma memória para todos os seus agentes" width="100%">
</p>

<p align="center">
  <a href="https://github.com/alexzjss/lex/actions/workflows/ci.yml"><img src="https://github.com/alexzjss/lex/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/MCP-9_tools-ea580c" alt="MCP com 9 tools">
  <img src="https://img.shields.io/badge/Cloudflare-Workers-f38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers">
  <img src="https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white" alt="TypeScript">
</p>

<p align="center">
  <a href="SETUP.md"><b>Colocar no ar</b></a> ·
  <a href="#como-funciona">Como funciona</a> ·
  <a href="#tools">Tools</a> ·
  <a href="#conectar-os-clientes">Conectar</a> ·
  <a href="#segurança">Segurança</a>
</p>

O que você conta para um agente, os outros também sabem. O **Cérebro** é um servidor MCP que dá ao Claude Code, ao Claude web e celular e ao Muse a mesma memória: notas Markdown num repo Git privado, com busca por palavra e por significado.

| 🧠 Uma memória só | 📝 É só Markdown | 🔎 Busca híbrida | 🛡️ Nada se perde |
|---|---|---|---|
| Todos os agentes leem e escrevem no mesmo lugar | Edite pelo agente, no GitHub ou no Obsidian | Acha pela palavra ou pelo sentido | Toda escrita é um commit; não há tool para apagar |

## Como funciona

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#ffedd5','primaryBorderColor':'#f97316','primaryTextColor':'#431407','lineColor':'#ea580c','actorBkg':'#ffedd5','actorBorder':'#f97316','actorTextColor':'#431407','actorLineColor':'#f97316','signalColor':'#ea580c','signalTextColor':'#ea580c','labelBoxBkgColor':'#ffedd5','labelBoxBorderColor':'#f97316','labelTextColor':'#431407','loopTextColor':'#ea580c','sequenceNumberColor':'#ffffff','clusterBkg':'transparent','clusterBorder':'#f97316','titleColor':'#ea580c','edgeLabelBackground':'#ffedd5'}}}%%
flowchart LR
    CC([Claude Code]) & CW([Claude web]) & MU([Muse]) -- "MCP + Bearer" --> W{{"Worker /mcp"}}
    W <--> GH[("GitHub: notas<br/>fonte da verdade")]
    W <--> IDX
    subgraph IDX ["Índice descartável"]
        D1[("D1 + FTS5<br/>palavra")]
        VX[("Vectorize<br/>sentido")]
    end
    W -. "gera os vetores" .-> AI["Workers AI<br/>bge-m3"]

    classDef agent fill:#ffedd5,stroke:#f97316,color:#431407
    classDef core fill:#f97316,stroke:#c2410c,color:#ffffff
    classDef truth fill:#fef3c7,stroke:#d97706,color:#451a03
    classDef index fill:#f1f5f9,stroke:#64748b,color:#0f172a
    class CC,CW,MU agent
    class W core
    class GH truth
    class D1,VX,AI index
```

O Git guarda a verdade; D1 e Vectorize são só um índice, que dá para reconstruir a qualquer momento com `npm run reindex`.

### O caminho de uma escrita

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#ffedd5','primaryBorderColor':'#f97316','primaryTextColor':'#431407','lineColor':'#ea580c','actorBkg':'#ffedd5','actorBorder':'#f97316','actorTextColor':'#431407','actorLineColor':'#f97316','signalColor':'#ea580c','signalTextColor':'#ea580c','labelBoxBkgColor':'#ffedd5','labelBoxBorderColor':'#f97316','labelTextColor':'#431407','loopTextColor':'#ea580c','sequenceNumberColor':'#ffffff','clusterBkg':'transparent','clusterBorder':'#f97316','titleColor':'#ea580c','edgeLabelBackground':'#ffedd5'}}}%%
sequenceDiagram
    autonumber
    participant A as Agente
    participant W as Worker
    participant G as GitHub
    participant I as Índice
    A->>W: write_note / edit_note
    W->>W: confere permissão e procura segredos
    W->>G: commit brain(cliente): tool path
    alt a nota mudou desde a leitura
        G-->>W: recusa
        W-->>A: erro de conflito (leia de novo)
    else versão em dia
        G-->>W: nova versão
        W->>I: indexa texto e vetores
        W-->>A: path, version, commit
    end
```

O próprio GitHub faz o controle de concorrência, então não há lock. Se o Workers AI falhar, a nota é salva assim mesmo e continua achável por palavra.

### O caminho de uma busca

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#ffedd5','primaryBorderColor':'#f97316','primaryTextColor':'#431407','lineColor':'#ea580c','actorBkg':'#ffedd5','actorBorder':'#f97316','actorTextColor':'#431407','actorLineColor':'#f97316','signalColor':'#ea580c','signalTextColor':'#ea580c','labelBoxBkgColor':'#ffedd5','labelBoxBorderColor':'#f97316','labelTextColor':'#431407','loopTextColor':'#ea580c','sequenceNumberColor':'#ffffff','clusterBkg':'transparent','clusterBorder':'#f97316','titleColor':'#ea580c','edgeLabelBackground':'#ffedd5'}}}%%
flowchart LR
    Q([search_brain]) --> S["sincroniza o índice<br/>com o último commit"]
    S --> K["por palavra<br/>FTS5 · até 50 trechos"]
    S --> V["por sentido<br/>Vectorize · até 50 trechos"]
    K & V --> R["Reciprocal Rank Fusion"]
    R --> O([até 2 trechos por nota])

    classDef io fill:#f97316,stroke:#c2410c,color:#ffffff
    classDef step fill:#f1f5f9,stroke:#64748b,color:#0f172a
    class Q,O io
    class S,K,V,R step
```

- **Autocorreção:** antes de buscar ou listar, o servidor compara o último commit com o que indexou e corrige até 5 notas por chamada. Por isso editar no GitHub ou no Obsidian funciona, e uma indexação que falhou se conserta sozinha.
- **Sem vetores:** se o Workers AI falhar, a busca usa só palavras e avisa com `degraded: true`.

### O que mora onde

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#ffedd5','primaryBorderColor':'#f97316','primaryTextColor':'#431407','lineColor':'#ea580c','actorBkg':'#ffedd5','actorBorder':'#f97316','actorTextColor':'#431407','actorLineColor':'#f97316','signalColor':'#ea580c','signalTextColor':'#ea580c','labelBoxBkgColor':'#ffedd5','labelBoxBorderColor':'#f97316','labelTextColor':'#431407','loopTextColor':'#ea580c','sequenceNumberColor':'#ffffff','clusterBkg':'transparent','clusterBorder':'#f97316','titleColor':'#ea580c','edgeLabelBackground':'#ffedd5'}}}%%
flowchart LR
    R[("repo de notas")]
    R --> P["🔒 <b>Playbook</b><br/>contexto/ · skills/<br/><i>só admin altera</i>"]
    R --> M["✍️ <b>Memória</b><br/>inbox/ · decisoes/ · projetos/<br/>ideias/ · conhecimento/<br/><i>write altera</i>"]
    R --> X["📦 <b>Arquivo</b><br/>arquivo/<br/><i>fora da busca padrão</i>"]

    classDef lock fill:#fee2e2,stroke:#dc2626,color:#450a0a
    classDef mem fill:#ffedd5,stroke:#f97316,color:#431407
    classDef old fill:#f1f5f9,stroke:#64748b,color:#0f172a
    class P lock
    class M mem
    class X old
```

## Tools

| Tool | Escopo | Para quê |
|---|:---:|---|
| `get_context` | 🟢 read | Playbook: forma de trabalho, projetos e skills |
| `search_brain` | 🟢 read | Busca híbrida |
| `read_note` | 🟢 read | Nota inteira + `version` |
| `list_notes` | 🟢 read | Lista por pasta |
| `capture` | 🟡 write | Guarda em `inbox/`; não falha por metadado inválido |
| `log_decision` | 🟡 write | Registra em `decisoes/` |
| `write_note` | 🟡 write | Cria ou sobrescreve (para sobrescrever, exige `expected_version`) |
| `edit_note` | 🟡 write | Troca um trecho único |
| `move_note` | 🟡 write | Move, renomeia ou arquiva |

`contexto/` e `skills/` só mudam com escopo 🔴 `admin`. Não há tool para apagar: mova para `arquivo/`, ou apague pelo Git.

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
