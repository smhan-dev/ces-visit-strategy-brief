import { startServer } from '../scripts/serve.mjs';
import { createApi } from './api.mjs';

process.umask(0o077);
const api = createApi();
const server = await startServer(Number(process.env.PORT) || 47827, '127.0.0.1', api);
console.log('신청 및 검토 서버 · http://127.0.0.1:' + server.address().port + '/apply');
console.log('운영자 · /operator  |  로컬 메일함 · .local-operator/mail/');
server.on('close', () => api.close());
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
