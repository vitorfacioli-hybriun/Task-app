# Minhas Tasks

Sisteminha de controle de tasks em **Node + React**: quadro kanban com as colunas
**A fazer / Fazendo / Feito**, criação, edição, exclusão, prioridade, prazo,
busca e filtro. Tem **login e cadastro** (nome, e-mail e senha) e cada usuário
só enxerga as próprias tasks.

## Como funciona

- **Backend** (`server/`): Node puro, sem framework — só `node:http`.
  Expõe a API REST e, em produção, serve o frontend buildado.
- **Frontend** (`client/`): React com Vite. Sem login, mostra as telas de
  entrar/criar conta; logado, mostra o kanban, o nome do usuário e o botão sair.
- **Banco** (`server/db.js`): duas implementações atrás da mesma interface.
  - Se existir a variável **`DATABASE_URL`**, usa **Postgres** (driver `pg`).
    É o caso na Upbase: o banco gerenciado do projeto injeta a conexão nessa
    variável, e as tasks sobrevivem a deploys.
  - Sem `DATABASE_URL`, usa **SQLite** via `node:sqlite` (embutido, requer
    **Node 22.5+**; testado no Node 24), em arquivo `data/tasks.db` criado
    automaticamente — ideal para rodar e testar localmente. Para mudar o
    caminho, defina `DATABASE_PATH`.
  - As tabelas (`users`, `sessions`, `tasks` com `user_id`) são criadas
    automaticamente na inicialização, nos dois bancos.
- **Autenticação**: cadastro com nome, e-mail único e senha de pelo menos
  6 caracteres. A senha é guardada com hash **scrypt** (`node:crypto`), nunca
  em texto puro e nunca devolvida nas respostas. O login cria uma sessão com
  token opaco guardado no banco (só o hash do token) e cookie `httpOnly`
  válido por 30 dias. Logout apaga a sessão no servidor.

## Rodar localmente

```bash
npm install
npm run dev
```

Isso sobe a API em `http://localhost:3000` e o frontend em
`http://localhost:5173` (com proxy de `/api` para a API). Abra o endereço do
frontend, crie sua conta e comece. Localmente, sem `DATABASE_URL`, o banco é
o SQLite em `data/tasks.db`.

Para testar localmente contra um Postgres, basta definir a variável:

```bash
DATABASE_URL=postgres://usuario:senha@localhost:5432/tasks npm run dev
```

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

Autenticação:

| Método | Rota                 | O que faz                                          |
|--------|----------------------|----------------------------------------------------|
| POST   | `/api/auth/register` | Cria conta (`name`, `email`, `password`) e já loga |
| POST   | `/api/auth/login`    | Login com `email` e `password`                     |
| POST   | `/api/auth/logout`   | Encerra a sessão atual                             |
| GET    | `/api/auth/me`       | Usuário da sessão atual (401 se não logado)        |

Tasks (todas exigem login e só retornam tasks do próprio usuário):

| Método | Rota             | O que faz                                  |
|--------|------------------|--------------------------------------------|
| GET    | `/api/health`    | Verifica se o servidor está no ar (e qual banco está em uso) |
| GET    | `/api/tasks`     | Lista as tasks (aceita `?search=`, `?priority=`, `?status=`) |
| POST   | `/api/tasks`     | Cria uma task                              |
| GET    | `/api/tasks/:id` | Busca uma task                             |
| PUT    | `/api/tasks/:id` | Atualiza a task inteira                    |
| PATCH  | `/api/tasks/:id` | Atualiza campos específicos (ex.: status)  |
| DELETE | `/api/tasks/:id` | Exclui a task                              |

Campos de uma task: `title` (obrigatório), `description`, `priority`
(`baixa` | `media` | `alta`), `due_date` (`AAAA-MM-DD` ou `null`) e
`status` (`todo` | `doing` | `done`).

## GitHub e Upbase

O projeto vive em `vitorfacioli-hybriun/Task-app` e está hospedado na Upbase
em https://task-app.upbase.page, com deploy automático a cada push na branch
`main`.

- **Build**: `npm install && npm run build`
- **Start**: `npm start`
- A Upbase define `PORT` automaticamente e o app lê `process.env.PORT`.
- O banco gerenciado Postgres do projeto injeta **`DATABASE_URL`** nas
  variáveis do app — é isso que faz o app usar Postgres em produção, sem
  nenhuma configuração no código. As tabelas são criadas na primeira subida.

> Tasks criadas antes do login (sem dono) não aparecem para nenhum usuário;
> o app novo começa limpo para cada conta.

## Evoluções possíveis

- Recuperação de senha por e-mail.
- Etiquetas, responsáveis e comentários nas tasks.
- Compartilhar quadros entre usuários.
