import { startServer } from './test-support';

const server = startServer();
let closing: Promise<void> | undefined;
const close = () => closing ??= server.then(app => app.close()).finally(() => {
  if (process.connected) process.disconnect();
});
const stop = () => { void close().catch(error => { console.error(error); process.exitCode = 1; }); };
process.on('message', message => {
  if (message && typeof message === 'object' && 'type' in message && message.type === 'close') stop();
});
process.once('disconnect', stop);
process.once('SIGTERM', stop);

try {
  const app = await server;
  if (!closing && process.connected) process.send!({ url: app.url }, error => { if (error) stop(); });
  else await close();
} catch (error) {
  console.error(error); process.exitCode = 1;
  if (process.connected) process.disconnect();
}
