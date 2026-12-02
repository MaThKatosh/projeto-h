// Pequenas limpezas de texto vindo do navegador (sem dependências).

// Busca: tira caracteres invisíveis (o nulo faz o banco recusar o texto).
export function cleanSearch(s: string): string {
  return s.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 120);
}

export function isUuid(s: unknown): s is string {
  return typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}
