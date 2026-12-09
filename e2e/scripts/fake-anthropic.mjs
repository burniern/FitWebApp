// IA simulée pour les E2E (phase 19, E2E_FAKE_AI=1) : petit serveur HTTP local qui répond à l'API Messages
// (`POST /v1/messages`) avec une analyse de photo fixe. Le serveur FitWebApp l'atteint via ANTHROPIC_BASE_URL :
// aucun appel au service réel, la boucle locale seulement (voir no-network.mjs).
import { createServer } from 'node:http';

/** Analyse renvoyée pour toute photo : un aliment que l'utilisateur corrigera dans le test. */
export const FAKE_ANALYSIS = {
  description: 'Assiette de riz et légumes',
  notes: 'Analyse simulée (tests E2E).',
  items: [
    { name: 'Riz blanc cuit', quantity_g: 180, confidence: 'high', kcal: 130, protein_g: 2.7, carbs_g: 28, fat_g: 0.3, fiber_g: 0.4, sugars_g: 0.1, sat_fat_g: 0.1, salt_g: 0 },
    { name: 'Brocolis vapeur', quantity_g: 100, confidence: 'medium', kcal: 35, protein_g: 2.8, carbs_g: 4, fat_g: 0.4, fiber_g: 3.3, sugars_g: 1.5, sat_fat_g: 0.1, salt_g: 0.05 },
  ],
};

export function startFakeAnthropic() {
  let calls = 0;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'Inconnu' } }));
        return;
      }
      calls++;
      let model = 'claude-simule';
      try {
        model = JSON.parse(body).model ?? model;
      } catch {
        /* ignoré */
      }
      res.writeHead(200, { 'content-type': 'application/json', 'request-id': `req_e2e_${calls}` });
      res.end(
        JSON.stringify({
          id: `msg_e2e_${calls}`,
          type: 'message',
          role: 'assistant',
          model,
          content: [{ type: 'text', text: JSON.stringify(FAKE_ANALYSIS) }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1200, output_tokens: 250 },
        }),
      );
    });
  });
  return new Promise((resolveStart) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolveStart({ url: `http://127.0.0.1:${port}`, close: () => server.close(), calls: () => calls });
    });
  });
}
