import { randomUUID } from 'crypto'

export function getCorrelationId(req: Request) {
  const incoming = req.headers.get('x-correlation-id')
  return incoming && incoming.length > 8 ? incoming : randomUUID()
}