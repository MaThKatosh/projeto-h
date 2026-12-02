import "dotenv/config";
import { expect, test, type Browser, type Page } from "@playwright/test";
import net from "node:net";
import pg from "pg";

// Vários aparelhos ao mesmo tempo: cada um é um navegador separado, com o
// próprio login. Confere se as telas sincronizam SEM recarregar e se duas
// pessoas não conseguem vender/cobrar a mesma coisa duas vezes.
// No fim de cada disputa o banco é consultado direto: vale o que foi gravado.

// "Tomada" entre um aparelho e o servidor. Desligar derruba as conexões abertas
// e recusa novas, como um Wi-Fi que cai. (O modo offline do navegador não serve:
// ele mantém viva a conexão de avisos que já estava aberta.)
async function plug(port: number) {
  const sockets = new Set<net.Socket>();
  let on = true;
  const server = net.createServer((client) => {
    if (!on) return void client.destroy();
    const up = net.connect(3200, "localhost");
    for (const x of [client, up]) {
      sockets.add(x);
      x.on("error", () => undefined);
      x.on("close", () => {
        sockets.delete(x);
        client.destroy();
        up.destroy();
      });
    }
    client.pipe(up).pipe(client);
  });
  await new Promise<void>((ok) => server.listen(port, "localhost", ok));
  return {
    off() {
      on = false;
      for (const x of sockets) x.destroy();
    },
    on() {
      on = true;
    },
    close() {
      for (const x of sockets) x.destroy();
      server.close();
    },
  };
}

async function device(browser: Browser, user: string, baseURL?: string): Promise<Page> {
  const context = await browser.newContext(baseURL ? { baseURL } : {});
  const page = await context.newPage();
  await page.goto("/entrar");
  await page.locator('input[name="username"]').fill(user);
  await page.locator('input[name="password"]').fill("teste123");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/mapa/);
  return page;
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

const door = (page: Page, number: string) => page.locator("main button").filter({ hasText: new RegExp(`^${number}`) });

// Marca a página: se ela recarregar, a marca some.
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { marca: number }).marca = 1));
const marked = (page: Page) => page.evaluate(() => (window as unknown as { marca?: number }).marca === 1);

async function live(page: Page) {
  await expect(page.locator("main").getByText(/Ao vivo/).first()).toBeVisible();
}

const CPFS = ["52998224725", "12345678909", "11144477735", "39053344705", "15350946056", "86288366757", "98765432100", "45317828791"];

async function fillGuest(page: Page, i: number, name: string) {
  await page.locator('input[name="g_fullName"]').fill(name);
  await page.locator('select[name="g_docType"]').selectOption("CPF");
  await page.locator('input[name="g_docNumber"]').fill(CPFS[i]);
  await page.locator('input[name="g_birthDate"]').fill("1985-05-20");
  await page.locator('select[name="g_gender"]').selectOption("F");
  await page.locator('input[name="g_city"]').fill("Campinas");
  await page.locator('input[name="g_state"]').fill("SP");
}

test("3 aparelhos: a governança arruma e os mapas mudam sozinhos", async ({ browser }) => {
  const [recepcao, gerente, governanca] = await Promise.all([device(browser, "recepcao"), device(browser, "gerente"), device(browser, "governanca")]);
  await governanca.goto("/governanca");
  await governanca.getByRole("button", { name: "Todos", exact: true }).click();
  for (const p of [recepcao, gerente, governanca]) {
    await live(p);
    await mark(p);
  }
  await expect(door(recepcao, "102")).toContainText("Sujo");

  const card = governanca.locator(".card").filter({ hasText: "Quarto 102" });
  await card.getByRole("button", { name: /Começar/ }).click();
  for (const p of [recepcao, gerente]) await expect(door(p, "102")).toContainText("Em arrumação");
  await card.getByRole("button", { name: /Terminei/ }).click();
  for (const p of [recepcao, gerente]) await expect(door(p, "102")).toContainText("Livre e limpo");
  for (const p of [recepcao, gerente, governanca]) expect(await marked(p)).toBe(true);
});

test("aparelho que ficou sem rede se atualiza ao voltar", async ({ browser }) => {
  const wifi = await plug(3201);
  const [recepcao, governanca] = await Promise.all([device(browser, "recepcao", "http://localhost:3201"), device(browser, "governanca")]);
  await governanca.goto("/governanca");
  await governanca.getByRole("button", { name: "Todos", exact: true }).click();
  await live(recepcao);
  await expect(door(recepcao, "108")).toContainText("Sujo");
  wifi.off();
  await expect(recepcao.locator("main").getByText(/Atualiza a cada 10 s/).first()).toBeVisible();

  const card = governanca.locator(".card").filter({ hasText: "Quarto 108" });
  await card.getByRole("button", { name: /Começar/ }).click();
  await card.getByRole("button", { name: /Terminei/ }).click();
  await expect.poll(async () => (await sql<{ h: string }>(`SELECT housekeeping h FROM "Room" WHERE number = '108'`))[0].h).toBe("LIMPO");
  // prova de que estava mesmo sem rede: a tela ainda mostra o estado antigo
  // (13 s: passa pela atualização automática de 10 s, que não pode derrubar a tela)
  await mark(recepcao);
  await recepcao.waitForTimeout(13_000);
  expect(await marked(recepcao)).toBe(true);
  await expect(door(recepcao, "108")).toContainText("Sujo");

  wifi.on();
  await expect(door(recepcao, "108")).toContainText("Livre e limpo", { timeout: 20_000 });
  await recepcao.context().close();
  wifi.close();
});

test("rede que bloqueia os avisos ao vivo: a tela se atualiza sozinha mesmo assim", async ({ browser }) => {
  const context = await browser.newContext();
  await context.route("**/api/eventos", () => undefined); // a ligação nunca abre, como no túnel do beta
  const p = await context.newPage();
  await p.goto("/entrar");
  await p.locator('input[name="username"]').fill("recepcao");
  await p.locator('input[name="password"]').fill("teste123");
  await p.getByRole("button", { name: "Entrar" }).click();
  const governanca = await device(browser, "governanca");
  await governanca.goto("/governanca");
  await governanca.getByRole("button", { name: "Todos", exact: true }).click();
  await expect(door(p, "204")).toContainText("Sujo");
  await mark(p);
  await governanca.locator(".card").filter({ hasText: "Quarto 204" }).getByRole("button", { name: /Começar/ }).click();
  await expect(door(p, "204")).toContainText("Em arrumação", { timeout: 20_000 });
  expect(await marked(p)).toBe(true);
});

test("2 recepções disputam o mesmo quarto na entrada direta: só uma consegue", async ({ browser }) => {
  const pages = await Promise.all([device(browser, "recepcao"), device(browser, "gerente")]);
  const before = await sql<{ n: string }>(`SELECT count(*) n FROM "Reservation"`);
  for (const [i, p] of pages.entries()) {
    await p.goto("/reservas/nova?direto=1");
    await p.locator("label").filter({ hasText: /^Adultos/ }).locator("input").fill("1");
    await fillGuest(p, i, `Disputa Quarto ${i ? "Dois" : "Um"}`);
    const room = p.locator("label").filter({ hasText: /^Quarto \*/ }).locator("select");
    await expect(room.locator("option", { hasText: "202" })).toHaveCount(1);
    const value = await room.locator("option", { hasText: "202" }).getAttribute("value");
    await room.selectOption(value!);
    await expect(p.getByRole("button", { name: "Fazer check-in" })).toBeEnabled();
  }
  await Promise.all(pages.map((p) => p.getByRole("button", { name: "Fazer check-in" }).click()));

  const results = await Promise.all(
    pages.map((p) =>
      Promise.race([
        p.waitForURL(/\/reservas\/[0-9a-f-]{36}/, { timeout: 20_000 }).then(() => "ok"),
        p.locator("main [role=alert]").first().waitFor({ timeout: 20_000 }).then(async () => `recusado: ${await p.locator("main [role=alert]").first().innerText()}`),
      ])
    )
  );
  console.log("   disputa do quarto 202:", results);
  expect(results.filter((r) => r === "ok")).toHaveLength(1);
  const inRoom = await sql<{ n: string }>(`SELECT count(*) n FROM "Reservation" r JOIN "Room" q ON q.id = r."roomId" WHERE q.number = '202' AND r.status = 'HOSPEDADA'`);
  expect(Number(inRoom[0].n)).toBe(1);
  // a tentativa perdida não deixa reserva "fantasma"
  const after = await sql<{ n: string }>(`SELECT count(*) n FROM "Reservation"`);
  expect(Number(after[0].n) - Number(before[0].n)).toBe(1);
});

test("6 aparelhos reservam a mesma noite: nunca passa do número de quartos", async ({ browser }) => {
  test.setTimeout(120_000);
  const users = ["recepcao", "gerente", "recepcao", "gerente", "recepcao", "gerente"];
  const pages = await Promise.all(users.map((u) => device(browser, u)));
  const [{ d: from }] = await sql<{ d: string }>(`SELECT (current_date + 200)::text d`);
  const [{ d: to }] = await sql<{ d: string }>(`SELECT (current_date + 201)::text d`);
  const [{ n: rooms }] = await sql<{ n: string }>(`SELECT count(*) n FROM "Room" q JOIN "RoomType" t ON t.id = q."roomTypeId" WHERE t.name = 'Standard Solteiro' AND q.active AND q.maintenance <> 'BLOQUEADO'`);
  for (const [i, p] of pages.entries()) {
    await p.goto("/reservas/nova");
    await p.getByRole("button", { name: /Novo hóspede/ }).click();
    await p.locator('input[name="g_fullName"]').fill(`Corrida Vaga ${"ABCDEF"[i]}`);
    await p.locator("label").filter({ hasText: /^Saída/ }).locator("input").fill(to);
    await p.locator("label").filter({ hasText: /^Entrada/ }).locator("input").fill(from);
    await p.locator("label").filter({ hasText: /^Saída/ }).locator("input").fill(to);
    await p.locator("label").filter({ hasText: /^Adultos/ }).locator("input").fill("1");
    await p.locator("main form button").filter({ hasText: "Standard Solteiro" }).first().click();
    await expect(p.getByRole("button", { name: "Confirmar reserva" })).toBeEnabled();
  }
  await Promise.all(pages.map((p) => p.getByRole("button", { name: "Confirmar reserva" }).click()));
  const results = await Promise.all(
    pages.map((p) =>
      Promise.race([
        p.waitForURL(/\/reservas\/[0-9a-f-]{36}/, { timeout: 30_000 }).then(() => "ok"),
        p.locator("main [role=alert]").first().waitFor({ timeout: 30_000 }).then(() => "recusado"),
      ])
    )
  );
  console.log(`   ${rooms} quartos, 6 tentativas:`, results);
  expect(results.filter((r) => r === "ok")).toHaveLength(Math.min(6, Number(rooms)));
  const saved = await sql<{ n: string }>(
    `SELECT count(*) n FROM "Reservation" r JOIN "RoomType" t ON t.id = r."roomTypeId" WHERE t.name = 'Standard Solteiro' AND r."checkIn" = $1::date AND r.status = 'CONFIRMADA'`,
    [from]
  );
  expect(Number(saved[0].n)).toBe(Math.min(6, Number(rooms)));
});

test("2 aparelhos fecham a mesma conta: diária, pagamento e saída não duplicam", async ({ browser }) => {
  const pages = await Promise.all([device(browser, "recepcao"), device(browser, "gerente")]);
  const [r] = await sql<{ id: string }>(`SELECT r.id FROM "Reservation" r JOIN "Room" q ON q.id = r."roomId" WHERE q.number = '203' AND r.status = 'HOSPEDADA'`);
  for (const p of pages) {
    await p.goto(`/reservas/${r.id}?acao=checkout`);
    await expect(p.getByRole("button", { name: "Lançar diárias" })).toBeEnabled();
  }
  await Promise.all(pages.map((p) => p.getByRole("button", { name: "Lançar diárias" }).click()));
  for (const p of pages) await expect(p.getByText("Todas as diárias da estadia estão na conta.")).toBeVisible();
  const dup = await sql(`SELECT "nightDate", category, count(*) FROM "FolioEntry" WHERE "reservationId" = $1 AND "nightDate" IS NOT NULL AND "reversalOfId" IS NULL GROUP BY 1, 2 HAVING count(*) > 1`, [r.id]);
  expect(dup).toEqual([]);

  // os dois clicam em receber o valor cheio no mesmo instante
  for (const p of pages) await p.getByRole("button", { name: /Dinheiro/ }).first().click();
  await Promise.all(pages.map((p) => p.getByRole("button", { name: "Registrar pagamento" }).click()));
  await pages[0].waitForTimeout(3000);
  const [bal] = await sql<{ saldo: string }>(
    `SELECT sum(CASE WHEN kind = 'COBRANCA' THEN "amountCents" ELSE -"amountCents" END) saldo FROM "FolioEntry" WHERE "reservationId" = $1`,
    [r.id]
  );
  expect(Number(bal.saldo), "saldo negativo = o hóspede pagou duas vezes").toBe(0);

  // quem perdeu a disputa é avisado (não fica achando que registrou)
  const avisos = await Promise.all(pages.map((p) => p.getByText("A conta mudou em outro aparelho", { exact: false }).count()));
  expect(avisos.filter((n) => n > 0)).toHaveLength(1);

  // os dois confirmam a saída no mesmo instante
  for (const p of pages) await expect(p.getByRole("button", { name: "Confirmar check-out" })).toBeEnabled();
  await Promise.all(pages.map((p) => p.getByRole("button", { name: "Confirmar check-out" }).click().catch(() => undefined)));
  await expect.poll(async () => (await sql<{ status: string }>(`SELECT status FROM "Reservation" WHERE id = $1`, [r.id]))[0].status).toBe("FINALIZADA");
  await pages[0].waitForTimeout(2000);
  const [ev] = await sql<{ n: string }>(`SELECT count(*) n FROM "ReservationEvent" WHERE "reservationId" = $1 AND type = 'checkout'`, [r.id]);
  expect(Number(ev.n)).toBe(1);
});

test("2 aparelhos recebem a mesma comanda: entra um pagamento só", async ({ browser }) => {
  const [c] = await sql<{ id: string }>(`INSERT INTO "Comanda" (id, "customerName") VALUES (gen_random_uuid(), 'Cliente Disputa') RETURNING id`);
  await sql(
    `INSERT INTO "ComandaItem" (id, "comandaId", "menuItemId", name, "unitCents", quantity, kitchen, status)
     SELECT gen_random_uuid(), $1, id, name, "priceCents", 2, false, 'ENTREGUE' FROM "MenuItem" WHERE outlet = 'RESTAURANTE' LIMIT 1`,
    [c.id]
  );
  const pages = await Promise.all([device(browser, "restaurante"), device(browser, "gerente")]);
  for (const p of pages) {
    await p.goto(`/restaurante/comanda/${c.id}`);
    await expect(p.getByRole("button", { name: /^Registrar R\$/ })).toBeEnabled();
  }
  // METADE do valor: sem a trava, duas metades iguais passariam por pagamentos legítimos
  for (const p of pages) await p.locator("label").filter({ hasText: "R$" }).locator("input").last().fill("5,00");
  await Promise.all(pages.map((p) => p.getByRole("button", { name: /^Registrar R\$/ }).click()));
  await pages[0].waitForTimeout(3000);
  const paid = await sql<{ n: string }>(`SELECT count(*) n FROM "PosPayment" WHERE "comandaId" = $1`, [c.id]);
  expect(Number(paid[0].n)).toBe(1);
  const avisos = await Promise.all(pages.map((p) => p.getByText("A conta mudou em outro aparelho", { exact: false }).count()));
  expect(avisos.filter((n) => n > 0)).toHaveLength(1);
});

test("2 aparelhos recebem a mesma conta pendente: entra um pagamento só", async ({ browser }) => {
  const [p0] = await sql<{ id: string }>(
    `INSERT INTO "PendingAccount" (id, "reservationId", "guestId", "amountCents", items, reason, "businessDate")
     SELECT gen_random_uuid(), id, "guestId", 5000, '[]', 'disputa de teste', current_date FROM "Reservation" LIMIT 1 RETURNING id`
  );
  const pages = await Promise.all([device(browser, "recepcao"), device(browser, "gerente")]);
  for (const p of pages) {
    await p.goto("/financeiro/pendentes");
    const card = p.locator(".card").filter({ hasText: "disputa de teste" });
    await card.getByRole("button", { name: /Receber/ }).click();
    await card.locator("form input.field").first().fill("20,00");
  }
  await Promise.all(pages.map((p) => p.locator(".card").filter({ hasText: "disputa de teste" }).getByRole("button", { name: "Registrar pagamento" }).click()));
  await pages[0].waitForTimeout(3000);
  const paid = await sql<{ n: string }>(`SELECT count(*) n FROM "PendingPayment" WHERE "pendingAccountId" = $1`, [p0.id]);
  expect(Number(paid[0].n)).toBe(1);
});

test("2 aparelhos fazem o mesmo check-in: acontece uma vez só", async ({ browser }) => {
  const pages = await Promise.all([device(browser, "recepcao"), device(browser, "gerente")]);
  const [r] = await sql<{ id: string }>(
    `SELECT r.id FROM "Reservation" r JOIN "RoomType" t ON t.id = r."roomTypeId" WHERE t.name = 'Standard Solteiro' AND r.status = 'CONFIRMADA' ORDER BY r."checkIn" LIMIT 1`
  );
  for (const p of pages) {
    await p.goto(`/reservas/${r.id}?acao=checkin`);
    await p.locator("main form button").filter({ hasText: "Standard Solteiro" }).first().click();
    await p.locator('input[name="v_plate"]').fill("DIS1P22");
  }
  await Promise.all(pages.map((p) => p.getByRole("button", { name: "Confirmar check-in" }).click()));
  await expect.poll(async () => (await sql<{ status: string }>(`SELECT status FROM "Reservation" WHERE id = $1`, [r.id]))[0].status).toBe("HOSPEDADA");
  await pages[0].waitForTimeout(2000);
  const [n] = await sql<{ ev: string; cars: string }>(
    `SELECT (SELECT count(*) FROM "ReservationEvent" WHERE "reservationId" = $1 AND type = 'checkin') ev, (SELECT count(*) FROM "Vehicle" WHERE "reservationId" = $1) cars`,
    [r.id]
  );
  expect(Number(n.ev)).toBe(1);
  expect(Number(n.cars)).toBe(1);
});
