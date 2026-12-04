'use strict';
// Llamada en streaming a la API de Claude (Messages API). La clave solo vive en el servidor.

async function streamClaude({ apiKey, model, baseUrl, system, messages, signal, onText }) {
  const response = await fetch(baseUrl.replace(/\/$/, '') + '/v1/messages', {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: 8000, system, messages, stream: true }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error(`API de Claude: HTTP ${response.status} ${detail.slice(0, 500)}`);
    const known = {
      401: 'La clave de la API no es válida. Revísela en el servidor.',
      403: 'La clave de la API no tiene permiso para esta operación.',
      404: 'El modelo configurado no está disponible. Revise CLAUDE_MODEL.',
      429: 'Se alcanzó el límite de uso de la API. Intente de nuevo en unos minutos.',
      529: 'El servicio de Claude está saturado. Intente de nuevo en unos minutos.',
    };
    throw new Error(known[response.status] || 'La API de Claude no pudo atender la consulta.');
  }
  const decoder = new TextDecoder();
  let pending = '', stopReason = null, finished = false;
  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const event = JSON.parse(line.slice(5));
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') onText(event.delta.text);
      else if (event.type === 'message_delta') stopReason = event.delta.stop_reason || stopReason;
      else if (event.type === 'message_stop') finished = true;
      else if (event.type === 'error') throw new Error('La API de Claude interrumpió la respuesta.');
    }
  }
  if (!finished) throw new Error('La respuesta de la API quedó incompleta.');
  if (stopReason === 'refusal') throw new Error('El asistente no pudo responder a esta consulta.');
  return { truncated: stopReason === 'max_tokens' };
}

module.exports = { streamClaude };
