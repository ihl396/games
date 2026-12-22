import 'dotenv/config';
import { readConfig } from './config';
import { createApp } from './compose';

const config = readConfig();
const application = createApp(config);
application.server.listen(config.port, config.host, () => {
  const address = application.server.address();
  console.info(`Christmas Price Party listening on ${config.host}:${typeof address === 'object' && address ? address.port : config.port}`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  void application.close().catch(error => { console.error(error); process.exitCode = 1; });
});
