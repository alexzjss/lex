# Colocar o Cérebro no ar

Você precisa de Node 22+, de uma conta grátis na [Cloudflare](https://dash.cloudflare.com/sign-up) e deste repo clonado. Rode tudo na pasta dele.

## 1. Instalar e entrar na Cloudflare

```bash
npm install
```

```bash
npx wrangler login
```

## 2. Criar o token do GitHub

Em GitHub > Settings > Developer settings > [Fine-grained tokens](https://github.com/settings/personal-access-tokens/new):

- **Repository access:** Only select repositories > `alexzjss/cerebro`
- **Permissions:** Contents > Read and write (e mais nada)
- **Expiration:** anote a data; quando vencer, repita este passo e o passo 4

## 3. Criar o índice

```bash
npx wrangler d1 create cerebro
```

Copie o `database_id` que aparecer para o `wrangler.jsonc`, no lugar dos zeros. Se o comando oferecer para editar o arquivo, recuse, para não duplicar o binding. O id não é segredo e pode ir para o Git.

```bash
npx wrangler vectorize create cerebro --dimensions=1024 --metric=cosine
```

```bash
npm run migrate
```

## 4. Publicar e guardar o token do GitHub

```bash
npm run deploy
```

Anote a URL que aparecer (`https://cerebro.<seu-usuario>.workers.dev`). Depois cole o token do passo 2 quando o comando pedir:

```bash
npx wrangler secret put GITHUB_TOKEN
```

## 5. Criar um token por cliente

O token aparece uma vez só; guarde-o num gerenciador de senhas. Os níveis são `read`, `write` e `admin` (o único que altera `contexto/` e `skills/`).

```bash
npm run token -- claude-code admin
```

```bash
npm run token -- claude-web write
```

```bash
npm run token -- muse write
```

Envie a lista ao servidor. Só os hashes vão:

```bash
npx wrangler secret put CLIENTS < clients.local.json
```

Guarde o `clients.local.json`: ele não vai para o Git, e a Cloudflare não devolve o valor de um segredo. Sem ele, você precisa recriar todos os tokens.

## 6. Testar

Use a sua URL e o token do `claude-code`. O teste cria uma nota e a arquiva no fim.

```bash
CEREBRO_URL=https://cerebro.<seu-usuario>.workers.dev CEREBRO_TOKEN=<token> npm run smoke
```

No Prompt de Comando do Windows, defina as variáveis antes, uma por vez, sem `<` e `>`:

```bat
set "CEREBRO_URL=https://cerebro.SEU-USUARIO.workers.dev"
```

```bat
set "CEREBRO_TOKEN=SEU-TOKEN"
```

```bat
npm run smoke
```

Se tudo der `ok`, conecte os clientes como está no [README](README.md#conectar-os-clientes).

## Depois

- **Revogar um cliente:** `npm run token -- --revoke muse` e reenvie a lista (último comando do passo 5).
- **Índice estranho:** `npm run reindex`, com as mesmas variáveis do passo 6 e um token admin.
- **Ver os logs:** `npx wrangler tail`.
