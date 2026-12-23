// Único lugar que converte dinheiro: a API usa centavos inteiros e as
// ferramentas entregam reais, em campos com o sufixo "Reais".
export function centsToReais(cents: number): number {
  if (!Number.isSafeInteger(cents)) throw new TypeError('A API devolveu um valor que não está em centavos inteiros');
  // `|| 0` evita -0; a divisão de um inteiro por 100 já é o decimal mais próximo.
  return cents / 100 || 0;
}
