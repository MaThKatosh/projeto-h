import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";

// Correções pedidas: "Escolher depois", ISS incluso, site do hotel e erros.

async function login(page: Page, user: string) {
  await page.goto("/entrar");
  await page.locator('input[name="username"]').fill(user);
  await page.locator('input[name="password"]').fill("teste123");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/mapa/);
}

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

const day = (from: string, n: number) => new Date(Date.parse(from + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const roomSelect = (page: Page) => page.locator("select").filter({ has: page.locator("option", { hasText: "Escolher depois" }) });

async function newReservation(page: Page, name: string) {
  await page.goto("/reservas/nova");
  await page.getByRole("button", { name: "+ Novo hóspede" }).click();
  await page.locator('input[name="g_fullName"]').fill(name);
  await page.locator("button").filter({ hasText: /livre/ }).first().click();
}

test("escolher depois: o quarto que saiu da lista não é gravado", async ({ page }) => {
  await login(page, "gerente");
  await newReservation(page, "Depois Um da Silva");
  const dates = page.locator('input[type="date"]:not([name])');
  const start = await dates.nth(0).inputValue();
  const far = day(start, 60);
  await dates.nth(0).fill(far);
  await dates.nth(1).fill(day(far, 2));
  await page.waitForTimeout(1500);
  await roomSelect(page).selectOption({ index: 1 });
  const chosen = await roomSelect(page).inputValue();

  // outra reserva pega esse mesmo quarto em datas próximas
  await sql(
    `INSERT INTO "Reservation" (id, "guestId", "roomTypeId", "roomId", "checkIn", "checkOut", "dailyCents", "updatedAt")
     SELECT gen_random_uuid(), (SELECT id FROM "Guest" LIMIT 1), r."roomTypeId", r.id, $2::date, $3::date, 10000, now() FROM "Room" r WHERE r.id = $1`,
    [chosen, day(far, 5), day(far, 7)]
  );
  // troca as datas para cima dela
  await dates.nth(0).fill(day(far, 5));
  await dates.nth(1).fill(day(far, 6));
  await expect(page.getByText("não está livre nessas datas", { exact: false })).toBeVisible();
  await expect(roomSelect(page)).toHaveValue("");
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  await expect(page).toHaveURL(/\/reservas\/[0-9a-f-]{36}/);
  await expect(page.getByText("a definir")).toBeVisible();

  // escolhe o quarto depois, na reserva
  await page.getByRole("button", { name: "Escolher quarto" }).click();
  await page.locator("button.rounded-xl.border-2").first().click();
  await page.getByRole("button", { name: "Salvar quarto" }).click();
  await expect(page.getByText("Quarto definido.")).toBeVisible();
  await expect(page.getByText("a definir")).toHaveCount(0);

  // e volta atrás pela alteração
  await page.getByRole("button", { name: "Alterar", exact: true }).click();
  await expect(roomSelect(page).locator("option").nth(1)).toBeAttached();
  await roomSelect(page).selectOption("");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(page.getByText("a definir")).toBeVisible();
});

test("ISS incluso: o total não aumenta", async ({ page }) => {
  await login(page, "gerente");
  await newReservation(page, "Iss Incluso Souza");
  await page.getByPlaceholder("0,00").fill("200,00");
  const iss = page.getByRole("checkbox", { name: "ISS", exact: true });
  if (!(await iss.isChecked())) await iss.check();
  await page.getByLabel("Alíquota do ISS").fill("5");
  const how = page.getByLabel("Como o ISS é cobrado");
  await how.selectOption("0");
  await expect(page.getByText(/Total previsto:.*210,00/)).toBeVisible();
  await how.selectOption("1");
  await expect(page.getByText(/Total previsto:.*200,00/)).toBeVisible();
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  await expect(page).toHaveURL(/\/reservas\/[0-9a-f-]{36}/);
  await expect(page.getByText(/ISS 5%.*incluso no preço/)).toBeVisible();
  const [r] = await sql<{ issIncluded: boolean; chargeIss: boolean }>(`SELECT r."issIncluded", r."chargeIss" FROM "Reservation" r JOIN "Guest" g ON g.id = r."guestId" WHERE g."fullName" = 'Iss Incluso Souza'`);
  expect(r).toEqual({ issIncluded: true, chargeIss: true });
});

test("site do hotel: ligar, receber, repetir, cancelar e avisar o que não entrou", async ({ page, request }) => {
  await login(page, "gerente");
  await page.goto("/configuracoes");
  await page.getByRole("button", { name: /Ligar o site/ }).click();
  const token = (await page.locator("code", { hasText: /^hotel_/ }).first().textContent())!.trim();
  const [type] = await sql<{ name: string }>(`SELECT name FROM "RoomType" ORDER BY name LIMIT 1`);
  const [{ v }] = await sql<{ v: string }>(`SELECT value #>> '{}' AS v FROM "Setting" WHERE key = 'businessDate'`);
  const body = { codigo: "W-77", nome: "Cliente Do Site", email: "site@exemplo.com", entrada: day(v, 40), saida: day(v, 42), "tipo de quarto": type.name, "valor total": "500,00" };
  const headers = { Authorization: `Bearer ${token}` };

  expect((await request.post("/api/integracoes/site", { data: body })).status()).toBe(401);
  // a chave do site não abre a porta do channel manager
  expect((await request.post("/api/integracoes/reservas", { headers, data: {} })).status()).toBe(401);

  const r1 = await request.post("/api/integracoes/site", { headers, data: body });
  expect(r1.status()).toBe(200);
  expect((await r1.json()).action).toBe("criar");
  // repetida, como formulário e com a chave no endereço
  const r2 = await request.post(`/api/integracoes/site?chave=${token}`, { form: body });
  expect((await r2.json()).action).toBe("ignorar");
  // duas iguais ao mesmo tempo: só uma reserva
  const twins = await Promise.all([1, 2].map(() => request.post("/api/integracoes/site", { headers, data: { ...body, codigo: "W-78" } })));
  expect(twins.map((t) => t.status())).toEqual([200, 200]);
  const rows = await sql<{ source: string; dailyCents: number; issIncluded: boolean }>(`SELECT source, "dailyCents", "issIncluded" FROM "Reservation" WHERE "externalCode" LIKE 'W-7%'`);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ source: "SITE", dailyCents: 25000 });

  const bad = await request.post("/api/integracoes/site", { headers, data: { ...body, codigo: "W-79", "tipo de quarto": "Castelo Voador" } });
  expect(bad.status()).toBe(409);
  expect((await (await request.post("/api/integracoes/site", { headers, data: { ...body, status: "cancelada" } })).json()).action).toBe("cancelar");
  expect((await request.get("/api/integracoes/disponibilidade?de=abc", { headers })).status()).toBe(400);
  expect((await request.get("/api/integracoes/disponibilidade", { headers })).status()).toBe(200);

  await page.reload();
  await expect(page.getByText("Últimas recebidas do site")).toBeVisible();
  await expect(page.getByText(/tipo de quarto não reconhecido: "Castelo Voador"/)).toBeVisible();
});

test("restaurante: item cancelado depois de pago → devolve e encerra", async ({ page }) => {
  await login(page, "gerente");
  const [c] = await sql<{ id: string }>(
    `WITH c AS (INSERT INTO "Comanda" (id, "customerName", "serviceFee") VALUES (gen_random_uuid(), 'Devolve', false) RETURNING id)
     INSERT INTO "ComandaItem" (id, "comandaId", "menuItemId", name, "unitCents", quantity, kitchen, status)
     SELECT gen_random_uuid(), c.id, m.id, m.name, 2000, 1, false, 'ENTREGUE' FROM c, (SELECT id, name FROM "MenuItem" LIMIT 1) m RETURNING "comandaId" AS id`
  );
  await page.goto(`/restaurante/comanda/${c.id}`);
  await page.getByRole("button", { name: /Registrar R\$/ }).click();
  await expect(page.getByText("registrado.", { exact: false })).toBeVisible();
  page.on("dialog", (d) => d.accept("engano no pedido"));
  await page.getByRole("button", { name: "cancelar", exact: true }).click();
  await page.getByRole("button", { name: /^Devolver R\$/ }).click();
  await expect(page.getByText("Devolução registrada.")).toBeVisible();
  await page.getByRole("button", { name: "Cancelar comanda" }).click();
  await expect(page).toHaveURL(/\/restaurante$/);
  const [{ status, total }] = await sql<{ status: string; total: string }>(`SELECT c.status, sum(p."amountCents")::text AS total FROM "Comanda" c JOIN "PosPayment" p ON p."comandaId" = c.id WHERE c.id = $1 GROUP BY c.status`, [c.id]);
  expect({ status, total }).toEqual({ status: "CANCELADA", total: "0" });
});

test("endereços estranhos não derrubam a tela e a ficha cabe no celular", async ({ page }) => {
  await login(page, "gerente");
  for (const u of ["/manutencao?id=x", "/reservas?ver=lista&q=%00", "/reservas?ver=lista&q=99999999999999"]) {
    expect((await page.goto(u))!.status(), u).toBe(200);
  }
  await page.setViewportSize({ width: 360, height: 740 });
  const [r] = await sql<{ id: string }>(`SELECT id FROM "Reservation" WHERE status = 'HOSPEDADA' LIMIT 1`);
  await page.goto(`/reservas/${r.id}/fnrh`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
