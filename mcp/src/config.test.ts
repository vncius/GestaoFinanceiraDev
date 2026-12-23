import { describe, expect, it } from 'vitest';
import { loadConfig, parseApiUrl } from './config.js';

const TOKEN = `gfp_${'a'.repeat(43)}`;

describe('GF_API_URL', () => {
  it('aceita https e, só na própria máquina, http', () => {
    expect(parseApiUrl('https://app.exemplo/api/')).toBe('https://app.exemplo/api');
    expect(parseApiUrl('http://localhost:3100')).toBe('http://localhost:3100');
    expect(parseApiUrl('http://127.0.0.1:3100/')).toBe('http://127.0.0.1:3100');
  });

  it.each(['http://app.exemplo', 'http://localhost.exemplo.com', 'http://127.0.0.1.exemplo.com', 'http://192.168.0.5', 'ftp://localhost'])(
    'exige https em %s',
    (url) => expect(() => parseApiUrl(url)).toThrow(/https/),
  );

  it.each(['https://u:p@app.exemplo', 'https://app.exemplo?x=1', 'https://app.exemplo#x', 'nada', '', undefined])(
    'recusa %s',
    (url) => expect(() => parseApiUrl(url)).toThrow(/GF_API_URL/),
  );
});

describe('GF_TOKEN', () => {
  it('lê o token e o fuso da máquina', () => {
    const config = loadConfig({ GF_API_URL: 'https://app.exemplo', GF_TOKEN: ` ${TOKEN}\n` });
    expect(config.token).toBe(TOKEN);
    expect(config.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('recusa ausente ou malformado, sem repetir o valor', () => {
    expect(() => loadConfig({ GF_API_URL: 'https://app.exemplo' })).toThrow(/Falta a variável GF_TOKEN/);
    const load = () => loadConfig({ GF_API_URL: 'https://app.exemplo', GF_TOKEN: 'segredo-errado' });
    expect(load).toThrow(/GF_TOKEN/);
    expect(load).not.toThrow(/segredo-errado/);
  });
});
