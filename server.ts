import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { handleAssistantRequest } from './api/assistant.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '8mb' }));
  app.use(
    (
      err: { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err?.type === 'entity.too.large' || err?.status === 413) {
        return res.status(413).json({
          error:
            'O arquivo enviado excede o limite de tamanho da requisição. Tente enviar um arquivo menor ou dividir em partes.',
        });
      }
      if (err?.type === 'entity.parse.failed' || err?.status === 400) {
        return res.status(400).json({
          error: 'Corpo da requisição JSON inválido.',
        });
      }
      return next(err);
    }
  );

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'nexo-finance-ai' });
  });

  app.post('/api/assistant', async (req, res) => {
    await handleAssistantRequest(req, res);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
      plugins: [
        {
          name: 'disable-vite-hmr-client-ws',
          enforce: 'post',
          transform(code, id) {
            if (id.includes('vite/dist/client/client.mjs')) {
              return {
                code: code
                  .replace(
                    'transport.connect(createHMRHandler(handleMessage));',
                    '/* HMR WebSocket disabled */'
                  )
                  .replace(
                    'throw new SendBeforeConnectError("send was called before connect")',
                    'return'
                  ),
                map: null,
              };
            }
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXO FINANCE AI server listening on http://localhost:${PORT}`);
  });
}

startServer();
