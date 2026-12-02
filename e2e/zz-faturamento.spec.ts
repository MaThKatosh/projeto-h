import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";

// Faturamento para empresas, do cadastro ao recebimento. (zz: roda por último
// porque faz o check-out de um hóspede do hotel de demonstração.)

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

const brl = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
const isPaid = (id: string) => async () => (await sql<{ status: string }>(`SELECT status FROM "Invoice" WHERE id = $1`, [id]))[0].status;

test("faturamento: empresa, conta, limite, fatura, recebimento e estorno", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await login(page, "gerente");

  // empresa: CNPJ errado é recusado
  await page.goto("/financeiro/empresas");
  await page.getByRole("button", { name: "+ Nova empresa" }).click();
  await page.locator('input[name="name"]').fill("Viagens Teste Ltda");
  await page.locator('input[name="cnpj"]').fill("11.222.333/0001-82");
  await page.locator('input[name="creditLimit"]').fill("1,00");
  await page.getByRole("button", { name: "Salvar empresa" }).click();
  await expect(page.getByText("CNPJ inválido", { exact: false })).toBeVisible();
  await page.locator('input[name="cnpj"]').fill("11.222.333/0001-81");
  await page.getByRole("button", { name: "Salvar empresa" }).click();
  await expect(page).toHaveURL(/\/financeiro\/empresas\/[0-9a-f-]{36}/);
  const companyUrl = page.url();

  // hóspede na casa: lança as diárias e um extra
  const [r] = await sql<{ id: string }>(`SELECT id FROM "Reservation" WHERE status = 'HOSPEDADA' ORDER BY number DESC LIMIT 1`);
  await page.goto(`/reservas/${r.id}?acao=checkout`);
  const post = page.getByRole("button", { name: "Lançar diárias" });
  if (await post.isVisible()) await post.click();
  await expect(page.getByText("Todas as diárias da estadia estão na conta.")).toBeVisible();
  await page.goto(`/reservas/${r.id}`);
  await page.getByRole("button", { name: "+ Lançar cobrança" }).click();
  await page.getByLabel(/Descri/).fill("Lavagem do hóspede");
  await page.getByLabel(/Valor un/).fill("40,00");
  await page.getByRole("button", { name: "Lançar cobrança", exact: true }).last().click();
  await expect(page.getByText("Lavagem do hóspede").first()).toBeVisible();

  // duas telas prontas para faturar a mesma coisa
  const second = await (await browser.newContext()).newPage();
  await login(second, "recepcao");
  for (const p of [page, second]) {
    await p.goto(`/reservas/${r.id}`);
    await p.getByRole("button", { name: "Faturar para empresa" }).first().click();
    await p.locator("select").filter({ has: p.locator("option", { hasText: "Viagens Teste Ltda" }) }).first().selectOption({ label: "Viagens Teste Ltda" });
    await expect(p.getByRole("checkbox", { name: /Lavagem do hóspede/ })).not.toBeChecked();
  }
  // passa do limite: recepção não libera
  await second.getByRole("button", { name: /^Faturar R\$/ }).click();
  await expect(second.getByText("Passa do limite da empresa", { exact: false })).toBeVisible();
  await expect(second.getByText("Liberar mesmo passando do limite")).toHaveCount(0);
  // gerente libera
  await page.getByRole("button", { name: /^Faturar R\$/ }).click();
  await page.getByLabel("Liberar mesmo passando do limite").check();
  await page.getByRole("button", { name: /^Faturar R\$/ }).click();
  await expect(page.getByText("Faturado para a empresa.")).toBeVisible();

  // desfazer devolve o valor para a conta; faturar de novo com limite maior
  await page.getByRole("button", { name: "Desfazer", exact: true }).first().click();
  await page.getByLabel("Motivo").last().fill("Empresa errada");
  await page.getByRole("button", { name: "Desfazer", exact: true }).last().click();
  await expect(page.getByText("o valor voltou para a conta", { exact: false })).toBeVisible();
  await sql(`UPDATE "Company" SET "creditLimitCents" = 0`);
  for (const p of [page, second]) {
    await p.goto(`/reservas/${r.id}`);
    await p.getByRole("button", { name: "Faturar para empresa" }).first().click();
    await p.locator("select").filter({ has: p.locator("option", { hasText: "Viagens Teste Ltda" }) }).first().selectOption({ label: "Viagens Teste Ltda" });
  }
  // os dois faturam no mesmo instante: só um vale
  await Promise.all([page, second].map((p) => p.getByRole("button", { name: /^Faturar R\$/ }).click()));
  await expect.poll(async () => (await sql(`SELECT 1 FROM "CompanyBill" WHERE "reservationId" = $1 AND "canceledAt" IS NULL`, [r.id])).length).toBe(1);
  await page.waitForTimeout(1500);
  expect(await sql(`SELECT 1 FROM "CompanyBill" WHERE "reservationId" = $1 AND "canceledAt" IS NULL`, [r.id])).toHaveLength(1);
  const [bill] = await sql<{ amountCents: number }>(`SELECT "amountCents" FROM "CompanyBill" WHERE "reservationId" = $1 AND "canceledAt" IS NULL`, [r.id]);

  // diária faturada não pode ser estornada
  await page.goto(`/reservas/${r.id}`);
  await page.getByRole("row").filter({ hasText: "Diária" }).first().getByRole("button", { name: "estornar" }).click();
  const box = page.locator("div.rounded-xl.border-2").filter({ hasText: /storn/ }).last();
  await box.locator("input").first().fill("Teste de estorno");
  await box.locator("form button, button.btn").last().click();
  await expect(page.getByText("no faturamento nº", { exact: false })).toBeVisible();

  // fatura só depois do check-out
  await page.goto(companyUrl);
  await expect(page.getByText("Ainda na casa", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: /Emitir fatura/ })).toHaveCount(0);

  // hóspede paga o resto e sai
  await page.goto(`/reservas/${r.id}?acao=checkout`);
  await page.getByRole("button", { name: /Dinheiro/ }).first().click();
  await page.getByRole("button", { name: "Registrar pagamento" }).click();
  await expect(page.getByRole("button", { name: "Confirmar check-out" })).toBeEnabled();
  await page.getByRole("button", { name: "Confirmar check-out" }).click();
  await expect(page.getByText("Check-out feito.", { exact: false })).toBeVisible();
  await page.goto(`/reservas/${r.id}/comprovante`);
  await expect(page.getByText("Viagens Teste Ltda", { exact: false })).toBeVisible();
  await expect(page.getByText("R$ 0,00")).toBeVisible();

  // recepção não emite; gerente emite
  await second.goto(companyUrl);
  await expect(second.getByText("Estadias ainda sem fatura")).toBeVisible();
  await expect(second.getByRole("button", { name: /Emitir fatura/ })).toHaveCount(0);
  await page.goto(companyUrl);
  await page.getByRole("button", { name: /Emitir fatura/ }).click();
  await expect(page).toHaveURL(/\/financeiro\/faturas\//);
  await expect(page.getByText(brl(bill.amountCents), { exact: false }).first()).toBeVisible();
  let invoiceId = page.url().split("/").pop()!;

  // cancelar devolve as estadias; emite outra
  await page.getByRole("button", { name: "Cancelar fatura" }).click();
  await page.getByLabel("Motivo").fill("Vencimento errado");
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect.poll(isPaid(invoiceId)).toBe("CANCELADA");
  await page.goto(companyUrl);
  await page.getByRole("button", { name: /Emitir fatura/ }).click();
  await expect(page).toHaveURL(/\/financeiro\/faturas\//);
  invoiceId = page.url().split("/").pop()!;

  // recebe uma parte, estorna, e depois recebe tudo
  const receive = async (value: string) => {
    await page.getByRole("button", { name: "Receber" }).click();
    await page.getByRole("button", { name: /Pix/ }).first().click();
    await page.getByLabel("Valor (R$)").fill(value);
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
  };
  await receive("999999,00");
  await expect(page.getByText("O valor passa do que falta", { exact: false })).toBeVisible();
  await page.reload();
  await receive("10,00");
  await page.getByRole("button", { name: "estornar" }).click();
  await page.getByLabel("Motivo").fill("Pix devolvido");
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByText("Pix devolvido", { exact: false })).toBeVisible();
  await receive(brl(bill.amountCents));
  await expect.poll(isPaid(invoiceId)).toBe("PAGA");
  await page.reload();
  await expect(page.getByText("Paga", { exact: true })).toBeVisible();

  // borderô e relatórios
  await page.goto("/financeiro");
  await expect(page.getByText("faturas:", { exact: false }).first()).toBeVisible();
  await page.goto("/relatorios/faturas-empresas");
  await expect(page.getByText("Viagens Teste Ltda").first()).toBeVisible();
  await page.goto("/relatorios/bordero?setor=FATURAS");
  await expect(page.getByText("Viagens Teste Ltda", { exact: false }).first()).toBeVisible();

  // no celular nada passa da largura
  await page.setViewportSize({ width: 375, height: 800 });
  for (const u of ["/financeiro/empresas", companyUrl, `/financeiro/faturas/${invoiceId}`]) {
    await page.goto(u);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), u).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.screenshot({ path: "test-results/fatura.png", fullPage: true });
  await page.goto("/financeiro/empresas/nao-existe");
  await expect(page.getByText("Application error")).toHaveCount(0);
});
