import {
  AssistantHttpRequest,
  AssistantHttpResponse,
  handleAssistantRequest,
} from '../server/assistantHandler.js';

export default async function handler(
  req: AssistantHttpRequest,
  res: AssistantHttpResponse
) {
  return handleAssistantRequest(req, res);
}
