import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";

// Dados do hotel, caixa do turno e reserva de grupo, do começo ao fim.

async function sql<T>(query: string, params: unknown[] = []): Promise<T[]> {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = "/hotel_e2e";
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return (await client.query(query, params)).rows as T[];
  } finally {
    await client.end();
  }
}

async function login(page: Page, user: string) {
  await page.goto("/entrar");
  await page.locator('input[name="username"]').fill(user);
  await page.locator('input[name="password"]').fill("teste123");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/mapa/);
}

test("dados do hotel saem no comprovante", async ({ page }) => {
  await login(page, "gerente");
  await page.goto("/configuracoes");
  await page.locator('input[name="info-legalName"]').fill("Hotel Teste Ltda");
  await page.locator('input[name="info-cnpj"]').fill("11.222.333/0001-82");
  await page.getByRole("button", { name: "Salvar dados do hotel" }).click();
  await expect(page.getByText("CNPJ inválido", { exact: false })).toBeVisible();
  await page.locator('input[name="info-cnpj"]').fill("11.222.333/0001-81");
  await page.locator('input[name="logo"]').setInputFiles("apps/programa/telas/icone.png");
  await expect(page.getByRole("img", { name: "Logotipo" })).toBeVisible();
  await page.getByRole("button", { name: "Salvar dados do hotel" }).click();
  await expect(page.getByText("Dados do hotel salvos.")).toBeVisible();
  const [r] = await sql<{ id: string }>(`SELECT id FROM "Reservation" WHERE id IN (SELECT "reservationId" FROM "FolioEntry") LIMIT 1`);
  await page.goto(`/reservas/${r.id}/comprovante`);
  await expect(page.getByText("Hotel Teste Ltda", { exact: false })).toBeVisible();
  await expect(page.getByText("11.222.333/0001-81", { exact: false })).toBeVisible();
});

test("caixa e grupo: reserva, pagamento, diárias, saída e fechamento", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await login(page, "recepcao");
  await page.goto("/caixa");
  await page.locator('input[name="opening"]').fill("100,00");
  await page.getByRole("button", { name: "Abrir caixa" }).click();
  await expect(page.getByText("Meu caixa nº", { exact: false })).toBeVisible();
  const [shift] = await sql<{ id: string }>(`SELECT id FROM "CashShift" WHERE "closedAt" IS NULL ORDER BY number DESC LIMIT 1`);

  // quartos demais: nada é criado
  await page.goto("/reservas/grupos/novo");
  await page.locator('input[name="name"]').fill("Excursão Teste");
  await page.locator('input[name="qtd-0"]').fill("60");
  await page.locator('input[name="diaria-0"]').fill("200,00");
  await page.locator('textarea[name="names"]').fill("Maria Primeira\nJosé Segundo");
  const before = (await sql(`SELECT 1 FROM "Reservation"`)).length;
  await page.getByRole("button", { name: "Criar grupo" }).click();
  await expect(page.getByText(/^Quarto \d+:/)).toBeVisible();
  expect((await sql(`SELECT 1 FROM "Reservation"`)).length).toBe(before);
  expect(await sql(`SELECT 1 FROM "ReservationGroup" WHERE name = 'Excursão Teste'`)).toHaveLength(0);

  const [free] = await sql<{ id: string; name: string }>(
    `SELECT t.id, t.name FROM "RoomType" t JOIN "Room" r ON r."roomTypeId" = t.id GROUP BY t.id, t.name ORDER BY count(*) DESC LIMIT 1`
  );
  await page.locator('input[name="qtd-0"]').fill("0");
  const row = page.locator("div.rounded-lg.bg-zinc-50").filter({ has: page.locator("b", { hasText: new RegExp(`^${free.name}$`) }) });
  await row.locator("input").nth(0).fill("2");
  await row.locator("input").nth(1).fill("200,00");
  // datas livres, bem à frente
  const day = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
  await page.locator('input[name="checkOutDate"]').fill(day(202));
  await page.locator('input[name="checkInDate"]').fill(day(200));
  await page.getByRole("button", { name: "Criar grupo" }).click();
  await expect(page).toHaveURL(/grupos\/[0-9a-f-]{36}$/);
  const url = page.url();
  await expect(page.getByText("Maria Primeira")).toBeVisible();
  await expect(page.getByText("2 a chegar · 0 na casa")).toBeVisible();

  // paga parte em dinheiro: entra no caixa e divide certo
  const id = url.split("/").pop()!;
  await page.getByRole("button", { name: "Receber do grupo" }).click();
  await page.getByRole("button", { name: /Dinheiro/ }).first().click();
  await page.locator('input[name="amount"]').fill("500,00");
  await page.getByRole("button", { name: "Registrar pagamento" }).click();
  await expect(page.getByText("Pagamento registrado.")).toBeVisible();
  const paid = await sql<{ amountCents: number; cashShiftId: string }>(
    `SELECT e."amountCents", e."cashShiftId" FROM "FolioEntry" e JOIN "Reservation" r ON r.id = e."reservationId" WHERE r."groupId" = $1 AND e.kind = 'PAGAMENTO'`,
    [id]
  );
  expect(paid.reduce((t, p) => t + p.amountCents, 0)).toBe(50000);
  expect(paid.every((p) => p.cashShiftId === shift.id)).toBe(true);

  // dois computadores pagando o resto ao mesmo tempo: só um vale
  const second = await (await browser.newContext()).newPage();
  await login(second, "gerente");
  for (const p of [page, second]) {
    await p.goto(url);
    await p.getByRole("button", { name: "Receber do grupo" }).click();
    await p.getByRole("button", { name: /Pix/ }).first().click();
  }
  await Promise.all([page, second].map((p) => p.getByRole("button", { name: "Registrar pagamento" }).click()));
  await page.waitForTimeout(2500);
  await page.goto(url);
  await expect(page.getByText("Falta receber: R$ 0,00")).toBeVisible();

  // check-out sem ninguém na casa não aparece; cancelar não passa por cima do que foi pago
  await expect(page.getByRole("button", { name: "Check-out do grupo" })).toHaveCount(0);

  // entra na casa (direto no banco) e fecha tudo
  const [day1] = await sql<{ d: string }>(`SELECT max("businessDate")::text d FROM "FolioEntry"`);
  const rooms = await sql<{ id: string }>(
    `SELECT r.id FROM "Room" r WHERE r."roomTypeId" = $1 AND NOT EXISTS (SELECT 1 FROM "Reservation" x WHERE x."roomId" = r.id AND x.status IN ('HOSPEDADA','CONFIRMADA')) LIMIT 2`,
    [free.id]
  );
  const members = await sql<{ id: string }>(`SELECT id FROM "Reservation" WHERE "groupId" = $1 ORDER BY number`, [id]);
  for (const [i, m] of members.entries()) {
    if (!rooms[i]) continue;
    await sql(`UPDATE "Reservation" SET status = 'HOSPEDADA', "roomId" = $2, "checkIn" = $3::date - 2, "checkOut" = $3::date, "checkedInAt" = now() WHERE id = $1`, [m.id, rooms[i].id, day1.d]);
  }
  await page.goto(url);
  await page.getByRole("button", { name: "Lançar diárias de todos" }).click();
  await expect(page.getByText("Diárias lançadas.")).toBeVisible();
  await page.getByRole("button", { name: "Check-out do grupo" }).click();
  await page.getByRole("button", { name: "Confirmar check-out do grupo" }).click();
  await expect(page.getByText("2 check-outs feitos.")).toBeVisible();
  await expect.poll(async () => (await sql(`SELECT 1 FROM "Reservation" WHERE "groupId" = $1 AND status = 'FINALIZADA'`, [id])).length).toBeGreaterThan(0);

  // caixa: retirada, contagem às cegas e diferença
  await page.goto("/caixa");
  await expect(page.getByText("Deveria ter")).toHaveCount(0);
  await page.getByRole("button", { name: "Retirar dinheiro (sangria)" }).click();
  await page.locator('input[name="amount"]').fill("5000,00");
  await page.locator('input[name="reason"]').fill("Banco");
  await page.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByText("A retirada é maior", { exact: false })).toBeVisible();
  await page.locator('input[name="amount"]').fill("300,00");
  await page.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByText(/Retirado: Banco/)).toBeVisible();
  await page.getByRole("button", { name: "Fechar caixa" }).click();
  await page.locator('input[name="counted"]').fill("290,00");
  await page.getByRole("button", { name: "Confirmar fechamento" }).click();
  await expect(page).toHaveURL(/\/caixa\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Faltou")).toBeVisible();
  const [closed] = await sql<{ expectedCents: number; countedCents: number }>(`SELECT * FROM "CashShift" WHERE id = $1`, [shift.id]);
  expect(closed).toMatchObject({ expectedCents: 30000, countedCents: 29000 });
  // fechado não muda mais
  await expect(sql(`UPDATE "CashShift" SET "countedCents" = 1 WHERE id = $1`, [shift.id])).rejects.toThrow();
});

test("grupo: cancelar os quartos que não chegaram", async ({ page }) => {
  await login(page, "recepcao");
  await page.goto("/reservas/grupos/novo");
  await page.locator('input[name="name"]').fill("Evento Cancelado");
  const day = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
  await page.locator('input[name="checkOutDate"]').fill(day(302));
  await page.locator('input[name="checkInDate"]').fill(day(300));
  await page.locator('input[name="qtd-0"]').fill("2");
  await page.locator('input[name="diaria-0"]').fill("150,00");
  await page.locator('input[name="adults"]').fill("1");
  await page.getByRole("button", { name: "Criar grupo" }).click();
  await expect(page).toHaveURL(/grupos\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").pop()!;
  await page.getByRole("button", { name: "Cancelar quartos a chegar" }).click();
  await page.locator('input[name="reason"]').fill("Evento adiado");
  await page.getByRole("button", { name: "Cancelar os quartos" }).click();
  await expect(page.getByText("Quartos cancelados.")).toBeVisible();
  expect(await sql(`SELECT 1 FROM "Reservation" WHERE "groupId" = $1 AND status = 'CANCELADA'`, [id])).toHaveLength(2);
});
