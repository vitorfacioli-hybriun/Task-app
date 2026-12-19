# Minhas Tasks

Sisteminha de controle de tasks em **Node + React**: quadro kanban com as colunas
**A fazer / Fazendo / Feito**, criação, edição, exclusão, prioridade, prazo,
busca e filtro. Sem login por enquanto (uso pessoal).

## Como funciona

- **Backend** (`server/`): Node puro, sem framework — só `node:http` e o
  `node:sqlite` embutido no Node (requer **Node 22.5+**; testado no Node 24).
  Expõe a API REST e, em produção, serve o frontend buildado.
- **Frontend** (`client/`): React com Vite.
- **Banco**: arquivo SQLite em `data/tasks.db`, criado automaticamente na
  primeira execução. Para mudar o caminho, defina a variável `DATABASE_PATH`.

## Rodar localmente

```bash
npm install
npm run dev
```

Isso sobe a API em `http://localhost:3000` e o frontend em
`http://localhost:5173` (com proxy de `/api` para a API). Abra o endereço do
frontend no navegador.

### Rodar como em produção (um servidor só)

```bash
npm install
npm run build   # gera a pasta dist/
npm start       # sobe tudo em http://localhost:3000
```

A porta pode ser trocada com a variável de ambiente `PORT`:

```bash
PORT=8080 npm start
```

## API

| Método | Rota             | O que faz                                  |
|--------|------------------|--------------------------------------------|
| GET    | `/api/health`    | Verifica se o servidor está no ar          |
| GET    | `/api/tasks`     | Lista as tasks (aceita `?search=`, `?priority=`, `?status=`) |
| POST   | `/api/tasks`     | Cria uma task                              |
| GET    | `/api/tasks/:id` | Busca uma task                             |
| PUT    | `/api/tasks/:id` | Atualiza a task inteira                    |
| PATCH  | `/api/tasks/:id` | Atualiza campos específicos (ex.: status)  |
| DELETE | `/api/tasks/:id` | Exclui a task                              |

Campos de uma task: `title` (obrigatório), `description`, `priority`
(`baixa` | `media` | `alta`), `due_date` (`AAAA-MM-DD` ou `null`) e
`status` (`todo` | `doing` | `done`).

## Subir no GitHub e hospedar na Upbase

1. **Crie o repositório no GitHub** (pode ser privado) e suba o código:

   ```bash
   git init
   git add .
   git commit -m "Sisteminha de tasks em Node + React"
   git branch -M main
   git remote add origin https://github.com/SEU-USUARIO/tasks-app.git
   git push -u origin main
   ```

   O `.gitignore` já deixa de fora `node_modules/`, `dist/` e o banco
   `data/*.db` — o banco de produção nasce vazio no servidor.

2. **Conecte na Upbase**: crie um projeto novo, conecte o repositório do
   GitHub e configure:
   - **Build**: `npm install && npm run build`
   - **Start**: `npm start`
   - A Upbase define a variável `PORT` automaticamente e o app já lê
     `process.env.PORT`, então não precisa configurar porta.

3. **Deploy**: ao conectar, a Upbase faz o deploy e o app fica acessível no
   endereço HTTPS do projeto (`.upbase.page`). Depois disso, cada `push` na
   branch conectada pode gerar um novo deploy automático, se você ativar essa
   opção no projeto.

> **Atenção à persistência**: o banco é um arquivo SQLite no disco do
> servidor. Se a Upbase recriar o ambiente a cada deploy, as tasks podem ser
> perdidas. Nesse caso, o próximo passo é trocar o `server/db.js` por um
> banco gerenciado (a Upbase oferece banco de dados nos projetos) — a API e o
> frontend não mudam.

## Evoluções possíveis

- Login (a estrutura já separa API e frontend; basta adicionar autenticação
  nas rotas `/api/*`).
- Banco gerenciado em vez de arquivo SQLite.
- Etiquetas, responsáveis e comentários nas tasks.
