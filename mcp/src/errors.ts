/** Erro com mensagem pronta para o usuário: nunca traz token, valor nem descrição de lançamento. */
export class UserFacingError extends Error {
  override readonly name = 'UserFacingError';
}
