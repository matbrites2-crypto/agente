import { AssistantHttpRequest, AssistantHttpResponse } from '../server/assistantHandler.js';

export default function handler(_req: AssistantHttpRequest, res: AssistantHttpResponse) {
  return res.status(200).json({ status: 'ok', service: 'nexo-finance-ai' });
}
