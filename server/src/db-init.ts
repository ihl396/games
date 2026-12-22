import 'dotenv/config';
import { readConfig } from './config';
import { initializeDatabase } from './persistence/schema';

const config = readConfig();
initializeDatabase(config.dataDir).close();
console.info(`Database schema ready in ${config.dataDir}`);
