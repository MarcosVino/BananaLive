/**
 * Translates raw Supabase Auth / network error messages into clear Brazilian Portuguese.
 */
export function translateAuthError(raw?: string): string {
  const msg = String(raw || '').trim();
  const low = msg.toLowerCase();

  if (!msg) return 'Não foi possível autenticar.';

  if (low.includes('invalid login credentials')) {
    return 'E-mail ou senha incorretos.';
  }
  if (low.includes('email not confirmed')) {
    return 'Confirme seu e-mail antes de entrar.';
  }
  if (low.includes('user already registered') || low.includes('already been registered')) {
    return 'Esse e-mail já está cadastrado.';
  }
  if (low.includes('password should be at least')) {
    return 'A senha precisa ter pelo menos 6 caracteres.';
  }
  if (low.includes('weak password') || low.includes('pwned') || low.includes('leaked') || low.includes('compromised')) {
    return 'Essa senha é muito fraca ou apareceu em vazamentos. Escolha uma senha mais forte.';
  }
  if (low.includes('invalid email') || low.includes('unable to validate email')) {
    return 'Digite um endereço de e-mail válido.';
  }
  if (
    low.includes('rate limit') ||
    low.includes('too many requests') ||
    low.includes('for security purposes, you can only request this after')
  ) {
    return 'Muitas tentativas seguidas. Aguarde um instante e tente de novo.';
  }
  if (low.includes('signup is disabled') || low.includes('signups not allowed')) {
    return 'O cadastro de novas contas está desativado no momento.';
  }
  if (low.includes('failed to fetch') || low.includes('fetch failed') || low.includes('network')) {
    return 'Sem conexão com o servidor de autenticação. Verifique sua internet.';
  }
  if (low.includes('session') && low.includes('expired')) {
    return 'Sua sessão expirou. Faça login novamente.';
  }
  if (low.includes('token has expired') || (low.includes('invalid') && low.includes('token'))) {
    return 'O link ou código expirou. Solicite um novo.';
  }
  if (low.includes('same password') || low.includes('different from the old password')) {
    return 'A nova senha precisa ser diferente da senha atual.';
  }
  return msg;
}
