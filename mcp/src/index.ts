#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { ApiClient } from './api-client.js';
import { loadConfig } from './config.js';
import { UserFacingError } from './errors.js';
import { createServer } from './server.js';

// stdout é do protocolo: log só em stderr.
try {
  const config = loadConfig();
  const api = new ApiClient(config);
  serveStdio(() => createServer(api, config.timeZone), {
    onerror: (error) => console.error('Erro de comunicação com o Claude:', error.name),
  });
} catch (error) {
  console.error(error instanceof UserFacingError ? error.message : 'O servidor MCP não conseguiu iniciar.');
  process.exitCode = 1;
}
