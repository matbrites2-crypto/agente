# NEXO FINANCE AI

Plataforma profissional de gestão financeira pessoal e familiar com inteligência artificial, construída com React, TypeScript, Tailwind CSS, Recharts, Firebase (Authentication e Cloud Firestore) e API Gemini no servidor.

## Funcionalidades

- Autenticação segura com **Google** e **E-mail/Senha** (cadastro, login, verificação de e-mail, recuperação de senha e edição de perfil).
- **Dashboard financeiro** completo com 10 indicadores, filtro por mês/ano e gráficos interativos em `R$` (`DD/MM/AAAA`, fuso `America/Sao_Paulo`).
- **Movimentações** com valores armazenados em centavos inteiros, categorias padrão e personalizadas, filtros avançados e busca.
- **Relatórios financeiros** com exportação real em **PDF** e **Excel (`.xlsx`)**.
- **Assistente Financeiro IA** (server-side em `/api/assistant` com verificação de Firebase ID Token).
- **Família e Agente Compartilhado**: diferentes logins podem entrar no mesmo grupo familiar via código de convite (`NEXO-XXXXXX`) e conversar com o mesmo agente IA em tempo real.

## Publicação na Vercel (Passo a Passo)

1. **Suba o projeto para o GitHub** (todos os arquivos desta pasta, mantendo `.npmrc`, `vercel.json`, `api/`, `server/`, `src/` e `firebase-applet-config.json`).
2. Na **Vercel** (`vercel.com`), clique em **Add New… → Project** e importe o repositório do GitHub.
3. Em **Framework Preset**, selecione **Vite**.
4. Em **Environment Variables**, adicione:
   - `GEMINI_API_KEY` = sua chave da API Gemini.
   *(Não adicione `NODE_ENV=production` manualmente).*
5. Clique em **Deploy**.
6. Após publicar, copie a URL gerada pela Vercel (ex.: `seu-app.vercel.app`) e libere no Firebase:
   - **Firebase Console → Authentication → Settings → Authorized domains → Add domain** → cole o domínio da Vercel.

## Execução Local

```bash
npm install --legacy-peer-deps
npm run dev
```

Para validar build e tipos antes de publicar:

```bash
npm run lint
npm run build
```
